import {
    ADDRESS_CLAMP_TO_EDGE,
    BLEND_NORMAL,
    Color,
    Entity,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    type GraphicsDevice,
    PIXELFORMAT_RGBA8,
    StandardMaterial,
    Texture,
} from 'playcanvas';

type Rgb = [number, number, number];

interface PaintVariant {
    texture: Texture;
    /** 按 FADE_OPACITIES 分档共享的材质（共用同一张 texture），实现零 GC 渐隐。 */
    materials: StandardMaterial[];
}

interface PaletteSet {
    key: string;
    smallVariants: PaintVariant[];
    largeVariants: PaintVariant[];
    dashVariants: PaintVariant[];
}

const DEFAULT_MAX_DROPS = 450;
const HIDE_BATCH_SIZE = 10; // 达到上限时按 10 个一组批量隐藏最老液滴，避免逐个闪烁消失
const FADE_OPACITIES = [1.0, 0.62, 0.34, 0.12] as const; // 4 档透明度：新滴落 -> 渐淡 -> 很淡 -> 极淡后隐藏
const FADE_TIER_STEP = 20; // 每个渐隐档位覆盖的液滴数（尾部约 60 个液滴逐渐变淡）
let globalDropSerial = 0;
const SMALL_VARIANT_COUNT = 3;
const LARGE_VARIANT_COUNT = 2;
const DASH_VARIANT_COUNT = 2;
const MAZE_COLOR_TINT = 0.22; // 轻微混入迷宫主色调，但不抢走角色本身颜色的辨识度

function hexToRgb(hex: string): Rgb {
    const clean = hex.replace('#', '');
    const n = parseInt(clean, 16);
    if (Number.isNaN(n)) return [255, 90, 95];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lerpRgb(a: Rgb, b: Rgb, t: number): Rgb {
    return [
        Math.round(a[0] + (b[0] - a[0]) * t),
        Math.round(a[1] + (b[1] - a[1]) * t),
        Math.round(a[2] + (b[2] - a[2]) * t),
    ];
}

function rgba([r, g, b]: Rgb, factor = 1, alpha = 1): string {
    const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v * factor)));
    return `rgba(${clamp(r)}, ${clamp(g)}, ${clamp(b)}, ${alpha})`;
}

/** 用于为每个变体生成独特有机颜料飞溅轮廓的简易确定性 PRNG。 */
function makeVariantRng(seed: number): () => number {
    let s = seed | 0;
    return () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function createPaintTexture(
    device: GraphicsDevice,
    primaryHex: string,
    mazeHex: string,
    variantIndex: number,
    isLarge: boolean,
): Texture {
    const size = isLarge ? 128 : 96;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    const rng = makeVariantRng(0x51a7 + variantIndex * 7919 + (isLarge ? 131 : 17));
    const primary = hexToRgb(primaryHex);
    const maze = hexToRgb(mazeHex);
    const secondary = lerpRgb(primary, maze, MAZE_COLOR_TINT);

    const cx = size * 0.5;
    const cy = size * 0.5;
    const baseR = size * (isLarge ? 0.34 : 0.31);

    // 有机多瓣颜料斑点轮廓（通过多频正弦/余弦叠加模拟不规则边缘）
    const p1 = rng() * Math.PI * 2;
    const p2 = rng() * Math.PI * 2;
    const p3 = rng() * Math.PI * 2;
    const a1 = 0.08 + rng() * 0.1;
    const a2 = 0.06 + rng() * 0.09;
    const a3 = 0.03 + rng() * 0.05;

    const traceBlob = (scale = 1) => {
        const steps = 40;
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
            const theta = (i / steps) * Math.PI * 2;
            const wobble =
                1 + a1 * Math.sin(2 * theta + p1) + a2 * Math.cos(3 * theta + p2) + a3 * Math.sin(5 * theta + p3);
            const r = baseR * scale * wobble;
            const x = cx + Math.cos(theta) * r;
            const y = cy + Math.sin(theta) * r;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
    };

    // 径向渐变：中心为角色主色 -> 外缘逐渐过渡到微混迷宫主色的副色
    const gx = cx - baseR * (0.12 + rng() * 0.12);
    const gy = cy - baseR * (0.12 + rng() * 0.12);
    const grad = ctx.createRadialGradient(gx, gy, baseR * 0.08, cx, cy, baseR * 1.18);
    grad.addColorStop(0, rgba(primary, 1.07, 0.96));
    grad.addColorStop(0.46, rgba(primary, 1.0, 0.94));
    grad.addColorStop(0.84, rgba(secondary, 0.96, 0.9));
    grad.addColorStop(1, rgba(secondary, 0.86, 0.82));

    // 柔和的外圈羽化，形成抗锯齿的颜料边缘
    ctx.save();
    ctx.filter = 'blur(1.2px)';
    traceBlob(1.02);
    ctx.fillStyle = rgba(secondary, 0.88, 0.45);
    ctx.fill();
    ctx.restore();

    traceBlob(1);
    ctx.fillStyle = grad;
    ctx.fill();

    // 主斑点周围散布的小卫星液滴
    const dropletCount = isLarge ? 3 : 2;
    for (let i = 0; i < dropletCount; i++) {
        const ang = rng() * Math.PI * 2;
        const dist = baseR * (1.08 + rng() * 0.34);
        const dr = size * (0.032 + rng() * 0.035);
        const dx = cx + Math.cos(ang) * dist;
        const dy = cy + Math.sin(ang) * dist;
        const dGrad = ctx.createRadialGradient(dx, dy, 0, dx, dy, dr);
        dGrad.addColorStop(0, rgba(primary, 1.02, 0.92));
        dGrad.addColorStop(1, rgba(secondary, 0.9, 0.78));
        ctx.beginPath();
        ctx.arc(dx, dy, dr, 0, Math.PI * 2);
        ctx.fillStyle = dGrad;
        ctx.fill();
    }

    // 较大颜料滩在左上方瓣膜处添加湿润光泽高光
    if (isLarge) {
        ctx.save();
        ctx.translate(cx - baseR * 0.28, cy - baseR * 0.28);
        ctx.rotate(-0.65);
        const specGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, baseR * 0.34);
        specGrad.addColorStop(0, 'rgba(255, 255, 255, 0.26)');
        specGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.09)');
        specGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.scale(1.35, 0.62);
        ctx.beginPath();
        ctx.arc(0, 0, baseR * 0.34, 0, Math.PI * 2);
        ctx.fillStyle = specGrad;
        ctx.fill();
        ctx.restore();

        // 细小的副高光圆点
        ctx.beginPath();
        ctx.arc(cx - baseR * 0.06, cy - baseR * 0.46, size * 0.022, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
        ctx.fill();
    }

    const texture = new Texture(device, {
        width: size,
        height: size,
        format: PIXELFORMAT_RGBA8,
        mipmaps: true,
        minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: FILTER_LINEAR,
        addressU: ADDRESS_CLAMP_TO_EDGE,
        addressV: ADDRESS_CLAMP_TO_EDGE,
    });
    texture.setSource(canvas);
    return texture;
}

/** 生成冲刺专用的高速拖尾笔刷颜料贴图（朝 +Y/+Z 前进方向锐利，后方拉出飞溅长尾与细碎喷点）。 */
function createDashPaintTexture(
    device: GraphicsDevice,
    primaryHex: string,
    mazeHex: string,
    variantIndex: number,
): Texture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    const rng = makeVariantRng(0x9d2b + variantIndex * 4391);
    const primary = hexToRgb(primaryHex);
    const maze = hexToRgb(mazeHex);
    const secondary = lerpRgb(primary, maze, MAZE_COLOR_TINT * 0.7);
    const brightCore = lerpRgb(primary, [255, 255, 255], 0.22);
    const cx = size * 0.5;

    // 3 条并行的干刷速度拖痕：中心粗且长，两侧较细并向后分叉
    const lanes = [-1, 0, 1];
    for (const lane of lanes) {
        const isCenter = lane === 0;
        const laneW = isCenter ? size * 0.22 : size * (0.095 + rng() * 0.04);
        const startX = cx + lane * (size * (0.19 + rng() * 0.04));
        const headY = size * (isCenter ? 0.14 : 0.22 + rng() * 0.08);
        const tailY = size * (isCenter ? 0.94 : 0.78 + rng() * 0.14);

        const grad = ctx.createLinearGradient(startX, headY, startX, tailY);
        grad.addColorStop(0, rgba(brightCore, 1.0, isCenter ? 0.96 : 0.85));
        grad.addColorStop(0.28, rgba(primary, 1.02, isCenter ? 0.95 : 0.84));
        grad.addColorStop(0.72, rgba(secondary, 0.95, isCenter ? 0.55 : 0.42));
        grad.addColorStop(1, rgba(secondary, 0.9, 0));

        ctx.save();
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(startX, headY - (isCenter ? 5 : 2));
        ctx.quadraticCurveTo(startX + laneW * 0.65, headY + 12, startX + laneW * 0.46, (headY + tailY) * 0.52);
        ctx.quadraticCurveTo(startX + laneW * 0.2, tailY - 8, startX + (rng() - 0.5) * 4, tailY);
        ctx.quadraticCurveTo(startX - laneW * 0.2, tailY - 8, startX - laneW * 0.46, (headY + tailY) * 0.52);
        ctx.quadraticCurveTo(startX - laneW * 0.65, headY + 12, startX, headY - (isCenter ? 5 : 2));
        ctx.closePath();
        ctx.fill();
        ctx.restore();
    }

    // 后方高速甩出的细长飞溅液滴
    const fleckCount = 8;
    for (let i = 0; i < fleckCount; i++) {
        const fx = cx + (rng() - 0.5) * size * 0.72;
        const fy = size * (0.45 + rng() * 0.48);
        const rx = 2 + rng() * 4.2;
        const ry = rx * (1.8 + rng() * 1.4);
        ctx.fillStyle = rgba(rng() > 0.35 ? primary : brightCore, 1.0, 0.45 + rng() * 0.42);
        ctx.beginPath();
        ctx.ellipse(fx, fy, rx, ry, (rng() - 0.5) * 0.2, 0, Math.PI * 2);
        ctx.fill();
    }

    const texture = new Texture(device, {
        width: size,
        height: size,
        format: PIXELFORMAT_RGBA8,
        mipmaps: true,
        minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: FILTER_LINEAR,
        addressU: ADDRESS_CLAMP_TO_EDGE,
        addressV: ADDRESS_CLAMP_TO_EDGE,
    });
    texture.setSource(canvas);
    return texture;
}

const NIGHT_GLOW_INTENSITY = 0.22; // 夜晚颜料自带的微弱自发光/反光强度（保持柔和不刺眼）

function applyNightGlow(mat: StandardMaterial, texture: Texture, isNight: boolean) {
    if (isNight) {
        mat.emissive = Color.WHITE;
        mat.emissiveMap = texture;
        mat.emissiveIntensity = NIGHT_GLOW_INTENSITY;
    } else {
        mat.emissive = Color.BLACK;
        mat.emissiveMap = null;
        mat.emissiveIntensity = 0;
    }
    mat.update();
}

function createPaintMaterial(texture: Texture, isLarge: boolean, opacity: number, isNight: boolean): StandardMaterial {
    const mat = new StandardMaterial();
    mat.diffuse = Color.WHITE;
    mat.diffuseMap = texture;
    mat.opacityMap = texture;
    mat.opacityMapChannel = 'a';
    mat.opacity = opacity;
    mat.blendType = BLEND_NORMAL;
    mat.depthWrite = false;
    mat.useMetalness = false;
    if (isLarge) {
        // 较大颜料滩使用克制的湿润光泽（避免高镜面高光在特定视角把颜料打成纯白）
        mat.gloss = 0.52;
        mat.specular = new Color(0.28, 0.28, 0.28);
    } else {
        // 小液滴使用柔和缎面质感
        mat.gloss = 0.22;
        mat.specular = new Color(0.14, 0.14, 0.14);
    }
    applyNightGlow(mat, texture, isNight);
    return mat;
}

function createPaintVariant(texture: Texture, isLarge: boolean, isNight: boolean): PaintVariant {
    return {
        texture,
        materials: FADE_OPACITIES.map((opacity) => createPaintMaterial(texture, isLarge, opacity, isNight)),
    };
}

function destroyPaintVariant(variant: PaintVariant) {
    for (const mat of variant.materials) {
        mat.destroy();
    }
    variant.texture.destroy();
}

function applyDropMaterial(drop: Entity, material: StandardMaterial) {
    const meshInstances = drop.render?.meshInstances;
    if (meshInstances && meshInstances[0] && meshInstances[0].material !== material) {
        meshInstances[0].material = material;
        if (drop.render) drop.render.material = material;
    }
}

/**
 * 在角色行走时沿迷宫地面留下间歇性的、大小不一的渐变颜料足迹轨迹。
 */
export class PaintTrail {
    readonly root = new Entity('paint-trail');
    private readonly device: GraphicsDevice;
    private readonly drops: Entity[] = [];
    private readonly dropVariants: PaintVariant[] = [];
    private dropCursor = 0;
    private readonly palettes: PaletteSet[] = [];
    private activePalette: PaletteSet | null = null;

    private primaryHex = '#ff595e';
    private mazeHex = '#93a7c9';
    private isNight = false;

    private hasLastPos = false;
    private lastX = 0;
    private lastZ = 0;
    private accumDist = 0;
    private nextDropDist = 0.25;
    private burstRemaining = 2;
    private maxDrops = DEFAULT_MAX_DROPS;

    constructor(device: GraphicsDevice, maxDrops = DEFAULT_MAX_DROPS) {
        this.device = device;
        this.maxDrops = maxDrops;
    }

    setMaxDrops(maxDrops: number) {
        this.maxDrops = Math.max(10, Math.floor(maxDrops));
        while (this.drops.length > this.maxDrops) {
            const oldest = this.drops.pop();
            this.dropVariants.pop();
            oldest?.destroy();
        }
        this.dropCursor = this.drops.length > 0 ? this.dropCursor % this.drops.length : 0;
    }

    /** 切换昼夜状态：夜晚为颜料添加微弱的自有光泽/反光，便于在暗处隐约辨识轨迹。 */
    setNightMode(isNight: boolean) {
        if (this.isNight === isNight) return;
        this.isNight = isNight;
        for (const palette of this.palettes) {
            for (const v of palette.smallVariants) {
                for (const m of v.materials) applyNightGlow(m, v.texture, isNight);
            }
            for (const v of palette.largeVariants) {
                for (const m of v.materials) applyNightGlow(m, v.texture, isNight);
            }
            for (const v of palette.dashVariants) {
                for (const m of v.materials) applyNightGlow(m, v.texture, isNight);
            }
        }
    }

    setPalette(primaryHex: string, mazeHex: string) {
        const key = `${primaryHex.toLowerCase()}|${mazeHex.toLowerCase()}`;
        if (this.activePalette?.key === key) return;

        this.primaryHex = primaryHex;
        this.mazeHex = mazeHex;

        const existing = this.palettes.find((p) => p.key === key);
        if (existing) {
            this.activePalette = existing;
            return;
        }

        const smallVariants: PaintVariant[] = [];
        for (let i = 0; i < SMALL_VARIANT_COUNT; i++) {
            const texture = createPaintTexture(this.device, primaryHex, mazeHex, i, false);
            smallVariants.push(createPaintVariant(texture, false, this.isNight));
        }

        const largeVariants: PaintVariant[] = [];
        for (let i = 0; i < LARGE_VARIANT_COUNT; i++) {
            const texture = createPaintTexture(this.device, primaryHex, mazeHex, i, true);
            largeVariants.push(createPaintVariant(texture, true, this.isNight));
        }

        const dashVariants: PaintVariant[] = [];
        for (let i = 0; i < DASH_VARIANT_COUNT; i++) {
            const texture = createDashPaintTexture(this.device, primaryHex, mazeHex, i);
            dashVariants.push(createPaintVariant(texture, true, this.isNight));
        }

        const palette: PaletteSet = { key, smallVariants, largeVariants, dashVariants };
        this.palettes.push(palette);
        this.activePalette = palette;

        // 超过缓存上限时，回收不再被当前地面液滴引用的旧调色板纹理与材质
        if (this.palettes.length > 4) {
            const inUseMats = new Set<unknown>();
            for (const drop of this.drops) {
                const mat = drop.render?.meshInstances?.[0]?.material;
                if (mat) inUseMats.add(mat);
            }
            for (let i = this.palettes.length - 1; i >= 0; i--) {
                const candidate = this.palettes[i];
                if (candidate === this.activePalette || this.palettes.length <= 4) continue;
                const used =
                    candidate.smallVariants.some((v) => v.materials.some((m) => inUseMats.has(m))) ||
                    candidate.largeVariants.some((v) => v.materials.some((m) => inUseMats.has(m))) ||
                    candidate.dashVariants.some((v) => v.materials.some((m) => inUseMats.has(m)));
                if (used) continue;
                for (const v of candidate.smallVariants) destroyPaintVariant(v);
                for (const v of candidate.largeVariants) destroyPaintVariant(v);
                for (const v of candidate.dashVariants) destroyPaintVariant(v);
                this.palettes.splice(i, 1);
            }
        }
    }

    resetPosition(x: number, z: number) {
        this.lastX = x;
        this.lastZ = z;
        this.hasLastPos = true;
        this.accumDist = 0;
        this.nextDropDist = 0.22 + Math.random() * 0.22;
        this.burstRemaining = 1 + Math.floor(Math.random() * 3);
    }

    recordStep(x: number, z: number, moving: boolean, onGround: boolean, dashing = false) {
        if (!this.hasLastPos) {
            this.resetPosition(x, z);
            return;
        }

        const dx = x - this.lastX;
        const dz = z - this.lastZ;
        const dist = Math.hypot(dx, dz);
        this.lastX = x;
        this.lastZ = z;

        if (!moving || !onGround || dist < 1e-4) return;

        // 冲刺时使用更紧凑的拖尾间距，形成连贯的速度感颜料划痕
        const threshold = dashing ? Math.min(this.nextDropDist, 0.19) : this.nextDropDist;
        this.accumDist += dist;
        if (this.accumDist < threshold) return;

        this.accumDist = 0;
        this.spawnDrop(x, z, dx, dz, dashing);

        if (dashing) {
            this.nextDropDist = 0.14 + Math.random() * 0.08;
            return;
        }

        // 间歇性滴落节奏：短促的连续滴落与偶发留白交替
        this.burstRemaining--;
        if (this.burstRemaining <= 0) {
            this.burstRemaining = 1 + Math.floor(Math.random() * 3);
            this.nextDropDist = 0.72 + Math.random() * 0.78;
        } else {
            this.nextDropDist = 0.2 + Math.random() * 0.34;
        }
    }

    private ensurePalette(): PaletteSet {
        if (!this.activePalette) {
            this.setPalette(this.primaryHex, this.mazeHex);
        }
        return this.activePalette!;
    }

    private spawnDrop(x: number, z: number, dx = 0, dz = 1, dashing = false) {
        const palette = this.ensurePalette();

        let variant: PaintVariant;
        let scaleX: number;
        let scaleZ: number;
        let jx: number;
        let jz: number;
        let yaw: number;

        if (dashing) {
            // 冲刺划痕：沿移动方向对齐并拉长，带轻微横向偏移模拟左右交替踏步
            variant = palette.dashVariants[Math.floor(Math.random() * palette.dashVariants.length)];
            const moveYaw = (Math.atan2(dx, dz) * 180) / Math.PI;
            yaw = moveYaw + 180 + (Math.random() - 0.5) * 10;
            scaleX = 0.42 + Math.random() * 0.14;
            scaleZ = 0.78 + Math.random() * 0.26;
            const jitter = 0.06;
            jx = (Math.random() - 0.5) * 2 * jitter;
            jz = (Math.random() - 0.5) * 2 * jitter;
        } else {
            // 大小分布：小液滴（~42%）、中斑点（~34%）、大光泽颜料滩（~24%）
            const roll = Math.random();
            const isLarge = roll > 0.76;
            let diameter: number;
            if (isLarge) {
                diameter = 0.44 + Math.random() * 0.2;
            } else if (roll > 0.42) {
                diameter = 0.26 + Math.random() * 0.14;
            } else {
                diameter = 0.14 + Math.random() * 0.1;
            }

            const variants = isLarge ? palette.largeVariants : palette.smallVariants;
            variant = variants[Math.floor(Math.random() * variants.length)];

            const jitterRadius = isLarge ? 0.1 : 0.16;
            jx = (Math.random() - 0.5) * 2 * jitterRadius;
            jz = (Math.random() - 0.5) * 2 * jitterRadius;
            const aspect = 0.86 + Math.random() * 0.28;
            yaw = Math.random() * 360;
            scaleX = diameter * aspect;
            scaleZ = diameter / aspect;
        }
        // 相对于地面（y = 0）做极微小的错层抬高，避免多个角色重叠时产生 Z-fighting
        const y = 0.004 + (globalDropSerial % 32) * 0.00025;
        globalDropSerial++;

        let drop: Entity;
        if (this.drops.length < this.maxDrops) {
            drop = new Entity('paint-drop');
            drop.addComponent('render', {
                type: 'plane',
                material: variant.materials[0],
                castShadows: false,
                receiveShadows: true,
            });
            this.root.addChild(drop);
            this.drops.push(drop);
            this.dropVariants.push(variant);
        } else {
            const slotIdx = this.dropCursor;
            drop = this.drops[slotIdx];
            // 仅当当前槽位仍可见时，一次性把接下来一组（10 个）最老液滴隐藏，不销毁节点以保持零 GC
            if (drop.enabled) {
                const count = Math.min(HIDE_BATCH_SIZE, this.drops.length);
                for (let i = 0; i < count; i++) {
                    this.drops[(slotIdx + i) % this.drops.length].enabled = false;
                }
            }
            this.dropVariants[slotIdx] = variant;
            this.dropCursor = (slotIdx + 1) % this.drops.length;
            drop.enabled = true;
            applyDropMaterial(drop, variant.materials[0]);
            this.updateFadeTail();
        }
        drop.setLocalPosition(x + jx, y, z + jz);
        drop.setLocalEulerAngles(0, yaw, 0);
        drop.setLocalScale(scaleX, 1, scaleZ);
    }

    /** 仅在满池回收新液滴时更新尾部最老液滴的透明度档位（0=最亮，3=极淡），无每帧开销。 */
    private updateFadeTail() {
        const total = this.drops.length;
        const fadeTiers = FADE_OPACITIES.length - 1;
        const step = Math.max(1, Math.min(FADE_TIER_STEP, Math.floor((total * 0.45) / fadeTiers)));
        const tailCount = Math.min(step * fadeTiers, total - 1);
        for (let i = 0; i < tailCount; i++) {
            const idx = (this.dropCursor + i) % total;
            const slot = this.drops[idx];
            if (!slot.enabled) continue;
            const tier = fadeTiers - Math.floor(i / step);
            applyDropMaterial(slot, this.dropVariants[idx].materials[tier]);
        }
    }

    clear() {
        for (const drop of this.drops) {
            drop.destroy();
        }
        this.drops.length = 0;
        this.dropVariants.length = 0;
        this.dropCursor = 0;

        for (const palette of this.palettes) {
            for (const v of palette.smallVariants) destroyPaintVariant(v);
            for (const v of palette.largeVariants) destroyPaintVariant(v);
            for (const v of palette.dashVariants) destroyPaintVariant(v);
        }
        this.palettes.length = 0;
        this.activePalette = null;
        this.hasLastPos = false;
        this.accumDist = 0;
    }
}
