/**
 * 迷宫 AI 控制器实现
 * 策略：基于已知地图探索 + 指南针方位引导 + 掷骰子辅助决策
 */

import type {
    CardinalDirection,
    CompassReading,
    GridPoint,
    MazeAIContext,
    MazeAIController,
    VisibleCell,
} from '../ai-api';

type Heading = CardinalDirection;
type Position = GridPoint;

const posKey = (x: number, y: number) => `${x},${y}`;

function normalizeAngle(deg: number): number {
    let d = deg % 360;
    if (d < 0) d += 360;
    return d;
}

function headingToDeg(heading: Heading): number {
    switch (heading) {
        case 'north':
            return 0;
        case 'east':
            return 90;
        case 'south':
            return 180;
        case 'west':
            return 270;
    }
}

function degToHeading(deg: number): Heading {
    const d = normalizeAngle(deg);
    if (d < 45 || d >= 315) return 'north';
    if (d < 135) return 'east';
    if (d < 225) return 'south';
    return 'west';
}

// 方向向量: north, east, south, west
const DIR_VECTORS: Record<Heading, Position> = {
    north: { x: 0, y: -1 },
    east: { x: 1, y: 0 },
    south: { x: 0, y: 1 },
    west: { x: -1, y: 0 },
};

/**
 * 核心实现
 * https://qianwen.my.cn/share/chat/fbc3fa5db8a24a6089806cd01f5f90ad?lang=zh-CN
 */
export const qwenSolverV1: MazeAIController = {
    id: 'qwen-navigator-v1',
    name: '星象领航者',
    author: 'Qwen',
    description: '结合指南针方位估算与掷骰子直觉的混合探索策略，擅长在未知迷宫中快速定位终点。',
    personality: '冷静、理性，但在岔路口会相信一点命运的指引。',

    async solve(ctx: MazeAIContext, signal: AbortSignal): Promise<void> {
        // 内部状态记录
        const visited = new Set<string>(); // 记录已访问的坐标 "x,y"
        const deadEnds = new Set<string>(); // 记录确认为死胡同的坐标
        const lastDiceRollPos = new Set<string>(); // 记录已经掷过骰子的位置，避免重复消耗幸运值

        let lastCompassTime = -10; // 上次使用指南针的游戏时间
        let cachedCompass: CompassReading | null = null;

        while (!signal.aborted && !ctx.getState().reachedGoal) {
            const state = ctx.getState();
            const vision = ctx.observe();
            const currentPos = state.position;
            const currentKey = posKey(currentPos.x, currentPos.y);

            // 标记当前格子为已访问
            visited.add(currentKey);

            // 1. 检查是否直接看到终点，如果是，直接走过去
            const goalInSight = vision.front.find((c) => c.isGoal);
            if (goalInSight) {
                ctx.setThought?.(`看到终点了！距离 ${goalInSight.distance} 格，冲刺！`);
                // 尝试冲刺，如果冷却中则普通行走
                const dashRes = await ctx.dash(goalInSight.distance);
                if (!dashRes.dashed) {
                    await ctx.walk(goalInSight.distance);
                }
                continue;
            }

            // 2. 获取指南针信息（如果距离上次使用超过 5 秒或没有缓存）
            if (!cachedCompass || state.gameTime - lastCompassTime > 5) {
                cachedCompass = await ctx.useCompass();
                lastCompassTime = state.gameTime;
            }

            // 3. 决策逻辑：选择下一步方向
            let targetHeading: Heading | null = null;

            // 3.1 优先尝试朝指南针指示的方向走
            if (cachedCompass) {
                const targetDeg = cachedCompass.bearingDeg;
                const currentDeg = state.facingDeg;

                // 计算需要转向的角度
                let diff = normalizeAngle(targetDeg - currentDeg);
                if (diff > 180) diff -= 360;

                // 如果偏差在 45 度以内且前方畅通（非死胡同），认为当前方向就是大致正确的
                const frontNextX = currentPos.x + DIR_VECTORS[state.heading].x;
                const frontNextY = currentPos.y + DIR_VECTORS[state.heading].y;
                if (Math.abs(diff) <= 45 && vision.front.length > 0 && !deadEnds.has(posKey(frontNextX, frontNextY))) {
                    targetHeading = state.heading;
                } else {
                    // 否则，选择最接近目标方位的可行方向
                    const candidates: { heading: Heading; score: number }[] = [];

                    // 评估前方、左方、右方
                    const checkDir = (h: Heading, cell: VisibleCell | null) => {
                        if (!cell) return;
                        const nextX = currentPos.x + DIR_VECTORS[h].x;
                        const nextY = currentPos.y + DIR_VECTORS[h].y;
                        const nextKey = posKey(nextX, nextY);

                        // 跳过死胡同和已访问过多的格子（简单防环）
                        if (deadEnds.has(nextKey)) return;

                        // 计算该方向与目标方位的夹角
                        const hDeg = headingToDeg(h);
                        let hDiff = normalizeAngle(targetDeg - hDeg);
                        if (hDiff > 180) hDiff -= 360;

                        // 分数：角度偏差越小越好，未访问过的格子加分
                        let score = 100 - Math.abs(hDiff);
                        if (!visited.has(nextKey)) score += 50;

                        candidates.push({ heading: h, score });
                    };

                    if (vision.front.length > 0) checkDir(state.heading, vision.front[0]);
                    if (vision.left) checkDir(degToHeading(state.facingDeg - 90), vision.left);
                    if (vision.right) checkDir(degToHeading(state.facingDeg + 90), vision.right);

                    if (candidates.length > 0) {
                        candidates.sort((a, b) => b.score - a.score);
                        targetHeading = candidates[0].heading;
                    }
                }
            }

            // 3.2 如果没有明确方向（例如指南针失效或所有方向都被评估为死胡同），使用掷骰子
            if (!targetHeading) {
                // 检查当前路口是否已经掷过骰子，避免重复消耗
                if (!lastDiceRollPos.has(currentKey)) {
                    ctx.setThought?.(`在岔路口，掷骰子决定方向...`);
                    const diceRes = await ctx.rollDice();
                    lastDiceRollPos.add(currentKey);
                    if (diceRes.direction) targetHeading = diceRes.direction;
                } else {
                    // 已经掷过骰子但还没走出去，说明可能陷入了局部循环，随机选一个未访问的方向
                    const options: Heading[] = [];
                    if (vision.front.length > 0) options.push(state.heading);
                    if (vision.left) options.push(degToHeading(state.facingDeg - 90));
                    if (vision.right) options.push(degToHeading(state.facingDeg + 90));

                    // 过滤掉死胡同
                    const validOptions = options.filter((h) => {
                        const nx = currentPos.x + DIR_VECTORS[h].x;
                        const ny = currentPos.y + DIR_VECTORS[h].y;
                        return !deadEnds.has(posKey(nx, ny));
                    });

                    if (validOptions.length > 0) {
                        // 优先选未访问的
                        const unvisited = validOptions.filter((h) => {
                            const nx = currentPos.x + DIR_VECTORS[h].x;
                            const ny = currentPos.y + DIR_VECTORS[h].y;
                            return !visited.has(posKey(nx, ny));
                        });
                        targetHeading = unvisited.length > 0 ? unvisited[0] : validOptions[0];
                    } else {
                        // 所有方向都是死胡同，标记当前为死胡同并回头
                        deadEnds.add(currentKey);
                        targetHeading = degToHeading(state.facingDeg + 180); // 掉头
                    }
                }
            }

            // 4. 执行移动
            if (targetHeading) {
                const targetDeg = headingToDeg(targetHeading);
                let turnDiff = normalizeAngle(targetDeg - state.facingDeg);
                if (turnDiff > 180) turnDiff -= 360;

                // 转向
                if (Math.abs(turnDiff) > 1) {
                    await ctx.turn(turnDiff);
                }

                // 移动前再次检查视野，确保前方有路
                const newVision = ctx.observe();
                const freshState = ctx.getState();
                if (newVision.front.length > 0) {
                    // 如果前方视野开阔（>=3格）且不在冷却中，尝试冲刺
                    if (newVision.front.length >= 3 && freshState.dashCooldown <= 0) {
                        await ctx.dash(3);
                    } else {
                        await ctx.walk(1);
                    }
                } else {
                    // 前方有墙，标记为死胡同
                    const nextX = currentPos.x + DIR_VECTORS[targetHeading].x;
                    const nextY = currentPos.y + DIR_VECTORS[targetHeading].y;
                    deadEnds.add(posKey(nextX, nextY));
                }
            } else {
                // 无法决策，等待一下避免死循环
                await ctx.wait(0.1);
            }
        }
    },
};

export default qwenSolverV1;
