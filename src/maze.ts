export type Direction = 'north' | 'south' | 'east' | 'west';

export const DIRECTION_DELTAS: Record<Direction, { dx: number; dy: number }> = {
    north: { dx: 0, dy: -1 },
    south: { dx: 0, dy: 1 },
    east: { dx: 1, dy: 0 },
    west: { dx: -1, dy: 0 },
};

export interface MazeWallSegment {
    isVertical: boolean;
    x: number;
    y: number;
}

export interface MazeOptimizationStep {
    /** Interior wall added to block a shorter route. */
    added: MazeWallSegment;
    /** Optional interior wall removed to reconnect a bridge cut (swap). */
    removed?: MazeWallSegment;
    /** Shortest path length before applying this step. */
    beforeSteps: number;
    /** Shortest path length after applying this step. */
    afterSteps: number;
}

export interface MazeData {
    width: number;
    height: number;
    /** Horizontal wall segment above cell (x, y); y ranges 0..height. Keys are `${x},${y}`. */
    horizontal: Set<string>;
    /** Vertical wall segment left of cell (x, y); x ranges 0..width. Keys are `${x},${y}`. */
    vertical: Set<string>;
    /** Shortest path length in steps from (0, 0) to (width - 1, height - 1). */
    solutionSteps: number;
    /** Ordered post-processing wall edits that lengthened the shortest path. */
    optimizationSteps?: MazeOptimizationStep[];
}

const key = (x: number, y: number) => `${x},${y}`;

/** Whether a move from cell (x, y) in `dir` is inside the maze and not blocked by a wall. */
export function canMove(maze: MazeData, x: number, y: number, dir: Direction): boolean {
    const { dx, dy } = DIRECTION_DELTAS[dir];
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= maze.width || ny >= maze.height) return false;

    switch (dir) {
        case 'north':
            return !maze.horizontal.has(key(x, y));
        case 'south':
            return !maze.horizontal.has(key(x, y + 1));
        case 'west':
            return !maze.vertical.has(key(x, y));
        case 'east':
            return !maze.vertical.has(key(x + 1, y));
    }
}

function shortestSteps(maze: MazeData): number {
    const dist = new Int32Array(maze.width * maze.height).fill(-1);
    const queue: Array<[number, number]> = [[0, 0]];
    dist[0] = 0;

    for (let head = 0; head < queue.length; head++) {
        const [x, y] = queue[head];
        if (x === maze.width - 1 && y === maze.height - 1) return dist[y * maze.width + x];
        for (const dir of Object.keys(DIRECTION_DELTAS) as Direction[]) {
            if (!canMove(maze, x, y, dir)) continue;
            const { dx, dy } = DIRECTION_DELTAS[dir];
            const nx = x + dx;
            const ny = y + dy;
            if (dist[ny * maze.width + nx] === -1) {
                dist[ny * maze.width + nx] = dist[y * maze.width + x] + 1;
                queue.push([nx, ny]);
            }
        }
    }
    return -1;
}

/**
 * Find the shortest cell path from (startX, startY) to (goalX, goalY) using BFS.
 * Returns an array of cells starting after the start cell and ending at the goal cell.
 */
export function findShortestPath(
    maze: MazeData,
    startX: number,
    startY: number,
    goalX = maze.width - 1,
    goalY = maze.height - 1,
): Array<{ x: number; y: number }> {
    if (startX === goalX && startY === goalY) return [];

    const total = maze.width * maze.height;
    const prev = new Int32Array(total).fill(-1);
    const startIdx = startY * maze.width + startX;
    const goalIdx = goalY * maze.width + goalX;
    prev[startIdx] = startIdx;

    const queue: number[] = [startIdx];
    const dirs = Object.keys(DIRECTION_DELTAS) as Direction[];

    for (let head = 0; head < queue.length; head++) {
        const idx = queue[head];
        if (idx === goalIdx) break;
        const x = idx % maze.width;
        const y = Math.floor(idx / maze.width);

        for (const dir of dirs) {
            if (!canMove(maze, x, y, dir)) continue;
            const { dx, dy } = DIRECTION_DELTAS[dir];
            const nx = x + dx;
            const ny = y + dy;
            const nIdx = ny * maze.width + nx;
            if (prev[nIdx] === -1) {
                prev[nIdx] = idx;
                queue.push(nIdx);
            }
        }
    }

    if (prev[goalIdx] === -1) return [];

    const path: Array<{ x: number; y: number }> = [];
    let cur = goalIdx;
    while (cur !== startIdx) {
        path.push({ x: cur % maze.width, y: Math.floor(cur / maze.width) });
        cur = prev[cur];
    }
    path.reverse();
    return path;
}

const DIR_N = 1;
const DIR_S = 2;
const DIR_E = 4;
const DIR_W = 8;

interface WallEdge {
    u: number;
    v: number;
    bitU: number;
    bitV: number;
    isVertical: boolean;
    wx: number;
    wy: number;
}

function edgeWallId(edge: WallEdge): string {
    return `${edge.isVertical ? 'v' : 'h'}:${edge.wx},${edge.wy}`;
}

function buildOpenMask(maze: MazeData): Uint8Array {
    const { width, height } = maze;
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = y * width + x;
            let bits = 0;
            if (y > 0 && !maze.horizontal.has(key(x, y))) bits |= DIR_N;
            if (y < height - 1 && !maze.horizontal.has(key(x, y + 1))) bits |= DIR_S;
            if (x < width - 1 && !maze.vertical.has(key(x + 1, y))) bits |= DIR_E;
            if (x > 0 && !maze.vertical.has(key(x, y))) bits |= DIR_W;
            mask[idx] = bits;
        }
    }
    return mask;
}

function bfsDistances(
    mask: Uint8Array,
    width: number,
    height: number,
    source: number,
    dist: Int32Array,
    queue: Int32Array,
    prev?: Int32Array,
): number {
    dist.fill(-1);
    if (prev) prev.fill(-1);
    dist[source] = 0;
    if (prev) prev[source] = source;
    queue[0] = source;
    let tail = 1;

    for (let head = 0; head < tail; head++) {
        const idx = queue[head];
        const bits = mask[idx];
        const nextDist = dist[idx] + 1;

        if (bits & DIR_N) {
            const nIdx = idx - width;
            if (dist[nIdx] === -1) {
                dist[nIdx] = nextDist;
                if (prev) prev[nIdx] = idx;
                queue[tail++] = nIdx;
            }
        }
        if (bits & DIR_S) {
            const nIdx = idx + width;
            if (dist[nIdx] === -1) {
                dist[nIdx] = nextDist;
                if (prev) prev[nIdx] = idx;
                queue[tail++] = nIdx;
            }
        }
        if (bits & DIR_E) {
            const nIdx = idx + 1;
            if (dist[nIdx] === -1) {
                dist[nIdx] = nextDist;
                if (prev) prev[nIdx] = idx;
                queue[tail++] = nIdx;
            }
        }
        if (bits & DIR_W) {
            const nIdx = idx - 1;
            if (dist[nIdx] === -1) {
                dist[nIdx] = nextDist;
                if (prev) prev[nIdx] = idx;
                queue[tail++] = nIdx;
            }
        }
    }

    // `height` is kept in signature for clarity with width-based indexing.
    void height;
    return tail;
}

function edgeBetween(width: number, u: number, v: number): WallEdge {
    const ux = u % width;
    const uy = (u - ux) / width;
    const vx = v % width;
    const vy = (v - vx) / width;
    if (vx === ux + 1) return { u, v, bitU: DIR_E, bitV: DIR_W, isVertical: true, wx: vx, wy: uy };
    if (vx === ux - 1) return { u, v, bitU: DIR_W, bitV: DIR_E, isVertical: true, wx: ux, wy: uy };
    if (vy === uy + 1) return { u, v, bitU: DIR_S, bitV: DIR_N, isVertical: false, wx: ux, wy: vy };
    return { u, v, bitU: DIR_N, bitV: DIR_S, isVertical: false, wx: ux, wy: uy };
}

function toggleMazeWall(maze: MazeData, edge: WallEdge, addWall: boolean): void {
    const set = edge.isVertical ? maze.vertical : maze.horizontal;
    const k = key(edge.wx, edge.wy);
    if (addWall) set.add(k);
    else set.delete(k);
}

/**
 * Post-process a connected maze by adding/removing up to `maxWallEdits` interior walls
 * to lengthen the shortest path from (0, 0) to (width - 1, height - 1) while keeping
 * every cell reachable.
 *
 * Each iteration evaluates edges along the current shortest path:
 * - Closing a non-bridge edge (cost 1) forces a detour around an existing loop.
 * - Swapping a bridge edge with another interior wall across the cut (cost 2)
 *   reroutes the unique crossing to a longer path.
 */
export function optimizeMazeLongestShortestPath(maze: MazeData, maxWallEdits = 10): number {
    if (maxWallEdits <= 0 || maze.width * maze.height <= 1) return 0;

    const { width, height } = maze;
    const total = width * height;
    const goal = total - 1;
    const mask = buildOpenMask(maze);

    const dist = new Int32Array(total);
    const prev = new Int32Array(total);
    const distGoal = new Int32Array(total);
    const queue = new Int32Array(total);

    const edited = new Set<string>();
    const steps: MazeOptimizationStep[] = [];
    let usedEdits = 0;

    while (usedEdits < maxWallEdits) {
        const remaining = maxWallEdits - usedEdits;
        bfsDistances(mask, width, height, 0, dist, queue, prev);
        const currentSteps = dist[goal];
        if (currentSteps === -1) break;

        // Reconstruct current shortest path edges.
        const pathEdges: WallEdge[] = [];
        for (let cur = goal; cur !== 0; cur = prev[cur]) {
            pathEdges.push(edgeBetween(width, prev[cur], cur));
        }

        let bestGain = 0;
        let bestCost = 0;
        let bestClose: WallEdge | null = null;
        let bestOpen: WallEdge | null = null;

        for (const edge of pathEdges) {
            const closeId = edgeWallId(edge);
            if (edited.has(closeId)) continue;

            // Temporarily close this passage.
            mask[edge.u] &= ~edge.bitU;
            mask[edge.v] &= ~edge.bitV;

            const visitedCount = bfsDistances(mask, width, height, 0, dist, queue);
            const newDist = dist[goal];

            if (newDist !== -1) {
                // Non-bridge relative to start/goal: only accept if the whole maze stays connected.
                if (visitedCount === total && newDist > currentSteps) {
                    const gain = newDist - currentSteps;
                    if (
                        gain * bestCost > bestGain * 1 ||
                        bestCost === 0 ||
                        (gain * bestCost === bestGain * 1 && gain > bestGain)
                    ) {
                        bestGain = gain;
                        bestCost = 1;
                        bestClose = edge;
                        bestOpen = null;
                    }
                }
            } else if (remaining >= 2) {
                // Bridge separating start component (dist >= 0) from goal component (dist === -1).
                bfsDistances(mask, width, height, goal, distGoal, queue);

                let swapSteps = currentSteps;
                let swapEdge: WallEdge | null = null;

                // Evaluate every interior wall crossing the cut in O(W * H).
                for (let y = 0; y < height; y++) {
                    const row = y * width;
                    for (let x = 0; x < width; x++) {
                        const idx = row + x;
                        const bits = mask[idx];
                        const inStart = dist[idx] !== -1;

                        // East interior wall.
                        if (x + 1 < width && (bits & DIR_E) === 0) {
                            const nIdx = idx + 1;
                            if (inStart !== (dist[nIdx] !== -1)) {
                                const isSameEdge = edge.isVertical && edge.wx === x + 1 && edge.wy === y;
                                if (!isSameEdge) {
                                    const openId = `v:${x + 1},${y}`;
                                    if (!edited.has(openId)) {
                                        const dStart = inStart ? dist[idx] : dist[nIdx];
                                        const dGoal = inStart ? distGoal[nIdx] : distGoal[idx];
                                        if (dGoal !== -1) {
                                            const candidateSteps = dStart + 1 + dGoal;
                                            if (candidateSteps > swapSteps) {
                                                swapSteps = candidateSteps;
                                                swapEdge = {
                                                    u: idx,
                                                    v: nIdx,
                                                    bitU: DIR_E,
                                                    bitV: DIR_W,
                                                    isVertical: true,
                                                    wx: x + 1,
                                                    wy: y,
                                                };
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        // South interior wall.
                        if (y + 1 < height && (bits & DIR_S) === 0) {
                            const nIdx = idx + width;
                            if (inStart !== (dist[nIdx] !== -1)) {
                                const isSameEdge = !edge.isVertical && edge.wx === x && edge.wy === y + 1;
                                if (!isSameEdge) {
                                    const openId = `h:${x},${y + 1}`;
                                    if (!edited.has(openId)) {
                                        const dStart = inStart ? dist[idx] : dist[nIdx];
                                        const dGoal = inStart ? distGoal[nIdx] : distGoal[idx];
                                        if (dGoal !== -1) {
                                            const candidateSteps = dStart + 1 + dGoal;
                                            if (candidateSteps > swapSteps) {
                                                swapSteps = candidateSteps;
                                                swapEdge = {
                                                    u: idx,
                                                    v: nIdx,
                                                    bitU: DIR_S,
                                                    bitV: DIR_N,
                                                    isVertical: false,
                                                    wx: x,
                                                    wy: y + 1,
                                                };
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if (swapEdge) {
                    const gain = swapSteps - currentSteps;
                    if (
                        bestCost === 0 ||
                        gain * bestCost > bestGain * 2 ||
                        (gain * bestCost === bestGain * 2 && gain > bestGain)
                    ) {
                        bestGain = gain;
                        bestCost = 2;
                        bestClose = edge;
                        bestOpen = swapEdge;
                    }
                }
            }

            // Restore passage before testing the next candidate.
            mask[edge.u] |= edge.bitU;
            mask[edge.v] |= edge.bitV;
        }

        if (!bestClose || bestGain <= 0) break;

        mask[bestClose.u] &= ~bestClose.bitU;
        mask[bestClose.v] &= ~bestClose.bitV;
        toggleMazeWall(maze, bestClose, true);
        edited.add(edgeWallId(bestClose));
        usedEdits += 1;

        const step: MazeOptimizationStep = {
            added: { isVertical: bestClose.isVertical, x: bestClose.wx, y: bestClose.wy },
            beforeSteps: currentSteps,
            afterSteps: currentSteps + bestGain,
        };

        if (bestOpen) {
            mask[bestOpen.u] |= bestOpen.bitU;
            mask[bestOpen.v] |= bestOpen.bitV;
            toggleMazeWall(maze, bestOpen, false);
            edited.add(edgeWallId(bestOpen));
            usedEdits += 1;
            step.removed = { isVertical: bestOpen.isVertical, x: bestOpen.wx, y: bestOpen.wy };
        }

        steps.push(step);
    }

    maze.optimizationSteps = steps;
    return usedEdits;
}

/**
 * Generate a maze with the recursive-backtracker algorithm, then optionally braid a small
 * fraction of dead-ends so the maze has loops and alternate routes instead of a single path.
 * Finally, apply a small post-processing pass (at most `maxWallEdits` interior wall edits)
 * to lengthen the shortest path while preserving full connectivity.
 */
export function generateMaze(
    width: number,
    height: number,
    random: () => number = Math.random,
    braidRatio = 0.25,
    maxWallEdits = 10,
): MazeData {
    const horizontal = new Set<string>();
    const vertical = new Set<string>();
    for (let x = 0; x < width; x++) {
        for (let y = 0; y <= height; y++) horizontal.add(key(x, y));
    }
    for (let x = 0; x <= width; x++) {
        for (let y = 0; y < height; y++) vertical.add(key(x, y));
    }

    const visited = new Uint8Array(width * height);
    const stack: Array<[number, number]> = [[0, 0]];
    visited[0] = 1;

    while (stack.length > 0) {
        const [x, y] = stack[stack.length - 1];
        const candidates = (Object.keys(DIRECTION_DELTAS) as Direction[]).filter((dir) => {
            const { dx, dy } = DIRECTION_DELTAS[dir];
            const nx = x + dx;
            const ny = y + dy;
            return nx >= 0 && ny >= 0 && nx < width && ny < height && !visited[ny * width + nx];
        });
        if (candidates.length === 0) {
            stack.pop();
            continue;
        }

        const dir = candidates[Math.floor(random() * candidates.length)];
        const { dx, dy } = DIRECTION_DELTAS[dir];
        if (dir === 'north') horizontal.delete(key(x, y));
        else if (dir === 'south') horizontal.delete(key(x, y + 1));
        else if (dir === 'west') vertical.delete(key(x, y));
        else vertical.delete(key(x + 1, y));

        const nx = x + dx;
        const ny = y + dy;
        visited[ny * width + nx] = 1;
        stack.push([nx, ny]);
    }

    const maze: MazeData = { width, height, horizontal, vertical, solutionSteps: 0 };

    // Open a portion of dead-ends to create loops and multiple routes.
    if (braidRatio > 0) {
        const dirs = Object.keys(DIRECTION_DELTAS) as Direction[];
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const openCount = dirs.filter((dir) => canMove(maze, x, y, dir)).length;
                if (openCount !== 1 || random() >= braidRatio) continue;

                const closedInterior = dirs.filter((dir) => {
                    if (canMove(maze, x, y, dir)) return false;
                    const { dx, dy } = DIRECTION_DELTAS[dir];
                    const nx = x + dx;
                    const ny = y + dy;
                    return nx >= 0 && ny >= 0 && nx < width && ny < height;
                });
                if (closedInterior.length === 0) continue;

                const pick = closedInterior[Math.floor(random() * closedInterior.length)];
                if (pick === 'north') horizontal.delete(key(x, y));
                else if (pick === 'south') horizontal.delete(key(x, y + 1));
                else if (pick === 'west') vertical.delete(key(x, y));
                else vertical.delete(key(x + 1, y));
            }
        }
    }

    optimizeMazeLongestShortestPath(maze, maxWallEdits);
    maze.solutionSteps = shortestSteps(maze);
    return maze;
}
