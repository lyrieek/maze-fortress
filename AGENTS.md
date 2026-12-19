# AGENTS.md

PlayCanvas + TypeScript + Vite app using `@playcanvas/web-components`.

## Commands

- `pnpm run dev` / `pnpm run start` — dev server / preview production build (both open browser)
- `pnpm run typecheck` / `pnpm run lint` (`lint:fix`) / `pnpm run fmt` (`fmt:fix`)
- `pnpm run build` — output to `dist/`
- **Before finishing:** `pnpm run typecheck`, `pnpm run lint`, and `pnpm run build` must all pass.

## Layout

- `index.html` — `<pc-app>` / `<pc-scene>` / `<pc-entity>` scene graph
- `src/` — `main.ts` (scripts & input), `maze.ts` (maze generation), `hud.ts` (PCUI panel), `style.css`, `inspector.ts` (dev-only via `vite.config.ts`)
- `public/` — static assets copied as-is

## Conventions

- **Strict TS:** unused locals and parameters are errors.
- **Attributes:** always strings (see `node_modules/@playcanvas/web-components/dist/custom-elements.json`).
- **Bundled scripts:** wait for `whenReady()` and attach to `.entity` in `src/main.ts`—do not use `<pc-script-instance name="...">`.
- **Pointer events:** `<pc-app>` dispatches pointer events onto `<pc-entity>` elements that have listeners.
- **Asset URLs:** `base: './'` is set in `vite.config.ts`; reference `public/` files as `./file`, not `/file`.
- **Reuse engine utilities:** check `playcanvas/scripts/esm/` before writing custom camera/character scripts. Engine types: `node_modules/playcanvas/build/playcanvas.d.ts`; docs: <https://developer.playcanvas.com/user-manual/web-components/llms.txt>.
