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
    material: StandardMaterial;
}

interface PaletteSet {
    key: string;
    smallVariants: PaintVariant[];
    largeVariants: PaintVariant[];
}

const DEFAULT_MAX_DROPS = 450;
let globalDropSerial = 0;
const SMALL_VARIANT_COUNT = 3;
const LARGE_VARIANT_COUNT = 2;
const MAZE_COLOR_TINT = 0.22; // Slight shift toward maze main color without overpowering character color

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

/** Simple deterministic PRNG for generating distinct organic splat shapes per variant. */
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

    // Organic multi-lobe paint blob silhouette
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

    // Gradient: primary character color at core -> secondary (slightly maze-tinted) toward outer edge
    const gx = cx - baseR * (0.12 + rng() * 0.12);
    const gy = cy - baseR * (0.12 + rng() * 0.12);
    const grad = ctx.createRadialGradient(gx, gy, baseR * 0.08, cx, cy, baseR * 1.18);
    grad.addColorStop(0, rgba(primary, 1.07, 0.96));
    grad.addColorStop(0.46, rgba(primary, 1.0, 0.94));
    grad.addColorStop(0.84, rgba(secondary, 0.96, 0.9));
    grad.addColorStop(1, rgba(secondary, 0.86, 0.82));

    // Soft outer feather for anti-aliased paint edge
    ctx.save();
    ctx.filter = 'blur(1.2px)';
    traceBlob(1.02);
    ctx.fillStyle = rgba(secondary, 0.88, 0.45);
    ctx.fill();
    ctx.restore();

    traceBlob(1);
    ctx.fillStyle = grad;
    ctx.fill();

    // Small satellite droplets around the main splat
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

    // Large puddles get a glossy wet-paint specular sheen on the upper-left lobe
    if (isLarge) {
        ctx.save();
        ctx.translate(cx - baseR * 0.28, cy - baseR * 0.28);
        ctx.rotate(-0.65);
        const specGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, baseR * 0.34);
        specGrad.addColorStop(0, 'rgba(255, 255, 255, 0.46)');
        specGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.16)');
        specGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.scale(1.35, 0.62);
        ctx.beginPath();
        ctx.arc(0, 0, baseR * 0.34, 0, Math.PI * 2);
        ctx.fillStyle = specGrad;
        ctx.fill();
        ctx.restore();

        // Tiny secondary highlight dot
        ctx.beginPath();
        ctx.arc(cx - baseR * 0.06, cy - baseR * 0.46, size * 0.022, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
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

function createPaintMaterial(texture: Texture, isLarge: boolean): StandardMaterial {
    const mat = new StandardMaterial();
    mat.diffuse = Color.WHITE;
    mat.diffuseMap = texture;
    mat.opacityMap = texture;
    mat.opacityMapChannel = 'a';
    mat.blendType = BLEND_NORMAL;
    mat.depthWrite = false;
    mat.useMetalness = false;
    if (isLarge) {
        // Glossy wet specular highlight on larger puddles
        mat.gloss = 0.88;
        mat.specular = new Color(0.95, 0.95, 0.95);
    } else {
        // Subtle satin finish on smaller drops
        mat.gloss = 0.25;
        mat.specular = new Color(0.2, 0.2, 0.2);
    }
    mat.update();
    return mat;
}

/**
 * Leaves an intermittent, varied-size gradient paint trail on the maze floor
 * as the character walks.
 */
export class PaintTrail {
    readonly root = new Entity('paint-trail');
    private readonly device: GraphicsDevice;
    private readonly drops: Entity[] = [];
    private readonly palettes: PaletteSet[] = [];
    private activePalette: PaletteSet | null = null;

    private primaryHex = '#ff595e';
    private mazeHex = '#93a7c9';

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
            const oldest = this.drops.shift();
            oldest?.destroy();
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
            const material = createPaintMaterial(texture, false);
            smallVariants.push({ texture, material });
        }

        const largeVariants: PaintVariant[] = [];
        for (let i = 0; i < LARGE_VARIANT_COUNT; i++) {
            const texture = createPaintTexture(this.device, primaryHex, mazeHex, i, true);
            const material = createPaintMaterial(texture, true);
            largeVariants.push({ texture, material });
        }

        const palette: PaletteSet = { key, smallVariants, largeVariants };
        this.palettes.push(palette);
        this.activePalette = palette;
    }

    resetPosition(x: number, z: number) {
        this.lastX = x;
        this.lastZ = z;
        this.hasLastPos = true;
        this.accumDist = 0;
        this.nextDropDist = 0.22 + Math.random() * 0.22;
        this.burstRemaining = 1 + Math.floor(Math.random() * 3);
    }

    recordStep(x: number, z: number, moving: boolean, onGround: boolean) {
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

        this.accumDist += dist;
        if (this.accumDist < this.nextDropDist) return;

        this.accumDist = 0;
        this.spawnDrop(x, z);

        // Intermittent rhythm: short bursts of drops separated by occasional gaps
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

    private spawnDrop(x: number, z: number) {
        const palette = this.ensurePalette();

        // Varied sizes: small droplets (~42%), medium splats (~34%), large glossy puddles (~24%)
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
        const variant = variants[Math.floor(Math.random() * variants.length)];

        const jitterRadius = isLarge ? 0.1 : 0.16;
        const jx = (Math.random() - 0.5) * 2 * jitterRadius;
        const jz = (Math.random() - 0.5) * 2 * jitterRadius;
        const aspect = 0.86 + Math.random() * 0.28;
        const yaw = Math.random() * 360;
        // Tiny staggered height above floor (y = 0) to prevent z-fighting across all racers
        const y = 0.004 + (globalDropSerial % 32) * 0.00025;
        globalDropSerial++;

        const drop = new Entity('paint-drop');
        drop.addComponent('render', {
            type: 'plane',
            material: variant.material,
            castShadows: false,
            receiveShadows: true,
        });
        drop.setLocalPosition(x + jx, y, z + jz);
        drop.setLocalEulerAngles(0, yaw, 0);
        drop.setLocalScale(diameter * aspect, 1, diameter / aspect);

        this.root.addChild(drop);
        this.drops.push(drop);

        while (this.drops.length > this.maxDrops) {
            const oldest = this.drops.shift();
            oldest?.destroy();
        }
    }

    clear() {
        for (const drop of this.drops) {
            drop.destroy();
        }
        this.drops.length = 0;

        for (const palette of this.palettes) {
            for (const v of palette.smallVariants) {
                v.material.destroy();
                v.texture.destroy();
            }
            for (const v of palette.largeVariants) {
                v.material.destroy();
                v.texture.destroy();
            }
        }
        this.palettes.length = 0;
        this.activePalette = null;
        this.hasLastPos = false;
        this.accumDist = 0;
    }
}
