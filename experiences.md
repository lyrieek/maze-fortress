# 踩坑经验记录

本文记录初始化本项目（create-playcanvas 脚手架 + Vite + PlayCanvas Web Components + PCUI + TypeScript 7 + oxlint/oxfmt）过程中遇到的问题、根因和解法。按主题组织，每条包含「现象 / 原因 / 解法」。

## 1. create-playcanvas：pnpm 传参不要加 `--`

- **现象**：用 `pnpm create playcanvas@latest <目录> -- -f web-components -s blank` 初始化后，生成的 `src/main.ts` 竟然是直接用引擎 API（`AppBase`）的写法，`index.html` 里也没有 `<pc-app>`，和预期的 web-components 模板完全不是一回事，且没有任何报错。
- **原因**：create-playcanvas 的帮助明确写着「npm needs the `--` before the options. pnpm, yarn and bun take them without it.」给 pnpm 加 `--` 后参数被吞掉，CLI 在无终端环境下静默使用默认值（`engine` 格式）继续脚手架。
- **解法**：pnpm 直接传参：`pnpm create playcanvas@latest . -f web-components -s blank --no-skills`。另外，脚手架无终端时不会报错而是取默认，所以**生成后必须检查产物**：`package.json` 里应有 `@playcanvas/web-components` 依赖、`index.html` 应有 `<pc-app>`。

```bash
pnpm create playcanvas@latest . -f web-components -s blank --no-skills
```

## 2. 模板锁定旧版本

- 官方模板默认锁 `typescript ~6.0.3`、`@playcanvas/web-components ^0.30.0`。先用 `npm view <pkg> dist-tags` 确认各包最新版本，再 `pnpm add` 升级到目标版本。本项目最终：`playcanvas 2.24.4`、`@playcanvas/web-components 0.32.0`、`@playcanvas/pcui 6.2.0`、`typescript 7.0.2`、`vite 8.4.2`。

## 3. TypeScript 7 与 typescript-eslint 冲突

- **现象**：把 typescript 升到 7.0.2 后 `tsc --noEmit` 完全正常，但 `eslint` 直接崩溃：`typescript-eslint does not support TS 7.0`（8.75 版 peer 要求 `>=4.8.4 <6.1.0`，且有硬性版本检查，不是警告可忽略的）。
- **原因**：TS7 是原生编译器，其 npm 包不再提供旧的 JS API；typescript-eslint 依赖 TS 的 JS API 做类型感知 lint。微软官方博客给的方案是「side-by-side」：工具链继续用 TS6 的 API，根依赖保留 TS7 供 `tsc` 使用。
- **踩坑中的坑**：pnpm 12 不再读取 `package.json` 里的 `"pnpm"` 字段（会报 `The "pnpm" field in package.json is no longer read`），overrides 必须写在根目录 `pnpm-workspace.yaml` 的 `overrides:` 下。试过该路线后，最终采用更干净的方案：**弃用 ESLint/Prettier，改用 oxlint + oxfmt**（均为 Rust 工具链，不依赖 TS JS API），TS7 只负责类型检查，冲突随之消失。
- **解法**：`pnpm add -D oxlint oxfmt`，删除 `eslint.config.mjs`、`prettier.config.mjs`、`.prettierignore` 和 pnpm overrides；脚本为 `oxlint .` / `oxlint . --fix`、`oxfmt --check .` / `oxfmt .`；配置用 `.oxlintrc.json`、`.oxfmtrc.json`（oxfmt 前身风格对齐原 PlayCanvas 模板：`printWidth 120`、`tabWidth 4`、`singleQuote`、`trailingComma "all"`）。
- **附带问题**：脚手架的 `src/inspector.ts` 里有 `new Inspector(...)` 纯副作用写法，oxlint 会报 `no-new` 警告。在 `.oxlintrc.json` 的 `rules` 里加 `"no-new": "allow"` 即可（该写法对 Inspector 是故意为之）。

## 4. PCUI：必须导入样式，且没有 React 版的麻烦

- **现象**：HUD 面板渲染成「裸奔」的样子：标题和标签挤在一行、SelectInput 把所有选项平铺成文字、按钮是浏览器默认样式。
- **原因**：光装 `@playcanvas/pcui` 并 `new Panel(...)` 不会自动带样式，必须在入口处 `import '@playcanvas/pcui/styles'` 一次，CSS 由该 JS 入口运行时注入。
- **解法**：在 `src/hud.ts` 顶部加这一行 side-effect import。
- **版本选择**：`@playcanvas/pcui` 6.x 同时包含 DOM 组件版和 `react` 子路径；我们用 DOM 组件版（`Panel`/`Label`/`Button`/`SelectInput`/`BooleanInput`，`append` 到 DOM），其 peer 里的 react 只在用 React 子路径时才需要，pnpm 下不会被强制装进来。

## 5. PCUI Panel 的 `resizable: 'none'` 是非法值

- **现象**：控制台报错 `Invalid resizable value: must be one of ,top,right,bottom,left`。
- **原因**：默认空字符串即不可调整大小，`'none'` 不在枚举内。
- **解法**：直接省略 `resizable` 参数（用默认行为）。教训：PCUI 的可选参数很多是字符串枚举，写之前先查 `node_modules/@playcanvas/pcui/types/index.d.ts` 里的 Args 接口。

## 6. `<pc-light type="point">` 非法枚举值：静默回退成方向光，全场发绿

这是本次最难定位的一个问题，单独记录。

- **现象**：画面整体泛绿发白，地面呈薄荷绿，远处背景却是正常的深蓝灰。
- **排查过程**：先查材质（弥散色正确、无自发光、无环境贴图）；再在页面里逐个关灯验证，最终关掉两盏「点光源」后绿调消失。
- **原因**：`<pc-light>` 的 `type` 合法值是 `directional | omni | spot`，根本没有 `point`。传了非法值时，web-components 只在控制台打一条 warning，然后**回退成 directional**。于是两盏「点光源」变成了两盏无衰减的方向光，其中终点那盏强度 14 的绿色光全场泛滥——看起来就像雾/色调问题，极具误导性。
- **解法**：需要点光源时写 `type="omni"`；本项目最终直接移除了点光源（终点靠自发光材质 + 光柱即可），并给太阳光加大阴影分辨率、调 `shadow-bias`/`normal-offset-bias` 消除墙顶阴影条纹。
- **通用教训**：`@playcanvas/web-components` 对非法属性值是「警告 + 回退」，不抛错。遇到画面异常先看控制台 **warning** 而不是只看 error；所有元素的属性名/枚举值都应先查 `node_modules/@playcanvas/web-components/dist/custom-elements.json`（或 `dist/*.d.ts`），不要凭引擎常量名猜。比如 `ambient-light` 是**颜色**不是强度，写 `ambient-light="0.35"` 会被解析成黑色并警告。

## 7. 材质是异步创建的

- `<pc-material>` 的 `StandardMaterial` 要等应用就绪后才创建，`MaterialElement.get(id)` 早期可能返回 `undefined`。用一个轮询等待的 `materialById()` 帮助函数（最多 120 次 × 16ms），不要假设同步可用。

## 8. 移动手感卡顿：长按不能依赖系统 key-repeat

- **现象**：按住 WASD 移动一卡一卡的。
- **原因**：初版移动完全靠 `keydown` 重复事件喂队列，系统重复有约 500ms 的初始延迟，队列（上限 4）被抽干后角色停住，等下一次重复再走——必然顿挫。
- **解法**：维护一个按键栈（`keydown` 入栈、`keyup` 出栈、失焦清空，栈顶方向生效），`PlayerMover.heldDir` 持续提供方向，每帧由脚本消费；单次点击的队列步进保留作为补充。在此基础上加加速：同一方向持续移动计时，速度在约 2 秒内从 1× 升到 2×，换向或撞墙立即复位。
- **实现中踩到的引擎 API 差异**（都以类型错误形式暴露，修法是查 `playcanvas.d.ts`）：
    - `Vec3` 的距离方法是 `distance()`，不是想象中的 `distanceTo()`；
    - `Vec3.lerp(lhs, rhs, alpha)` 是三参数实例方法；
    - `Entity.findByName()` 返回 `GraphNode`，给到 `Entity` 类型变量需断言；
    - `entity.script.create(X)` 返回值可能为 `undefined`，`addComponent('script')` 后用非空断言；
    - PCUI `Container.append` 一次只能传一个元素，多参数会报 TS2554。

## 9. 墙太高会挡住玩家

- 墙高 1.7、50° 俯视角下，远角起点处的胶囊玩家会被其所在格南侧/东侧墙完全遮挡。把墙高降到 1.25 后恢复可见。线性光照下深色 albedo 也比直觉中更暗，需要实际看截图采样（可用截图文件 + PIL 取像素值）而不是凭感觉调色。

## 10. 无头浏览器验证的局限

- Playwright 无头 Chromium 里 rAF 被节流到约 1.2 FPS（缩小窗口、关阴影都没用），实时类测试（完整通关、帧率相关手感）的时间会被严重扭曲。
- 可行的替代验证：把状态暴露到调试钩子 `window.mazeGame`（格子坐标、步数、速度倍率、相机俯仰角、墙体数据），用评估脚本驱动 BFS 自动行走、轮询状态断言；同步触发的事件型功能（如中键拖动改俯仰角）用 CDP 真实鼠标事件验证，角度变化与像素数严格成比例。后者实测：拖动 160px，俯仰角 50° → 69.2°。
- 引擎 `dt` 有上限钳制，低 FPS 时游戏时间流逝会慢于真实时间，这也是无头环境下步进看起来「慢动作」的原因，与真机手感无关。

## 11. Vite dev server 命令锁

- 若已有该项目的 Vite 进程在跑，再启 `pnpm run dev` 会因 `vite:command-lock` 报错退出（提示可用期的 `--bypass-lock`）。先 `curl http://localhost:5173` 看服务的页面标题再决定是否复用。

## 12. 官方模板给编辑器的文件残留

- 按要求用 oxlint/oxfmt 替换后，记得同步删除 `eslint.config.mjs`、`prettier.config.mjs`、`.prettierignore`，并更新 `AGENTS.md` 与 README 中对应的命令说明（旧文档会误导后续维护者继续找这两个文件）。oxfmt 默认会读取 `.gitignore` 和 `.prettierignore`，删掉后者后用 `.gitignore` 兜底即可。
