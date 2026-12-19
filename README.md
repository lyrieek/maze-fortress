# Maze Fortress · 3D 迷宫

一个使用 Vite + PlayCanvas Web Components 构建的 3D 迷宫游戏与 AI 寻路观战平台：从起点出发，穿过程序化生成的迷宫到达发光的绿色终点。支持手动游玩、多 AI 同场观战竞速、迷宫生成实验（Maze Lab）以及 AI 离线批量评测。

## 技术栈

| 类别              | 选型                                                         |
| ----------------- | ------------------------------------------------------------ |
| 构建              | Vite 8（`base: './'`，产物可在任意路径部署）                 |
| 引擎              | PlayCanvas 2.24                                              |
| 场景声明          | `@playcanvas/web-components` 0.32（`<pc-app>` 等自定义元素） |
| HUD               | `@playcanvas/pcui` 6.2（原生 DOM 组件）                      |
| 语言              | TypeScript 7（`tsc --noEmit`），严格模式                     |
| 测试              | Node.js 内置测试运行器（`node --test tests/*.test.ts`）      |
| 包管理            | pnpm                                                         |
| 代码检查 / 格式化 | oxlint / oxfmt                                               |
| 运行时要求        | Node.js >= 22.23.2                                           |

## 核心功能

- **程序化迷宫生成**：
    - 递归回溯算法生成连通骨架，再按 `braidRatio` 打通部分死胡同以形成环路与多条备选路线。
    - 内置 **最短路拉长优化**（`optimizeMazeLongestShortestPath`）：在保持全图连通的前提下，评估闭合非桥边（代价 1）或交换桥边（代价 2），最多修改 `maxWallEdits` 面内墙以显著提升通关步数。
    - 支持 **4 位 HEX 种子**（`0000`–`FFFF`）确定性复现迷宫布局与视觉风格。
- **程序化美术与风格**：
    - 根据 HEX 种子派生配色、砖石纹理、外围堡垒垛口、墙面涂鸦、地面石砖与昼夜天体（太阳 / 月亮）贴图（纯 Canvas 生成，无外部贴图依赖）。
    - 角色支持三种体态模型（`normal` / `tall` / `scientist`），并带有地面颜料足迹轨迹。
- **三种模式**：
    - **游玩模式**：手动操控角色闯关，支持难度选择与自定义尺寸。
    - **观战模式（AI 竞速）**：支持多 AI 同场起跑与实时观战，右侧面板展示思考状态、骰子结果、相对进度条与外观切换。
    - **迷宫实验室（Maze Lab）**：可视化回放最短路拉长优化的每一步加墙/拆墙操作及步数变化。
- **AI 体系与评测**：
    - 内置默认探索者及 7 个 AI 实现（`deepseek`、`gemini-neon`、`gpt6`、`grok`、`hy4`、`nemotron`、`qwen`）。
    - 提供 **指南针**、**冲刺（带冷却）**、**幸运骰子**（随新岔路递增成功率）等统一受限 API。
    - 支持一键离线批量评测弹窗（通关率、平均耗时、步数效率等），并暴露 `window.mazeAI` 供控制台热插拔测试。
- **视角与操作**：
    - 支持俯瞰全景、跟随视角、第一人称等视角；中键拖动可随时调整俯仰角。
    - 首次移动开始计时；面板实时显示耗时、已走步数以及 BFS 计算的最短解步数。

## 操作方式

| 操作                         | 说明                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------ |
| W A S D / 方向键             | 移动；**长按可加速**（持续约 2 秒速度提升至 2 倍，换向或撞墙复位）             |
| 面板箭头垫                   | 鼠标/触摸点击方向按钮移动                                                      |
| 鼠标中键拖动                 | 调整相机俯仰角                                                                 |
| R                            | 生成新迷宫                                                                     |
| 面板「难度」「视角」「种子」 | 切换迷宫大小、相机模式、复现或随机 HEX 种子与外观                              |
| <kbd>`</kbd>（开发服务器）   | 开/关 PlayCanvas Inspector，<kbd>F9</kbd> 暂停、<kbd>F10</kbd> 单步（仅 dev） |

## 快速开始

```bash
pnpm install
pnpm run dev
```

开发服务器启动后会自动打开浏览器（默认 <http://localhost:5173>）。场景声明在 `index.html`，游戏逻辑在 `src/`。

## 命令一览

通过 `pnpm run <命令>` 执行：

| 命令        | 说明                                                          |
| ----------- | ------------------------------------------------------------- |
| `dev`       | 启动 Vite 开发服务器并打开浏览器（含 Inspector）              |
| `build`     | 构建生产版本到 `dist/`                                        |
| `start`     | 预览生产构建并打开浏览器                                      |
| `test`      | 运行单元测试（`node --test tests/*.test.ts`）                 |
| `typecheck` | TypeScript 类型检查（同时检查 `tsconfig.json` 与 `tests/`）   |
| `lint`      | oxlint 检查                                                   |
| `lint:fix`  | oxlint 自动修复                                               |
| `fmt`       | oxfmt 检查格式                                                |
| `fmt:fix`   | oxfmt 格式化                                                  |

提交前建议依次运行 `pnpm run typecheck`、`pnpm run lint`、`pnpm run fmt`、`pnpm run test`、`pnpm run build`。

## 项目结构

```text
index.html              场景声明（<pc-app> / <pc-material> / 实体骨架）与 HUD 挂载点
src/
  main.ts               入口与引擎接线：实体挂载、游戏模式切换、脚本、输入与调试钩子
  maze.ts               迷宫生成（递归回溯 + 编织环路 + 最短路拉长优化）与 BFS 工具
  hex.ts                4 位 HEX 种子校验、生成与确定性随机数（PRNG）
  maze-style.ts         基于种子的程序化主题配色与纹理参数生成
  textures.ts           Canvas 程序化贴图（墙面、涂鸦、堡垒外墙、地板、太阳、月亮）
  character.ts          3D 角色网格与动画驱动（normal / tall / scientist 体态）
  paint-trail.ts        角色移动时留下的地面颜料轨迹
  start-scene.ts        3D 启动界面场景（牌匾、拱门、氛围装饰）
  spectate-lineup.ts    观战模式多 AI 起跑站位与发令编排
  maze-lab.ts           迷宫实验室面板：可视化检查优化步骤
  hud.ts                PCUI 面板构建（计时/步数/难度/视角/种子/箭头垫）
  dice-overlay.ts       观战模式右侧 AI 卡片、思考气泡、骰子动画与进度条
  settings-modal.ts     设置弹窗
  style.css             页面、HUD、弹窗与观战浮层样式
  inspector.ts          开发期 Inspector 接入（vite.config.ts 仅在 serve 时注入）
  inspector.css         Inspector 相关样式
  vite-env.d.ts         Vite 类型与脚本模块声明
  ai/
    ai-api.d.ts         AI 接口与快照类型定义
    ai-api.md           AI 接入规范与可直接复制的提示词模板
    index.ts            AI 模块统一导出
    registry.ts         AI 注册表与 window.mazeAI 运行时接口
    runner.ts           AI 沙箱运行器（视野裁剪、动作计时、冷却与中断控制）
    dice.ts             幸运骰子逻辑（随新岔路递增成功率）
    benchmark.ts        离线批量评测引擎
    benchmark-modal.ts  评测结果与对比弹窗
    explorer-ai.ts      默认内置探索者 AI
    impl/               第三方 / 各模型 AI 实现（deepseek、gemini-neon、gpt6、grok、hy4、nemotron、qwen）
tests/
  tsconfig.json         测试目录 TS 配置
  core.test.ts          核心逻辑（迷宫生成、优化、HEX 种子等）单元测试
  ai-benchmark.test.ts  AI 评测与运行约束单元测试
vite.config.ts          Vite 配置（相对路径、Inspector 注入插件）
experiences.md          初始化与开发过程中的踩坑记录
AGENTS.md               给编码代理（AI 助手）的项目说明
public/                 静态资源目录，构建时原样拷贝（引用时用相对路径，如 ./file）
```

## AI 接入与调试

- **编写自定义 AI**：详见 [src/ai/ai-api.md](./src/ai/ai-api.md)。实现文件放在 `src/ai/impl/`，从 `'../ai-api'` 导入类型，严禁使用 `Math.random()`（随机决策必须通过 `await ctx.rollDice()`），并在 `src/ai/registry.ts` 注册。
- **浏览器调试钩子**：
    - `window.mazeGame`：查看状态、切换/生成迷宫与驱动移动。
    - `window.mazeAI`：运行时 `register` / `list` / `getActiveId` / `setActive` / `benchmark`。

## 实现要点

- **声明式 + 程序化混合**：相机、光照、材质、玩家与终点骨架在 `index.html` 中用自定义元素声明；随迷宫尺寸变化的墙体、地板、贴图与角色网格在 `src/` 中用引擎 API 程序化生成。
- **脚本挂载方式**：经打包器导入的脚本（如 `PlayerMover`、`CameraRig`、`GoalPulse`）通过 `whenReady()` 获取元素后，用 `entity.script.create(...)` 挂载；不要混用 `<pc-script-instance name="...">`。
- **长按加速**：维护按键栈（最近按下方向优先），每帧消费 `heldDir` 持续移动并累积保持时间驱动加速，避免系统 key-repeat 带来的顿挫。
- **相机俯仰**：以全局俯仰角参数化视角目标位置，中键垂直拖动修改该角度并限幅。

## VS Code 支持

包内附带 Custom Elements Manifest，可为 `index.html` 中的 `<pc-*>` 标签与属性提供补全和悬停提示。在项目根目录的 `.vscode/settings.json` 中加入：

```json
{
    "html.customData": ["./node_modules/@playcanvas/web-components/dist/vscode.html-custom-data.json"]
}
```

类型检查、lint、格式化均走上面的 pnpm 命令（`typecheck` / `lint` / `fmt`），也可将 oxlint / oxfmt 扩展接入保存时运行。

## 构建与部署

`pnpm run build` 输出 `dist/`。构建使用相对 URL（`vite.config.ts` 中 `base: './'`），产物可部署到任意目录层级（域名根路径、GitHub Pages 子路径、itch.io 等）。

## 注意事项与踩坑记录

[experiences.md](./experiences.md) 记录了初始化阶段的全部踩坑，包括：create-playcanvas 在 pnpm 下的正确传参方式、TypeScript 7 与工具链的兼容取舍、PCUI 样式导入、`<pc-light type="point">` 非法枚举值导致的静默回退等，建议后续维护前先通读。

## 延伸阅读

- [迷宫 AI 接入说明与提示词模板](./src/ai/ai-api.md)
- [PlayCanvas Web Components 手册](https://developer.playcanvas.com/user-manual/web-components/)
- [Web Components 示例](https://playcanvas.github.io/web-components/examples)
- [Vite 文档](https://vite.dev/)
- [TypeScript 文档](https://www.typescriptlang.org/docs/)
- [oxlint](https://oxc.rs/docs/guide/usage/linter.html) / [oxfmt](https://oxc.rs/docs/guide/usage/formatter.html)
