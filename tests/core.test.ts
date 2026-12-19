import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer, type ViteDevServer } from 'vite';

import type * as HexModule from '../src/hex';
import type * as MazeModule from '../src/maze';
import type * as MazeStyleModule from '../src/maze-style';

let server: ViteDevServer;
let hex: typeof HexModule;
let mazeMod: typeof MazeModule;
let mazeStyle: typeof MazeStyleModule;

before(async () => {
    server = await createServer({
        server: { middlewareMode: true },
        appType: 'custom',
        logLevel: 'silent',
    });
    hex = (await server.ssrLoadModule('/src/hex.ts')) as typeof HexModule;
    mazeMod = (await server.ssrLoadModule('/src/maze.ts')) as typeof MazeModule;
    mazeStyle = (await server.ssrLoadModule('/src/maze-style.ts')) as typeof MazeStyleModule;
});

after(async () => {
    await server?.close();
});

test('normalizeHex validates and uppercases 4-digit hex codes', () => {
    assert.equal(hex.normalizeHex('a1b2'), 'A1B2');
    assert.equal(hex.normalizeHex(' #0f9c '), '0F9C');
    assert.equal(hex.normalizeHex('123'), null);
    assert.equal(hex.normalizeHex('12345'), null);
    assert.equal(hex.normalizeHex('GGGG'), null);
});

test('randomHex and createHexRng are deterministic and bounded', () => {
    assert.equal(
        hex.randomHex(() => 0),
        '0000',
    );
    assert.equal(
        hex.randomHex(() => 0.999999),
        'FFFF',
    );

    const a = hex.createHexRng('BEEF', 0x42);
    const b = hex.createHexRng('BEEF', 0x42);
    for (let i = 0; i < 20; i++) {
        const va = a();
        const vb = b();
        assert.equal(va, vb);
        assert.ok(va >= 0 && va < 1);
    }

    const items = ['north', 'south', 'east', 'west'] as const;
    assert.equal(
        hex.pick(items, () => 0),
        'north',
    );
    assert.equal(
        hex.pick(items, () => 0.99),
        'west',
    );
    assert.equal(
        hex.range(10, 20, () => 0.5),
        15,
    );
});

test('generateMaze is deterministic, connected, and matches findShortestPath', () => {
    const maze1 = mazeMod.generateMaze(13, 13, hex.createHexRng('A1B2', 1));
    const maze2 = mazeMod.generateMaze(13, 13, hex.createHexRng('A1B2', 1));

    assert.deepEqual(maze1.horizontal, maze2.horizontal);
    assert.deepEqual(maze1.vertical, maze2.vertical);
    assert.equal(maze1.solutionSteps, maze2.solutionSteps);

    const path = mazeMod.findShortestPath(maze1, 0, 0);
    assert.equal(path.length, maze1.solutionSteps);
    assert.deepEqual(path[path.length - 1], { x: 12, y: 12 });

    let cx = 0;
    let cy = 0;
    for (const step of path) {
        const dx = step.x - cx;
        const dy = step.y - cy;
        assert.equal(Math.abs(dx) + Math.abs(dy), 1);
        const dir = dx === 1 ? 'east' : dx === -1 ? 'west' : dy === 1 ? 'south' : 'north';
        assert.equal(mazeMod.canMove(maze1, cx, cy, dir), true);
        cx = step.x;
        cy = step.y;
    }

    // Verify full reachability from (0, 0).
    for (let y = 0; y < maze1.height; y++) {
        for (let x = 0; x < maze1.width; x++) {
            if (x === 0 && y === 0) continue;
            assert.ok(mazeMod.findShortestPath(maze1, 0, 0, x, y).length > 0, `cell (${x},${y}) unreachable`);
        }
    }
});

test('optimizeMazeLongestShortestPath preserves connectivity and does not shorten solution', () => {
    const maze = mazeMod.generateMaze(9, 9, hex.createHexRng('C3D4', 2), 0.35, 0);
    const beforeLen = mazeMod.findShortestPath(maze, 0, 0).length;

    const edits = mazeMod.optimizeMazeLongestShortestPath(maze, 10);
    assert.ok(edits >= 0 && edits <= 10);

    const afterLen = mazeMod.findShortestPath(maze, 0, 0).length;
    assert.ok(afterLen >= beforeLen);

    for (let y = 0; y < maze.height; y++) {
        for (let x = 0; x < maze.width; x++) {
            if (x === 0 && y === 0) continue;
            assert.ok(
                mazeMod.findShortestPath(maze, 0, 0, x, y).length > 0,
                `cell (${x},${y}) unreachable after optimize`,
            );
        }
    }
});

test('mazeStyleFromHex is deterministic and enables flashlight only at night', () => {
    const styleA = mazeStyle.mazeStyleFromHex('1a2b');
    const styleB = mazeStyle.mazeStyleFromHex('1A2B');
    assert.deepEqual(styleA, styleB);
    assert.equal(styleA.hex, '1A2B');
    assert.ok(['morning', 'noon', 'night'].includes(styleA.timeOfDay));

    const summary = mazeStyle.describeMazeStyle(styleA);
    assert.ok(summary.includes(styleA.themeName));
    if (styleA.timeOfDay === 'night') {
        assert.equal(styleA.flashlightEnabled, true);
        assert.ok(summary.includes('手电筒'));
    } else {
        assert.equal(styleA.flashlightEnabled, false);
        assert.ok(!summary.includes('手电筒'));
    }
});
