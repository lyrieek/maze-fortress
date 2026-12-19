import type {
    CompassReading,
    DashResult,
    DiceResult,
    GridPoint,
    MazeAIContext,
    MazeAIController,
    MazeSize,
    RobotState,
    VisionSnapshot,
} from '../ai-api';

// ============================================================
// 内部工具：方向 <-> 角度
// ============================================================

type Dir = 'north' | 'east' | 'south' | 'west';

const DIR_ORDER: Dir[] = ['north', 'east', 'south', 'west'];
const DIR_DEG: Record<Dir, number> = { north: 0, east: 90, south: 180, west: 270 };
const DX: Record<Dir, number> = { north: 0, east: 1, south: 0, west: -1 };
const DY: Record<Dir, number> = { north: -1, east: 0, south: 1, west: 0 };
const OPPOSITE: Record<Dir, Dir> = { north: 'south', east: 'west', south: 'north', west: 'east' };

/** 归一到 (-180, 180] */
function normDelta(d: number): number {
    let x = d % 360;
    if (x > 180) x -= 360;
    if (x <= -180) x += 360;
    return x;
}

function key(x: number, y: number): string {
    return x + ',' + y;
}

// ============================================================
// 单元格记忆
// ============================================================

interface CellMem {
    x: number;
    y: number;
    /** 各方向墙是否已确认（true=确定是墙，false=已确认通路，undefined=未知） */
    wall: Partial<Record<Dir, boolean>>;
    /** 进入次数（Tremaux 用） */
    visits: number;
    /** 是否确认为死胡同区域（仅启发式，非严格） */
    deadEnd: boolean;
}

class Memory {
    private cells = new Map<string, CellMem>();
    size: MazeSize = { width: 0, height: 0 };

    get(x: number, y: number): CellMem {
        const k = key(x, y);
        let c = this.cells.get(k);
        if (!c) {
            c = { x, y, wall: {}, visits: 0, deadEnd: false };
            this.cells.set(k, c);
        }
        return c;
    }
}

/**
 * 主控制器
 * https://yb.tencent.com/s/XcUbeiSaRuxc
 */
export const hy4Tremaux: MazeAIController = {
    id: 'hy4-v1',
    name: '特雷莫侦察兵',
    author: 'Yuanbao Hy4',
    description: 'Tremaux 回溯 + 右手偏好 + 指南针启发 + 直道冲刺的混合寻路',
    personality: '冷静、记性好，喜欢沿着右侧墙壁推进，遇到长直道就撒腿狂奔。',
    bodyType: 'normal',

    async solve(ctx: MazeAIContext, signal: AbortSignal): Promise<void> {
        const mem = new Memory();
        mem.size = ctx.getMazeSize();

        // 指南针缓存：每 N 步或岔路口时刷新
        let cachedBearing: Dir | null = null;
        let stepsSinceCompass = 0;

        // 上一次位置（用于检测是否真的移动了）
        let lastPos: GridPoint = { ...ctx.getState().position };
        let stuckCounter = 0;

        // 进入起点
        mem.get(lastPos.x, lastPos.y).visits++;

        while (!signal.aborted && !ctx.getState().reachedGoal) {
            const vision: VisionSnapshot = ctx.observe();
            const state: RobotState = ctx.getState();
            const cur = state.position;
            const heading = state.heading as Dir;

            ctx.setThought?.(`在 (${cur.x},${cur.y}) 朝${heading}，步数 ${state.steps}`);

            // ---- 同步视野到记忆 ----
            syncVision(mem, vision, heading);

            // 如果移动到了新格子，登记访问
            if (cur.x !== lastPos.x || cur.y !== lastPos.y) {
                mem.get(cur.x, cur.y).visits++;
                lastPos = { ...cur };
                stuckCounter = 0;
                stepsSinceCompass++;
            }

            // 终点就在眼前？直行过去（若有墙挡则走一步看一步）
            const goalAhead = vision.front.find((c) => c.isGoal);
            if (goalAhead) {
                // 优先冲刺，否则走
                const dashOk = await tryDash(ctx, goalAhead.distance, signal);
                if (!dashOk) {
                    const r = await ctx.walk(goalAhead.distance);
                    if (r.reachedGoal) return;
                }
                if (ctx.getState().reachedGoal) return;
                continue;
            }

            // 收集当前可通行方向（相对：直/左/右）
            const openFwd = vision.front.length > 0;
            const leftDir = turnDir(heading, -1);
            const rightDir = turnDir(heading, +1);
            const openLeft = vision.left !== null;
            const openRight = vision.right !== null;

            const forwardCell = openFwd ? { x: cur.x + DX[heading], y: cur.y + DY[heading] } : null;

            // 计算岔路度（可走方向数，不含回头）
            let exitCount = 0;
            if (openFwd) exitCount++;
            if (openLeft) exitCount++;
            if (openRight) exitCount++;

            // 死胡同：完全没出路 -> 转身回头
            if (exitCount === 0) {
                mem.get(cur.x, cur.y).deadEnd = true;
                await safeTurnTo(ctx, OPPOSITE[heading], signal);
                const r = await ctx.walk(1);
                if (r.reachedGoal) return;
                continue;
            }

            // 只有一条路（走廊）：
            if (exitCount === 1) {
                if (openFwd) {
                    // 计算“无岔路直道”可冲刺距离：front 中 openLeft/openRight 都为 false 且 openForward=true 的连续段
                    let clearRun = 0;
                    for (const fc of vision.front) {
                        if (fc.openForward && !fc.openLeft && !fc.openRight) clearRun++;
                        else break;
                    }
                    if (state.dashCooldown <= 0 && clearRun >= 3) {
                        const r = await ctx.dash(Math.min(5, clearRun));
                        if (r.reachedGoal) return;
                        if (r.dashed && r.movedSteps > 0) continue;
                    }
                    const r = await ctx.walk(1);
                    if (r.reachedGoal) return;
                    continue;
                }
                if (openLeft) {
                    await safeTurnTo(ctx, leftDir, signal);
                    const r = await ctx.walk(1);
                    if (r.reachedGoal) return;
                    continue;
                }
                if (openRight) {
                    await safeTurnTo(ctx, rightDir, signal);
                    const r = await ctx.walk(1);
                    if (r.reachedGoal) return;
                    continue;
                }
            }

            // ---- 岔路口（>=2 个出口）----
            // 刷新指南针（只在确实需要且距上次刷新够远时）
            if (stepsSinceCompass >= 4 || cachedBearing === null) {
                const cr: CompassReading = await ctx.useCompass();
                cachedBearing = cr.cardinal as Dir;
                stepsSinceCompass = 0;
            }

            // 组装候选方向（不含回头）
            type Cand = { dir: Dir; cell: GridPoint; visits: number; isDead: boolean; align: number };
            const cands: Cand[] = [];
            if (openFwd && forwardCell) {
                const m = mem.get(forwardCell.x, forwardCell.y);
                cands.push({
                    dir: heading,
                    cell: forwardCell,
                    visits: m.visits,
                    isDead: m.deadEnd,
                    align: cachedBearing ? alignScore(heading, cachedBearing) : 0,
                });
            }
            if (openLeft) {
                const p = { x: cur.x + DX[leftDir], y: cur.y + DY[leftDir] };
                const m = mem.get(p.x, p.y);
                cands.push({
                    dir: leftDir,
                    cell: p,
                    visits: m.visits,
                    isDead: m.deadEnd,
                    align: cachedBearing ? alignScore(leftDir, cachedBearing) : 0,
                });
            }
            if (openRight) {
                const p = { x: cur.x + DX[rightDir], y: cur.y + DY[rightDir] };
                const m = mem.get(p.x, p.y);
                cands.push({
                    dir: rightDir,
                    cell: p,
                    visits: m.visits,
                    isDead: m.deadEnd,
                    align: cachedBearing ? alignScore(rightDir, cachedBearing) : 0,
                });
            }

            // Tremaux 规则：优先未访问；其次按 (align 高优先, visits 少优先, 右手偏好)
            const fresh = cands.filter((c) => c.visits === 0 && !c.isDead);
            let chosen: Cand | null = null;

            if (fresh.length === 1) {
                chosen = fresh[0];
            } else if (fresh.length > 1) {
                // 多个未访问 -> 用骰子决定，但保留指南针权重：先按 align 排序，若并列再用骰子
                fresh.sort(
                    (a, b) => b.align - a.align || rightHandRank(a.dir, heading) - rightHandRank(b.dir, heading),
                );
                // 若最优与次优 align 差距 >= 2，直接选最优；否则掷骰
                if (fresh.length >= 2 && fresh[0].align - fresh[1].align >= 2) {
                    chosen = fresh[0];
                } else {
                    chosen = await pickByDice(ctx, fresh, heading, signal);
                }
            } else {
                // 全部访问过 -> 选 visits 最少，且不是死胡同；align 也参考
                const viable = cands.filter((c) => !c.isDead);
                const pool = viable.length > 0 ? viable : cands;
                pool.sort(
                    (a, b) =>
                        a.visits - b.visits ||
                        b.align - a.align ||
                        rightHandRank(a.dir, heading) - rightHandRank(b.dir, heading),
                );
                chosen = pool[0];
            }

            if (!chosen) {
                // 兜底：右手
                chosen = cands.find((c) => c.dir === rightDir) ?? cands[0];
            }

            await safeTurnTo(ctx, chosen.dir, signal);
            const r = await ctx.walk(1);
            if (r.reachedGoal) return;

            // 防卡死
            const ns = ctx.getState();
            if (ns.position.x === lastPos.x && ns.position.y === lastPos.y) {
                stuckCounter++;
                if (stuckCounter > 3) {
                    // 强制转身
                    await safeTurnTo(ctx, OPPOSITE[ns.heading as Dir], signal);
                    await ctx.walk(1);
                    stuckCounter = 0;
                }
            }
        }
    },
};

// ============================================================
// 辅助函数
// ============================================================

function turnDir(d: Dir, delta: -1 | 1): Dir {
    const i = DIR_ORDER.indexOf(d);
    return DIR_ORDER[(((i + delta) % 4) + 4) % 4];
}

/** 右手偏好排序键：右=0, 直=1, 左=2 */
function rightHandRank(d: Dir, heading: Dir): number {
    if (d === turnDir(heading, +1)) return 0;
    if (d === heading) return 1;
    if (d === turnDir(heading, -1)) return 2;
    return 3;
}

/** 方向与目标方位的对齐打分：同向 3，垂直 1，反向 0 */
function alignScore(d: Dir, bearing: Dir): number {
    if (d === bearing) return 3;
    if (d === OPPOSITE[bearing]) return 0;
    return 1;
}

/** 把视野信息同步进记忆 */
function syncVision(mem: Memory, v: VisionSnapshot, heading: Dir): void {
    const cur = mem.get(v.current.x, v.current.y);

    // 左右紧邻
    if (v.left) {
        const lp = { x: v.left.x, y: v.left.y };
        const ldir = turnDir(heading, -1);
        cur.wall[ldir] = false;
        const lc = mem.get(lp.x, lp.y);
        lc.wall[OPPOSITE[ldir]] = false;
    } else {
        cur.wall[turnDir(heading, -1)] = true;
    }
    if (v.right) {
        const rp = { x: v.right.x, y: v.right.y };
        const rdir = turnDir(heading, +1);
        cur.wall[rdir] = false;
        const rc = mem.get(rp.x, rp.y);
        rc.wall[OPPOSITE[rdir]] = false;
    } else {
        cur.wall[turnDir(heading, +1)] = true;
    }

    // 正前方：front 数组是连续可见格，若长度 < 最大视距意味着被墙挡
    const frontCells = v.front;
    if (frontCells.length === 0) {
        cur.wall[heading] = true;
    } else {
        cur.wall[heading] = false;
        for (const fc of frontCells) {
            const cell = mem.get(fc.x, fc.y);
            // 与上一格连通
            cell.wall[heading] = false;
            cell.wall[OPPOSITE[heading]] = false;
            // 该格的左右
            if (fc.openLeft) cell.wall[turnDir(heading, -1)] = false;
            else cell.wall[turnDir(heading, -1)] = true;
            if (fc.openRight) cell.wall[turnDir(heading, +1)] = false;
            else cell.wall[turnDir(heading, +1)] = true;
            // 若 openForward=false 说明正前方下一格是墙
            if (!fc.openForward) {
                cell.wall[heading] = true;
            }
        }
    }
}

/** 安全转身：计算最短旋转角并 turn */
async function safeTurnTo(ctx: MazeAIContext, target: Dir, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    const s = ctx.getState();
    const curDeg = s.facingDeg;
    const targetDeg = DIR_DEG[target];
    const delta = normDelta(targetDeg - curDeg);
    if (Math.abs(delta) > 0.5) {
        await ctx.turn(delta);
    }
}

/** 尝试冲刺 */
async function tryDash(ctx: MazeAIContext, maxSteps: number, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return false;
    const s = ctx.getState();
    if (s.dashCooldown > 0) return false;
    const steps = Math.max(1, Math.min(5, maxSteps));
    const r: DashResult = await ctx.dash(steps);
    return r.dashed && r.movedSteps > 0;
}

/** 用骰子在候选中挑选；把骰子结果映射到候选方向 */
async function pickByDice<T extends { dir: Dir }>(
    ctx: MazeAIContext,
    cands: T[],
    heading: Dir,
    signal: AbortSignal,
): Promise<T> {
    if (signal.aborted) return cands[0];
    try {
        const dice: DiceResult = await ctx.rollDice();
        // dice.direction 是 CardinalDirection（绝对方向），直接匹配候选
        const d = dice.direction as Dir;
        const hit = cands.find((c) => c.dir === d);
        if (hit) return hit;
        // 兜底：按相对角映射到相对方向（-90 左、+90 右、180 回头、0 正前）
        const rel = normDelta(dice.relativeAngleDeg);
        let mapped: Dir;
        if (Math.abs(rel) <= 45) mapped = heading;
        else if (rel > 45 && rel < 135) mapped = turnDir(heading, +1);
        else if (rel < -45 && rel > -135) mapped = turnDir(heading, -1);
        else mapped = OPPOSITE[heading];
        return cands.find((c) => c.dir === mapped) ?? cands[0];
    } catch {
        return cands[0];
    }
}

export default hy4Tremaux;
