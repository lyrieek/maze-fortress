import type {
    CardinalDirection,
    CompassReading,
    GridPoint,
    MazeAIContext,
    MazeAIController,
    VisionSnapshot,
} from '../ai-api';

// 方向编码：0 = 北(-Y), 1 = 东(+X), 2 = 南(+Y), 3 = 西(-X)
const DIR_NORTH = 0;
const DIR_EAST = 1;
const DIR_SOUTH = 2;
const DIR_WEST = 3;

const DX = [0, 1, 0, -1] as const;
const DY = [-1, 0, 1, 0] as const;
const DIR_DEG = [0, 90, 180, 270] as const;

const EDGE_UNKNOWN = 0;
const EDGE_OPEN = 1;
const EDGE_WALL = 2;

const TURN_90_COST = 0.35;
const TURN_180_COST = 0.7;
const UNKNOWN_EDGE_COST = 1.15;

interface CompassSample {
    x: number;
    y: number;
    bearingDeg: number;
}

interface PlausibleCandidate {
    idx: number;
    x: number;
    y: number;
    sumSqErr: number;
}

function cardinalToDir(cardinal: CardinalDirection): number {
    switch (cardinal) {
        case 'north':
            return DIR_NORTH;
        case 'east':
            return DIR_EAST;
        case 'south':
            return DIR_SOUTH;
        case 'west':
            return DIR_WEST;
    }
}

function normalizeAngleDelta(fromDeg: number, toDeg: number): number {
    let delta = ((((toDeg - fromDeg) % 360) + 540) % 360) - 180;
    if (delta === -180) {
        delta = 180;
    }
    return delta;
}

function computeBearingDeg(fromX: number, fromY: number, toX: number, toY: number): number {
    const dx = toX - fromX;
    const dy = toY - fromY;
    const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
    return (deg + 360) % 360;
}

function angularDiffDeg(a: number, b: number): number {
    return Math.abs(((((a - b) % 360) + 540) % 360) - 180);
}

/**
 * 轻量二叉最小堆（无额外对象分配，用于高频 A* / Dijkstra 重规划）
 */
class MinHeap {
    private keys: number[] = [];
    private values: number[] = [];

    clear(): void {
        this.keys.length = 0;
        this.values.length = 0;
    }

    get size(): number {
        return this.keys.length;
    }

    push(key: number, value: number): void {
        let idx = this.keys.length;
        this.keys.push(key);
        this.values.push(value);

        while (idx > 0) {
            const parent = (idx - 1) >> 1;
            const pKey = this.keys[parent]!;
            if (pKey <= key) break;
            this.keys[idx] = pKey;
            this.values[idx] = this.values[parent]!;
            idx = parent;
        }
        this.keys[idx] = key;
        this.values[idx] = value;
    }

    pop(): number {
        const top = this.values[0]!;
        const lastKey = this.keys.pop()!;
        const lastVal = this.values.pop()!;
        const len = this.keys.length;

        if (len > 0) {
            let idx = 0;
            while (true) {
                const left = (idx << 1) + 1;
                const right = left + 1;
                let smallest = idx;

                if (left < len && this.keys[left]! < (smallest === idx ? lastKey : this.keys[smallest]!)) {
                    smallest = left;
                }
                if (right < len && this.keys[right]! < (smallest === idx ? lastKey : this.keys[smallest]!)) {
                    smallest = right;
                }
                if (smallest === idx) break;

                this.keys[idx] = this.keys[smallest]!;
                this.values[idx] = this.values[smallest]!;
                idx = smallest;
            }
            this.keys[idx] = lastKey;
            this.values[idx] = lastVal;
        }
        return top;
    }
}

/**
 * 判断规划路径未来若干步内是否即将出现更长的直线（用于决定是否保留冲刺给长直道）
 */
function hasLongerStraightSoon(pathDirs: number[], startIndex: number): boolean {
    const limit = Math.min(pathDirs.length, startIndex + 6);
    let run = 0;
    let prev = -1;
    for (let i = startIndex; i < limit; i++) {
        const d = pathDirs[i]!;
        if (d === prev) {
            run++;
        } else {
            prev = d;
            run = 1;
        }
        if (run >= 3) return true;
    }
    return false;
}

/**
 * https://share.gemini.google/r0vGRhw9IHkO
 */
export const geminiTriangulator: MazeAIController = {
    id: 'gemini-triangulator-v1',
    name: '哈基米之王',
    author: 'Gemini 4 Neon',
    description: '结合 6 格长视野建图、死胡同拓扑剪枝、指南针射线三角定位与带转向代价的乐观 A* 高速寻路。',
    personality: '冷静缜密的测绘学者，擅长一眼看穿死胡同，用两次指南针锁定终点坐标后沿最优直线全速冲刺。',
    bodyType: 'tall',

    async solve(ctx: MazeAIContext, signal: AbortSignal): Promise<void> {
        const { width, height } = ctx.getMazeSize();
        const totalCells = width * height;
        const totalStates = totalCells * 4;

        // 地图拓扑与状态表
        const edges = new Uint8Array(totalCells * 4);
        const seenGoalFalse = new Uint8Array(totalCells);
        const visited = new Uint8Array(totalCells);
        const deadEnd = new Uint8Array(totalCells);
        const unreachable = new Uint8Array(totalCells);
        const isPlausible = new Uint8Array(totalCells);

        // 预标记迷宫外边界为墙
        for (let x = 0; x < width; x++) {
            // oxlint-disable-next-line oxc/erasing-op
            edges[(0 * width + x) * 4 + DIR_NORTH] = EDGE_WALL;
            edges[((height - 1) * width + x) * 4 + DIR_SOUTH] = EDGE_WALL;
        }
        for (let y = 0; y < height; y++) {
            edges[(y * width + 0) * 4 + DIR_WEST] = EDGE_WALL;
            edges[(y * width + (width - 1)) * 4 + DIR_EAST] = EDGE_WALL;
        }

        // 复用的寻路缓冲区（避免循环内 GC）
        const gScore = new Float32Array(totalStates);
        const stateEpoch = new Int32Array(totalStates);
        const closedEpoch = new Int32Array(totalStates);
        const parentState = new Int32Array(totalStates);
        const heap = new MinHeap();
        let currentEpoch = 0;

        // 终点定位状态
        let knownGoal = ((): GridPoint | null => null)();
        const compassSamples: CompassSample[] = [];
        let plausibleGoals: PlausibleCandidate[] = [];
        let lastPos: GridPoint | null = null;

        const toIdx = (x: number, y: number): number => y * width + x;

        const inBounds = (x: number, y: number): boolean => x >= 0 && x < width && y >= 0 && y < height;

        const setEdge = (x: number, y: number, dir: number, state: number): void => {
            if (!inBounds(x, y)) return;
            const idx = toIdx(x, y);
            const cur = edges[idx * 4 + dir]!;
            if (cur === state) return;
            edges[idx * 4 + dir] = state;

            const nx = x + DX[dir]!;
            const ny = y + DY[dir]!;
            if (inBounds(nx, ny)) {
                const opp = (dir + 2) & 3;
                edges[toIdx(nx, ny) * 4 + opp] = state;
            }
        };

        /**
         * 级联死胡同拓扑剪枝：
         * 仅在格子已确认非终点、非当前机器人所在格、且 4 条边均已知，
         * 并且活跃连通邻居 <= 1 时标记为死胡同，向后级联折叠整条死路。
         */
        const pruneDeadEnds = (seeds: number[], robotIdx: number): void => {
            const queue = seeds.slice();
            let head = 0;
            const goalIdx = knownGoal ? toIdx(knownGoal.x, knownGoal.y) : -1;

            while (head < queue.length) {
                const u = queue[head++]!;
                if (u === robotIdx || u === goalIdx) continue;
                if (deadEnd[u] === 1 || seenGoalFalse[u] === 0) continue;

                const ux = u % width;
                const uy = (u - ux) / width;
                const base = u * 4;

                let hasUnknown = false;
                let activeOpenCount = 0;
                let soleNeighbor = -1;

                for (let d = 0; d < 4; d++) {
                    const e = edges[base + d]!;
                    if (e === EDGE_UNKNOWN) {
                        hasUnknown = true;
                        break;
                    }
                    if (e === EDGE_OPEN) {
                        const nx = ux + DX[d]!;
                        const ny = uy + DY[d]!;
                        if (inBounds(nx, ny)) {
                            const v = toIdx(nx, ny);
                            if (deadEnd[v] === 0) {
                                activeOpenCount++;
                                soleNeighbor = v;
                            }
                        }
                    }
                }

                if (!hasUnknown && activeOpenCount <= 1) {
                    deadEnd[u] = 1;
                    if (activeOpenCount === 1 && soleNeighbor >= 0) {
                        queue.push(soleNeighbor);
                    }
                }
            }
        };

        /**
         * 将瞬时视野写入内部地图，并触发死胡同剪枝
         */
        const integrateVision = (vision: VisionSnapshot): number => {
            const cx = vision.current.x;
            const cy = vision.current.y;
            const cIdx = toIdx(cx, cy);
            const hDir = cardinalToDir(vision.heading);
            const lDir = (hDir + 3) & 3;
            const rDir = (hDir + 1) & 3;
            const bDir = (hDir + 2) & 3;

            const pruneSeeds: number[] = [];

            // 若刚移动过，将途经格子纳入剪枝检查（折叠身后入口死路）
            if (lastPos && (lastPos.x !== cx || lastPos.y !== cy)) {
                const stepX = Math.sign(cx - lastPos.x);
                const stepY = Math.sign(cy - lastPos.y);
                let px = lastPos.x;
                let py = lastPos.y;
                while (px !== cx || py !== cy) {
                    const pIdx = toIdx(px, py);
                    visited[pIdx] = 1;
                    seenGoalFalse[pIdx] = 1;
                    pruneSeeds.push(pIdx);
                    px += stepX;
                    py += stepY;
                }
            }
            lastPos = { x: cx, y: cy };

            visited[cIdx] = 1;
            if (vision.current.isGoal) {
                knownGoal = { x: cx, y: cy };
                return 0;
            }
            seenGoalFalse[cIdx] = 1;

            // 当前格的前、左、右墙体信息
            setEdge(cx, cy, hDir, vision.front.length > 0 ? EDGE_OPEN : EDGE_WALL);

            if (vision.left !== null) {
                setEdge(cx, cy, lDir, EDGE_OPEN);
                const lIdx = toIdx(vision.left.x, vision.left.y);
                if (vision.left.isGoal) {
                    knownGoal = { x: vision.left.x, y: vision.left.y };
                } else {
                    seenGoalFalse[lIdx] = 1;
                    pruneSeeds.push(lIdx);
                }
            } else {
                setEdge(cx, cy, lDir, EDGE_WALL);
            }

            if (vision.right !== null) {
                setEdge(cx, cy, rDir, EDGE_OPEN);
                const rIdx = toIdx(vision.right.x, vision.right.y);
                if (vision.right.isGoal) {
                    knownGoal = { x: vision.right.x, y: vision.right.y };
                } else {
                    seenGoalFalse[rIdx] = 1;
                    pruneSeeds.push(rIdx);
                }
            } else {
                setEdge(cx, cy, rDir, EDGE_WALL);
            }

            // 正前方连续可见格（tall 体态最多 6 格）：每格 4 面墙体均可完整还原
            let goalInFrontDist = 0;
            for (const cell of vision.front) {
                const fIdx = toIdx(cell.x, cell.y);
                if (cell.isGoal) {
                    knownGoal = { x: cell.x, y: cell.y };
                    goalInFrontDist = cell.distance;
                } else {
                    seenGoalFalse[fIdx] = 1;
                }

                setEdge(cell.x, cell.y, bDir, EDGE_OPEN);
                setEdge(cell.x, cell.y, hDir, cell.openForward ? EDGE_OPEN : EDGE_WALL);
                setEdge(cell.x, cell.y, lDir, cell.openLeft ? EDGE_OPEN : EDGE_WALL);
                setEdge(cell.x, cell.y, rDir, cell.openRight ? EDGE_OPEN : EDGE_WALL);
                pruneSeeds.push(fIdx);
            }

            pruneDeadEnds(pruneSeeds, cIdx);
            return goalInFrontDist;
        };

        /**
         * 根据已采集的指南针射线更新所有候选终点（支持精确浮点与角度取整的自适应容差）
         */
        const updatePlausibleGoals = (): void => {
            isPlausible.fill(0);
            plausibleGoals = [];

            if (knownGoal !== null || compassSamples.length === 0) {
                return;
            }

            const maxErrArr = new Float32Array(totalCells);
            const sumSqArr = new Float32Array(totalCells);
            let minMaxErr = Infinity;

            for (let idx = 0; idx < totalCells; idx++) {
                if (seenGoalFalse[idx] === 1 || unreachable[idx] === 1) {
                    maxErrArr[idx] = Infinity;
                    continue;
                }

                const gx = idx % width;
                const gy = (idx - gx) / width;
                let maxErr = 0;
                let sumSq = 0;

                for (const sample of compassSamples) {
                    const expected = computeBearingDeg(sample.x, sample.y, gx, gy);
                    const err = angularDiffDeg(expected, sample.bearingDeg);
                    if (err > maxErr) maxErr = err;
                    sumSq += err * err;
                }

                maxErrArr[idx] = maxErr;
                sumSqArr[idx] = sumSq;
                if (maxErr < minMaxErr) {
                    minMaxErr = maxErr;
                }
            }

            if (!Number.isFinite(minMaxErr)) {
                return;
            }

            let tol: number;
            if (minMaxErr < 0.05) {
                tol = 0.25;
            } else if (minMaxErr < 0.6) {
                tol = Math.max(0.85, minMaxErr + 0.35);
            } else {
                tol = minMaxErr + 3.0;
            }

            for (let idx = 0; idx < totalCells; idx++) {
                if (maxErrArr[idx]! <= tol) {
                    const gx = idx % width;
                    const gy = (idx - gx) / width;
                    isPlausible[idx] = 1;
                    plausibleGoals.push({
                        idx,
                        x: gx,
                        y: gy,
                        sumSqErr: sumSqArr[idx]!,
                    });
                }
            }
        };

        /**
         * 统计当前格尚未探索且非死胡同的出口数（用于判断是否处在真正的决策岔路口）
         */
        const countUnvisitedActiveExits = (cx: number, cy: number): number => {
            const base = toIdx(cx, cy) * 4;
            let count = 0;
            for (let d = 0; d < 4; d++) {
                const e = edges[base + d]!;
                if (e === EDGE_UNKNOWN) {
                    count++;
                } else if (e === EDGE_OPEN) {
                    const nx = cx + DX[d]!;
                    const ny = cy + DY[d]!;
                    if (inBounds(nx, ny)) {
                        const nIdx = toIdx(nx, ny);
                        if (deadEnd[nIdx] === 0 && visited[nIdx] === 0) {
                            count++;
                        }
                    }
                }
            }
            return count;
        };

        const perpDistanceToSample = (x: number, y: number, sample: CompassSample): number => {
            const rad = (sample.bearingDeg * Math.PI) / 180;
            const ux = Math.sin(rad);
            const uy = -Math.cos(rad);
            const vx = x - sample.x;
            const vy = y - sample.y;
            return Math.abs(vx * uy - vy * ux);
        };

        /**
         * 决定是否调用指南针：
         * - 第 1 次：遇到首个真实岔路口时测量大致方向
         * - 第 2 次：偏离第 1 条射线足够垂直基线后测量，双射线交汇精准三角定位终点
         * - 第 3 次：仅在大型迷宫且前两次仍有 > 3 个候选格时补充定位
         */
        const shouldUseCompass = (cx: number, cy: number, unvisitedExits: number): boolean => {
            if (knownGoal !== null) return false;

            const sampleCount = compassSamples.length;
            if (sampleCount === 0) {
                return unvisitedExits >= 2;
            }

            if (plausibleGoals.length <= 2) {
                return false;
            }

            const minPerp = Math.max(3, Math.min(width, height) * 0.14);

            if (sampleCount === 1) {
                const perp = perpDistanceToSample(cx, cy, compassSamples[0]!);
                return (perp >= minPerp && unvisitedExits >= 2) || perp >= minPerp * 1.5;
            }

            if (sampleCount === 2 && plausibleGoals.length > 3 && Math.max(width, height) >= 20) {
                if (unvisitedExits < 2) return false;
                const s0 = compassSamples[0]!;
                const s1 = compassSamples[1]!;
                const dist0 = Math.abs(cx - s0.x) + Math.abs(cy - s0.y);
                const dist1 = Math.abs(cx - s1.x) + Math.abs(cy - s1.y);
                const perp1 = perpDistanceToSample(cx, cy, s1);
                return dist0 >= 5 && dist1 >= 5 && perp1 >= minPerp;
            }

            return false;
        };

        /**
         * 从当前候选终点集合中选出最具引导性的目标格
         */
        const pickCompassTarget = (cx: number, cy: number): GridPoint | null => {
            if (plausibleGoals.length === 0) return null;

            // 已有 2 次及以上采样：选择角度误差最小的三角交点
            if (compassSamples.length >= 2 || plausibleGoals.length === 1) {
                let best = plausibleGoals[0]!;
                let bestDist = Math.abs(best.x - cx) + Math.abs(best.y - cy);

                for (let i = 1; i < plausibleGoals.length; i++) {
                    const cand = plausibleGoals[i]!;
                    const dist = Math.abs(cand.x - cx) + Math.abs(cand.y - cy);
                    if (
                        cand.sumSqErr < best.sumSqErr - 1e-6 ||
                        (Math.abs(cand.sumSqErr - best.sumSqErr) <= 1e-6 && dist < bestDist)
                    ) {
                        best = cand;
                        bestDist = dist;
                    }
                }
                return { x: best.x, y: best.y };
            }

            // 仅 1 次采样：沿射线方向取加权质心附近格（轻微偏向射线中远段）
            const origin = compassSamples[0]!;
            const maxSpan = Math.max(1, width + height);
            let sumW = 0;
            let sumX = 0;
            let sumY = 0;

            for (const cand of plausibleGoals) {
                const distFromOrigin = Math.abs(cand.x - origin.x) + Math.abs(cand.y - origin.y);
                const weight = (0.5 + distFromOrigin / maxSpan) / (0.05 + cand.sumSqErr);
                sumW += weight;
                sumX += cand.x * weight;
                sumY += cand.y * weight;
            }

            const targetX = sumX / sumW;
            const targetY = sumY / sumW;

            let best = plausibleGoals[0]!;
            let bestDistSq = Infinity;
            for (const cand of plausibleGoals) {
                const dx = cand.x - targetX;
                const dy = cand.y - targetY;
                const d2 = dx * dx + dy * dy;
                if (d2 < bestDistSq) {
                    bestDistSq = d2;
                    best = cand;
                }
            }
            return { x: best.x, y: best.y };
        };

        /**
         * 带转向代价的乐观 A*（自由空间假设）：
         * 已知 OPEN 边代价 1.0，未知边代价 1.15，已知 WALL 与死胡同不可通行。
         */
        const planOptimisticAStar = (
            startX: number,
            startY: number,
            startDir: number,
            targetX: number,
            targetY: number,
        ): number[] | null => {
            const startIdx = toIdx(startX, startY);
            const targetIdx = toIdx(targetX, targetY);
            if (startIdx === targetIdx) return [];

            currentEpoch++;
            heap.clear();

            const startState = (startIdx << 2) | startDir;
            stateEpoch[startState] = currentEpoch;
            gScore[startState] = 0;
            parentState[startState] = -1;
            heap.push(Math.abs(targetX - startX) + Math.abs(targetY - startY), startState);

            let goalState = -1;

            while (heap.size > 0) {
                const curState = heap.pop();
                if (closedEpoch[curState] === currentEpoch) continue;
                closedEpoch[curState] = currentEpoch;

                const curIdx = curState >> 2;
                if (curIdx === targetIdx) {
                    goalState = curState;
                    break;
                }

                const curDir = curState & 3;
                const cx = curIdx % width;
                const cy = (curIdx - cx) / width;
                const baseEdge = curIdx * 4;
                const curG = gScore[curState]!;

                for (let nextDir = 0; nextDir < 4; nextDir++) {
                    const edge = edges[baseEdge + nextDir]!;
                    if (edge === EDGE_WALL) continue;

                    const nx = cx + DX[nextDir]!;
                    const ny = cy + DY[nextDir]!;
                    if (!inBounds(nx, ny)) continue;

                    const nIdx = toIdx(nx, ny);
                    if (deadEnd[nIdx] === 1 && nIdx !== targetIdx) continue;

                    const turnDiff = (nextDir - curDir) & 3;
                    const turnCost = turnDiff === 0 ? 0 : turnDiff === 2 ? TURN_180_COST : TURN_90_COST;
                    const stepCost = edge === EDGE_OPEN ? 1.0 : UNKNOWN_EDGE_COST;
                    const nextG = curG + turnCost + stepCost;

                    const nextState = (nIdx << 2) | nextDir;
                    if (stateEpoch[nextState] !== currentEpoch || nextG < gScore[nextState]!) {
                        stateEpoch[nextState] = currentEpoch;
                        gScore[nextState] = nextG;
                        parentState[nextState] = curState;
                        const h = Math.abs(targetX - nx) + Math.abs(targetY - ny);
                        heap.push(nextG + h, nextState);
                    }
                }
            }

            if (goalState === -1) return null;

            const dirs: number[] = [];
            let trace = goalState;
            while (trace !== startState) {
                dirs.push(trace & 3);
                trace = parentState[trace]!;
            }
            dirs.reverse();
            return dirs;
        };

        /**
         * 兜底前沿探索（100% 完备性保证）：
         * 仅沿已知 OPEN 边运行 Dijkstra，寻找最近（或最贴近指南针方向）的未探索前沿格。
         */
        const planFrontierFallback = (startX: number, startY: number, startDir: number): number[] | null => {
            const startIdx = toIdx(startX, startY);
            const startBase = startIdx * 4;

            // 若当前格本身存在未探测方向（如开局背对未知通路），优先转向查看
            for (const offset of [0, 1, 3, 2]) {
                const d = (startDir + offset) & 3;
                if (edges[startBase + d] === EDGE_UNKNOWN) {
                    return [d];
                }
            }

            currentEpoch++;
            heap.clear();

            const startState = (startIdx << 2) | startDir;
            stateEpoch[startState] = currentEpoch;
            gScore[startState] = 0;
            parentState[startState] = -1;
            heap.push(0, startState);

            let bestState = -1;
            let bestScore = Infinity;

            const guidePoint = pickCompassTarget(startX, startY);

            while (heap.size > 0) {
                const curState = heap.pop();
                if (closedEpoch[curState] === currentEpoch) continue;
                closedEpoch[curState] = currentEpoch;

                const curG = gScore[curState]!;
                if (curG >= bestScore) break;

                const curIdx = curState >> 2;
                const curDir = curState & 3;
                const cx = curIdx % width;
                const cy = (curIdx - cx) / width;
                const baseEdge = curIdx * 4;

                // 检查是否为有效前沿（未检查是否终点，或拥有未知方向）
                if (curIdx !== startIdx) {
                    let hasUnknown = false;
                    for (let d = 0; d < 4; d++) {
                        if (edges[baseEdge + d] === EDGE_UNKNOWN) {
                            hasUnknown = true;
                            break;
                        }
                    }

                    if (seenGoalFalse[curIdx] === 0 || (hasUnknown && deadEnd[curIdx] === 0)) {
                        const bias = guidePoint
                            ? 0.65 * (Math.abs(guidePoint.x - cx) + Math.abs(guidePoint.y - cy))
                            : 0;
                        const score = curG + bias;
                        if (score < bestScore) {
                            bestScore = score;
                            bestState = curState;
                        }
                        if (!guidePoint) {
                            break;
                        }
                    }
                }

                for (let nextDir = 0; nextDir < 4; nextDir++) {
                    if (edges[baseEdge + nextDir] !== EDGE_OPEN) continue;

                    const nx = cx + DX[nextDir]!;
                    const ny = cy + DY[nextDir]!;
                    if (!inBounds(nx, ny)) continue;

                    const nIdx = toIdx(nx, ny);
                    if (deadEnd[nIdx] === 1 && seenGoalFalse[nIdx] === 1) continue;

                    const turnDiff = (nextDir - curDir) & 3;
                    const turnCost = turnDiff === 0 ? 0 : turnDiff === 2 ? TURN_180_COST : TURN_90_COST;
                    const nextG = curG + turnCost + 1.0;

                    const nextState = (nIdx << 2) | nextDir;
                    if (stateEpoch[nextState] !== currentEpoch || nextG < gScore[nextState]!) {
                        stateEpoch[nextState] = currentEpoch;
                        gScore[nextState] = nextG;
                        parentState[nextState] = curState;
                        heap.push(nextG, nextState);
                    }
                }
            }

            if (bestState === -1) return null;

            const dirs: number[] = [];
            let trace = bestState;
            while (trace !== startState) {
                dirs.push(trace & 3);
                trace = parentState[trace]!;
            }
            dirs.reverse();
            return dirs;
        };

        ctx.setThought?.('初始化测绘网格，准备探索');

        // 主寻路循环
        while (!signal.aborted && !ctx.getState().reachedGoal) {
            const vision = ctx.observe();
            const state = ctx.getState();
            if (state.reachedGoal || vision.current.isGoal) {
                break;
            }

            const cx = vision.current.x;
            const cy = vision.current.y;
            const headingDir = cardinalToDir(vision.heading);

            // 1. 更新地图与拓扑死胡同剪枝
            const goalInFrontDist = integrateVision(vision);
            if (signal.aborted || ctx.getState().reachedGoal) {
                break;
            }

            // 2. 刷新指南针候选集
            if (compassSamples.length > 0 && knownGoal === null) {
                updatePlausibleGoals();
            }

            // 3. 若正前方视野内已直视终点，立刻冲刺/直奔终点
            if (goalInFrontDist > 0) {
                if (state.dashCooldown <= 0) {
                    const dist = Math.min(5, goalInFrontDist);
                    ctx.setThought?.(`锁定终点就在前方 ${goalInFrontDist} 格，全速冲刺！`);
                    const dashRes = await ctx.dash(dist);
                    if (dashRes.reachedGoal || signal.aborted) break;
                    if (!dashRes.dashed) {
                        await ctx.walk(goalInFrontDist);
                    }
                } else {
                    ctx.setThought?.(`终点就在前方 ${goalInFrontDist} 格，直线前进！`);
                    await ctx.walk(goalInFrontDist);
                }
                continue;
            }

            // 4. 在合适的岔路口/基线位置使用指南针进行方位测量与三角定位
            const unvisitedExits = countUnvisitedActiveExits(cx, cy);
            if (shouldUseCompass(cx, cy, unvisitedExits)) {
                ctx.setThought?.(
                    compassSamples.length === 0
                        ? '首次岔路，使用指南针测定终点方位'
                        : '已获得足够测绘基线，二次指南针三角定位终点',
                );
                const reading: CompassReading = await ctx.useCompass();
                if (signal.aborted || ctx.getState().reachedGoal) break;

                compassSamples.push({
                    x: cx,
                    y: cy,
                    bearingDeg: reading.bearingDeg,
                });
                updatePlausibleGoals();

                if (plausibleGoals.length === 1) {
                    const locked = plausibleGoals[0]!;
                    ctx.setThought?.(`三角定位锁定终点 (${locked.x}, ${locked.y})！`);
                } else {
                    ctx.setThought?.(
                        `方位 ${Math.round(reading.bearingDeg)}°，候选区域收敛至 ${plausibleGoals.length} 格`,
                    );
                }
                continue;
            }

            // 5. 规划最优路径（优先乐观 A* 指向目标，无法到达时降级到完备前沿探索）
            let pathDirs: number[] | null = null;
            const target: GridPoint | null = knownGoal ?? pickCompassTarget(cx, cy);

            if (target !== null) {
                pathDirs = planOptimisticAStar(cx, cy, headingDir, target.x, target.y);
                if (pathDirs === null && knownGoal === null) {
                    // 目标不可达（极端隔离地形），标记后重选
                    unreachable[toIdx(target.x, target.y)] = 1;
                    updatePlausibleGoals();
                }
            }

            if (pathDirs === null || pathDirs.length === 0) {
                pathDirs = planFrontierFallback(cx, cy, headingDir);
            }

            if (pathDirs === null || pathDirs.length === 0) {
                // 极端保护：任意选择一个已知连通方向避免卡死
                const base = toIdx(cx, cy) * 4;
                let fallbackDir = -1;
                for (let d = 0; d < 4; d++) {
                    if (edges[base + d] !== EDGE_WALL) {
                        fallbackDir = d;
                        break;
                    }
                }
                if (fallbackDir === -1) break;
                pathDirs = [fallbackDir];
            }

            const nextDir = pathDirs[0]!;

            // 6. 朝向不一致时先转向，下一帧立即免费 observe() 探测 6 格新视野再决定是否移动
            if (nextDir !== headingDir) {
                const deltaDeg = normalizeAngleDelta(state.facingDeg, DIR_DEG[nextDir]!);
                await ctx.turn(deltaDeg);
                continue;
            }

            // 7. 已对准移动方向：计算安全直行段长度并决定冲刺或步行
            let straightOpenLen = 0;
            let stopForPlausibleSide = 0;
            let stopForUnseenSide = 0;
            let simX = cx;
            let simY = cy;
            const leftDir = (headingDir + 3) & 3;
            const rightDir = (headingDir + 1) & 3;

            for (let i = 0; i < pathDirs.length; i++) {
                if (pathDirs[i] !== headingDir) break;
                const curCellIdx = toIdx(simX, simY);
                if (edges[curCellIdx * 4 + headingDir] !== EDGE_OPEN) break;

                simX += DX[headingDir]!;
                simY += DY[headingDir]!;
                straightOpenLen++;

                if (knownGoal && simX === knownGoal.x && simY === knownGoal.y) {
                    break;
                }

                // 检查途经格左右是否存在未观察的旁路（便于顺路免费检查终点）
                if (i + 1 < pathDirs.length && pathDirs[i + 1] === headingDir) {
                    const nextCellIdx = toIdx(simX, simY);
                    for (const sideDir of [leftDir, rightDir]) {
                        if (edges[nextCellIdx * 4 + sideDir] === EDGE_OPEN) {
                            const sx = simX + DX[sideDir]!;
                            const sy = simY + DY[sideDir]!;
                            if (inBounds(sx, sy)) {
                                const sIdx = toIdx(sx, sy);
                                if (seenGoalFalse[sIdx] === 0) {
                                    if (stopForUnseenSide === 0) {
                                        stopForUnseenSide = straightOpenLen;
                                    }
                                    if (
                                        stopForPlausibleSide === 0 &&
                                        (compassSamples.length === 0 || isPlausible[sIdx] === 1)
                                    ) {
                                        stopForPlausibleSide = straightOpenLen;
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if (straightOpenLen === 0) {
                // 理论上前方已确认不通，下一轮重新观测与规划
                await ctx.walk(1);
                continue;
            }

            // 决策：冲刺 vs 步行
            let movedByDash = false;
            if (state.dashCooldown <= 0) {
                const dashLimit =
                    stopForPlausibleSide > 0 ? Math.min(straightOpenLen, stopForPlausibleSide) : straightOpenLen;
                const dashSteps = Math.min(5, dashLimit);

                const shouldDash = dashSteps >= 3 || (dashSteps === 2 && !hasLongerStraightSoon(pathDirs, 2));

                if (shouldDash) {
                    ctx.setThought?.(`直道冲刺 ${dashSteps} 格`);
                    const dashRes = await ctx.dash(dashSteps);
                    if (dashRes.reachedGoal || signal.aborted) break;
                    movedByDash = dashRes.dashed;
                }
            }

            if (!movedByDash) {
                let walkSteps = straightOpenLen;
                if (state.dashCooldown <= 1.5 && straightOpenLen >= 3) {
                    // 冲刺即将冷却完成：先走 1 格，下一拍立刻衔接高速冲刺
                    walkSteps = 1;
                } else if (stopForUnseenSide > 0) {
                    // 停在未观察的侧方岔口处，免费 observe() 扫视左右与更远前方
                    walkSteps = stopForUnseenSide;
                }

                const walkRes = await ctx.walk(walkSteps);
                if (walkRes.reachedGoal || signal.aborted) break;
            }
        }
    },
};
