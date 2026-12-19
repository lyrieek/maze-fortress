import type { CardinalDirection, GridPoint, MazeAIContext, MazeAIController, VisionSnapshot } from '../ai-api';

const DELTA: Record<CardinalDirection, GridPoint> = {
    north: { x: 0, y: -1 },
    east: { x: 1, y: 0 },
    south: { x: 0, y: 1 },
    west: { x: -1, y: 0 },
};
const DEG: Record<CardinalDirection, number> = { north: 0, east: 90, south: 180, west: 270 };

function key(x: number, y: number): string {
    return `${x},${y}`;
}

function degToDir(deg: number): CardinalDirection {
    const d = ((deg % 360) + 360) % 360;
    if (d < 45 || d >= 315) return 'north';
    if (d < 135) return 'east';
    if (d < 225) return 'south';
    return 'west';
}

function turnAngle(from: CardinalDirection, to: CardinalDirection): number {
    let delta = DEG[to] - DEG[from];
    while (delta > 180) delta -= 360;
    while (delta <= -180) delta += 360;
    return delta;
}

export const nemotronSolver: MazeAIController = {
    id: 'nemotron-maze-v1',
    name: '英伟达的慈善家',
    author: 'Nemotron',
    description: '指南针引导的贪心探索，岔路口掷骰子决策，遇到死胡同回溯。',
    personality: '直率果断，信任指南针，在不确定时交给运气。',

    async solve(ctx: MazeAIContext, signal: AbortSignal): Promise<void> {
        const visited = new Set<string>();
        const deadEnds = new Set<string>();
        let cachedCompass: { bearing: CardinalDirection; deg: number } | null = null;
        let lastCompassPos = '';

        while (!signal.aborted && !ctx.getState().reachedGoal) {
            const state = ctx.getState();
            const vision: VisionSnapshot = ctx.observe();
            const cur = state.position;
            const curKey = key(cur.x, cur.y);
            visited.add(curKey);

            const goalAhead = vision.front.find((c) => c.isGoal);
            if (goalAhead) {
                ctx.setThought?.(`终点在前方 ${goalAhead.distance} 格，冲刺！`);
                const dashOk = state.dashCooldown <= 0 && goalAhead.distance >= 2;
                if (dashOk) {
                    const dashRes = await ctx.dash(goalAhead.distance);
                    if (dashRes.reachedGoal) return;
                    if (!dashRes.dashed) {
                        const walkRes = await ctx.walk(goalAhead.distance);
                        if (walkRes.reachedGoal) return;
                    }
                } else {
                    const walkRes = await ctx.walk(goalAhead.distance);
                    if (walkRes.reachedGoal) return;
                }
                continue;
            }

            // 刷新指南针：换了格子或首次
            if (!cachedCompass || curKey !== lastCompassPos) {
                const reading = await ctx.useCompass();
                cachedCompass = { bearing: reading.cardinal, deg: reading.bearingDeg };
                lastCompassPos = curKey;
            }

            const goalDeg = cachedCompass!.deg;

            // 收集可行方向（直/左/右）
            const candidates: CardinalDirection[] = [];
            const frontNext = { x: cur.x + DELTA[state.heading].x, y: cur.y + DELTA[state.heading].y };
            if (vision.front.length > 0 && !deadEnds.has(key(frontNext.x, frontNext.y))) {
                candidates.push(state.heading);
            }
            const leftDir = degToDir(DEG[state.heading] - 90);
            const rightDir = degToDir(DEG[state.heading] + 90);
            if (vision.left && !deadEnds.has(key(vision.left.x, vision.left.y))) candidates.push(leftDir);
            if (vision.right && !deadEnds.has(key(vision.right.x, vision.right.y))) candidates.push(rightDir);

            if (candidates.length === 0) {
                deadEnds.add(curKey);
                const back = degToDir(DEG[state.heading] + 180);
                await ctx.turn(turnAngle(state.heading, back));
                await ctx.walk(1);
                continue;
            }

            let chosen: CardinalDirection | null = null;

            if (candidates.length === 1) {
                chosen = candidates[0];
            } else {
                // 岔路口：优先选与终点方向最接近的，并列则掷骰子
                const score = (d: CardinalDirection) => {
                    let diff = Math.abs(DEG[d] - goalDeg);
                    if (diff > 180) diff = 360 - diff;
                    const bonus = visited.has(key(cur.x + DELTA[d].x, cur.y + DELTA[d].y)) ? 0 : 20;
                    return -diff + bonus;
                };
                const best = candidates.reduce((a, b) => (score(b) > score(a) ? b : a));
                const tied = candidates.filter((d) => score(d) === score(best));
                if (tied.length === 1) {
                    chosen = best;
                } else {
                    ctx.setThought?.('多条路线差距不大，掷骰子决定。');
                    const dice = await ctx.rollDice();
                    const hit = tied.find((d) => d === dice.direction);
                    chosen = hit ?? tied[0];
                }
            }

            await ctx.turn(turnAngle(state.heading, chosen!));
            const res = await ctx.walk(1);
            if (res.reachedGoal) return;
            if (res.movedSteps === 0) {
                const nx = cur.x + DELTA[chosen!].x;
                const ny = cur.y + DELTA[chosen!].y;
                deadEnds.add(key(nx, ny));
            }
        }
    },
};

export default nemotronSolver;
