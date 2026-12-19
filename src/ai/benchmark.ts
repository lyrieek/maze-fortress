import { getBodyTypeTraits } from '../character';
import { createHexRng } from '../hex';
import { DIRECTION_DELTAS, canMove, generateMaze, type MazeData } from '../maze';
import type {
    CardinalDirection,
    CompassReading,
    DashResult,
    DiceResult,
    MazeAIBenchmarkOptions,
    MazeAIBenchmarkResult,
    MazeAIContext,
    MazeAIController,
    RobotState,
    VisibleCell,
    VisionSnapshot,
    WalkResult,
} from './ai-api';
import { DICE_COST_SECONDS, DiceRoller } from './dice';

const DEFAULT_SEEDS = ['A1B2', 'C3D4', 'E5F6', '789A', '4F2C'];
const MAX_FRONT_VISION = 5;
const AI_DASH_COOLDOWN_SECONDS = 5.0;
const TURN_SPEED_DEG_PER_SEC = 540;
const WALK_CELLS_PER_SEC = 3.2;
const DASH_CELLS_PER_SEC = WALK_CELLS_PER_SEC * 2.35;

const CARDINALS: readonly CardinalDirection[] = ['north', 'east', 'south', 'west'];

function normalizeDeg(deg: number): number {
    return ((deg % 360) + 360) % 360;
}

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
    let d = normalizeDeg(toDeg - fromDeg);
    if (d > 180) d -= 360;
    return d;
}

function degToHeading(deg: number): CardinalDirection {
    return CARDINALS[Math.round(normalizeDeg(deg) / 90) % 4];
}

function turnHeading(heading: CardinalDirection, step: -1 | 1): CardinalDirection {
    return CARDINALS[(CARDINALS.indexOf(heading) + step + 4) % 4];
}

interface SingleRunMetrics {
    cleared: boolean;
    gameTime: number;
    steps: number;
    shortestSteps: number;
    compassUses: number;
    dashUses: number;
}

/** 离线评测用的受限视野采样函数（与实时运行器 MazeAIRunner 规则保持一致）。 */
function observeMaze(maze: MazeData, x: number, y: number, facingDeg: number, maxFrontVision: number): VisionSnapshot {
    const heading = degToHeading(facingDeg);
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

    const front: VisibleCell[] = [];
    let cx = x;
    let cy = y;
    for (let dist = 1; dist <= maxFrontVision; dist++) {
        if (!canMove(maze, cx, cy, heading)) break;
        const d = DIRECTION_DELTAS[heading];
        cx += d.dx;
        cy += d.dy;
        front.push(makeVisibleCell(cx, cy, dist));
    }

    let left: VisibleCell | null = null;
    if (canMove(maze, x, y, leftDir)) {
        const d = DIRECTION_DELTAS[leftDir];
        left = makeVisibleCell(x + d.dx, y + d.dy, 1);
    }

    let right: VisibleCell | null = null;
    if (canMove(maze, x, y, rightDir)) {
        const d = DIRECTION_DELTAS[rightDir];
        right = makeVisibleCell(x + d.dx, y + d.dy, 1);
    }

    return {
        current: { x, y, isGoal: x === goalX && y === goalY, isStart: x === 0 && y === 0 },
        heading,
        facingDeg,
        front,
        left,
        right,
    };
}

/**
 * 在无渲染环境下以虚拟游戏时钟运行单个 AI 完成指定迷宫，
 * 统计通关状态、耗时、步数、指南针与冲刺使用次数；超时或动作超限时通过 AbortSignal 终止。
 */
async function runSingleMaze(bot: MazeAIController, maze: MazeData, maxGameTime: number): Promise<SingleRunMetrics> {
    const traits = getBodyTypeTraits(bot.bodyType);
    let x = 0;
    let y = 0;
    let facingDeg = 180;
    let gameTime = 0;
    let steps = 0;
    let dashCooldown = 0;
    let compassUses = 0;
    let dashUses = 0;
    let actionCount = 0;

    const goalX = maze.width - 1;
    const goalY = maze.height - 1;
    const isGoal = () => x === goalX && y === goalY;
    const diceRoller = new DiceRoller();

    const controller = new AbortController();

    const advanceTime = (dt: number) => {
        gameTime += dt;
        if (dashCooldown > 0) dashCooldown = Math.max(0, dashCooldown - dt);
        actionCount++;
        if (gameTime >= maxGameTime || actionCount > 25000) {
            controller.abort();
        }
    };

    const getState = (): RobotState => ({
        position: { x, y },
        facingDeg,
        heading: degToHeading(facingDeg),
        gameTime: Number(gameTime.toFixed(3)),
        steps,
        dashCooldown: Number(dashCooldown.toFixed(2)),
        bodyType: traits.bodyType,
        reachedGoal: isGoal(),
    });

    const moveCells = (rawSteps: number, dashing: boolean): WalkResult => {
        const count = Math.max(0, Math.floor(rawSteps));
        const heading = degToHeading(facingDeg);
        const delta = DIRECTION_DELTAS[heading];
        const cellTime = 1 / (dashing ? DASH_CELLS_PER_SEC : WALK_CELLS_PER_SEC);
        let movedSteps = 0;
        let blocked = false;

        for (let i = 0; i < count; i++) {
            if (controller.signal.aborted || isGoal()) break;
            if (!canMove(maze, x, y, heading)) {
                blocked = true;
                break;
            }
            x += delta.dx;
            y += delta.dy;
            steps++;
            movedSteps++;
            advanceTime(cellTime);
            if (isGoal()) break;
        }

        return {
            movedSteps,
            blocked,
            reachedGoal: isGoal(),
            position: { x, y },
        };
    };

    const ctx: MazeAIContext = {
        observe: () => observeMaze(maze, x, y, facingDeg, traits.frontVisionCells),
        getState,
        getMazeSize: () => ({ width: maze.width, height: maze.height }),
        turn: async (angleDeg: number) => {
            if (controller.signal.aborted) return;
            const dt = Math.abs(angleDeg) < 0.01 ? 0 : Math.max(0.05, Math.abs(angleDeg) / TURN_SPEED_DEG_PER_SEC);
            facingDeg = normalizeDeg(facingDeg + angleDeg);
            advanceTime(dt);
        },
        walk: async (walkSteps = 1) => {
            if (controller.signal.aborted) {
                return { movedSteps: 0, blocked: false, reachedGoal: isGoal(), position: { x, y } };
            }
            return moveCells(walkSteps, false);
        },
        dash: async (maxSteps = 3): Promise<DashResult> => {
            if (controller.signal.aborted || dashCooldown > 0) {
                return {
                    dashed: false,
                    movedSteps: 0,
                    blocked: false,
                    reachedGoal: isGoal(),
                    cooldownRemaining: Number(dashCooldown.toFixed(2)),
                    position: { x, y },
                };
            }
            const heading = degToHeading(facingDeg);
            if (!canMove(maze, x, y, heading)) {
                return {
                    dashed: false,
                    movedSteps: 0,
                    blocked: true,
                    reachedGoal: isGoal(),
                    cooldownRemaining: 0,
                    position: { x, y },
                };
            }
            dashUses++;
            dashCooldown = AI_DASH_COOLDOWN_SECONDS * traits.dashCooldownMultiplier;
            const clamped = Math.min(MAX_FRONT_VISION, Math.max(1, Math.floor(maxSteps)));
            const res = moveCells(clamped, true);
            return {
                dashed: true,
                movedSteps: res.movedSteps,
                blocked: res.blocked,
                reachedGoal: res.reachedGoal,
                cooldownRemaining: Number(dashCooldown.toFixed(2)),
                position: res.position,
            };
        },
        useCompass: async (): Promise<CompassReading> => {
            compassUses++;
            advanceTime(traits.compassCostSeconds);
            const dx = goalX - x;
            const dy = goalY - y;
            const bearingDeg = dx === 0 && dy === 0 ? facingDeg : normalizeDeg((Math.atan2(dx, -dy) * 180) / Math.PI);
            return {
                bearingDeg: Number(bearingDeg.toFixed(1)),
                relativeAngleDeg: Number(shortestAngleDelta(facingDeg, bearingDeg).toFixed(1)),
                cardinal: degToHeading(bearingDeg),
                costSeconds: traits.compassCostSeconds,
            };
        },
        rollDice: async (): Promise<DiceResult> => {
            advanceTime(DICE_COST_SECONDS);
            return diceRoller.roll(maze, x, y, facingDeg);
        },
        wait: async (seconds: number) => {
            advanceTime(Math.max(0, seconds));
        },
        setThought: () => {},
    };

    try {
        await bot.solve(ctx, controller.signal);
    } catch {
        // Ignore abort/bot errors during benchmark and record metrics achieved so far.
    }

    return {
        cleared: isGoal(),
        gameTime,
        steps,
        shortestSteps: maze.solutionSteps,
        compassUses,
        dashUses,
    };
}

/**
 * Runs a standardized headless benchmark across all given bots using deterministic maze seeds
 * and the exact same limited-vision / cooldown / compass rules as live Spectate mode.
 */
export async function benchmarkMazeAIs(
    bots: readonly MazeAIController[],
    options: MazeAIBenchmarkOptions = {},
): Promise<MazeAIBenchmarkResult[]> {
    const size = options.size ?? 13;
    const seeds = options.seeds && options.seeds.length > 0 ? options.seeds : DEFAULT_SEEDS;
    const maxGameTime = options.maxGameTime ?? 180;

    const mazes = seeds.map((seed) => generateMaze(size, size, createHexRng(seed)));
    const results: MazeAIBenchmarkResult[] = [];

    for (const bot of bots) {
        let clearedRuns = 0;
        let totalTime = 0;
        let totalSteps = 0;
        let totalShortest = 0;
        let totalCompass = 0;
        let totalDash = 0;

        for (const maze of mazes) {
            const run = await runSingleMaze(bot, maze, maxGameTime);
            if (run.cleared) clearedRuns++;
            totalTime += run.gameTime;
            totalSteps += run.steps;
            totalShortest += run.shortestSteps;
            totalCompass += run.compassUses;
            totalDash += run.dashUses;
        }

        const n = mazes.length;
        results.push({
            id: bot.id,
            name: bot.name,
            author: bot.author,
            totalRuns: n,
            clearedRuns,
            avgGameTime: Number((totalTime / n).toFixed(2)),
            avgSteps: Number((totalSteps / n).toFixed(1)),
            pathRatio: totalShortest > 0 ? Number((totalSteps / totalShortest).toFixed(2)) : 1,
            avgCompassUses: Number((totalCompass / n).toFixed(1)),
            avgDashUses: Number((totalDash / n).toFixed(1)),
        });
    }

    // Sort by clearedRuns desc, then avgGameTime asc
    results.sort((a, b) => b.clearedRuns - a.clearedRuns || a.avgGameTime - b.avgGameTime);
    return results;
}
