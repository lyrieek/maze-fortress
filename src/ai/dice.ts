import { DIRECTION_DELTAS, canMove, type MazeData } from '../maze';
import type { CardinalDirection, DiceResult } from './ai-api';

export const DICE_COST_SECONDS = 2.0;
export const BASE_DICE_LUCK = 49.9;
export const MAX_DICE_LUCK = 70.0;
const MIN_DICE_LUCK_GAIN = 2.0;
const MAX_DICE_LUCK_GAIN = 3.0;

const CARDINALS: readonly CardinalDirection[] = ['north', 'east', 'south', 'west'];
const HEADING_DEG: Record<CardinalDirection, number> = {
    north: 0,
    east: 90,
    south: 180,
    west: 270,
};

function normalizeDeg(deg: number): number {
    return ((deg % 360) + 360) % 360;
}

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
    let delta = normalizeDeg(toDeg - fromDeg);
    if (delta > 180) delta -= 360;
    return delta;
}

function degToHeading(deg: number): CardinalDirection {
    return CARDINALS[Math.round(normalizeDeg(deg) / 90) % 4];
}

function turnHeading(heading: CardinalDirection, step: number): CardinalDirection {
    return CARDINALS[(CARDINALS.indexOf(heading) + step + 4) % 4];
}

/** Finds the first step along the shortest path from (x, y) to the maze goal via BFS. */
export function findOptimalNextDirection(maze: MazeData, x: number, y: number): CardinalDirection | null {
    const goalX = maze.width - 1;
    const goalY = maze.height - 1;
    if (x === goalX && y === goalY) return null;

    const total = maze.width * maze.height;
    const firstDir = new Int8Array(total).fill(-1);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const startIdx = y * maze.width + x;
    firstDir[startIdx] = 99;
    queue[tail++] = startIdx;

    while (head < tail) {
        const idx = queue[head++];
        const cx = idx % maze.width;
        const cy = (idx - cx) / maze.width;

        for (let d = 0; d < CARDINALS.length; d++) {
            const dir = CARDINALS[d];
            if (!canMove(maze, cx, cy, dir)) continue;
            const delta = DIRECTION_DELTAS[dir];
            const nx = cx + delta.dx;
            const ny = cy + delta.dy;
            const nIdx = ny * maze.width + nx;
            if (firstDir[nIdx] !== -1) continue;

            const rootDir = idx === startIdx ? d : firstDir[idx];
            if (nx === goalX && ny === goalY) {
                return CARDINALS[rootDir];
            }
            firstDir[nIdx] = rootDir;
            queue[tail++] = nIdx;
        }
    }

    return null;
}

/** Precomputes shortest-path step distances from every cell to the goal (width - 1, height - 1). */
export function computeGoalDistanceMap(maze: MazeData): Int32Array {
    const total = maze.width * maze.height;
    const dist = new Int32Array(total).fill(-1);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const goalIdx = (maze.height - 1) * maze.width + (maze.width - 1);
    dist[goalIdx] = 0;
    queue[tail++] = goalIdx;

    while (head < tail) {
        const idx = queue[head++];
        const cx = idx % maze.width;
        const cy = (idx - cx) / maze.width;
        const nextDist = dist[idx] + 1;

        for (const dir of CARDINALS) {
            if (!canMove(maze, cx, cy, dir)) continue;
            const d = DIRECTION_DELTAS[dir];
            const nIdx = (cy + d.dy) * maze.width + (cx + d.dx);
            if (dist[nIdx] === -1) {
                dist[nIdx] = nextDist;
                queue[tail++] = nIdx;
            }
        }
    }

    return dist;
}

/** Collects 2 or 3 open branch options at the current junction (or 0-1 in a dead-end/corridor). */
export function getDiceOptions(maze: MazeData, x: number, y: number, facingDeg: number): CardinalDirection[] {
    const heading = degToHeading(facingDeg);
    const candidates: CardinalDirection[] = [heading, turnHeading(heading, -1), turnHeading(heading, 1)];
    const open = candidates.filter((dir) => canMove(maze, x, y, dir));

    // Include behind only if fewer than 2 forward/side branches are open.
    if (open.length < 2) {
        const back = turnHeading(heading, 2);
        if (canMove(maze, x, y, back)) {
            open.push(back);
        }
    }
    return open;
}

/** Stateful luck-growing dice roller (49.9% base, +2%~3% per unique junction, capped at 70%). */
export class DiceRoller {
    private luck = BASE_DICE_LUCK;
    private readonly rolledCells = new Set<string>();

    get currentLuck(): number {
        return this.luck;
    }

    reset() {
        this.luck = BASE_DICE_LUCK;
        this.rolledCells.clear();
    }

    roll(maze: MazeData, x: number, y: number, facingDeg: number): DiceResult {
        const options = getDiceOptions(maze, x, y, facingDeg);
        if (options.length === 0) {
            return {
                direction: null,
                relativeAngleDeg: 0,
                options,
                luckPercent: this.luck,
                costSeconds: DICE_COST_SECONDS,
            };
        }

        if (options.length === 1) {
            const only = options[0];
            return {
                direction: only,
                relativeAngleDeg: Number(shortestAngleDelta(facingDeg, HEADING_DEG[only]).toFixed(1)),
                options,
                luckPercent: this.luck,
                costSeconds: DICE_COST_SECONDS,
            };
        }

        const optimal = findOptimalNextDirection(maze, x, y);
        const canHitOptimal = optimal !== null && options.includes(optimal);
        const hitOptimal = canHitOptimal && Math.random() * 100 < this.luck;

        let chosen: CardinalDirection;
        if (hitOptimal && optimal) {
            chosen = optimal;
        } else {
            const others = optimal ? options.filter((dir) => dir !== optimal) : options;
            const pool = others.length > 0 ? others : options;
            chosen = pool[Math.floor(Math.random() * pool.length)];
        }

        const cellKey = `${x},${y}`;
        if (!this.rolledCells.has(cellKey)) {
            this.rolledCells.add(cellKey);
            const gain = MIN_DICE_LUCK_GAIN + Math.random() * (MAX_DICE_LUCK_GAIN - MIN_DICE_LUCK_GAIN);
            this.luck = Math.min(MAX_DICE_LUCK, Number((this.luck + gain).toFixed(1)));
        }

        return {
            direction: chosen,
            relativeAngleDeg: Number(shortestAngleDelta(facingDeg, HEADING_DEG[chosen]).toFixed(1)),
            options,
            luckPercent: this.luck,
            costSeconds: DICE_COST_SECONDS,
        };
    }
}
