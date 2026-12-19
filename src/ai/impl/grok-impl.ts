import type { CardinalDirection, GridPoint, MazeAIContext, MazeAIController, VisionSnapshot } from '../ai-api';

/** 内部地图单元状态 */
interface CellInfo {
    visited: boolean;
    walls: {
        north: boolean | null; // null = unknown
        east: boolean | null;
        south: boolean | null;
        west: boolean | null;
    };
    isGoal?: boolean;
}

/** 方向工具 */
const DIRS: CardinalDirection[] = ['north', 'east', 'south', 'west'];
const DIR_TO_DEG: Record<CardinalDirection, number> = {
    north: 0,
    east: 90,
    south: 180,
    west: 270,
};
const DEG_TO_DIR = (deg: number): CardinalDirection => {
    const d = ((deg % 360) + 360) % 360;
    if (d < 45 || d >= 315) return 'north';
    if (d < 135) return 'east';
    if (d < 225) return 'south';
    return 'west';
};

const RIGHT_OF: Record<CardinalDirection, CardinalDirection> = {
    north: 'east',
    east: 'south',
    south: 'west',
    west: 'north',
};
const LEFT_OF: Record<CardinalDirection, CardinalDirection> = {
    north: 'west',
    east: 'north',
    south: 'east',
    west: 'south',
};
const OPPOSITE: Record<CardinalDirection, CardinalDirection> = {
    north: 'south',
    east: 'west',
    south: 'north',
    west: 'east',
};

function key(p: GridPoint): string {
    return `${p.x},${p.y}`;
}

function delta(dir: CardinalDirection): GridPoint {
    switch (dir) {
        case 'north':
            return { x: 0, y: -1 };
        case 'east':
            return { x: 1, y: 0 };
        case 'south':
            return { x: 0, y: 1 };
        case 'west':
            return { x: -1, y: 0 };
    }
}

function add(a: GridPoint, b: GridPoint): GridPoint {
    return { x: a.x + b.x, y: a.y + b.y };
}

function turnDelta(current: CardinalDirection, target: CardinalDirection): number {
    const curIdx = DIRS.indexOf(current);
    const tgtIdx = DIRS.indexOf(target);
    let diff = (tgtIdx - curIdx + 4) % 4;
    if (diff === 3) return -90; // 左转更短
    return diff * 90;
}

/**
 * Grok 右手法则 + 地图记忆 + 指南针偏置 寻路控制器
 *
 * 策略概要：
 * 1. 维护完整访问地图与墙体信息
 * 2. 默认右手法则（贴右墙走）
 * 3. 在岔路口优先选择未访问方向；若多个未访问则用 rollDice
 * 4. 周期性使用指南针，当偏离目标方向较大时偏向目标
 * 5. 前方长直道且冷却就绪时使用 dash
 * 6. 检测死循环并强制探索
 *
 * https://grok.com/share/c2hhcmQtMw_fd3a15e1-26df-4815-b1d2-806bca877935
 */
export const grokNavigator: MazeAIController = {
    id: 'grok-right-hand-v2',
    name: '双马尾毒舌娘',
    author: 'Grok 4.5',
    description: '右手法则 + 内部地图记忆 + 指南针偏置 + 智能冲刺，岔路口用骰子决策',
    personality: '冷静、略带强迫症的迷宫探索者，喜欢把每个角落都记在脑子里，偶尔会抬头看一眼指南针确认方向。',
    bodyType: 'tall', // 多看一格，冲刺冷却略长

    async solve(ctx: MazeAIContext, signal: AbortSignal): Promise<void> {
        const map = new Map<string, CellInfo>();
        let stepsSinceCompass = 0;
        let stuckCounter = 0;
        let preferredCardinal: CardinalDirection | null = null;

        const ensureCell = (p: GridPoint): CellInfo => {
            const k = key(p);
            let c = map.get(k);
            if (!c) {
                c = {
                    visited: false,
                    walls: { north: null, east: null, south: null, west: null },
                };
                map.set(k, c);
            }
            return c;
        };

        const markWall = (from: GridPoint, dir: CardinalDirection, blocked: boolean) => {
            const cell = ensureCell(from);
            cell.walls[dir] = blocked;
            // 同步对面墙
            const to = add(from, delta(dir));
            const opp = OPPOSITE[dir];
            const other = ensureCell(to);
            other.walls[opp] = blocked;
        };

        const markOpen = (from: GridPoint, dir: CardinalDirection) => {
            markWall(from, dir, false);
        };

        const updateFromVision = (vision: VisionSnapshot) => {
            const pos = vision.current;
            const cell = ensureCell(pos);
            cell.visited = true;
            if (vision.current.isGoal) cell.isGoal = true;

            const heading = vision.heading;

            // 前方
            let prevOpen = true;
            for (const f of vision.front) {
                if (!prevOpen) break;
                markOpen(pos, heading); // 至少到这格是通的（相对）
                // 实际位置
                const fPos = { x: f.x, y: f.y };
                const fCell = ensureCell(fPos);
                if (f.isGoal) fCell.isGoal = true;

                // 根据 open* 更新相对墙
                // openForward/Left/Right 以机器人当前 heading 为基准
                const absForward = heading;
                const absLeft = LEFT_OF[heading];
                const absRight = RIGHT_OF[heading];

                if (f.openForward === false) markWall(fPos, absForward, true);
                else if (f.openForward === true) markOpen(fPos, absForward);

                if (f.openLeft === false) markWall(fPos, absLeft, true);
                else if (f.openLeft === true) markOpen(fPos, absLeft);

                if (f.openRight === false) markWall(fPos, absRight, true);
                else if (f.openRight === true) markOpen(fPos, absRight);

                prevOpen = f.openForward !== false;
            }

            // 如果 front 为空或第一格就挡，说明正前方有墙
            if (vision.front.length === 0 || (vision.front[0] && vision.front[0].distance > 1)) {
                // 严格来说 front[0].distance === 1 才是紧邻
            }
            if (vision.front.length === 0) {
                markWall(pos, heading, true);
            } else if (vision.front[0].distance === 1) {
                // 前方第一格可见，说明无墙
                markOpen(pos, heading);
            }

            // 左右紧邻
            if (vision.left === null) {
                markWall(pos, LEFT_OF[heading], true);
            } else {
                markOpen(pos, LEFT_OF[heading]);
                ensureCell({ x: vision.left.x, y: vision.left.y });
            }
            if (vision.right === null) {
                markWall(pos, RIGHT_OF[heading], true);
            } else {
                markOpen(pos, RIGHT_OF[heading]);
                ensureCell({ x: vision.right.x, y: vision.right.y });
            }
        };

        const isKnownWall = (pos: GridPoint, dir: CardinalDirection): boolean => {
            return ensureCell(pos).walls[dir] === true;
        };

        const isVisited = (p: GridPoint): boolean => {
            return ensureCell(p).visited;
        };

        // 主循环
        while (!signal.aborted) {
            const state = ctx.getState();
            if (state.reachedGoal) break;

            const vision = ctx.observe();
            updateFromVision(vision);

            const pos = state.position;
            const heading = state.heading;
            ensureCell(pos).visited = true;

            // 终点就在眼前？
            if (vision.current.isGoal) {
                ctx.setThought?.('已到达终点！');
                break;
            }

            // 前方有终点可见
            const goalInFront = vision.front.find((c) => c.isGoal);
            if (goalInFront) {
                ctx.setThought?.('前方发现终点，全速前进！');
                const stepsNeeded = goalInFront.distance;
                if (state.dashCooldown <= 0 && stepsNeeded >= 2) {
                    await ctx.dash(Math.min(5, stepsNeeded));
                } else {
                    await ctx.walk(stepsNeeded);
                }
                continue;
            }

            // 周期性使用指南针（大约每 12~18 步或偏离较大时）
            stepsSinceCompass++;
            const shouldCompass =
                stepsSinceCompass >= 15 || (preferredCardinal === null && stepsSinceCompass >= 8) || stuckCounter > 4;

            if (shouldCompass) {
                ctx.setThought?.('查看指南针确认方向…');
                const compass = await ctx.useCompass();
                preferredCardinal = compass.cardinal;
                stepsSinceCompass = 0;
                stuckCounter = 0;
            }

            // 计算可选方向（相对当前朝向：右、前、左、后）
            // 右手法则优先级：右 > 前 > 左 > 后
            const rightDir = RIGHT_OF[heading];
            const leftDir = LEFT_OF[heading];
            const backDir = OPPOSITE[heading];

            const candidates: { dir: CardinalDirection; score: number; rel: string }[] = [];

            const consider = (dir: CardinalDirection, baseScore: number, rel: string) => {
                if (isKnownWall(pos, dir)) return;
                const nextPos = add(pos, delta(dir));
                let score = baseScore;

                // 未访问加分
                if (!isVisited(nextPos)) score += 40;

                // 指南针偏置
                if (preferredCardinal) {
                    if (dir === preferredCardinal) score += 25;
                    else if (dir === OPPOSITE[preferredCardinal]) score -= 15;
                }

                // 避免刚来的方向（除非没路）
                if (dir === backDir) score -= 20;

                candidates.push({ dir, score, rel });
            };

            // 右手法则基础分
            consider(rightDir, 100, 'right');
            consider(heading, 80, 'forward');
            consider(leftDir, 50, 'left');
            consider(backDir, 10, 'back');

            // 如果所有候选都已知是墙，强制尝试未知
            if (candidates.length === 0) {
                for (const d of DIRS) {
                    if (!isKnownWall(pos, d)) {
                        candidates.push({ dir: d, score: 5, rel: 'unknown' });
                    }
                }
            }

            // 仍然没有？那只能回头或等
            if (candidates.length === 0) {
                ctx.setThought?.('完全被困？尝试回头…');
                await ctx.turn(180);
                const wr = await ctx.walk(1);
                if (wr.reachedGoal) break;
                continue;
            }

            // 按分数排序
            candidates.sort((a, b) => b.score - a.score);

            let chosen = candidates[0];

            // 如果最高分有多个接近的，且是真正的岔路，使用骰子
            const topScore = chosen.score;
            const close = candidates.filter((c) => c.score >= topScore - 15 && c.dir !== backDir);
            if (close.length >= 2 && !isKnownWall(pos, rightDir) && !isKnownWall(pos, heading)) {
                // 真正的岔路口，掷骰
                ctx.setThought?.('岔路口，掷骰决定…');
                const dice = await ctx.rollDice();
                if (dice.direction) {
                    // dice.direction 是相对或绝对？根据类型，通常是 cardinal 或相对
                    // 文档：direction，相对当前？我们按返回的 relativeAngleDeg 或 direction 处理
                    // 假设 direction 是 CardinalDirection 或 null
                    const diceDir = dice.direction as CardinalDirection | null;
                    if (diceDir && candidates.some((c) => c.dir === diceDir)) {
                        chosen = candidates.find((c) => c.dir === diceDir)!;
                    } else if (dice.relativeAngleDeg !== undefined) {
                        // 用相对角度
                        const targetDeg = (DIR_TO_DEG[heading] + dice.relativeAngleDeg + 360) % 360;
                        const td = DEG_TO_DIR(targetDeg);
                        const found = candidates.find((c) => c.dir === td);
                        if (found) chosen = found;
                    }
                }
            }

            // 转向目标方向
            const deltaDeg = turnDelta(heading, chosen.dir);
            if (deltaDeg !== 0) {
                await ctx.turn(deltaDeg);
            }

            // 重新观察确认
            const afterTurn = ctx.observe();
            updateFromVision(afterTurn);
            const newState = ctx.getState();

            // 决定走几步 / 是否冲刺
            const frontClear = afterTurn.front.filter((c) => c.distance <= 4);
            if (frontClear.length >= 3 && newState.dashCooldown <= 0) {
                // 前方开阔，冲刺
                const dashSteps = Math.min(5, frontClear.length + 1);
                ctx.setThought?.(`前方开阔，冲刺 ${dashSteps} 格`);
                const dr = await ctx.dash(dashSteps);
                if (dr.reachedGoal) break;
                if (dr.dashed) {
                    continue;
                }
            }

            // 普通行走，尽量多走一点直道
            let walkSteps = 1;
            if (afterTurn.front.length >= 2 && afterTurn.front[0].openForward !== false) {
                // 可以多走
                walkSteps = Math.min(3, afterTurn.front.length);
            }

            const wr = await ctx.walk(walkSteps);
            if (wr.reachedGoal) break;

            if (wr.movedSteps === 0) {
                // 被挡，标记墙
                markWall(pos, chosen.dir, true);
                stuckCounter++;
            } else {
                stuckCounter = Math.max(0, stuckCounter - 1);
            }

            // 防止无限循环：如果长时间原地打转，强制用指南针 + 骰子
            if (stuckCounter > 8) {
                ctx.setThought?.('似乎陷入循环，重新校准…');
                preferredCardinal = null;
                stepsSinceCompass = 99;
                stuckCounter = 0;
            }

            // 微小等待避免过快（可选）
            // await ctx.wait(0.05);
        }
    },
};

export default grokNavigator;
