import {
    ADDRESS_REPEAT,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    PIXELFORMAT_RGBA8,
    Texture,
    type GraphicsDevice,
} from 'playcanvas';

import { createHexRng } from './hex';
import type { MazeStyleParams } from './maze-style';

function hexToRgb(hex: string): [number, number, number] {
    const clean = hex.replace('#', '');
    const n = parseInt(clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shadeRgb([r, g, b]: [number, number, number], factor: number, alpha = 1): string {
    const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v * factor)));
    return `rgba(${clamp(r)}, ${clamp(g)}, ${clamp(b)}, ${alpha})`;
}

function canvasToTexture(device: GraphicsDevice, canvas: HTMLCanvasElement, repeat = true): Texture {
    const texture = new Texture(device, {
        width: canvas.width,
        height: canvas.height,
        format: PIXELFORMAT_RGBA8,
        mipmaps: true,
        minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: FILTER_LINEAR,
        addressU: repeat ? ADDRESS_REPEAT : 1,
        addressV: repeat ? ADDRESS_REPEAT : 1,
    });
    texture.setSource(canvas);
    return texture;
}

function addGrain(ctx: CanvasRenderingContext2D, size: number, rng: () => number, count: number, strength: number) {
    for (let i = 0; i < count; i++) {
        const x = Math.floor(rng() * size);
        const y = Math.floor(rng() * size);
        const w = 1 + Math.floor(rng() * 3);
        const h = 1 + Math.floor(rng() * 2);
        const light = rng() > 0.5;
        ctx.fillStyle = light ? `rgba(255,255,255,${strength})` : `rgba(0,0,0,${strength * 1.25})`;
        ctx.fillRect(x, y, w, h);
    }
}

/** Generates a procedural wall texture with vertical gradient, top rim highlight, and masonry/stone pattern. */
export function createWallTexture(device: GraphicsDevice, style: MazeStyleParams): Texture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const rng = createHexRng(style.hex, 0x7a11);
    const rgb = hexToRgb(style.wallColor);

    // Vertical gradient: bright sunlit/moonlit top -> rich midtone -> darker ambient-occluded base.
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, shadeRgb(rgb, 1.14));
    grad.addColorStop(0.18, shadeRgb(rgb, 1.05));
    grad.addColorStop(0.7, shadeRgb(rgb, 0.92));
    grad.addColorStop(1, shadeRgb(rgb, 0.72));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    switch (style.wallPattern) {
        case 'masonry': {
            const rows = 4;
            const rowH = size / rows;
            for (let r = 0; r < rows; r++) {
                const y = r * rowH;
                const tint = 0.94 + rng() * 0.12;
                ctx.fillStyle = shadeRgb(rgb, tint, 0.22);
                ctx.fillRect(0, y + 2, size, rowH - 4);
                // Top bevel highlight per course
                ctx.fillStyle = 'rgba(255,255,255,0.12)';
                ctx.fillRect(0, y + 2, size, 3);
                // Mortar seam
                ctx.fillStyle = 'rgba(0,0,0,0.24)';
                ctx.fillRect(0, y, size, 2);
            }
            break;
        }
        case 'stone': {
            for (let i = 0; i < 10; i++) {
                const y = Math.floor(rng() * size);
                const h = 4 + Math.floor(rng() * 14);
                ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)';
                ctx.fillRect(0, y, size, h);
            }
            break;
        }
        case 'fluted': {
            const ribs = 8;
            const ribW = size / ribs;
            for (let i = 0; i < ribs; i++) {
                const x = i * ribW;
                const ribGrad = ctx.createLinearGradient(x, 0, x + ribW, 0);
                ribGrad.addColorStop(0, 'rgba(0,0,0,0.14)');
                ribGrad.addColorStop(0.35, 'rgba(255,255,255,0.09)');
                ribGrad.addColorStop(1, 'rgba(0,0,0,0.12)');
                ctx.fillStyle = ribGrad;
                ctx.fillRect(x, 14, ribW, size - 28);
            }
            break;
        }
        case 'panel': {
            ctx.strokeStyle = 'rgba(0,0,0,0.22)';
            ctx.lineWidth = 4;
            ctx.strokeRect(14, 18, size - 28, size - 36);
            ctx.strokeStyle = 'rgba(255,255,255,0.12)';
            ctx.lineWidth = 2;
            ctx.strokeRect(18, 22, size - 36, size - 44);
            break;
        }
    }

    // Crisp top cornice highlight & bottom grounding shadow
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(0, 0, size, 8);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, size - 10, size, 10);

    addGrain(ctx, size, rng, 900, 0.045);
    return canvasToTexture(device, canvas, true);
}

/**
 * Generates a distinctive, fortified outer perimeter wall texture matched to the current random maze style.
 * Features crenellated top battlements, reinforced mid-band molding, heavy plinth base, and style-matched masonry.
 */
export function createOuterWallTexture(device: GraphicsDevice, style: MazeStyleParams): Texture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const rng = createHexRng(style.hex, 0x5c2f);
    const rgb = hexToRgb(style.wallColor);
    const trimRgb = hexToRgb(style.sunColor);

    // Richer, slightly deeper fortress gradient to frame the interior maze clearly.
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, shadeRgb(rgb, 1.02));
    grad.addColorStop(0.16, shadeRgb(rgb, 0.88));
    grad.addColorStop(0.72, shadeRgb(rgb, 0.74));
    grad.addColorStop(1, shadeRgb(rgb, 0.52));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Reinforced pattern matched to the active random wallPattern.
    switch (style.wallPattern) {
        case 'masonry': {
            const rows = 4;
            const rowH = (size - 48) / rows;
            for (let r = 0; r < rows; r++) {
                const y = 26 + r * rowH;
                const offset = (r % 2) * 32;
                const blockW = 64;
                for (let x = -offset; x < size; x += blockW) {
                    const tint = 0.84 + rng() * 0.22;
                    ctx.fillStyle = shadeRgb(rgb, tint, 0.34);
                    ctx.fillRect(x + 2, y + 2, blockW - 4, rowH - 4);
                    ctx.fillStyle = 'rgba(255,255,255,0.14)';
                    ctx.fillRect(x + 2, y + 2, blockW - 4, 3);
                    ctx.fillStyle = 'rgba(0,0,0,0.34)';
                    ctx.fillRect(x, y, blockW, 3);
                    ctx.fillRect(x, y, 3, rowH);
                }
            }
            break;
        }
        case 'stone': {
            for (let i = 0; i < 14; i++) {
                const y = 24 + Math.floor(rng() * (size - 52));
                const h = 6 + Math.floor(rng() * 14);
                ctx.fillStyle = rng() > 0.45 ? 'rgba(0,0,0,0.14)' : shadeRgb(rgb, 1.15, 0.14);
                ctx.fillRect(0, y, size, h);
            }
            // Subtle vertical monolithic seams
            for (let x = 32; x < size; x += 64) {
                ctx.fillStyle = 'rgba(0,0,0,0.22)';
                ctx.fillRect(x, 26, 2, size - 52);
                ctx.fillStyle = 'rgba(255,255,255,0.08)';
                ctx.fillRect(x + 2, 26, 1, size - 52);
            }
            break;
        }
        case 'fluted': {
            const pillars = 4;
            const pillarW = size / pillars;
            for (let i = 0; i < pillars; i++) {
                const x = i * pillarW;
                const pGrad = ctx.createLinearGradient(x, 0, x + pillarW, 0);
                pGrad.addColorStop(0, 'rgba(0,0,0,0.28)');
                pGrad.addColorStop(0.2, shadeRgb(rgb, 1.08, 0.16));
                pGrad.addColorStop(0.55, 'rgba(255,255,255,0.08)');
                pGrad.addColorStop(0.85, 'rgba(0,0,0,0.16)');
                pGrad.addColorStop(1, 'rgba(0,0,0,0.3)');
                ctx.fillStyle = pGrad;
                ctx.fillRect(x, 26, pillarW, size - 52);
            }
            break;
        }
        case 'panel': {
            for (const x of [12, 134]) {
                ctx.fillStyle = 'rgba(0,0,0,0.2)';
                ctx.fillRect(x, 38, 110, size - 82);
                ctx.strokeStyle = 'rgba(255,255,255,0.18)';
                ctx.lineWidth = 3;
                ctx.strokeRect(x + 4, 42, 102, size - 90);
                ctx.strokeStyle = shadeRgb(trimRgb, 0.9, 0.25);
                ctx.lineWidth = 2;
                ctx.strokeRect(x + 12, 50, 86, size - 106);
                // Corner rivets
                ctx.fillStyle = shadeRgb(trimRgb, 1.0, 0.45);
                for (const [rx, ry] of [
                    [x + 10, 48],
                    [x + 98, 48],
                    [x + 10, size - 54],
                    [x + 98, size - 54],
                ]) {
                    ctx.beginPath();
                    ctx.arc(rx, ry, 3, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
            break;
        }
    }

    // Alternating battlement / crenellation cornice band along top
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    ctx.fillRect(0, 0, size, 26);
    const merlonW = 32;
    for (let x = 0; x < size; x += merlonW * 2) {
        ctx.fillStyle = shadeRgb(rgb, 1.12, 0.95);
        ctx.fillRect(x + 2, 2, merlonW - 4, 18);
        ctx.fillStyle = 'rgba(255,255,255,0.24)';
        ctx.fillRect(x + 2, 2, merlonW - 4, 3);
    }
    // Thin style-tinted highlight trim line below battlements
    ctx.fillStyle = shadeRgb(trimRgb, 1.0, 0.36);
    ctx.fillRect(0, 22, size, 4);

    // Mid-wall horizontal fortress belt
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.fillRect(0, 118, size, 12);
    ctx.fillStyle = shadeRgb(trimRgb, 0.95, 0.24);
    ctx.fillRect(0, 121, size, 3);

    // Heavy darkened stone plinth base
    ctx.fillStyle = 'rgba(0,0,0,0.36)';
    ctx.fillRect(0, size - 24, size, 24);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(0, size - 24, size, 3);

    addGrain(ctx, size, rng, 1200, 0.055);
    return canvasToTexture(device, canvas, true);
}

/** Generates a seamless tileable floor texture with per-tile bevel gradients and stone grain. */
export function createFloorTexture(device: GraphicsDevice, style: MazeStyleParams): Texture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const rng = createHexRng(style.hex, 0x3b9d);
    const rgb = hexToRgb(style.floorColor);

    ctx.fillStyle = shadeRgb(rgb, 0.88);
    ctx.fillRect(0, 0, size, size);

    const drawBevelTile = (x: number, y: number, w: number, h: number, shade: number) => {
        const g = ctx.createRadialGradient(x + w / 2, y + h / 2, w * 0.1, x + w / 2, y + h / 2, w * 0.72);
        g.addColorStop(0, shadeRgb(rgb, shade * 1.1));
        g.addColorStop(1, shadeRgb(rgb, shade * 0.88));
        ctx.fillStyle = g;
        ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(x + 2, y + 2, w - 4, 2);
        ctx.fillRect(x + 2, y + 2, 2, h - 4);
        ctx.fillStyle = 'rgba(0,0,0,0.2)';
        ctx.fillRect(x + 2, y + h - 4, w - 4, 2);
        ctx.fillRect(x + w - 4, y + 2, 2, h - 4);
    };

    switch (style.floorPattern) {
        case 'tiles': {
            drawBevelTile(0, 0, size, size, 1.0);
            break;
        }
        case 'checker': {
            const half = size / 2;
            drawBevelTile(0, 0, half, half, 1.06);
            drawBevelTile(half, 0, half, half, 0.92);
            drawBevelTile(0, half, half, half, 0.92);
            drawBevelTile(half, half, half, half, 1.06);
            break;
        }
        case 'cobble': {
            const step = size / 3;
            for (let r = 0; r < 3; r++) {
                for (let c = 0; c < 3; c++) {
                    drawBevelTile(c * step, r * step, step, step, 0.92 + rng() * 0.16);
                }
            }
            break;
        }
        case 'slate': {
            const rowH = size / 2;
            const colW = size / 2;
            drawBevelTile(0, 0, colW, rowH, 1.03);
            drawBevelTile(colW, 0, colW, rowH, 0.95);
            drawBevelTile(-colW / 2, rowH, colW, rowH, 0.97);
            drawBevelTile(colW / 2, rowH, colW, rowH, 1.04);
            drawBevelTile(colW * 1.5, rowH, colW, rowH, 0.97);
            break;
        }
    }

    addGrain(ctx, size, rng, 1100, 0.045);
    return canvasToTexture(device, canvas, true);
}

/** Generates a soft cratered moon surface texture. */
export function createMoonTexture(device: GraphicsDevice): Texture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const rng = createHexRng('A4C8', 0x19d3);

    const grad = ctx.createRadialGradient(size * 0.38, size * 0.35, 6, size * 0.5, size * 0.5, size * 0.6);
    grad.addColorStop(0, '#f4f8ff');
    grad.addColorStop(0.65, '#d6e4ff');
    grad.addColorStop(1, '#9eb8eb');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 18; i++) {
        const cx = rng() * size;
        const cy = rng() * size;
        const r = 4 + rng() * 14;
        ctx.fillStyle = `rgba(110, 138, 190, ${0.12 + rng() * 0.16})`;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
    }

    return canvasToTexture(device, canvas, false);
}
