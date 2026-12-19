import type { CardinalDirection, GridPoint, MazeAIContext, MazeAIController } from '../ai-api';

const DIRECTIONS: readonly CardinalDirection[] = ['north', 'east', 'south', 'west'];

const DELTAS: Record<CardinalDirection, GridPoint> = {
    north: { x: 0, y: -1 },
    east: { x: 1, y: 0 },
    south: { x: 0, y: 1 },
    west: { x: -1, y: 0 },
};

const DIRECTION_INDEX: Record<CardinalDirection, number> = {
    north: 0,
    east: 1,
    south: 2,
    west: 3,
};

function pointKey(point: GridPoint): string {
    return `${point.x},${point.y}`;
}

function getDirection(from: GridPoint, to: GridPoint): CardinalDirection | null {
    const dx = to.x - from.x;
    const dy = to.y - from.y;

    if (dx === 0 && dy === -1) return 'north';
    if (dx === 1 && dy === 0) return 'east';
    if (dx === 0 && dy === 1) return 'south';
    if (dx === -1 && dy === 0) return 'west';

    return null;
}

function getNeighbor(point: GridPoint, direction: CardinalDirection): GridPoint {
    const delta = DELTAS[direction];

    return {
        x: point.x + delta.x,
        y: point.y + delta.y,
    };
}

function relativeDirection(heading: CardinalDirection, offset: number): CardinalDirection {
    const index = DIRECTION_INDEX[heading];

    return DIRECTIONS[(index + offset + 4) % 4];
}

/**
 * 计算从当前朝向转向目标朝向需要的角度。
 * 正数为顺时针，负数为逆时针。
 */
function getTurnAngle(current: CardinalDirection, target: CardinalDirection): number {
    const diff = (DIRECTION_INDEX[target] - DIRECTION_INDEX[current] + 4) % 4;

    switch (diff) {
        case 1:
            return 90;
        case 2:
            return 180;
        case 3:
            return -90;
        default:
            return 0;
    }
}

interface KnownCell {
    point: GridPoint;
    isGoal: boolean;
    /** 已确认开放的绝对方向 */
    openings: Set<CardinalDirection>;
}

/**
 * GPT-6 Maze Navigator
 *
 * 使用局部视觉建图 + DFS + 幸运骰子完成探索。
 *
 * https://chatgpt.com/s/t_6b264abb72f48191989c73597df962fb
 */
export const gpt6MazeNavigator: MazeAIController = {
    id: 'gpt6-maze-navigator-v1',
    name: '迷宫勘探龙娘',
    author: 'GPT-6',
    description: '记忆建图、深度优先探索、幸运骰子选择岔路，系统性搜索终点。',
    personality: '冷静、谨慎、方向感很好。不会因为走进死胡同而慌张。',
    bodyType: 'normal',

    async solve(ctx, signal) {
        // 已经访问过的格子
        const visited = new Set<string>();

        // 已知地图
        const map = new Map<string, KnownCell>();

        // DFS 父节点：child -> parent
        const parents = new Map<string, GridPoint>();

        // 当前坐标对应的地图节点
        const ensureCell = (point: GridPoint): KnownCell => {
            const key = pointKey(point);
            let cell = map.get(key);

            if (!cell) {
                cell = {
                    point: { ...point },
                    isGoal: false,
                    openings: new Set(),
                };

                map.set(key, cell);
            }

            return cell;
        };

        /**
         * 将视觉快照转换为绝对方向地图。
         *
         * front 中的 openForward/openLeft/openRight
         * 都是以当前 heading 为基准。
         *
         * 每个可见格子的背后方向保证连通。
         */
        const updateMap = (vision: ReturnType<MazeAIContext['observe']>) => {
            const heading = vision.heading;
            const current = ensureCell(vision.current);

            current.isGoal ||= vision.current.isGoal;

            // 当前格子的前方
            if (vision.front.length > 0) {
                current.openings.add(heading);
            }

            // 当前格子的左右
            if (vision.left) {
                current.openings.add(relativeDirection(heading, -1));
            }

            if (vision.right) {
                current.openings.add(relativeDirection(heading, 1));
            }

            // 当前格子的背后必然连通
            current.openings.add(relativeDirection(heading, 2));

            // 记录前方所有可见格子
            for (const visible of vision.front) {
                const cell = ensureCell(visible);

                cell.isGoal ||= visible.isGoal;

                if (visible.openForward) {
                    cell.openings.add(heading);
                }

                if (visible.openLeft) {
                    cell.openings.add(relativeDirection(heading, -1));
                }

                if (visible.openRight) {
                    cell.openings.add(relativeDirection(heading, 1));
                }

                // 可见格子的后方即当前视线的反方向
                cell.openings.add(relativeDirection(heading, 2));
            }
        };

        /**
         * 获取当前格子所有尚未访问的相邻格子。
         */
        const getUnvisitedNeighbors = (point: GridPoint): CardinalDirection[] => {
            const cell = map.get(pointKey(point));

            if (!cell) return [];

            return DIRECTIONS.filter((direction) => {
                if (!cell.openings.has(direction)) {
                    return false;
                }

                const neighbor = getNeighbor(point, direction);

                return !visited.has(pointKey(neighbor));
            });
        };

        /**
         * 转向并前进一步。
         *
         * 成功移动后自动维护 DFS 父节点。
         */
        const moveTo = async (
            direction: CardinalDirection,
            current: GridPoint,
            isExploration: boolean,
        ): Promise<boolean> => {
            if (signal.aborted || ctx.getState().reachedGoal) {
                return false;
            }

            const state = ctx.getState();

            const angle = getTurnAngle(state.heading, direction);

            if (angle !== 0) {
                await ctx.turn(angle);
            }

            if (signal.aborted || ctx.getState().reachedGoal) {
                return false;
            }

            const target = getNeighbor(current, direction);

            const result = await ctx.walk(1);

            if (result.movedSteps > 0) {
                const targetKey = pointKey(target);

                if (isExploration) {
                    parents.set(targetKey, { ...current });
                }

                return true;
            }

            // 理论上不应该发生，但防止地图信息与实际不一致
            // 导致机器人在同一位置无限循环。
            map.get(pointKey(current))?.openings.delete(direction);

            return false;
        };

        const maze = ctx.getMazeSize();

        const start = ctx.getState().position;

        visited.add(pointKey(start));
        ensureCell(start);

        ctx.setThought?.(`开始探索 ${maze.width}×${maze.height} 迷宫。正在建立局部地图。`);

        while (!signal.aborted && !ctx.getState().reachedGoal) {
            const vision = ctx.observe();
            const state = ctx.getState();

            const current = state.position;
            const currentKey = pointKey(current);

            // 记录当前观察结果
            updateMap(vision);
            visited.add(currentKey);

            if (vision.current.isGoal || state.reachedGoal) {
                break;
            }

            // 找出所有尚未探索的出口
            const candidates = getUnvisitedNeighbors(current);

            let selected: CardinalDirection | null = null;

            if (candidates.length === 1) {
                // 唯一可探索方向，不需要掷骰子
                selected = candidates[0];
            } else if (candidates.length >= 2) {
                // 岔路必须通过系统骰子进行选择
                ctx.setThought?.(`发现 ${candidates.length} 条未探索路线，正在掷幸运骰子。`);

                const dice = await ctx.rollDice();

                if (signal.aborted || ctx.getState().reachedGoal) {
                    break;
                }

                // 优先使用骰子选择的方向
                if (dice.direction !== null && candidates.includes(dice.direction)) {
                    selected = dice.direction;
                } else {
                    // 骰子可能选择已访问路线或无效方向。
                    // 使用确定性兜底，不自行生成随机数。
                    selected = candidates[0];
                }

                ctx.setThought?.(`幸运骰子 ${dice.luckPercent.toFixed(1)}%，选择 ${selected} 方向。`);
            }

            if (selected !== null) {
                await moveTo(selected, current, true);
                continue;
            }

            // 当前格子已经没有未探索的出口。
            // 沿 DFS 父节点回溯。
            const parent = parents.get(currentKey);

            if (!parent) {
                ctx.setThought?.('所有可达分支均已探索，未发现终点。');
                break;
            }

            const backDirection = getDirection(current, parent);

            if (!backDirection) {
                // 父节点记录异常，防止死循环
                parents.delete(currentKey);
                continue;
            }

            ctx.setThought?.(`当前分支探索完成，正在返回 (${parent.x}, ${parent.y})。`);

            await moveTo(backDirection, current, false);
        }

        if (ctx.getState().reachedGoal) {
            ctx.setThought?.('成功抵达终点！迷宫探索完成。');
        } else if (signal.aborted) {
            ctx.setThought?.('探索已中止。');
        }
    },
};
