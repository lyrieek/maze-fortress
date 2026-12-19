/**
 * Maze Fortress 迷宫自主闯关 AI 公开接口定义。
 *
 * 任何外部 AI 程序或人类程序员只需实现 {@link MazeAIController} 接口，
 * 并通过 `registerMazeAI(bot)` 或 `window.mazeAI.register(bot)` 注册，即可接入观战模式与评测系统。
 *
 * 坐标系与角度约定：
 * - 网格坐标 `(x, y)` 为整数，起点固定为 `(0, 0)`，x 向东增大，y 向南增大。
 * - 导航方位角 `facingDeg` 范围 `[0, 360)`：
 *   `0° = 正北 (-Y)`，`90° = 正东 (+X)`，`180° = 正南 (+Y)`，`270° = 正西 (-X)`。
 * - `turn(angleDeg)`：正值表示顺时针向右转，负值表示逆时针向左转。
 * - 所有耗时与冷却（如冲刺 5 秒冷却、指南针 1 秒读取耗时）均以**游戏内时间**计算。
 */

export type CardinalDirection = 'north' | 'east' | 'south' | 'west';

/**
 * 角色体态设定（可选）：
 * - `'normal'`（默认）：正前方视野 5 格，冲刺冷却 5.0 秒，指南针耗时 1.0 秒。
 * - `'tall'`（高个子）：正前方视野 +1 格（共 6 格），冲刺冷却 +10%（5.5 秒），指南针耗时 1.0 秒。
 * - `'scientist'`（科学家）：正前方视野 5 格，指南针耗时减半（仅 0.5 秒），冲刺冷却 +15%（5.75 秒）。
 */
export type RobotBodyType = 'normal' | 'tall' | 'scientist';

export interface GridPoint {
    x: number;
    y: number;
}

/** 机器人有限视野内可见的单个网格。 */
export interface VisibleCell {
    /** 相对于起点 `(0, 0)` 的整数网格坐标。 */
    x: number;
    y: number;
    /** 距离当前所在格的曼哈顿步数（正前方默认 `1..5`，高个子为 `1..6`；左/右格为 `1`）。 */
    distance: number;
    /** 该格是否为迷宫终点。 */
    isGoal: boolean;
    /** 该格是否为起点 `(0, 0)`。 */
    isStart: boolean;
    /** 以机器人当前朝向为基准，该可见格自身的前方、左侧、右侧是否无墙畅通。 */
    openForward: boolean;
    openLeft: boolean;
    openRight: boolean;
}

/**
 * 机器人当前时刻的局部视野快照。
 *
 * 视野约束：
 * - 正前方（`front`）：沿当前朝向最多可见 5 个连续格子（`'tall'` 体态为 6 个），遇到第一面墙即被遮挡截断。
 * - 左右两侧（`left`、`right`）：各最多可见紧邻的 1 个格子；若被墙挡住则为 `null`。
 * - 背后不可见：无法直接看到身后，必须调用 `turn(...)` 转身后才能观察。
 */
export interface VisionSnapshot {
    /** 机器人当前脚下所在的格子。 */
    current: {
        x: number;
        y: number;
        isGoal: boolean;
        isStart: boolean;
    };
    /** 用于网格视野对齐的当前主方向。 */
    heading: CardinalDirection;
    /** 当前精确导航方位角 `[0, 360)`（`0 = 北`，`90 = 东`，`180 = 南`，`270 = 西`）。 */
    facingDeg: number;
    /** 正前方可见格子列表（按距离升序排列，默认最多 5 格，高个子最多 6 格），被墙遮挡后停止。 */
    front: VisibleCell[];
    /** 左侧紧邻格；若被墙阻挡则为 `null`。 */
    left: VisibleCell | null;
    /** 右侧紧邻格；若被墙阻挡则为 `null`。 */
    right: VisibleCell | null;
}

/** 掏出指南针查看终点方向的结果（默认消耗 1.0 秒游戏时间，`'scientist'` 体态仅消耗 0.5 秒）。 */
export interface CompassReading {
    /** 终点相对于当前位置的绝对方位角 `[0, 360)`（`0 = 北`，`90 = 东`）。 */
    bearingDeg: number;
    /** 从当前朝向转到终点方向所需的相对角度 `[-180, 180]`（正值向右，负值向左）。 */
    relativeAngleDeg: number;
    /** 终点所在的主方向。注意：指南针只告诉方向，不提供任何距离信息。 */
    cardinal: CardinalDirection;
    /** 本次查看指南针消耗的游戏时间（普通/高个子 `1.0` 秒，科学家 `0.5` 秒）。 */
    costSeconds: number;
}

/** 当前迷宫尺寸（单位：格）。 */
export interface MazeSize {
    /** 迷宫横向格数（`x` 范围 `0 .. width - 1`）。 */
    width: number;
    /** 迷宫纵向格数（`y` 范围 `0 .. height - 1`）。 */
    height: number;
}

/** 掷幸运骰子的返回结果（固定消耗 2.0 秒游戏时间）。 */
export interface DiceResult {
    /** 骰子根据当前路口掷出的推荐方向（无路可走时为 `null`）。 */
    direction: CardinalDirection | null;
    /** 推荐方向相对于机器人当前朝向的建议转向角度 `[-180, 180]`。 */
    relativeAngleDeg: number;
    /** 当前路口参与掷骰的 2~3 个可选方向（直道/死胡同为 0~1 个）。 */
    options: CardinalDirection[];
    /** 掷骰后当前的幸运准确率（百分比 `49.9 ~ 70.0`）。 */
    luckPercent: number;
    /** 本次掷骰消耗的游戏时间（固定 `2.0` 秒）。 */
    costSeconds: number;
}

export interface WalkResult {
    /** 本次实际前进的格数。 */
    movedSteps: number;
    /** 是否因撞到墙壁而提前停下。 */
    blocked: boolean;
    /** 是否在本次行走过程中到达终点。 */
    reachedGoal: boolean;
    /** 行走结束后的最终网格坐标。 */
    position: GridPoint;
}

export interface DashResult {
    /** 若冲刺处于冷却中或正前方贴墙无法起步，则为 `false`。 */
    dashed: boolean;
    /** 本次冲刺实际前进的格数。 */
    movedSteps: number;
    /** 是否因撞到墙壁而结束冲刺。 */
    blocked: boolean;
    /** 是否在本次冲刺过程中到达终点。 */
    reachedGoal: boolean;
    /** 冲刺结束后的剩余冷却时间（游戏秒；基础 5.0 秒，高个子 5.5 秒，科学家 5.75 秒）。 */
    cooldownRemaining: number;
    /** 冲刺结束后的最终网格坐标。 */
    position: GridPoint;
}

export interface RobotState {
    /** 当前所在网格坐标（以起点 `(0, 0)` 为基准）。 */
    position: GridPoint;
    /** 当前导航方位角 `[0, 360)`（`0 = 北`，`90 = 东`）。 */
    facingDeg: number;
    /** 当前最近的主方向。 */
    heading: CardinalDirection;
    /** 本局已消耗的游戏时间（秒）。 */
    gameTime: number;
    /** 本局已走过的网格步数。 */
    steps: number;
    /** 冲刺剩余冷却时间（游戏秒；`0` 表示可冲刺）。 */
    dashCooldown: number;
    /** 当前生效的体态设定。 */
    bodyType: RobotBodyType;
    /** 是否已到达终点。 */
    reachedGoal: boolean;
}

/** 运行时注入给 {@link MazeAIController} 的机器人能力上下文。 */
export interface MazeAIContext {
    /**
     * 获取当前局部视野（正前方最多 5 格 + 左右各 1 格，受墙壁遮挡；背后不可见，需转身观察）。
     */
    observe(): VisionSnapshot;

    /** 获取机器人自身状态（当前坐标、朝向、游戏时钟、步数与冲刺冷却）。 */
    getState(): RobotState;

    /** 获取当前迷宫尺寸（宽和高，单位：格；瞬时免费）。 */
    getMazeSize(): MazeSize;

    /**
     * 按指定角度旋转朝向（按游戏时间平滑执行）。
     * 正值为顺时针向右转，负值为逆时针向左转。
     */
    turn(angleDeg: number): Promise<void>;

    /**
     * 沿当前朝向前进 `steps` 格（默认 `1`）。
     * 若前方遇墙或到达终点会提前停止并返回实际结果。
     */
    walk(steps?: number): Promise<WalkResult>;

    /**
     * 沿当前朝向高速冲刺（最多 `maxSteps` 格，默认 `3`，上限 `5`）。
     * 每次成功冲刺后会触发 5.0 秒游戏时间冷却。
     */
    dash(maxSteps?: number): Promise<DashResult>;

    /**
     * 掏出指南针查看终点方向（只给方向不给距离）。
     * 每次调用会消耗 1.0 秒游戏时间。
     */
    useCompass(): Promise<CompassReading>;

    /**
     * 掷出幸运骰子：根据当前路口提供 2~3 个可选方向并掷出一个结果。
     * 每次调用消耗 2.0 秒游戏时间；基础准确率 49.9%，每在新的岔路口使用一次增加 2%~3% 成功率（上限 70%）。
     * 禁止在 AI 代码中直接调用 `Math.random()`，所有随机决策必须使用本方法。
     */
    rollDice(): Promise<DiceResult>;

    /** 原地等待指定秒数的游戏时间。 */
    wait(seconds: number): Promise<void>;

    /** 可选：向界面状态栏输出 AI 当前的简短思考/动作说明。 */
    setThought?(message: string): void;
}

/** 所有接入迷宫的 AI 控制器必须实现的公开接口。 */
export interface MazeAIController {
    /** 全局唯一标识符（例如 `'gemini-explorer-v1'`、`'my-bot'`）。 */
    readonly id: string;
    /** 在界面与评测榜中展示的 AI 名称。 */
    readonly name: string;
    /** 实现者名称（AI 模型名或人类程序员名字）。 */
    readonly author: string;
    /** 一句话策略说明。 */
    readonly description: string;
    /** 可选：AI 的性格特征说明（例如 `'稳健指南针 · 偏向安全探路'`）。 */
    readonly personality?: string;
    /** 可选：选择体态设定（`'normal' | 'tall' | 'scientist'`）；不选则默认 `'normal'`。 */
    readonly bodyType?: RobotBodyType;
    /**
     * 每一关迷宫的主求解协程。
     * 当 `signal.aborted` 为 `true` 或 `ctx.getState().reachedGoal` 为 `true` 时应尽快结束。
     */
    solve(ctx: MazeAIContext, signal: AbortSignal): Promise<void>;
}

/** 单个 AI 在标准评测集下的跑分结果。 */
export interface MazeAIBenchmarkResult {
    id: string;
    name: string;
    author: string;
    /** 评测的迷宫总关数。 */
    totalRuns: number;
    /** 成功通关数。 */
    clearedRuns: number;
    /** 平均通关耗时（游戏秒）。 */
    avgGameTime: number;
    /** 平均步数。 */
    avgSteps: number;
    /** 步数效率（平均步数 / 平均最短路径步数，越接近 1.00× 越优）。 */
    pathRatio: number;
    /** 平均每关掏出指南针次数。 */
    avgCompassUses: number;
    /** 平均每关冲刺次数。 */
    avgDashUses: number;
}

export interface MazeAIBenchmarkOptions {
    /** 迷宫边长（默认 13）。 */
    size?: number;
    /** 指定 4 位 HEX 布局种子列表；不传则使用内置标准评测种子集。 */
    seeds?: string[];
    /** 单关超时游戏时间上限（秒，默认 180）。 */
    maxGameTime?: number;
}

/** 暴露在 `window.mazeAI` 上的运行时注册、切换与评测接口。 */
export interface MazeAIRegistryAPI {
    register(bot: MazeAIController): void;
    list(): Array<Pick<MazeAIController, 'id' | 'name' | 'author' | 'description'>>;
    getActiveId(): string;
    setActive(id: string): boolean;
    benchmark(options?: MazeAIBenchmarkOptions): Promise<MazeAIBenchmarkResult[]>;
}
