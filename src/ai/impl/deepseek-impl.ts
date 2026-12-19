// src/ai/impl/maze-ai-controller.ts
import type { CardinalDirection, GridPoint, MazeAIContext, MazeAIController, VisionSnapshot } from '../ai-api';

// ===== 方向与坐标工具 =====

type Direction = CardinalDirection;
const ALL_DIRS: Direction[] = ['north', 'east', 'south', 'west'];

const DIR_ANGLE: Record<Direction, number> = {
    north: 0,
    east: 90,
    south: 180,
    west: 270,
};

const DIR_DELTA: Record<Direction, GridPoint> = {
    north: { x: 0, y: -1 },
    east: { x: 1, y: 0 },
    south: { x: 0, y: 1 },
    west: { x: -1, y: 0 },
};

function dirFromAngle(deg: number): Direction {
    const norm = ((deg % 360) + 360) % 360;
    if (norm < 45 || norm >= 315) return 'north';
    if (norm < 135) return 'east';
    if (norm < 225) return 'south';
    return 'west';
}

function leftOf(dir: Direction): Direction {
    return dirFromAngle(DIR_ANGLE[dir] - 90);
}

function rightOf(dir: Direction): Direction {
    return dirFromAngle(DIR_ANGLE[dir] + 90);
}

function oppositeOf(dir: Direction): Direction {
    return dirFromAngle(DIR_ANGLE[dir] + 180);
}

function deltaToDir(dx: number, dy: number): Direction {
    if (dx === 0 && dy === -1) return 'north';
    if (dx === 1 && dy === 0) return 'east';
    if (dx === 0 && dy === 1) return 'south';
    if (dx === -1 && dy === 0) return 'west';
    throw new Error(`Invalid delta: (${dx}, ${dy})`);
}

// ===== 地图记忆结构 =====

interface CellInfo {
    x: number;
    y: number;
    /** 每个绝对方向的开放状态：true=开放，false=墙，null=未知 */
    open: Record<Direction, boolean | null>;
}

function cellKey(x: number, y: number): string {
    return `${x},${y}`;
}

function getOrCreateCell(cells: Map<string, CellInfo>, x: number, y: number): CellInfo {
    const k = cellKey(x, y);
    let c = cells.get(k);
    if (!c) {
        c = {
            x,
            y,
            open: { north: null, east: null, south: null, west: null },
        };
        cells.set(k, c);
    }
    return c;
}

// ===== 从视觉快照更新地图 =====

function updateFromVision(cells: Map<string, CellInfo>, vision: VisionSnapshot, heading: Direction): void {
    const px = vision.current.x;
    const py = vision.current.y;
    const cur = getOrCreateCell(cells, px, py);

    const fwd = heading;
    const lft = leftOf(heading);
    const rgt = rightOf(heading);
    const back = oppositeOf(heading);

    // ---- 正前方视野 ----
    if (vision.front.length === 0) {
        // 紧邻正前方是墙
        cur.open[fwd] = false;
    } else {
        cur.open[fwd] = true;
        const dx = DIR_DELTA[heading].x;
        const dy = DIR_DELTA[heading].y;

        for (const vc of vision.front) {
            const cx = px + dx * vc.distance;
            const cy = py + dy * vc.distance;
            const c = getOrCreateCell(cells, cx, cy);

            // 单元格自身的四方向信息
            c.open[fwd] = vc.openForward;
            c.open[lft] = vc.openLeft;
            c.open[rgt] = vc.openRight;
            // 从机器人可达 → 该格朝向机器人的方向必然开放
            c.open[back] = true;
        }
    }

    // ---- 左侧紧邻 ----
    if (vision.left) {
        cur.open[lft] = true;
        const c = getOrCreateCell(cells, vision.left.x, vision.left.y);
        c.open[oppositeOf(lft)] = true;
    } else {
        cur.open[lft] = false;
    }

    // ---- 右侧紧邻 ----
    if (vision.right) {
        cur.open[rgt] = true;
        const c = getOrCreateCell(cells, vision.right.x, vision.right.y);
        c.open[oppositeOf(rgt)] = true;
    } else {
        cur.open[rgt] = false;
    }
}

// ===== 图搜索辅助函数 =====

/**
 * 从当前位置沿已知开放边做 BFS，返回最近的未访问可达格。
 * 返回 null 表示当前已知区域已全部探索完毕。
 */
function findNearestUnvisited(cells: Map<string, CellInfo>, visited: Set<string>, start: GridPoint): GridPoint | null {
    const queue: GridPoint[] = [start];
    const seen = new Set<string>([cellKey(start.x, start.y)]);

    while (queue.length > 0) {
        const cur = queue.shift()!;
        const cell = cells.get(cellKey(cur.x, cur.y));
        if (!cell) continue;

        for (const dir of ALL_DIRS) {
            if (cell.open[dir] !== true) continue; // 只走已知开放的方向

            const nx = cur.x + DIR_DELTA[dir].x;
            const ny = cur.y + DIR_DELTA[dir].y;
            const nk = cellKey(nx, ny);
            if (seen.has(nk)) continue;
            seen.add(nk);

            if (!visited.has(nk)) {
                return { x: nx, y: ny };
            }
            queue.push({ x: nx, y: ny });
        }
    }

    return null;
}

/**
 * BFS 求最短路径（仅经过已知开放边）。
 * 返回从 start 到 target 的格点序列（含首尾），不可达返回 null。
 */
function bfsPath(cells: Map<string, CellInfo>, start: GridPoint, target: GridPoint): GridPoint[] | null {
    const startKey = cellKey(start.x, start.y);
    const targetKey = cellKey(target.x, target.y);
    const queue: GridPoint[] = [start];
    const prev = new Map<string, GridPoint>();
    const seen = new Set<string>([startKey]);

    while (queue.length > 0) {
        const cur = queue.shift()!;
        const curKey = cellKey(cur.x, cur.y);

        if (curKey === targetKey) {
            const path: GridPoint[] = [cur];
            let k = curKey;
            while (prev.has(k)) {
                const p = prev.get(k)!;
                path.unshift(p);
                k = cellKey(p.x, p.y);
            }
            return path;
        }

        const cell = cells.get(curKey);
        if (!cell) continue;

        for (const dir of ALL_DIRS) {
            if (cell.open[dir] !== true) continue;

            const nx = cur.x + DIR_DELTA[dir].x;
            const ny = cur.y + DIR_DELTA[dir].y;
            const nk = cellKey(nx, ny);
            if (seen.has(nk)) continue;
            seen.add(nk);
            prev.set(nk, cur);
            queue.push({ x: nx, y: ny });
        }
    }

    return null;
}

/** 从路径起点开始的直线段长度（上限 5，冲刺上限） */
function straightLength(path: GridPoint[]): number {
    if (path.length < 2) return 0;
    const dx = path[1].x - path[0].x;
    const dy = path[1].y - path[0].y;
    if (dx === 0 && dy === 0) return 0;

    let len = 1;
    for (let i = 2; i < path.length; i++) {
        if (path[i].x - path[i - 1].x !== dx || path[i].y - path[i - 1].y !== dy) break;
        len++;
    }
    return Math.min(len, 5);
}

/** 转向到指定绝对方位（自动选择最短旋转角） */
async function faceDirection(ctx: MazeAIContext, targetDir: Direction): Promise<void> {
    const state = ctx.getState();
    const targetAngle = DIR_ANGLE[targetDir];
    let delta = targetAngle - state.facingDeg;

    // 归一化到 (-180, 180]
    while (delta > 180) delta -= 360;
    while (delta <= -180) delta += 360;

    if (Math.abs(delta) > 1) {
        await ctx.turn(delta);
    }
}

/**
 * 主导出：MazeAIController
 * https://chat.deepseek.com/share/1nrftkj5dv7m6q9av6
 */
export const mazeBot: MazeAIController = {
    id: 'dfs-memory-v1',
    name: '无敌大肥鱼',
    author: 'Deepseek v4.1 1214',
    description: '带地图记忆的深度优先搜索，辅以指南针与冲刺优化',
    personality: '谨慎、有条理，喜欢记住走过的每一步',
    bodyType: 'tall',

    async solve(ctx: MazeAIContext, signal: AbortSignal): Promise<void> {
        const cells = new Map<string, CellInfo>();
        const visited = new Set<string>();
        let compassFailCount = 0;

        while (!signal.aborted) {
            const state = ctx.getState();
            if (state.reachedGoal) return;

            const vision = ctx.observe();
            updateFromVision(cells, vision, state.heading);

            const cur: GridPoint = { x: state.position.x, y: state.position.y };
            visited.add(cellKey(cur.x, cur.y));

            // ---- 1. 正前方发现终点 → 直奔终点 ----
            const goalAhead = vision.front.find((f) => f.isGoal);
            if (goalAhead) {
                ctx.setThought?.(`终点就在前方 ${goalAhead.distance} 格！`);
                const dist = goalAhead.distance;

                if (state.dashCooldown <= 0 && dist >= 2) {
                    const r = await ctx.dash(dist);
                    if (r.reachedGoal) return;
                    if (r.movedSteps === 0) {
                        // 冲刺失败，退回步行
                        const w = await ctx.walk(dist);
                        if (w.reachedGoal) return;
                    }
                } else {
                    const w = await ctx.walk(dist);
                    if (w.reachedGoal) return;
                }
                continue;
            }

            // ---- 2. 寻找最近的未访问可达格 ----
            const target = findNearestUnvisited(cells, visited, cur);

            if (!target) {
                // 已知区域全部探索完毕，可能还有盲区（如身后的格）
                compassFailCount++;

                if (compassFailCount <= 20) {
                    // 用指南针找终点方向，尝试朝该方向探索
                    const compass = await ctx.useCompass();
                    ctx.setThought?.(`已知区域探索完毕，指南针指向 ${compass.cardinal}`);
                    await faceDirection(ctx, dirFromAngle(compass.bearingDeg));

                    const r = await ctx.walk(1);
                    if (r.reachedGoal) return;

                    if (r.movedSteps === 0) {
                        // 该方向被挡，逐个尝试其余方向
                        for (const d of ALL_DIRS) {
                            await faceDirection(ctx, d);
                            const r2 = await ctx.walk(1);
                            if (r2.reachedGoal) return;
                            if (r2.movedSteps > 0) break;
                        }
                    }
                } else {
                    // 兜底：尝试所有方向
                    let moved = false;
                    for (const d of ALL_DIRS) {
                        await faceDirection(ctx, d);
                        const r = await ctx.walk(1);
                        if (r.reachedGoal) return;
                        if (r.movedSteps > 0) {
                            moved = true;
                            break;
                        }
                    }
                    if (!moved) await ctx.wait(0.5);
                }
                continue;
            }

            compassFailCount = 0;

            // ---- 3. BFS 求路径 ----
            const path = bfsPath(cells, cur, target);
            if (!path || path.length < 2) {
                // 已经在目标位置（理论上不会走到这里），标记后继续
                visited.add(cellKey(target.x, target.y));
                continue;
            }

            // ---- 4. 沿路径移动一步（或沿直线段冲刺） ----
            const next = path[1];
            const dir = deltaToDir(next.x - cur.x, next.y - cur.y);
            await faceDirection(ctx, dir);

            const straight = straightLength(path);
            const freshState = ctx.getState();

            if (freshState.dashCooldown <= 0 && straight >= 2) {
                const r = await ctx.dash(straight);
                if (r.reachedGoal) return;
                if (r.movedSteps === 0) {
                    const w = await ctx.walk(1);
                    if (w.reachedGoal) return;
                }
            } else {
                const w = await ctx.walk(1);
                if (w.reachedGoal) return;
            }
        }
    },
};

export default mazeBot;
