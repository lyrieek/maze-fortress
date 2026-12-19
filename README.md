# Maze Fortress · 3D 迷宫

一个使用 Vite + PlayCanvas Web Components 构建的简单 3D 迷宫小游戏：从起点（橙色胶囊）出发，穿过随机生成的迷宫到达发光的绿色终点。界面（计时、步数、难度、视角）由 PCUI 面板驱动。

## 技术栈

| 类别              | 选型                                                         |
| ----------------- | ------------------------------------------------------------ |
| 构建              | Vite 8（`base: './'`，产物可在任意路径部署）                 |
| 引擎              | PlayCanvas 2.24                                              |
| 场景声明          | `@playcanvas/web-components` 0.32（`<pc-app>` 等自定义元素） |
| HUD               | `@playcanvas/pcui` 6.2（原生 DOM 组件）                      |
| 语言              | TypeScript 7（`tsc --noEmit`），严格模式                     |
| 包管理            | pnpm                                                         |
| 代码检查 / 格式化 | oxlint / oxfmt                                               |
| 运行时要求        | Node.js >= 22.23.2                                           |

## 功能

- **随机迷宫**：递归回溯算法生成完美迷宫（所有格子连通、任意两点间路径唯一），连续墙段会被合并成整块几何体以控制实体数量。
- **难度**：简单 9×9、中等 13×13、困难 17×17，在 PCUI 面板切换后立即重新生成。
- **计分**：首次移动开始计时；面板实时显示耗时、已走步数，以及该迷宫的最短解步数（BFS 计算）。
- **视角**：全景俯瞰与跟随视角两种模式可切换；中键拖动随时调整俯仰角（28°–82°）。
- **胜利**：走入终点格后显示用时与步数，按 R 或点「新迷宫」再来一局。

## 操作方式

| 操作                       | 说明                                                                          |
| -------------------------- | ----------------------------------------------------------------------------- |
| W A S D / 方向键           | 移动；**长按可加速**（持续约 2 秒速度提升至 2 倍，换向或撞墙复位）            |
| 面板箭头垫                 | 鼠标/触摸点击方向按钮移动                                                     |
| 鼠标中键拖动               | 调整相机俯仰角（俯瞰与跟随模式均有效）                                        |
| R                          | 生成新迷宫                                                                    |
| 面板「难度」「跟随视角」   | 切换迷宫大小、相机模式                                                        |
| <kbd>`</kbd>（开发服务器） | 开/关 PlayCanvas Inspector，<kbd>F9</kbd> 暂停、<kbd>F10</kbd> 单步（仅 dev） |

## 快速开始

```bash
pnpm install
pnpm run dev
```

开发服务器启动后会自动打开浏览器（默认 <http://localhost:5173>）。场景声明在 `index.html`，游戏逻辑在 `src/`。

## 命令一览

通过 `pnpm run <命令>` 执行：

| 命令        | 说明                                             |
| ----------- | ------------------------------------------------ |
| `dev`       | 启动 Vite 开发服务器并打开浏览器（含 Inspector） |
| `build`     | 构建生产版本到 `dist/`                           |
| `start`     | 预览生产构建并打开浏览器                         |
| `typecheck` | TypeScript 类型检查（`tsc --noEmit`）            |
| `lint`      | oxlint 检查                                      |
| `lint:fix`  | oxlint 自动修复                                  |
| `fmt`       | oxfmt 检查格式                                   |
| `fmt:fix`   | oxfmt 格式化                                     |

提交前建议依次运行 `pnpm run typecheck`、`pnpm run lint`、`pnpm run fmt`、`pnpm run build`。

## 项目结构

```
index.html            场景声明（<pc-app> / <pc-material> / 实体骨架）与 HUD 挂载点
src/
  main.ts             引擎接线：获取实体、挂载脚本、程序化生成墙体、游戏状态与输入
  maze.ts             迷宫生成算法与移动判定（纯逻辑，无引擎依赖）
  hud.ts              PCUI 面板构建（计时/步数/难度/视角/箭头垫）
  style.css           页面与 HUD 覆盖层样式
  inspector.ts        开发期 Inspector 接入（vite.config.ts 仅在 serve 时注入，生产不包含）
  vite-env.d.ts       Vite 类型与脚本模块声明
vite.config.ts        Vite 配置（相对路径、Inspector 注入插件）
.oxlintrc.json        oxlint 配置
.oxfmtrc.json         oxfmt 配置
experiences.md        初始化与开发过程中的踩坑记录
AGENTS.md             给编码代理（AI 助手）的项目说明
public/               静态资源目录，构建时原样拷贝（引用时用相对路径，如 ./model.glb）
```

## 实现要点

- **声明式 + 程序化混合**：相机、光照、材质、玩家与终点骨架在 `index.html` 中用自定义元素声明；迷宫墙体、地板尺寸等随迷宫变化的部分在 `src/main.ts` 中用引擎 API 程序化生成（挂到声明的 `maze` 容器实体下），材质仍复用声明的 `<pc-material>`（经 `MaterialElement.get(id)` 取用）。
- **脚本挂载方式**：经打包器导入的脚本（`PlayerMover` 网格移动、`CameraRig` 相机、`GoalPulse` 终点光柱旋转）通过 `whenReady()` 拿到元素后，用 `entity.script.create(...)` 挂载；`<pc-script-instance>` 只适用于运行时由 `<pc-asset>` 拉取的脚本，不要混用。
- **长按加速**：维护按键栈（最近按下方向优先），`PlayerMover` 每帧消费 `heldDir` 持续移动并累积保持时间驱动加速，脱离系统 key-repeat 的时序抖动。
- **相机俯仰**：`CameraRig` 以全局俯仰角参数化两种模式的目标位置，中键垂直拖动修改该角度并限幅。
- **调试钩子**：页面暴露 `window.mazeGame`（`state()` / `newMaze(n)` / `move(dir)`），可在控制台查看格子坐标、步数、计时、速度倍率与墙体数据并驱动移动。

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

- [PlayCanvas Web Components 手册](https://developer.playcanvas.com/user-manual/web-components/)
- [Web Components 示例](https://playcanvas.github.io/web-components/examples)
- [Vite 文档](https://vite.dev/)
- [TypeScript 文档](https://www.typescriptlang.org/docs/)
- [oxlint](https://oxc.rs/docs/guide/usage/linter.html) / [oxfmt](https://oxc.rs/docs/guide/usage/formatter.html)
