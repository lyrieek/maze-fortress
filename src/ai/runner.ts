import { getBodyTypeTraits, type BodyTypeTraits } from '../character';
import { DIRECTION_DELTAS, canMove, type MazeData } from '../maze';
import type {
    CardinalDirection,
    CompassReading,
    DashResult,
    DiceResult,
    GridPoint,
    MazeAIContext,
    MazeAIController,
    MazeSize,
    RobotState,
    VisibleCell,
    VisionSnapshot,
    WalkResult,
} from './ai-api';
import { DICE_COST_SECONDS, DiceRoller } from './dice';

const MAX_FRONT_VISION = 5;
const AI_DASH_COOLDOWN_SECONDS = 5.0;
const TURN_SPEED_DEG_PER_SEC = 540;
const DASH_SPEED_MULTIPLIER = 2.35;

const CARDINALS: readonly CardinalDirection[] = ['north', 'east', 'south', 'west'];

function normalizeDeg(deg: number): number {
    return ((deg % 360) + 360) % 360;
}

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
    let delta = normalizeDeg(toDeg - fromDeg);
    if (delta > 180) delta -= 360;
    return delta;
}

function degToHeading(deg: number): CardinalDirection {
    const idx = Math.round(normalizeDeg(deg) / 90) % 4;
    return CARDINALS[idx];
}

function turnHeading(heading: CardinalDirection, step: -1 | 1): CardinalDirection {
    const idx = CARDINALS.indexOf(heading);
    return CARDINALS[(idx + step + 4) % 4];
}

/** Converts navigation bearing (0=north, 90=east) to PlayCanvas world yaw (180=north, 90=east, 0=south). */
export function navDegToWorldYaw(navDeg: number): number {
    return 180 - navDeg;
}

export interface MazeAIRunnerHost {
    getMaze: () => MazeData;
    getCell: () => GridPoint;
    getWorldPosition: () => { x: number; z: number };
    cellToWorld: (cx: number, cy: number) => { x: number; z: number };
    getGameTime: () => number;
    getSteps: () => number;
    isWon: () => boolean;
    getSpeedScale: () => number;
    setAutoSteer: (dx: number, dz: number, speedScale: number, dashing?: boolean) => void;
    setFacingWorldYaw: (worldYaw: number) => void;
    onActionStart: () => void;
    onThoughtChange?: (thought: string) => void;
    onDiceStart?: (luckPercent: number) => void;
    onDiceRoll?: (result: DiceResult) => void;
}

interface PendingTask {
    update: (dt: number) => boolean;
    cancel: () => void;
}

class AbortActionError extends Error {
    constructor() {
        super('AI action aborted');
        this.name = 'AbortActionError';
    }
}

/**
 * Executes a {@link MazeAIController} inside the live PlayCanvas maze loop,
 * enforcing limited vision (5 front + left/right), 5s game-time dash cooldown,
 * and 1s game-time compass reading.
 */
export class MazeAIRunner {
    private readonly host: MazeAIRunnerHost;
    private abortController: AbortController | null = null;
    private activeTask: PendingTask | null = null;

    private readonly diceRoller = new DiceRoller();
    private activeTraits: BodyTypeTraits = getBodyTypeTraits('normal');
    private facingDeg = 180; // start facing south (matches PlayerMover default)
    private dashCooldown = 0;
    private currentThought = '';
    private running = false;
    private usingCompass = false;
    private rollingDice = false;

    constructor(host: MazeAIRunnerHost) {
        this.host = host;
    }

    get isRunning(): boolean {
        return this.running;
    }

    get isUsingCompass(): boolean {
        return this.usingCompass;
    }

    get isRollingDice(): boolean {
        return this.rollingDice;
    }

    get diceLuckPercent(): number {
        return this.diceRoller.currentLuck;
    }

    get thought(): string {
        return this.currentThought;
    }

    get remainingDashCooldown(): number {
        return this.dashCooldown;
    }

    start(bot: MazeAIController) {
        this.stop();
        this.activeTraits = getBodyTypeTraits(bot.bodyType);
        this.diceRoller.reset();
        this.facingDeg = 180; // south
        this.dashCooldown = 0;
        this.currentThought = '';
        this.running = true;
        this.host.setFacingWorldYaw(navDegToWorldYaw(this.facingDeg));

        const controller = new AbortController();
        this.abortController = controller;
        const ctx = this.createContext(controller.signal);

        void bot
            .solve(ctx, controller.signal)
            .catch((err: unknown) => {
                if (err instanceof AbortActionError) return;
                console.error(`[MazeAI:${bot.id}] error:`, err);
            })
            .finally(() => {
                if (this.abortController === controller) {
                    this.running = false;
                    this.host.setAutoSteer(0, 0, 1, false);
                }
            });
    }

    stop() {
        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
        if (this.activeTask) {
            const task = this.activeTask;
            this.activeTask = null;
            task.cancel();
        }
        this.running = false;
        this.usingCompass = false;
        this.rollingDice = false;
        this.currentThought = '';
        this.host.setAutoSteer(0, 0, 1, false);
    }

    update(dt: number) {
        if (!this.running) return;
        if (this.dashCooldown > 0) {
            this.dashCooldown = Math.max(0, this.dashCooldown - dt);
        }
        if (this.activeTask) {
            const done = this.activeTask.update(dt);
            if (done) {
                this.activeTask = null;
            }
        }
    }

    private setThought(message: string) {
        this.currentThought = message;
        this.host.onThoughtChange?.(message);
    }

    private createContext(signal: AbortSignal): MazeAIContext {
        return {
            observe: () => this.observe(),
            getState: () => this.getState(),
            getMazeSize: () => this.getMazeSize(),
            turn: (angleDeg: number) => this.runTurn(angleDeg, signal),
            walk: (steps = 1) => this.runMove(steps, false, signal),
            dash: (maxSteps = 3) => this.runDash(maxSteps, signal),
            useCompass: () => this.runCompass(signal),
            rollDice: () => this.runDice(signal),
            wait: (seconds: number) => this.runWait(seconds, signal),
            setThought: (message: string) => {
                if (!signal.aborted) this.setThought(message);
            },
        };
    }

    private getMazeSize(): MazeSize {
        const maze = this.host.getMaze();
        return { width: maze.width, height: maze.height };
    }

    private getState(): RobotState {
        const cell = this.host.getCell();
        return {
            position: { x: cell.x, y: cell.y },
            facingDeg: this.facingDeg,
            heading: degToHeading(this.facingDeg),
            gameTime: this.host.getGameTime(),
            steps: this.host.getSteps(),
            dashCooldown: Number(this.dashCooldown.toFixed(2)),
            bodyType: this.activeTraits.bodyType,
            reachedGoal: this.host.isWon(),
        };
    }

    private observe(): VisionSnapshot {
        const maze = this.host.getMaze();
        const cell = this.host.getCell();
        const heading = degToHeading(this.facingDeg);
        const leftDir = turnHeading(heading, -1);
        const rightDir = turnHeading(heading, 1);

        const goalX = maze.width - 1;
        const goalY = maze.height - 1;

        const makeVisibleCell = (vx: number, vy: number, distance: number): VisibleCell => ({
            x: vx,
            y: vy,
            distance,
            isGoal: vx === goalX && vy === goalY,
            isStart: vx === 0 && vy === 0,
            openForward: canMove(maze, vx, vy, heading),
            openLeft: canMove(maze, vx, vy, leftDir),
            openRight: canMove(maze, vx, vy, rightDir),
        });

        // Front: up to frontVisionCells (5 default, 6 for 'tall') straight ahead, occluded by the first wall.
        const front: VisibleCell[] = [];
        let cx = cell.x;
        let cy = cell.y;
        const maxVision = this.activeTraits.frontVisionCells;
        for (let dist = 1; dist <= maxVision; dist++) {
            if (!canMove(maze, cx, cy, heading)) break;
            const delta = DIRECTION_DELTAS[heading];
            cx += delta.dx;
            cy += delta.dy;
            front.push(makeVisibleCell(cx, cy, dist));
        }

        // Left: 1 adjacent cell if not blocked by a wall.
        let left: VisibleCell | null = null;
        if (canMove(maze, cell.x, cell.y, leftDir)) {
            const d = DIRECTION_DELTAS[leftDir];
            left = makeVisibleCell(cell.x + d.dx, cell.y + d.dy, 1);
        }

        // Right: 1 adjacent cell if not blocked by a wall.
        let right: VisibleCell | null = null;
        if (canMove(maze, cell.x, cell.y, rightDir)) {
            const d = DIRECTION_DELTAS[rightDir];
            right = makeVisibleCell(cell.x + d.dx, cell.y + d.dy, 1);
        }

        return {
            current: {
                x: cell.x,
                y: cell.y,
                isGoal: cell.x === goalX && cell.y === goalY,
                isStart: cell.x === 0 && cell.y === 0,
            },
            heading,
            facingDeg: this.facingDeg,
            front,
            left,
            right,
        };
    }

    private scheduleTask(
        signal: AbortSignal,
        factory: (resolve: () => void) => (dt: number) => boolean,
    ): Promise<void> {
        if (signal.aborted) return Promise.reject(new AbortActionError());
        return new Promise<void>((resolve, reject) => {
            const finish = () => {
                resolve();
            };
            const updateFn = factory(finish);
            this.activeTask = {
                update: (dt: number) => {
                    if (signal.aborted) {
                        reject(new AbortActionError());
                        return true;
                    }
                    return updateFn(dt);
                },
                cancel: () => {
                    reject(new AbortActionError());
                },
            };
        });
    }

    private async runWait(seconds: number, signal: AbortSignal): Promise<void> {
        const duration = Math.max(0, seconds);
        if (duration === 0) return;
        let elapsed = 0;
        this.host.setAutoSteer(0, 0, 1, false);
        await this.scheduleTask(signal, (resolve) => (dt) => {
            elapsed += dt;
            if (elapsed >= duration) {
                resolve();
                return true;
            }
            return false;
        });
    }

    private async runTurn(angleDeg: number, signal: AbortSignal): Promise<void> {
        if (signal.aborted) throw new AbortActionError();
        if (Math.abs(angleDeg) < 0.01) return;

        this.host.onActionStart();
        this.host.setAutoSteer(0, 0, 1, false);

        const startDeg = this.facingDeg;
        const targetDeg = startDeg + angleDeg;
        const speedScale = Math.max(0.5, this.host.getSpeedScale());
        const duration = Math.max(0.05, Math.abs(angleDeg) / (TURN_SPEED_DEG_PER_SEC * speedScale));
        let elapsed = 0;

        await this.scheduleTask(signal, (resolve) => (dt) => {
            elapsed += dt;
            const t = Math.min(1, elapsed / duration);
            this.facingDeg = normalizeDeg(startDeg + angleDeg * t);
            this.host.setFacingWorldYaw(navDegToWorldYaw(this.facingDeg));
            if (t >= 1) {
                this.facingDeg = normalizeDeg(targetDeg);
                this.host.setFacingWorldYaw(navDegToWorldYaw(this.facingDeg));
                resolve();
                return true;
            }
            return false;
        });
    }

    private async runMove(rawSteps: number, dashing: boolean, signal: AbortSignal): Promise<WalkResult> {
        if (signal.aborted) throw new AbortActionError();
        const stepsToWalk = Math.max(0, Math.floor(rawSteps));
        const maze = this.host.getMaze();
        const heading = degToHeading(this.facingDeg);
        const delta = DIRECTION_DELTAS[heading];

        let movedSteps = 0;
        let blocked = false;

        this.host.onActionStart();

        for (let i = 0; i < stepsToWalk; i++) {
            if (signal.aborted) throw new AbortActionError();
            if (this.host.isWon()) break;

            const cur = this.host.getCell();
            if (!canMove(maze, cur.x, cur.y, heading)) {
                blocked = true;
                break;
            }

            const targetCell = { x: cur.x + delta.dx, y: cur.y + delta.dy };
            const targetWorld = this.host.cellToWorld(targetCell.x, targetCell.y);

            await this.scheduleTask(signal, (resolve) => () => {
                if (this.host.isWon()) {
                    this.host.setAutoSteer(0, 0, 1, false);
                    resolve();
                    return true;
                }
                const pos = this.host.getWorldPosition();
                const dx = targetWorld.x - pos.x;
                const dz = targetWorld.z - pos.z;
                const dist = Math.hypot(dx, dz);
                if (dist < 0.22) {
                    resolve();
                    return true;
                }
                const baseSpeed = this.host.getSpeedScale();
                const effectiveSpeed = dashing ? baseSpeed * DASH_SPEED_MULTIPLIER : baseSpeed;
                this.host.setAutoSteer(dx, dz, effectiveSpeed, dashing);
                return false;
            });

            movedSteps++;
            if (this.host.isWon()) break;
        }

        this.host.setAutoSteer(0, 0, 1, false);
        const finalPos = this.host.getCell();
        return {
            movedSteps,
            blocked,
            reachedGoal: this.host.isWon(),
            position: { x: finalPos.x, y: finalPos.y },
        };
    }

    private async runDash(maxSteps: number, signal: AbortSignal): Promise<DashResult> {
        if (signal.aborted) throw new AbortActionError();
        const cur = this.host.getCell();
        if (this.dashCooldown > 0) {
            return {
                dashed: false,
                movedSteps: 0,
                blocked: false,
                reachedGoal: this.host.isWon(),
                cooldownRemaining: Number(this.dashCooldown.toFixed(2)),
                position: { x: cur.x, y: cur.y },
            };
        }

        const maze = this.host.getMaze();
        const heading = degToHeading(this.facingDeg);
        if (!canMove(maze, cur.x, cur.y, heading)) {
            return {
                dashed: false,
                movedSteps: 0,
                blocked: true,
                reachedGoal: this.host.isWon(),
                cooldownRemaining: 0,
                position: { x: cur.x, y: cur.y },
            };
        }

        const clampedSteps = Math.min(MAX_FRONT_VISION, Math.max(1, Math.floor(maxSteps)));
        this.dashCooldown = AI_DASH_COOLDOWN_SECONDS * this.activeTraits.dashCooldownMultiplier;
        const moveRes = await this.runMove(clampedSteps, true, signal);
        return {
            dashed: true,
            movedSteps: moveRes.movedSteps,
            blocked: moveRes.blocked,
            reachedGoal: moveRes.reachedGoal,
            cooldownRemaining: Number(this.dashCooldown.toFixed(2)),
            position: moveRes.position,
        };
    }

    private async runCompass(signal: AbortSignal): Promise<CompassReading> {
        if (signal.aborted) throw new AbortActionError();
        this.host.onActionStart();
        const prevThought = this.currentThought;
        const costSeconds = this.activeTraits.compassCostSeconds;
        const compassThought = `掏出指南针辨认终点方向 (${costSeconds.toFixed(1)}s)…`;
        this.setThought(compassThought);

        this.usingCompass = true;
        try {
            await this.runWait(costSeconds, signal);
        } finally {
            this.usingCompass = false;
        }

        const maze = this.host.getMaze();
        const cell = this.host.getCell();
        const dx = maze.width - 1 - cell.x;
        const dy = maze.height - 1 - cell.y;
        const bearingDeg = dx === 0 && dy === 0 ? this.facingDeg : normalizeDeg((Math.atan2(dx, -dy) * 180) / Math.PI);
        const relativeAngleDeg = shortestAngleDelta(this.facingDeg, bearingDeg);
        const cardinal = degToHeading(bearingDeg);

        if (this.currentThought === compassThought) {
            this.setThought(prevThought);
        }

        return {
            bearingDeg: Number(bearingDeg.toFixed(1)),
            relativeAngleDeg: Number(relativeAngleDeg.toFixed(1)),
            cardinal,
            costSeconds,
        };
    }

    private async runDice(signal: AbortSignal): Promise<DiceResult> {
        if (signal.aborted) throw new AbortActionError();
        this.host.onActionStart();
        const prevThought = this.currentThought;
        this.setThought(`掷幸运骰子决策中 (🍀${this.diceRoller.currentLuck.toFixed(1)}%)…`);
        this.host.onDiceStart?.(this.diceRoller.currentLuck);

        this.rollingDice = true;
        try {
            await this.runWait(DICE_COST_SECONDS, signal);
        } finally {
            this.rollingDice = false;
        }

        const maze = this.host.getMaze();
        const cell = this.host.getCell();
        const result = this.diceRoller.roll(maze, cell.x, cell.y, this.facingDeg);
        this.host.onDiceRoll?.(result);

        if (this.currentThought.startsWith('掷幸运骰子决策中')) {
            this.setThought(prevThought);
        }

        return result;
    }
}
