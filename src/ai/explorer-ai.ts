import type {
    CardinalDirection,
    GridPoint,
    MazeAIContext,
    MazeAIController,
    RobotBodyType,
    VisionSnapshot,
} from './ai-api';

const CARDINALS: readonly CardinalDirection[] = ['north', 'east', 'south', 'west'];

const DIR_DELTA: Record<CardinalDirection, GridPoint> = {
    north: { x: 0, y: -1 },
    east: { x: 1, y: 0 },
    south: { x: 0, y: 1 },
    west: { x: -1, y: 0 },
};

const HEADING_DEG: Record<CardinalDirection, number> = {
    north: 0,
    east: 90,
    south: 180,
    west: 270,
};

const keyOf = (x: number, y: number) => `${x},${y}`;

function parseKey(key: string): GridPoint {
    const [xs, ys] = key.split(',');
    return { x: Number(xs), y: Number(ys) };
}

function turnDir(dir: CardinalDirection, step: -1 | 1): CardinalDirection {
    return CARDINALS[(CARDINALS.indexOf(dir) + step + 4) % 4];
}

function deltaToDir(dx: number, dy: number): CardinalDirection {
    if (dy < 0) return 'north';
    if (dx > 0) return 'east';
    if (dy > 0) return 'south';
    return 'west';
}

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
    let d = (((toDeg - fromDeg) % 360) + 360) % 360;
    if (d > 180) d -= 360;
    return d;
}

export type ExplorerPersonalityId = 'compass' | 'gambler' | 'sprinter';

interface ExplorerTraits {
    label: string;
    description: string;
    startWithCompass: boolean;
    compassInterval: number;
    compassWeight: number;
    diceInterval: number;
    dashMinSteps: number;
    tieBias: number;
}

const PERSONALITY_TRAITS: Record<ExplorerPersonalityId, ExplorerTraits> = {
    compass: {
        label: '稳健指南针',
        description: '开局即使用指南针锁定大致方位，高频复核方向并稳步推进，容错率高。',
        startWithCompass: true,
        compassInterval: 10,
        compassWeight: 18,
        diceInterval: 16,
        dashMinSteps: 3,
        tieBias: 0,
    },
    gambler: {
        label: '幸运骰子控',
        description: '偏向靠幸运骰子与直觉探索岔路，较少依赖指南针，风格灵活多变。',
        startWithCompass: false,
        compassInterval: 18,
        compassWeight: 8,
        diceInterval: 5,
        dashMinSteps: 3,
        tieBias: 0.6,
    },
    sprinter: {
        label: '直道冲刺手',
        description: '遇到较短直道即果断加速冲刺，兼具定时指南针校准，主打节奏压制。',
        startWithCompass: true,
        compassInterval: 14,
        compassWeight: 12,
        diceInterval: 10,
        dashMinSteps: 2,
        tieBias: -0.6,
    },
};

/**
 * Built-in fog-of-war maze explorer implementing {@link MazeAIController}.
 * Supports per-instance personality traits so 3 racers diverge naturally even on the same AI.
 */
export class ExplorerAI implements MazeAIController {
    readonly id = 'gemini-explorer-v1';
    readonly name = '探索者-氢基米';
    readonly author = 'Gemini 4 Hydrogen';
    readonly description: string;
    readonly personality: string;
    readonly bodyType?: RobotBodyType;

    private readonly traits: ExplorerTraits;

    constructor(personality: ExplorerPersonalityId = 'compass') {
        this.traits = PERSONALITY_TRAITS[personality];
        this.personality = this.traits.label;
        this.description = this.traits.description;
    }

    get personalityLabel(): string {
        return this.traits.label;
    }

    async solve(ctx: MazeAIContext, signal: AbortSignal): Promise<void> {
        const visited = new Set<string>();
        const graph = new Map<string, Set<string>>();
        const memory: { knownGoal: GridPoint | null } = { knownGoal: null };
        const mazeSize = ctx.getMazeSize();
        const sizeScale = Math.max(1, mazeSize.width / 19);
        const compassInterval = this.traits.compassInterval * sizeScale;
        const diceInterval = this.traits.diceInterval * sizeScale;

        let goalBearingDeg: number | null = null;
        let lastCompassTime = -999;
        let lastDiceTime = -999;
        let diceHintDir: CardinalDirection | null = null;
        const diceRolledCells = new Set<string>();

        const addEdge = (ax: number, ay: number, bx: number, by: number) => {
            const ak = keyOf(ax, ay);
            const bk = keyOf(bx, by);
            if (!graph.has(ak)) graph.set(ak, new Set());
            if (!graph.has(bk)) graph.set(bk, new Set());
            graph.get(ak)!.add(bk);
            graph.get(bk)!.add(ak);
        };

        const recordVision = (vision: VisionSnapshot) => {
            const { x: cx, y: cy, isGoal } = vision.current;
            const curKey = keyOf(cx, cy);
            visited.add(curKey);
            if (!graph.has(curKey)) graph.set(curKey, new Set());
            if (isGoal) memory.knownGoal = { x: cx, y: cy };

            const heading = vision.heading;
            const leftDir = turnDir(heading, -1);
            const rightDir = turnDir(heading, 1);

            if (vision.left) {
                addEdge(cx, cy, vision.left.x, vision.left.y);
                if (vision.left.isGoal) memory.knownGoal = { x: vision.left.x, y: vision.left.y };
            }
            if (vision.right) {
                addEdge(cx, cy, vision.right.x, vision.right.y);
                if (vision.right.isGoal) memory.knownGoal = { x: vision.right.x, y: vision.right.y };
            }

            let prevX = cx;
            let prevY = cy;
            for (const cell of vision.front) {
                addEdge(prevX, prevY, cell.x, cell.y);
                if (cell.isGoal) memory.knownGoal = { x: cell.x, y: cell.y };

                if (cell.openLeft) {
                    const d = DIR_DELTA[leftDir];
                    addEdge(cell.x, cell.y, cell.x + d.x, cell.y + d.y);
                }
                if (cell.openRight) {
                    const d = DIR_DELTA[rightDir];
                    addEdge(cell.x, cell.y, cell.x + d.x, cell.y + d.y);
                }
                prevX = cell.x;
                prevY = cell.y;
            }
        };

        const findPathInKnownGraph = (start: GridPoint, targetMatch: (k: string) => boolean): GridPoint[] | null => {
            const startKey = keyOf(start.x, start.y);
            const prev = new Map<string, string>();
            prev.set(startKey, startKey);
            const queue: Array<{ key: string; dist: number }> = [{ key: startKey, dist: 0 }];

            let bestKey: string | null = null;
            let bestScore = Infinity;

            for (let head = 0; head < queue.length; head++) {
                const { key, dist } = queue[head];
                if (key !== startKey && targetMatch(key)) {
                    // Prefer closest frontier; bias toward compass bearing and personality tie-breaker.
                    let score = dist * 10;
                    if (goalBearingDeg !== null) {
                        const pt = parseKey(key);
                        const bearing =
                            ((((Math.atan2(pt.x - start.x, -(pt.y - start.y)) * 180) / Math.PI) % 360) + 360) % 360;
                        const angleDiff = Math.abs(shortestAngleDelta(goalBearingDeg, bearing));
                        score += (angleDiff / 180) * this.traits.compassWeight;
                    }
                    if (this.traits.tieBias !== 0) {
                        const pt = parseKey(key);
                        score += (pt.x - pt.y) * 0.15 * this.traits.tieBias;
                    }
                    if (score < bestScore) {
                        bestScore = score;
                        bestKey = key;
                    }
                    // Don't expand way past the closest tier of frontiers.
                    if (bestKey && dist > bestScore / 10 + 2) break;
                }

                const adj = graph.get(key);
                if (!adj) continue;
                for (const nextKey of adj) {
                    if (!prev.has(nextKey)) {
                        prev.set(nextKey, key);
                        queue.push({ key: nextKey, dist: dist + 1 });
                    }
                }
            }

            if (!bestKey) return null;
            const path: GridPoint[] = [];
            let cur = bestKey;
            while (cur !== startKey) {
                path.push(parseKey(cur));
                cur = prev.get(cur)!;
            }
            path.reverse();
            return path;
        };

        // Initial scan + optional compass check depending on personality.
        recordVision(ctx.observe());
        if (this.traits.startWithCompass && !signal.aborted && !ctx.getState().reachedGoal) {
            const reading = await ctx.useCompass();
            goalBearingDeg = reading.bearingDeg;
            lastCompassTime = ctx.getState().gameTime;
        }

        while (!signal.aborted && !ctx.getState().reachedGoal) {
            const vision = ctx.observe();
            recordVision(vision);

            const cur = vision.current;
            const curKey = keyOf(cur.x, cur.y);
            const stateNow = ctx.getState();

            // At unvisited multi-branch junctions, occasionally roll the luck-growing dice!
            const openBranches = (vision.front.length > 0 ? 1 : 0) + (vision.left ? 1 : 0) + (vision.right ? 1 : 0);
            if (
                !memory.knownGoal &&
                openBranches >= 2 &&
                !diceRolledCells.has(curKey) &&
                stateNow.gameTime - lastDiceTime >= diceInterval
            ) {
                diceRolledCells.add(curKey);
                const diceRes = await ctx.rollDice();
                lastDiceTime = ctx.getState().gameTime;
                if (diceRes.direction && diceRes.options.length >= 2) {
                    diceHintDir = diceRes.direction;
                }
                continue;
            }

            let path: GridPoint[] | null = null;

            if (memory.knownGoal) {
                const goalKey = keyOf(memory.knownGoal.x, memory.knownGoal.y);
                ctx.setThought?.('已发现终点，全速前往！');
                path = findPathInKnownGraph(cur, (k) => k === goalKey);
            } else if (diceHintDir) {
                const d = DIR_DELTA[diceHintDir];
                const nx = cur.x + d.x;
                const ny = cur.y + d.y;
                const nextKey = keyOf(nx, ny);
                if (graph.get(curKey)?.has(nextKey)) {
                    path = [{ x: nx, y: ny }];
                }
                diceHintDir = null;
            }
            if (!path) {
                path = findPathInKnownGraph(cur, (k) => !visited.has(k));
            }

            // If no known unvisited path exists yet, turn around to inspect behind (back is blind!).
            if (!path || path.length === 0) {
                ctx.setThought?.('转身查看背后通道…');
                await ctx.turn(180);
                continue;
            }

            // Occasionally pull out the compass again if we've been exploring for a while without spotting the goal.
            if (!memory.knownGoal && stateNow.gameTime - lastCompassTime >= compassInterval) {
                const reading = await ctx.useCompass();
                goalBearingDeg = reading.bearingDeg;
                lastCompassTime = ctx.getState().gameTime;
                continue;
            }

            const firstStep = path[0];
            const desiredDir = deltaToDir(firstStep.x - cur.x, firstStep.y - cur.y);
            const turnDelta = shortestAngleDelta(stateNow.facingDeg, HEADING_DEG[desiredDir]);

            if (Math.abs(turnDelta) >= 45) {
                ctx.setThought?.(turnDelta > 0 ? '向右转弯探索…' : '向左转弯探索…');
                await ctx.turn(turnDelta);
                recordVision(ctx.observe());
            }

            // Count how many consecutive steps in `path` go straight ahead.
            let straightRun = 0;
            let px = cur.x;
            let py = cur.y;
            const d = DIR_DELTA[desiredDir];
            for (const step of path) {
                if (step.x === px + d.x && step.y === py + d.y) {
                    straightRun++;
                    px = step.x;
                    py = step.y;
                    if (straightRun >= 5) break;
                } else {
                    break;
                }
            }

            const readyState = ctx.getState();
            if (straightRun >= this.traits.dashMinSteps && readyState.dashCooldown <= 0) {
                ctx.setThought?.(`前方直道畅通，冲刺 ${straightRun} 格！`);
                await ctx.dash(straightRun);
            } else {
                ctx.setThought?.(memory.knownGoal ? '冲向终点！' : '探索迷宫中…');
                await ctx.walk(1);
            }
        }
    }
}
