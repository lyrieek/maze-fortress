import {
    ADDRESS_CLAMP_TO_EDGE,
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

function createTextureFromSource(device: GraphicsDevice, canvas: HTMLCanvasElement, repeat = true): Texture {
    const texture = new Texture(device, {
        width: canvas.width,
        height: canvas.height,
        format: PIXELFORMAT_RGBA8,
        mipmaps: true,
        minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: FILTER_LINEAR,
        addressU: repeat ? ADDRESS_REPEAT : ADDRESS_CLAMP_TO_EDGE,
        addressV: repeat ? ADDRESS_REPEAT : ADDRESS_CLAMP_TO_EDGE,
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

/** 漫反射、法线与粗糙度贴图组合（配合 `glossInvert = true` 使用）。 */
export interface TextureSet {
    diffuse: Texture;
    normal: Texture;
    gloss: Texture;
}

/**
 * 基于漫反射画布的亮度高度场生成简易粗糙度贴图（供 `glossInvert = true` 的 `glossMap` 使用）。
 * 暗部（砖缝、石缝、凹槽）映射到更高的粗糙度（哑光），亮部（砖面、石板中心）映射到更低的粗糙度，
 * 在阳光或路灯照射下呈现自然的材质对比。
 */
function createRoughnessFromCanvas(
    device: GraphicsDevice,
    source: HTMLCanvasElement,
    faceRoughness: number,
    seamRoughness: number,
    wrap = true,
): Texture {
    const w = source.width;
    const h = source.height;
    const srcData = source.getContext('2d')!.getImageData(0, 0, w, h).data;
    const lum = new Float32Array(w * h);
    let minL = 1;
    let maxL = 0;
    for (let i = 0; i < w * h; i++) {
        const o = i * 4;
        const v = (srcData[o] * 0.299 + srcData[o + 1] * 0.587 + srcData[o + 2] * 0.114) / 255;
        lum[i] = v;
        if (v < minL) minL = v;
        if (v > maxL) maxL = v;
    }
    const span = Math.max(0.08, maxL - minL);

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const out = ctx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
        const norm = Math.max(0, Math.min(1, (lum[i] - minL) / span));
        // 凹处更粗糙（seamRoughness），凸面略光滑（faceRoughness）
        const r = seamRoughness + (faceRoughness - seamRoughness) * Math.pow(norm, 0.85);
        const byte = Math.max(0, Math.min(255, Math.round(r * 255)));
        const o = i * 4;
        out.data[o] = byte;
        out.data[o + 1] = byte;
        out.data[o + 2] = byte;
        out.data[o + 3] = 255;
    }
    ctx.putImageData(out, 0, 0);
    return createTextureFromSource(device, canvas, wrap);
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

/** 生成带垂直渐变、顶部高光与砖石/石纹图案的程序化内墙贴图（含法线与粗糙度贴图）。 */
export function createWallTexture(device: GraphicsDevice, style: MazeStyleParams): TextureSet {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    paintBaseWallCanvas(ctx, size, style);
    const faceR = Math.max(0.54, style.wallRoughness - 0.14);
    const seamR = Math.min(0.98, style.wallRoughness + 0.12);
    return {
        diffuse: canvasToTexture(device, canvas, true),
        normal: createNormalFromCanvas(device, canvas, 2.4, true),
        gloss: createRoughnessFromCanvas(device, canvas, faceR, seamR, true),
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

    // 少量随机风化裂纹与碎角暗痕，与外墙 3D 崩角碎石相呼应
    for (let i = 0; i < 6; i++) {
        let cx = rng() * size;
        let cy = 28 + rng() * (size - 64);
        ctx.strokeStyle = 'rgba(0,0,0,0.28)';
        ctx.lineWidth = 1.2 + rng() * 1.1;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        const segs = 3 + Math.floor(rng() * 3);
        for (let s = 0; s < segs; s++) {
            cx += (rng() - 0.5) * 18;
            cy += 6 + rng() * 12;
            ctx.lineTo(cx, cy);
        }
        ctx.stroke();
    }

    addGrain(ctx, size, rng, 1200, 0.055);
    const faceR = Math.max(0.56, style.wallRoughness - 0.1);
    const seamR = Math.min(0.98, style.wallRoughness + 0.14);
    return {
        diffuse: canvasToTexture(device, canvas, true),
        normal: createNormalFromCanvas(device, canvas, 3.0, true),
        gloss: createRoughnessFromCanvas(device, canvas, faceR, seamR, true),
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
    const faceR = Math.max(0.62, style.floorRoughness - 0.22);
    const seamR = Math.min(0.99, style.floorRoughness + 0.05);
    return {
        diffuse: canvasToTexture(device, canvas, true),
        normal: createNormalFromCanvas(device, canvas, 2.0, true),
        gloss: createRoughnessFromCanvas(device, canvas, faceR, seamR, true),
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

/** 混合两个 HEX 颜色（`t` 为 0 时返回 `a`，1 时返回 `b`）。 */
function mixRgb(a: [number, number, number], b: [number, number, number], t: number): string {
    const r = Math.round(a[0] + (b[0] - a[0]) * t);
    const g = Math.round(a[1] + (b[1] - a[1]) * t);
    const bl = Math.round(a[2] + (b[2] - a[2]) * t);
    return `rgb(${r}, ${g}, ${bl})`;
}

/**
 * 生成等距柱状天空渐变穹顶贴图（水平无缝、垂直夹边）。
 * 晨曦呈现冷蓝天顶至暖桃/金橙地平线过渡，正午为清澈蔚蓝至浅雾地平线，
 * 夜晚为深靛天顶至冷蓝微亮地平线并点缀极淡的远空星尘。
 */
export function createSkyDomeTexture(device: GraphicsDevice, style: MazeStyleParams): Texture {
    const w = 512;
    const h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const rng = createHexRng(style.hex, 0x5c91);

    const skyRgb = hexToRgb(style.skyColor);
    const sunRgb = hexToRgb(style.sunColor);
    const fogRgb = hexToRgb(style.fogColor);

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    if (style.timeOfDay === 'morning') {
        grad.addColorStop(0.0, mixRgb([56, 86, 138], skyRgb, 0.35));
        grad.addColorStop(0.24, mixRgb([96, 128, 168], skyRgb, 0.55));
        grad.addColorStop(0.42, mixRgb([214, 178, 152], sunRgb, 0.28));
        grad.addColorStop(0.5, mixRgb([246, 196, 148], sunRgb, 0.42));
        grad.addColorStop(0.57, mixRgb(fogRgb, [186, 156, 138], 0.35));
        grad.addColorStop(0.75, shadeRgb(fogRgb, 0.72));
        grad.addColorStop(1.0, shadeRgb(fogRgb, 0.45));
    } else if (style.timeOfDay === 'noon') {
        grad.addColorStop(0.0, mixRgb([44, 92, 162], skyRgb, 0.28));
        grad.addColorStop(0.26, mixRgb([84, 136, 198], skyRgb, 0.45));
        grad.addColorStop(0.44, mixRgb([164, 198, 228], fogRgb, 0.38));
        grad.addColorStop(0.52, mixRgb(fogRgb, [216, 232, 246], 0.42));
        grad.addColorStop(0.62, mixRgb(fogRgb, [120, 148, 178], 0.2));
        grad.addColorStop(1.0, shadeRgb(fogRgb, 0.52));
    } else {
        grad.addColorStop(0.0, '#040712');
        grad.addColorStop(0.24, mixRgb([8, 14, 32], skyRgb, 0.35));
        grad.addColorStop(0.44, mixRgb([22, 36, 68], fogRgb, 0.45));
        grad.addColorStop(0.52, mixRgb([34, 52, 88], fogRgb, 0.55));
        grad.addColorStop(0.64, mixRgb([12, 18, 34], fogRgb, 0.5));
        grad.addColorStop(1.0, '#04070f');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // 地平线柔和的大气散射辉光条（晨曦更温暖明显，正午轻盈，夜晚淡冷）
    const glowY = h * 0.49;
    const glowBands = style.timeOfDay === 'morning' ? 4 : 2;
    for (let i = 0; i < glowBands; i++) {
        const cx = rng() * w;
        const rx = 90 + rng() * 140;
        const ry = 22 + rng() * 24;
        const alpha = style.timeOfDay === 'morning' ? 0.22 : style.timeOfDay === 'noon' ? 0.1 : 0.08;
        const color = style.timeOfDay === 'night' ? '120, 158, 224' : `${sunRgb[0]}, ${sunRgb[1]}, ${sunRgb[2]}`;
        // 在 x 和 x±w 处绘制，保证水平无缝环绕
        for (const shift of [-w, 0, w]) {
            ctx.save();
            ctx.translate(cx + shift, glowY);
            ctx.scale(1, ry / rx);
            const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
            rg.addColorStop(0, `rgba(${color}, ${alpha})`);
            rg.addColorStop(1, `rgba(${color}, 0)`);
            ctx.fillStyle = rg;
            ctx.beginPath();
            ctx.arc(0, 0, rx, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
    }

    // 夜晚穹顶上半球补充微弱星尘
    if (style.timeOfDay === 'night') {
        for (let i = 0; i < 160; i++) {
            const x = rng() * w;
            const y = rng() * (h * 0.46);
            const fade = 1 - y / (h * 0.46);
            const r = 0.4 + rng() * 1.1;
            const a = (0.2 + rng() * 0.65) * fade;
            ctx.fillStyle = rng() > 0.25 ? `rgba(220, 234, 255, ${a})` : `rgba(255, 238, 194, ${a})`;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    const texture = new Texture(device, {
        width: w,
        height: h,
        format: PIXELFORMAT_RGBA8,
        mipmaps: false,
        minFilter: FILTER_LINEAR,
        magFilter: FILTER_LINEAR,
        addressU: ADDRESS_REPEAT,
        addressV: ADDRESS_CLAMP_TO_EDGE,
    });
    texture.setSource(canvas);
    return texture;
}

/**
 * 生成与外围城墙协调的切石压顶/城垛贴图（含法线与粗糙度贴图），
 * 避免城垛与塔楼压顶呈现纯色无纹理的粗糙方块感。
 */
export function createFortressTrimTexture(device: GraphicsDevice, style: MazeStyleParams): TextureSet {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const rng = createHexRng(style.hex, 0x9b4e);
    const rgb = hexToRgb(style.wallColor);
    const sunRgb = hexToRgb(style.sunColor);

    // 略深沉稳的切石底色，顶部微亮受光、底部略暗贴合外墙
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, mixRgb(rgb, sunRgb, 0.14));
    grad.addColorStop(0.22, shadeRgb(rgb, 0.92));
    grad.addColorStop(0.8, shadeRgb(rgb, 0.78));
    grad.addColorStop(1, shadeRgb(rgb, 0.62));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // 交错粗切石块与柔和倒角边
    const rows = 2;
    const rowH = size / rows;
    const blockW = 128;
    for (let r = 0; r < rows; r++) {
        const y = r * rowH;
        const offset = (r % 2) * 64;
        for (let x = -offset; x < size; x += blockW) {
            const tint = 0.88 + rng() * 0.18;
            ctx.fillStyle = shadeRgb(rgb, tint, 0.28);
            ctx.fillRect(x + 3, y + 3, blockW - 6, rowH - 6);
            // 顶部受光倒角线
            ctx.fillStyle = 'rgba(255,255,255,0.16)';
            ctx.fillRect(x + 3, y + 3, blockW - 6, 4);
            // 石缝阴影
            ctx.fillStyle = 'rgba(0,0,0,0.32)';
            ctx.fillRect(x, y, blockW, 3);
            ctx.fillRect(x, y, 3, rowH);
        }
    }

    // 顶部压顶高光与底部落影
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(0, 0, size, 6);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(0, size - 8, size, 8);

    addGrain(ctx, size, rng, 1100, 0.055);
    const faceR = Math.max(0.6, style.wallRoughness - 0.08);
    const seamR = Math.min(0.98, style.wallRoughness + 0.12);
    return {
        diffuse: canvasToTexture(device, canvas, true),
        normal: createNormalFromCanvas(device, canvas, 2.6, true),
        gloss: createRoughnessFromCanvas(device, canvas, faceR, seamR, true),
    };
}

/**
 * 生成四角塔楼尖顶的程序化屋瓦贴图（含法线与粗糙度贴图），
 * 样式图案（板岩砖 / 鱼鳞瓦 / 菱形瓦 / 立缝铁皮）、色系与密度完全随随机样式种子 `style.hex` 变化。
 */
export function createFortressRoofTexture(device: GraphicsDevice, style: MazeStyleParams): TextureSet {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const rng = createHexRng(style.hex, 0x4f7a);
    const wallRgb = hexToRgb(style.wallColor);

    const roofPalettes: ReadonlyArray<[number, number, number]> = [
        [
            Math.max(24, Math.round(wallRgb[0] * 0.34)),
            Math.max(28, Math.round(wallRgb[1] * 0.37)),
            Math.max(38, Math.round(wallRgb[2] * 0.46)),
        ],
        [44, 62, 92], // 深石蓝
        [108, 52, 44], // 陶土暗红
        [48, 86, 78], // 铜绿青瓦
        [52, 50, 62], // 玄铁灰
        [84, 54, 78], // 暮紫石板
    ];
    const pickedTint = roofPalettes[Math.floor(rng() * roofPalettes.length)];
    const tintMix = 0.45 + rng() * 0.4;
    const roofBase: [number, number, number] = [
        Math.round(wallRgb[0] * 0.38 * (1 - tintMix) + pickedTint[0] * tintMix),
        Math.round(wallRgb[1] * 0.4 * (1 - tintMix) + pickedTint[1] * tintMix),
        Math.round(wallRgb[2] * 0.46 * (1 - tintMix) + pickedTint[2] * tintMix),
    ];

    const patterns = ['slate', 'scale', 'diamond', 'ribbed'] as const;
    const pattern = patterns[Math.floor(rng() * patterns.length)];

    // 屋脊偏深、屋檐微亮的斜向底色
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, shadeRgb(roofBase, 0.76));
    grad.addColorStop(0.55, shadeRgb(roofBase, 1.0));
    grad.addColorStop(1, shadeRgb(roofBase, 1.14));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    if (pattern === 'slate') {
        const rows = [6, 8, 10][Math.floor(rng() * 3)];
        const cols = [6, 8, 10][Math.floor(rng() * 3)];
        const rowH = size / rows;
        const colW = size / cols;
        for (let r = 0; r < rows; r++) {
            const y = r * rowH;
            const offset = (r % 2) * (colW * 0.5);
            for (let c = -1; c <= cols; c++) {
                const x = c * colW + offset;
                const tint = 0.84 + rng() * 0.3;
                ctx.fillStyle = shadeRgb(roofBase, tint, 0.55);
                ctx.fillRect(x + 1, y + 1, colW - 2, rowH - 3);
                ctx.fillStyle = 'rgba(255,255,255,0.13)';
                ctx.fillRect(x + 2, y + rowH - 5, colW - 4, 2);
                ctx.fillStyle = 'rgba(0,0,0,0.38)';
                ctx.fillRect(x, y + rowH - 2, colW, 2);
                ctx.fillRect(x, y, 2, rowH);
            }
        }
    } else if (pattern === 'scale') {
        const rows = [6, 8, 9][Math.floor(rng() * 3)];
        const cols = [6, 8, 10][Math.floor(rng() * 3)];
        const rowH = size / rows;
        const colW = size / cols;
        const rad = colW * 0.52;
        for (let r = 0; r < rows; r++) {
            const y = r * rowH;
            const offset = (r % 2) * (colW * 0.5);
            for (let c = -1; c <= cols; c++) {
                const cx = c * colW + offset + colW * 0.5;
                const tint = 0.84 + rng() * 0.28;
                ctx.fillStyle = shadeRgb(roofBase, tint, 0.62);
                ctx.beginPath();
                ctx.arc(cx, y + rowH * 0.35, rad, 0, Math.PI);
                ctx.lineTo(cx - rad, y);
                ctx.lineTo(cx + rad, y);
                ctx.closePath();
                ctx.fill();
                ctx.strokeStyle = 'rgba(0,0,0,0.36)';
                ctx.lineWidth = 2;
                ctx.stroke();
                ctx.strokeStyle = 'rgba(255,255,255,0.14)';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(cx, y + rowH * 0.3, rad - 2, 0.25, Math.PI - 0.25);
                ctx.stroke();
            }
        }
    } else if (pattern === 'diamond') {
        const step = [32, 42, 64][Math.floor(rng() * 3)];
        for (let y = -step; y < size + step; y += step) {
            for (let x = -step; x < size + step; x += step) {
                const ox = Math.floor(y / step) % 2 === 0 ? 0 : step * 0.5;
                const cx = x + ox;
                const cy = y;
                const tint = 0.82 + rng() * 0.32;
                ctx.fillStyle = shadeRgb(roofBase, tint, 0.56);
                ctx.beginPath();
                ctx.moveTo(cx, cy - step * 0.5);
                ctx.lineTo(cx + step * 0.5, cy);
                ctx.lineTo(cx, cy + step * 0.5);
                ctx.lineTo(cx - step * 0.5, cy);
                ctx.closePath();
                ctx.fill();
                ctx.strokeStyle = 'rgba(0,0,0,0.34)';
                ctx.lineWidth = 2;
                ctx.stroke();
                ctx.strokeStyle = 'rgba(255,255,255,0.12)';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(cx - step * 0.36, cy);
                ctx.lineTo(cx, cy - step * 0.36);
                ctx.lineTo(cx + step * 0.36, cy);
                ctx.stroke();
            }
        }
    } else {
        // ribbed：立缝金属/石肋屋顶 + 横向加固带
        const ribs = [8, 12, 16][Math.floor(rng() * 3)];
        const ribW = size / ribs;
        for (let i = 0; i < ribs; i++) {
            const x = i * ribW;
            const rGrad = ctx.createLinearGradient(x, 0, x + ribW, 0);
            rGrad.addColorStop(0, 'rgba(0,0,0,0.32)');
            rGrad.addColorStop(0.22, 'rgba(255,255,255,0.14)');
            rGrad.addColorStop(0.55, shadeRgb(roofBase, 1.05, 0.2));
            rGrad.addColorStop(1, 'rgba(0,0,0,0.28)');
            ctx.fillStyle = rGrad;
            ctx.fillRect(x, 0, ribW, size);
        }
        const bands = 2 + Math.floor(rng() * 3);
        for (let b = 1; b <= bands; b++) {
            const y = (b / (bands + 1)) * size;
            ctx.fillStyle = 'rgba(0,0,0,0.34)';
            ctx.fillRect(0, y - 2, size, 4);
            ctx.fillStyle = 'rgba(255,255,255,0.14)';
            ctx.fillRect(0, y + 2, size, 2);
        }
    }

    addGrain(ctx, size, rng, 950, 0.05);
    const faceR = pattern === 'ribbed' ? 0.38 : 0.52;
    return {
        diffuse: canvasToTexture(device, canvas, true),
        normal: createNormalFromCanvas(device, canvas, pattern === 'ribbed' ? 3.2 : 2.8, true),
        gloss: createRoughnessFromCanvas(device, canvas, faceR, 0.92, true),
    };
}

/**
 * 生成用于路灯柔和空气散射的径向高斯光晕贴图（配合 `BLEND_ADDITIVE` 使用）。
 * 采用平滑指数衰减，中心温润不刺眼、边缘提前平滑归零，避免生硬圆斑感。
 */
export function createSoftGlowTexture(device: GraphicsDevice, size = 128): Texture {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const out = ctx.createImageData(size, size);
    const half = size / 2;

    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const dx = (x + 0.5 - half) / half;
            const dy = (y + 0.5 - half) / half;
            const r2 = dx * dx + dy * dy;
            const o = (y * size + x) * 4;
            if (r2 >= 1) {
                out.data[o] = 0;
                out.data[o + 1] = 0;
                out.data[o + 2] = 0;
                out.data[o + 3] = 0;
                continue;
            }
            // 平滑高斯衰减 × 边界平滑窗，保证贴图四边完全归零
            const window = (1 - r2) * (1 - r2);
            const falloff = Math.exp(-5.8 * r2) * window;
            out.data[o] = Math.round(255 * falloff);
            out.data[o + 1] = Math.round(206 * falloff);
            out.data[o + 2] = Math.round(132 * falloff);
            out.data[o + 3] = Math.round(255 * falloff);
        }
    }
    ctx.putImageData(out, 0, 0);
    return createTextureFromSource(device, canvas, false);
}

/**
 * 生成带顶部受光、云腹过渡与底部阴影的程序化云朵球面贴图，
 * 搭配不透明云团实体使用，避免半透明球体叠加产生的重影圆圈，呈现柔和立体的积云质感。
 */
export function createCloudTexture(device: GraphicsDevice, style: MazeStyleParams): Texture {
    const w = 256;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const rng = createHexRng(style.hex, 0xc10d);

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    if (style.timeOfDay === 'morning') {
        grad.addColorStop(0.0, '#fff5e6');
        grad.addColorStop(0.32, '#ffe0c4');
        grad.addColorStop(0.62, '#e3b5ab');
        grad.addColorStop(0.84, '#b596a3');
        grad.addColorStop(1.0, '#8e7d94');
    } else if (style.timeOfDay === 'noon') {
        grad.addColorStop(0.0, '#ffffff');
        grad.addColorStop(0.36, '#f3f7fe');
        grad.addColorStop(0.66, '#d6e3f5');
        grad.addColorStop(0.86, '#b7c9e2');
        grad.addColorStop(1.0, '#9fb4d1');
    } else {
        grad.addColorStop(0.0, '#4f658d');
        grad.addColorStop(0.32, '#374a6e');
        grad.addColorStop(0.66, '#23314d');
        grad.addColorStop(1.0, '#141d31');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // 水平无缝的柔和蓬松云絮层次
    const puffCount = 36;
    for (let i = 0; i < puffCount; i++) {
        const cx = rng() * w;
        const cy = 12 + rng() * (h - 24);
        const rx = 18 + rng() * 34;
        const ry = 8 + rng() * 16;
        const bright = cy < h * 0.52 ? rng() > 0.35 : rng() > 0.72;
        const alpha = style.timeOfDay === 'night' ? 0.08 : 0.13;
        const col = bright
            ? style.timeOfDay === 'morning'
                ? '255, 244, 224'
                : style.timeOfDay === 'night'
                  ? '142, 174, 224'
                  : '255, 255, 255'
            : style.timeOfDay === 'morning'
              ? '146, 118, 138'
              : style.timeOfDay === 'night'
                ? '14, 22, 42'
                : '140, 166, 204';
        for (const shift of [-w, 0, w]) {
            ctx.save();
            ctx.translate(cx + shift, cy);
            ctx.scale(1, ry / rx);
            const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
            rg.addColorStop(0, `rgba(${col}, ${alpha})`);
            rg.addColorStop(1, `rgba(${col}, 0)`);
            ctx.fillStyle = rg;
            ctx.beginPath();
            ctx.arc(0, 0, rx, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
    }

    const texture = new Texture(device, {
        width: w,
        height: h,
        format: PIXELFORMAT_RGBA8,
        mipmaps: true,
        minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: FILTER_LINEAR,
        addressU: ADDRESS_REPEAT,
        addressV: ADDRESS_CLAMP_TO_EDGE,
    });
    texture.setSource(canvas);
    return texture;
}

/** 地标底座贴图集：漫反射、自发光与法线贴图。 */
export interface PadTextureSet {
    diffuse: Texture;
    emissive: Texture;
    normal: Texture;
}

/** 生成起点台（`startpad`）程序化罗盘石刻贴图。 */
export function createStartPadTexture(device: GraphicsDevice): PadTextureSet {
    const size = 256;
    const half = size / 2;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const eCanvas = document.createElement('canvas');
    eCanvas.width = size;
    eCanvas.height = size;
    const eCtx = eCanvas.getContext('2d')!;
    const rng = createHexRng('5747', 0x20a1);

    // 温润的古铜砂岩底座底色
    const baseGrad = ctx.createRadialGradient(half, half, 8, half, half, half);
    baseGrad.addColorStop(0, '#ffe399');
    baseGrad.addColorStop(0.48, '#e3b34c');
    baseGrad.addColorStop(0.84, '#9a7128');
    baseGrad.addColorStop(1, '#4b3616');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, size, size);

    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, size, size);

    // 同心石刻环
    const drawRing = (r: number, lw: number, color: string, eColor?: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.arc(half, half, r, 0, Math.PI * 2);
        ctx.stroke();
        if (eColor) {
            eCtx.strokeStyle = eColor;
            eCtx.lineWidth = Math.max(1.5, lw * 0.85);
            eCtx.beginPath();
            eCtx.arc(half, half, r, 0, Math.PI * 2);
            eCtx.stroke();
        }
    };

    drawRing(half * 0.9, 6, 'rgba(54, 38, 12, 0.7)');
    drawRing(half * 0.82, 3, '#fff0b8', 'rgba(255, 214, 102, 0.85)');
    drawRing(half * 0.56, 4, 'rgba(54, 38, 12, 0.65)');
    drawRing(half * 0.52, 2, '#ffe9a3', 'rgba(255, 200, 72, 0.7)');
    drawRing(half * 0.22, 3, '#fff3cc', 'rgba(255, 224, 128, 0.95)');

    // 8 方位罗盘刻度与四角长星芒
    for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const isMajor = i % 4 === 0;
        const isMid = i % 2 === 0;
        const r0 = isMajor ? half * 0.24 : isMid ? half * 0.58 : half * 0.68;
        const r1 = isMajor ? half * 0.8 : half * 0.79;
        ctx.strokeStyle = isMajor ? '#fff4cc' : 'rgba(54, 38, 12, 0.55)';
        ctx.lineWidth = isMajor ? 5 : isMid ? 3 : 2;
        ctx.beginPath();
        ctx.moveTo(half + Math.cos(a) * r0, half + Math.sin(a) * r0);
        ctx.lineTo(half + Math.cos(a) * r1, half + Math.sin(a) * r1);
        ctx.stroke();

        if (isMajor) {
            eCtx.strokeStyle = 'rgba(255, 222, 120, 0.8)';
            eCtx.lineWidth = 3;
            eCtx.beginPath();
            eCtx.moveTo(half + Math.cos(a) * (half * 0.26), half + Math.sin(a) * (half * 0.26));
            eCtx.lineTo(half + Math.cos(a) * (half * 0.78), half + Math.sin(a) * (half * 0.78));
            eCtx.stroke();
        }
    }

    // 中心八角罗盘徽记
    ctx.fillStyle = '#fff5cf';
    eCtx.fillStyle = 'rgba(255, 224, 128, 0.9)';
    ctx.beginPath();
    eCtx.beginPath();
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
        const r = i % 2 === 0 ? half * 0.34 : half * 0.14;
        const px = half + Math.cos(a) * r;
        const py = half + Math.sin(a) * r;
        if (i === 0) {
            ctx.moveTo(px, py);
            eCtx.moveTo(px, py);
        } else {
            ctx.lineTo(px, py);
            eCtx.lineTo(px, py);
        }
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(66, 46, 14, 0.7)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    eCtx.closePath();
    eCtx.fill();

    addGrain(ctx, size, rng, 650, 0.04);
    return {
        diffuse: createTextureFromSource(device, canvas, false),
        emissive: createTextureFromSource(device, eCanvas, false),
        normal: createNormalFromCanvas(device, canvas, 2.2, false),
    };
}

/** 生成终点台（`goal`）程序化符文石刻贴图（灰度高光通道配合材质色可无缝切换绿/金胜利态）。 */
export function createGoalPadTexture(device: GraphicsDevice): PadTextureSet {
    const size = 256;
    const half = size / 2;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const eCanvas = document.createElement('canvas');
    eCanvas.width = size;
    eCanvas.height = size;
    const eCtx = eCanvas.getContext('2d')!;
    const rng = createHexRng('60A1', 0x31b5);

    // 柔和中性高光石刻底色，便于被 goalMaterial.diffuse 着色（平时翠绿，胜利金色）
    const baseGrad = ctx.createRadialGradient(half, half, 6, half, half, half);
    baseGrad.addColorStop(0, '#f4fffb');
    baseGrad.addColorStop(0.42, '#cfd8d6');
    baseGrad.addColorStop(0.78, '#7a8a88');
    baseGrad.addColorStop(1, '#343e3e');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, size, size);

    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, size, size);

    const glowGrad = eCtx.createRadialGradient(half, half, 4, half, half, half * 0.45);
    glowGrad.addColorStop(0, 'rgba(255,255,255,0.95)');
    glowGrad.addColorStop(0.55, 'rgba(210,210,210,0.45)');
    glowGrad.addColorStop(1, 'rgba(0,0,0,0)');
    eCtx.fillStyle = glowGrad;
    eCtx.fillRect(0, 0, size, size);

    // 外圈符文凹槽环
    const drawCircle = (c: CanvasRenderingContext2D, r: number, lw: number, color: string) => {
        c.strokeStyle = color;
        c.lineWidth = lw;
        c.beginPath();
        c.arc(half, half, r, 0, Math.PI * 2);
        c.stroke();
    };
    drawCircle(ctx, half * 0.91, 6, 'rgba(20, 24, 26, 0.72)');
    drawCircle(ctx, half * 0.83, 3.5, '#ffffff');
    drawCircle(eCtx, half * 0.83, 4, 'rgba(255,255,255,0.92)');
    drawCircle(ctx, half * 0.6, 5, 'rgba(20, 24, 26, 0.68)');
    drawCircle(ctx, half * 0.54, 2.5, '#f0f5f5');
    drawCircle(eCtx, half * 0.54, 3, 'rgba(235,235,235,0.82)');

    // 12 枚对称几何符文（菱形 / 折线）
    const runeCount = 12;
    for (let i = 0; i < runeCount; i++) {
        const a = (i / runeCount) * Math.PI * 2;
        const dist = half * 0.71;
        for (const [c, stroke, lw] of [[ctx, '#f7fffe', 2.8] as const, [eCtx, 'rgba(255,255,255,0.9)', 3.2] as const]) {
            c.save();
            c.translate(half + Math.cos(a) * dist, half + Math.sin(a) * dist);
            c.rotate(a + Math.PI / 2);
            c.strokeStyle = stroke;
            c.lineWidth = lw;
            c.lineCap = 'round';
            c.lineJoin = 'round';
            c.beginPath();
            if (i % 3 === 0) {
                c.moveTo(0, -10);
                c.lineTo(7, 0);
                c.lineTo(0, 10);
                c.lineTo(-7, 0);
                c.closePath();
            } else if (i % 3 === 1) {
                c.moveTo(-6, -9);
                c.lineTo(6, -9);
                c.lineTo(-6, 9);
                c.lineTo(6, 9);
            } else {
                c.moveTo(0, -10);
                c.lineTo(0, 10);
                c.moveTo(-7, -3);
                c.lineTo(0, -10);
                c.lineTo(7, -3);
            }
            c.stroke();
            c.restore();
        }
    }

    // 内部六芒几何阵
    for (let k = 0; k < 2; k++) {
        for (const [c, stroke, lw] of [[ctx, '#ffffff', 2.8] as const, [eCtx, 'rgba(255,255,255,0.88)', 3] as const]) {
            c.strokeStyle = stroke;
            c.lineWidth = lw;
            c.beginPath();
            for (let i = 0; i < 3; i++) {
                const a = (i / 3) * Math.PI * 2 + (k * Math.PI) / 3 - Math.PI / 2;
                const px = half + Math.cos(a) * (half * 0.48);
                const py = half + Math.sin(a) * (half * 0.48);
                if (i === 0) c.moveTo(px, py);
                else c.lineTo(px, py);
            }
            c.closePath();
            c.stroke();
        }
    }

    addGrain(ctx, size, rng, 650, 0.04);
    return {
        diffuse: createTextureFromSource(device, canvas, false),
        emissive: createTextureFromSource(device, eCanvas, false),
        normal: createNormalFromCanvas(device, canvas, 2.4, false),
    };
}
