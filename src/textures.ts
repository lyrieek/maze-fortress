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
    return createTextureFromSource(device, canvas, repeat);
}

function createTextureFromSource(
    device: GraphicsDevice,
    canvas: HTMLCanvasElement,
    repeat = true,
): Texture {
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

function paintBaseWallCanvas(ctx: CanvasRenderingContext2D, size: number, style: MazeStyleParams) {
    const rng = createHexRng(style.hex, 0x7a11);
    const rgb = hexToRgb(style.wallColor);

    // 垂直渐变：受光面顶部偏亮 -> 中部主色调 -> 底部环境遮蔽偏暗。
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
                // 每层砖块的顶部倒角高光
                ctx.fillStyle = 'rgba(255,255,255,0.12)';
                ctx.fillRect(0, y + 2, size, 3);
                // 砂浆灰缝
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

    // 顶部檐口高光线与底部落地阴影
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(0, 0, size, 8);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, size - 10, size, 10);

    addGrain(ctx, size, rng, 900, 0.045);
}

/** 漫反射贴图与对应法线贴图组合。 */
export interface TextureSet {
    diffuse: Texture;
    normal: Texture;
}

/**
 * 以漫反射画布的亮度作为高度场，用 Sobel 算子推导切线空间法线贴图。
 * 灰缝、接缝等暗部会呈现凹陷，亮部呈现凸起，从而在不增加几何体的前提下提升表面立体感。
 * `wrap` 为 true 时采样边界环绕，保证平铺贴图无缝。
 */
function createNormalFromCanvas(
    device: GraphicsDevice,
    source: HTMLCanvasElement,
    strength: number,
    wrap = true,
): Texture {
    const w = source.width;
    const h = source.height;
    const srcData = source.getContext('2d')!.getImageData(0, 0, w, h).data;
    const height = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
        const o = i * 4;
        height[i] = (srcData[o] * 0.299 + srcData[o + 1] * 0.587 + srcData[o + 2] * 0.114) / 255;
    }

    const sample = (x: number, y: number) => {
        if (wrap) {
            x = (x + w) % w;
            y = (y + h) % h;
        } else {
            x = Math.max(0, Math.min(w - 1, x));
            y = Math.max(0, Math.min(h - 1, y));
        }
        return height[y * w + x];
    };

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const out = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            // Sobel 水平 / 垂直梯度
            const tl = sample(x - 1, y - 1);
            const t = sample(x, y - 1);
            const tr = sample(x + 1, y - 1);
            const l = sample(x - 1, y);
            const r = sample(x + 1, y);
            const bl = sample(x - 1, y + 1);
            const b = sample(x, y + 1);
            const br = sample(x + 1, y + 1);
            const dx = tr + 2 * r + br - (tl + 2 * l + bl);
            const dy = bl + 2 * b + br - (tl + 2 * t + tr);
            let nx = -dx * strength;
            let ny = dy * strength;
            let nz = 1;
            const len = Math.hypot(nx, ny, nz);
            nx /= len;
            ny /= len;
            nz /= len;
            const o = (y * w + x) * 4;
            out.data[o] = Math.round((nx * 0.5 + 0.5) * 255);
            out.data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
            out.data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
            out.data[o + 3] = 255;
        }
    }
    ctx.putImageData(out, 0, 0);
    return createTextureFromSource(device, canvas, wrap);
}

/** 生成带垂直渐变、顶部高光与砖石/石纹图案的程序化内墙贴图（含法线贴图）。 */
export function createWallTexture(device: GraphicsDevice, style: MazeStyleParams): TextureSet {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    paintBaseWallCanvas(ctx, size, style);
    return {
        diffuse: canvasToTexture(device, canvas, true),
        normal: createNormalFromCanvas(device, canvas, 2.4, true),
    };
}

const GRAFFITI_COLORS = [
    '#ff4d4f',
    '#ffd43b',
    '#f8fafc',
    '#38bdf8',
    '#ff6ec7',
    '#a3e635',
    '#fb923c',
    '#c084fc',
] as const;

/**
 * 生成带有歪斜手绘涂鸦、油漆滴落与径向喷溅效果的内墙贴图，
 * 涂鸦直接烘焙在基础墙面纹理上。
 */
export function createGraffitiWallTexture(
    device: GraphicsDevice,
    style: MazeStyleParams,
    text: string,
    seedHex: string,
): Texture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    paintBaseWallCanvas(ctx, size, style);

    const rng = createHexRng(seedHex, 0x8d43);
    const paintColor = GRAFFITI_COLORS[Math.floor(rng() * GRAFFITI_COLORS.length)];
    const chars = Array.from(text);
    const maxLineW = size * 0.72;
    const baseFontSize = Math.min(44, Math.max(22, Math.floor(maxLineW / Math.max(chars.length * 0.96, 1))));
    const totalW = chars.length * baseFontSize * 0.9;

    // 基于迷宫种子计算偏离中心的位置，避免涂鸦总是死板居中。
    const halfTextW = Math.min(size * 0.4, totalW * 0.5 + 10);
    const marginX = Math.min(halfTextW, size * 0.44);
    const maxOffsetX = Math.max(0, size * 0.5 - marginX - 6);
    const signX = rng() < 0.5 ? -1 : 1;
    const offsetX = signX * (maxOffsetX * (0.35 + rng() * 0.65));
    const maxOffsetY = Math.max(0, size * 0.25);
    const signY = rng() < 0.5 ? -1 : 1;
    const offsetY = signY * (maxOffsetY * (0.28 + rng() * 0.72));

    const centerX = Math.max(marginX, Math.min(size - marginX, size * 0.5 + offsetX));
    const centerY = Math.max(baseFontSize * 0.9, Math.min(size - baseFontSize * 0.95, size * 0.48 + offsetY));
    const tilt = (rng() - 0.5) * 0.36;

    // 文字背后大范围的柔和喷漆雾晕
    const mistGrad = ctx.createRadialGradient(centerX, centerY, 8, centerX, centerY, size * 0.4);
    mistGrad.addColorStop(0, `${paintColor}38`);
    mistGrad.addColorStop(0.65, `${paintColor}16`);
    mistGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = mistGrad;
    ctx.fillRect(0, 0, size, size);

    // 逐字施加轻微扭曲、倾斜与抖动，模拟仓促手绘涂鸦效果
    let cursorX = -totalW / 2 + baseFontSize * 0.45;

    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.rotate(tilt);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const dripPoints: Array<{ x: number; y: number }> = [];

    for (const ch of chars) {
        const jx = (rng() - 0.5) * 5;
        const jy = (rng() - 0.5) * 9;
        const rot = (rng() - 0.5) * 0.28;
        const skew = (rng() - 0.5) * 0.24;
        const sx = 0.92 + rng() * 0.22;
        const sy = 0.9 + rng() * 0.28;

        ctx.save();
        ctx.translate(cursorX + jx, jy);
        ctx.transform(sx, skew * 0.4, skew, sy, 0, 0);
        ctx.rotate(rot);

        ctx.font = `900 ${baseFontSize}px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", system-ui, sans-serif`;

        // 深色描边/阴影，保证在任意底色墙面上都清晰可读
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(4, baseFontSize * 0.16);
        ctx.strokeStyle = 'rgba(12, 10, 16, 0.72)';
        ctx.strokeText(ch, 1.5, 2);

        // 柔和的彩色外发光（喷漆飞溅晕染）
        ctx.shadowColor = paintColor;
        ctx.shadowBlur = 7;
        ctx.fillStyle = paintColor;
        ctx.fillText(ch, 0, 0);

        // 轻微错位的二次叠印，营造干刷粗糙感
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 0.42;
        ctx.fillText(ch, (rng() - 0.5) * 2.5, (rng() - 0.5) * 2.5);
        ctx.globalAlpha = 1;
        ctx.restore();

        if (rng() > 0.35) {
            dripPoints.push({
                x: centerX + (cursorX + jx) * Math.cos(tilt) - jy * Math.sin(tilt),
                y: centerY + (cursorX + jx) * Math.sin(tilt) + jy * Math.cos(tilt) + baseFontSize * 0.36,
            });
        }
        cursorX += baseFontSize * 0.9;
    }
    ctx.restore();

    // 涂鸦下方向下流淌的油漆滴痕
    ctx.fillStyle = paintColor;
    for (const pt of dripPoints) {
        const dripLen = 10 + rng() * 34;
        const dripW = 2 + rng() * 3.2;
        ctx.globalAlpha = 0.65 + rng() * 0.25;
        ctx.fillRect(pt.x - dripW / 2, pt.y, dripW, dripLen);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y + dripLen, dripW * 0.72, 0, Math.PI * 2);
        ctx.fill();
    }

    // 围绕文字分布的随机径向喷点与飞溅污渍
    for (let i = 0; i < 38; i++) {
        const angle = rng() * Math.PI * 2;
        const dist = 16 + rng() * size * 0.42;
        const sx = centerX + Math.cos(angle) * dist;
        const sy = centerY + Math.sin(angle) * dist;
        const r = 1 + rng() * (rng() > 0.85 ? 5.2 : 2.6);
        ctx.globalAlpha = 0.28 + rng() * 0.52;
        ctx.fillStyle = rng() > 0.2 ? paintColor : 'rgba(20, 14, 18, 0.55)';
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
    }

    // 叠加轻微风化颗粒，使涂鸦自然融入墙面质感
    ctx.globalAlpha = 1;
    addGrain(ctx, size, rng, 260, 0.05);
    return canvasToTexture(device, canvas, false);
}

/**
 * 生成与当前迷宫风格匹配的外围堡垒城墙贴图。
 * 包含顶部垛口、中部加固腰线、厚重石基座以及与内墙呼应的纹理。
 */
export function createOuterWallTexture(device: GraphicsDevice, style: MazeStyleParams): TextureSet {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const rng = createHexRng(style.hex, 0x5c2f);
    const rgb = hexToRgb(style.wallColor);
    const trimRgb = hexToRgb(style.sunColor);

    // 更深沉厚重的堡垒渐变，用于清晰框定内部迷宫区域。
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, shadeRgb(rgb, 1.02));
    grad.addColorStop(0.16, shadeRgb(rgb, 0.88));
    grad.addColorStop(0.72, shadeRgb(rgb, 0.74));
    grad.addColorStop(1, shadeRgb(rgb, 0.52));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // 根据当前随机到的 wallPattern 绘制加固版纹理图案。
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
            // 细微的整块巨石竖向接缝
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
                // 四角铆钉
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

    // 顶部交替排列的城垛/雉堞檐口带
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    ctx.fillRect(0, 0, size, 26);
    const merlonW = 32;
    for (let x = 0; x < size; x += merlonW * 2) {
        ctx.fillStyle = shadeRgb(rgb, 1.12, 0.95);
        ctx.fillRect(x + 2, 2, merlonW - 4, 18);
        ctx.fillStyle = 'rgba(255,255,255,0.24)';
        ctx.fillRect(x + 2, 2, merlonW - 4, 3);
    }
    // 垛口下方的细高光饰线（跟随主题色调）
    ctx.fillStyle = shadeRgb(trimRgb, 1.0, 0.36);
    ctx.fillRect(0, 22, size, 4);

    // 墙体中部的水平堡垒腰线
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.fillRect(0, 118, size, 12);
    ctx.fillStyle = shadeRgb(trimRgb, 0.95, 0.24);
    ctx.fillRect(0, 121, size, 3);

    // 厚重的深色石砌基座
    ctx.fillStyle = 'rgba(0,0,0,0.36)';
    ctx.fillRect(0, size - 24, size, 24);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(0, size - 24, size, 3);

    addGrain(ctx, size, rng, 1200, 0.055);
    return {
        diffuse: canvasToTexture(device, canvas, true),
        normal: createNormalFromCanvas(device, canvas, 3.0, true),
    };
}

/** 生成无缝平铺的地板贴图，含单砖倒角径向渐变与石材颗粒。 */
export function createFloorTexture(device: GraphicsDevice, style: MazeStyleParams): TextureSet {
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
    return {
        diffuse: canvasToTexture(device, canvas, true),
        normal: createNormalFromCanvas(device, canvas, 2.0, true),
    };
}

/** 生成温暖明亮的太阳圆盘贴图，含柔和米粒组织与临边昏暗效果。 */
export function createSunTexture(device: GraphicsDevice): Texture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const rng = createHexRng('F0B4', 0x42a7);
    const half = size / 2;

    const grad = ctx.createRadialGradient(half * 0.92, half * 0.88, size * 0.04, half, half, half);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.28, '#fff7cc');
    grad.addColorStop(0.58, '#ffd470');
    grad.addColorStop(0.84, '#ffa23d');
    grad.addColorStop(1, '#e86f1e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // 柔和的太阳对流元胞 / 明亮米粒组织
    for (let i = 0; i < 42; i++) {
        const angle = rng() * Math.PI * 2;
        const dist = rng() * half * 0.82;
        const cx = half + Math.cos(angle) * dist;
        const cy = half + Math.sin(angle) * dist;
        const r = 6 + rng() * 18;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        if (rng() > 0.38) {
            g.addColorStop(0, `rgba(255, 252, 224, ${0.14 + rng() * 0.16})`);
            g.addColorStop(1, 'rgba(255, 220, 120, 0)');
        } else {
            g.addColorStop(0, `rgba(214, 96, 28, ${0.08 + rng() * 0.12})`);
            g.addColorStop(1, 'rgba(214, 96, 28, 0)');
        }
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
    }

    // 柔和的明亮边缘微光
    ctx.strokeStyle = 'rgba(255, 238, 178, 0.24)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(half, half, half - 4, 0, Math.PI * 2);
    ctx.stroke();

    addGrain(ctx, size, rng, 650, 0.03);
    return canvasToTexture(device, canvas, false);
}

/** 生成带月海与环形山细节的月球表面贴图。 */
export function createMoonTexture(device: GraphicsDevice): Texture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const rng = createHexRng('A4C8', 0x19d3);
    const half = size / 2;

    const grad = ctx.createRadialGradient(size * 0.36, size * 0.34, 12, half, half, size * 0.56);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.45, '#e6efff');
    grad.addColorStop(0.78, '#c5d8fa');
    grad.addColorStop(1, '#8ea9de');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // 广阔的月海（柔和的深板岩色暗斑）
    const maria: Array<[number, number, number, number]> = [
        [0.34, 0.38, 36, 0.16],
        [0.54, 0.32, 28, 0.13],
        [0.64, 0.56, 32, 0.15],
        [0.38, 0.66, 24, 0.12],
        [0.24, 0.54, 18, 0.11],
    ];
    for (const [mx, my, mr, alpha] of maria) {
        const mg = ctx.createRadialGradient(mx * size, my * size, mr * 0.15, mx * size, my * size, mr);
        mg.addColorStop(0, `rgba(92, 118, 172, ${alpha})`);
        mg.addColorStop(1, 'rgba(92, 118, 172, 0)');
        ctx.fillStyle = mg;
        ctx.beginPath();
        ctx.arc(mx * size, my * size, mr, 0, Math.PI * 2);
        ctx.fill();
    }

    // 分层环形山：凹陷内底搭配明亮边缘高光
    for (let i = 0; i < 24; i++) {
        const cx = rng() * size;
        const cy = rng() * size;
        const r = 4 + rng() * 16;

        const craterGrad = ctx.createRadialGradient(cx - r * 0.2, cy - r * 0.2, r * 0.1, cx, cy, r);
        craterGrad.addColorStop(0, `rgba(105, 132, 186, ${0.14 + rng() * 0.12})`);
        craterGrad.addColorStop(0.76, `rgba(130, 158, 212, ${0.08 + rng() * 0.08})`);
        craterGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = craterGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = `rgba(255, 255, 255, ${0.16 + rng() * 0.14})`;
        ctx.lineWidth = Math.max(1, r * 0.12);
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.88, -Math.PI * 0.85, Math.PI * 0.15);
        ctx.stroke();
    }

    // 珍珠般柔和的边缘光泽
    ctx.strokeStyle = 'rgba(240, 248, 255, 0.25)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(half, half, half - 3, 0, Math.PI * 2);
    ctx.stroke();

    addGrain(ctx, size, rng, 700, 0.03);
    return canvasToTexture(device, canvas, false);
}
