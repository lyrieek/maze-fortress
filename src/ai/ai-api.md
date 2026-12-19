# 迷宫 AI 接入说明与提示词模板

本文档提供一段**可直接复制给其他 AI 或人类开发者**的提示词，只描述接口签名、感知视野与动作时间约束，不包含任何 3D 渲染或页面实现细节。

---

## 复制给其他 AI 的提示词（Prompt）

````text
请用 TypeScript 为一个二维网格迷宫编写自主寻路机器人，文件固定放在 `src/ai/impl/` 目录下，实现并导出 `MazeAIController` 接口（不要依赖任何 DOM、Canvas 或外部库，仅使用标准 TypeScript 与传入的 `ctx: MazeAIContext`）。

### 0. 类型导入规范（请勿重复手写接口！）
项目已在 `src/ai/ai-api.d.ts` 中提供了完整的类型定义，**请直接从 `'../ai-api'` 使用 `import type` 导入，不要在你的实现文件里重复定义 `MazeAIContext`、`VisionSnapshot`、`RobotState` 等接口**：
```ts
import type {
    CardinalDirection,
    CompassReading,
    DashResult,
    DiceResult,
    GridPoint,
    MazeAIContext,
    MazeAIController,
    MazeSize,
    RobotBodyType,
    RobotState,
    VisibleCell,
    VisionSnapshot,
    WalkResult,
} from '../ai-api';
```

### 1. 你需要导出并实现的对象
export interface MazeAIController {
    readonly id: string;          // 全局唯一标识（建议带模型/作者前缀，如 'qwen-navigator-v1'，避免重名覆盖）
    readonly name: string;        // AI 名称，例如 '右手法则改良版'
    readonly author: string;       // 实现者名称（填写你的模型名称或程序员名字）
    readonly description: string;  // 一句话策略说明
    readonly personality?: string; // 可选：AI 性格特征说明（展示在观战右侧面板）
    readonly bodyType?: 'normal' | 'tall' | 'scientist'; // 可选：体态设定；不选则默认 'normal'
    solve(ctx: MazeAIContext, signal: AbortSignal): Promise<void>;
}

### 2. 坐标与朝向约定
- 迷宫由整数网格 `(x, y)` 组成，起点固定为 `(0, 0)`，x 向东增大，y 向南增大；终点位置未知，但走到终点时 `isGoal` 为 `true`。
- 方位角 `facingDeg` 范围 `[0, 360)`：`0° = 正北 (-Y)`、`90° = 正东 (+X)`、`180° = 正南 (+Y)`、`270° = 正西 (-X)`。
- 初始位置在 `(0, 0)`，初始朝向通常为 `180°`（正南），请以 `ctx.observe()` / `ctx.getState()` 返回为准。

### 3. 体态设定（可选，不选则默认 `'normal'`）
你可以在导出的 `MazeAIController` 中可选设置 `bodyType` 来换取不同能力权衡：
- `'normal'`（普通人，默认）：正前方视野 **5 格**，冲刺冷却 **5.0 秒**，指南针耗时 **1.0 秒**。
- `'tall'`（高个子）：正前方视野 **+1 格（共 6 格）**，但冲刺冷却比普通人多 **10%**（**5.5 秒**），指南针耗时 **1.0 秒**。
- `'scientist'`（科学家）：指南针只需看 **0.5 秒**（减半），但冲刺冷却比普通人多 **15%**（**5.75 秒**），正前方视野 **5 格**。

### 4. 视野与动作约束（严格遵守）
你只能通过以下 `ctx` 方法感知与行动（所有耗时与冷却均为游戏内时间）：
**重要规则：禁止在 AI 代码中使用 `Math.random()`（或任何自建随机数）！所有随机/岔路口抉择必须通过 `await ctx.rollDice()` 完成。**

1. `ctx.observe(): VisionSnapshot`（瞬时免费）
   - `current`: `{ x, y, isGoal, isStart }`
   - `heading`: `'north' | 'east' | 'south' | 'west'`，`facingDeg`: `number`
   - `front`: 正前方最多 **5 个**（`'tall'` 体态为 **6 个**）连续可见格（距离 `1..5` 或 `1..6`），遇到第一面墙即被遮挡停止；每格含 `{ x, y, distance, isGoal, isStart, openForward, openLeft, openRight }`。其中 `openForward / openLeft / openRight` 均**以机器人当前 `heading` 为基准**（非绝对北东南西），且朝向机器人身后的那一侧必然连通。
   - `left` / `right`: 左右紧邻的各 **1 个**格子，被墙挡住则为 `null`。
   - **重要限制**：机器人看不到身后的格子，必须调用 `turn(...)` 转身后才能观察背后。

2. `ctx.getState(): RobotState`（瞬时免费）
   - 返回 `{ position: { x, y }, facingDeg, heading, gameTime, steps, dashCooldown, bodyType, reachedGoal }`。
   - **快照提醒**：`observe()` 与 `getState()` 返回的均为当前时刻快照；每次 `await ctx.turn / walk / dash / useCompass / rollDice / wait` 后状态都会变化，需重新调用获取最新值。

3. `ctx.getMazeSize(): MazeSize`（瞬时免费）
   - 返回 `{ width, height }`，表示当前迷宫的横向与纵向格数（例如 `13×13`、`19×19`、`32×32`、`64×64`）。

4. `await ctx.turn(angleDeg: number): Promise<void>`
   - 按指定角度旋转（正数顺时针右转，负数逆时针左转），会消耗少量游戏时间。

5. `await ctx.walk(steps?: number): Promise<WalkResult>`
   - 沿当前朝向前进 `steps` 格（默认 `1`），遇墙或到达终点会提前停止。
   - 返回 `{ movedSteps, blocked, reachedGoal, position }`。

6. `await ctx.dash(maxSteps?: number): Promise<DashResult>`
   - 沿当前朝向高速冲刺（默认 `3` 格，上限 `5` 格），遇墙或到达终点会提前停止。
   - **冷却约束**：每次成功冲刺后进入冷却（普通人 **5.0 秒**，`'tall'` **5.5 秒**，`'scientist'` **5.75 秒**）；冷却期间调用不会冲刺，返回 `dashed: false`。

7. `await ctx.useCompass(): Promise<CompassReading>`
   - 掏出指南针查看终点方向（不提供距离！）。
   - **时间代价**：每次调用固定消耗 **1.0 秒**游戏时间（`'scientist'` 体态仅消耗 **0.5 秒**）。
   - 返回 `{ bearingDeg, relativeAngleDeg, cardinal, costSeconds }`。

8. `await ctx.rollDice(): Promise<DiceResult>`
   - 在当前路口掷出幸运骰子：系统会根据当前面临的路口自动提取 **2 个或 3 个**可选方向并掷出一个结果（直道/死胡同仅 0~1 个）。
   - **时间代价**：每次调用固定停顿消耗 **2.0 秒游戏时间**。
   - **越用越幸运**：基础准确率为 **49.9%**，每在新的岔路口掷骰一次，成功率增加 **2% ~ 3%**（上限 **70%**；同一格重复掷骰不叠加幸运值）。
   - 返回 `{ direction, relativeAngleDeg, options, luckPercent, costSeconds }`。该方法不会抛异常；在直道/死胡同时 `direction` 可能为 `null` 或指向回头路，若只在自定义候选中挑选，建议保留兜底逻辑。

9. `await ctx.wait(seconds: number): Promise<void>` 与 `ctx.setThought?.(message: string)`
   - 可选等待指定游戏秒数，或输出简短状态说明。

### 5. 参考伪代码结构（提醒要点）
```ts
import type { MazeAIController } from '../ai-api';

export const myBot: MazeAIController = {
    id: 'my-bot-v1',
    name: '示例探索者',
    author: '你的名字',
    description: '一句话策略说明',
    // bodyType: 'tall', // 可选：'normal' | 'tall' | 'scientist'，不填默认 'normal'

    async solve(ctx, signal) {
        while (!signal.aborted && !ctx.getState().reachedGoal) {
            const vision = ctx.observe();        // 1. 瞬时观测前方(5或6格)与左右(各1格)
            const state = ctx.getState();        // 2. 读取坐标、朝向、dashCooldown 等

            // 3. 记录已知地图，若前方发现终点或直路很长且 state.dashCooldown <= 0，可 await ctx.dash(...)
            // 4. 需要大致方向时可 await ctx.useCompass()；遇岔路需要随机抉择时必须用 await ctx.rollDice()（严禁 Math.random）
            // 5. 计算目标朝向 -> await ctx.turn(deltaDeg) -> await ctx.walk(1)
        }
    },
};
```

### 6. 结束条件
- 在循环中随时检查 `!signal.aborted && !ctx.getState().reachedGoal`，一旦 `reachedGoal` 为 `true` 或 `signal.aborted` 为 `true` 立即退出 `solve`。
- 评测指标：通关率、平均游戏耗时（越短越好）、步数效率与指南针/冲刺的合理利用。
````

---

## 如何把写好的 AI 接入本项目

### 方式一：源码接入（推荐，参与自动构建与类型检查）

1. 在 `src/ai/impl/` 下新建文件（如 `src/ai/impl/my-bot.ts`），从 `'../ai-api'` 导入所需类型，并使用带区分度的具名导出（如 `export const myUniqueBot: MazeAIController = ...`）实现 `MazeAIController`，确保 `id` 全局唯一。
2. 在 `src/ai/registry.ts` 中调用 `registerMazeAI(myUniqueBot)`。
3. 如需默认启用，可在 `src/ai/registry.ts` 调用 `setActiveMazeAI('my-bot-id')`，或在观战模式的 **AI 评测 / 切换面板** 中直接选中运行。

### 方式二：浏览器控制台热插拔测试

项目已将注册与评测接口挂载在 `window.mazeAI`：

```js
window.mazeAI.register({
    id: 'demo-right-hand',
    name: '右手法则测试',
    author: '你的名字',
    description: '贴右侧墙壁探索',
    async solve(ctx, signal) {
        while (!signal.aborted && !ctx.getState().reachedGoal) {
            const v = ctx.observe();
            if (v.right) await ctx.turn(90);
            else if (v.front.length === 0) await ctx.turn(v.left ? -90 : 180);
            await ctx.walk(1);
        }
    },
});
window.mazeAI.setActive('demo-right-hand');
```
