# AGENTS.md

PlayCanvas + TypeScript + Vite app using `@playcanvas/web-components`.

## Commands

- `pnpm run dev` / `pnpm run start` — dev server / preview production build (both open browser)
- `pnpm run typecheck` — TypeScript check for both app (`tsconfig.json`) and tests (`tests/tsconfig.json`)
- `pnpm run lint` (`lint:fix`) / `pnpm run fmt` (`fmt:fix`) — oxlint / oxfmt
- `pnpm run test` — Node.js built-in test runner (`tests/*.test.ts`)
- `pnpm run build` — output to `dist/`
- **Before finishing:** `pnpm run typecheck`, `pnpm run lint`, and `pnpm run build` must all pass.

## Layout

- `index.html` — `<pc-app>` / `<pc-scene>` / `<pc-entity>` scene graph
- `src/`
  - `main.ts` — entry point, entity wiring, scripts, game modes (play / spectate / maze lab), input
  - `maze.ts` — maze generation (recursive backtracker + braiding + shortest-path lengthening optimization) & BFS helpers
  - `hex.ts` — 4-digit HEX seed parsing & deterministic PRNG (`createHexRng`)
  - `maze-style.ts` — procedural theme & style preset derived from HEX seed
  - `textures.ts` — procedural Canvas textures (walls, perimeter fortress, graffiti, floor, sun, moon)
  - `character.ts` — procedural 3D character mesh & animation rig (normal / tall / scientist body types)
  - `paint-trail.ts` — painted trail footprints / ground markers behind characters
  - `start-scene.ts` — 3D start screen scene (plaque, arch, atmosphere)
  - `spectate-lineup.ts` — multi-AI lineup / starting grid in spectate mode
  - `maze-lab.ts` — interactive Maze Lab panel for inspecting optimization steps
  - `hud.ts` — PCUI HUD panel (timer, steps, difficulty, camera, seed/style, d-pad)
  - `dice-overlay.ts` — right-side AI card, thought & dice overlay in spectate mode
  - `settings-modal.ts` — settings modal dialog
  - `style.css` — page, HUD, modals, and overlay styles
  - `inspector.ts` / `inspector.css` — dev-only PlayCanvas Inspector injection (via `vite.config.ts`)
  - `ai/` — AI framework (`ai-api.d.ts`, `ai-api.md`, `registry.ts`, `runner.ts`, `dice.ts`, `benchmark.ts`, `benchmark-modal.ts`, `explorer-ai.ts`, and `impl/*.ts`)
- `tests/` — unit tests (`core.test.ts`, `ai-benchmark.test.ts`)
- `public/` — static assets copied as-is

## Conventions

- **Strict TS:** unused locals and parameters are errors.
- **Attributes:** always strings (see `node_modules/@playcanvas/web-components/dist/custom-elements.json`).
- **Bundled scripts:** wait for `whenReady()` and attach to `.entity` in `src/main.ts`—do not use `<pc-script-instance name="...">`.
- **Pointer events:** `<pc-app>` dispatches pointer events onto `<pc-entity>` elements that have listeners.
- **Asset URLs:** `base: './'` is set in `vite.config.ts`; reference `public/` files as `./file`, not `/file`.
- **AI implementations:** live in `src/ai/impl/`, import types from `'../ai-api'`, never use `Math.random()` (use `await ctx.rollDice()`), and register in `src/ai/registry.ts`. See `src/ai/ai-api.md`.
- **Reuse engine utilities:** check `playcanvas/scripts/esm/` before writing custom camera/character scripts. Engine types: `node_modules/playcanvas/build/playcanvas.d.ts`; docs: <https://developer.playcanvas.com/user-manual/web-components/llms.txt>.
