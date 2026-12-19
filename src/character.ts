import { Color, Entity, type GraphicsDevice, Mesh, MeshInstance, StandardMaterial } from 'playcanvas';

import { createHexRng, normalizeHex, pick, randomHex, range } from './hex';

export type HeadgearType =
    | 'flatHair'
    | 'spikyHair'
    | 'bobHair'
    | 'cap'
    | 'beanie'
    | 'crown'
    | 'catEars'
    | 'horns'
    | 'antenna'
    | 'headphones'
    | 'halo'
    | 'topHat'
    | 'wizardHat'
    | 'bunnyEars';

export type EyeStyle = 'square' | 'wide' | 'sleepy' | 'pixel';
export type EyewearType = 'none' | 'glasses' | 'visor';
export type MouthStyle = 'smile' | 'open' | 'flat' | 'cat';
export type BackAccessory = 'none' | 'backpack' | 'cape' | 'jetpack' | 'wings' | 'bow' | 'sword';
export type ChestStyle = 'plain' | 'overalls' | 'tie' | 'stripe' | 'vest' | 'scarf' | 'badge';
export type BodyType = 'tall' | 'normal' | 'scientist';
export type BodyTypeSetting = 'auto' | BodyType;

export interface BodyTypeTraits {
    bodyType: BodyType;
    /** Maximum straight-ahead cells visible in `observe().front`. */
    frontVisionCells: number;
    /** Multiplier applied to base dash cooldown. */
    dashCooldownMultiplier: number;
    /** Game-time seconds consumed when reading the compass. */
    compassCostSeconds: number;
}

const BODY_TYPE_TRAITS: Record<BodyType, BodyTypeTraits> = {
    normal: {
        bodyType: 'normal',
        frontVisionCells: 5,
        dashCooldownMultiplier: 1,
        compassCostSeconds: 1.0,
    },
    tall: {
        bodyType: 'tall',
        frontVisionCells: 6,
        dashCooldownMultiplier: 1.1,
        compassCostSeconds: 1.0,
    },
    scientist: {
        bodyType: 'scientist',
        frontVisionCells: 5,
        dashCooldownMultiplier: 1.15,
        compassCostSeconds: 0.5,
    },
};

/** Returns the gameplay trait modifiers for a character body type (defaults to `'normal'`). */
export function getBodyTypeTraits(bodyType: BodyType = 'normal'): BodyTypeTraits {
    return BODY_TYPE_TRAITS[bodyType];
}

export interface CharacterParams {
    hex: string;
    bodyType: BodyType;
    skinColor: string;
    shirtColor: string;
    pantsColor: string;
    hairColor: string;
    accentColor: string;
    headgear: HeadgearType;
    eyeStyle: EyeStyle;
    eyewear: EyewearType;
    mouthStyle: MouthStyle;
    blush: boolean;
    backAccessory: BackAccessory;
    chestStyle: ChestStyle;
    headScale: number;
    bodyWidth: number;
    heightScale: number;
    armThickness: number;
}

export interface CharacterAnimateState {
    moving: boolean;
    speedMultiplier: number;
    won: boolean;
    lost?: boolean;
    lookingCompass?: boolean;
    rollingDice?: boolean;
    airborne?: boolean;
}

const SKIN_PALETTE = ['#ffd7ba', '#f7c59f', '#e5a97c', '#c68642', '#8d5524', '#ffe5d9', '#bde0fe', '#caffbf'];
const SHIRT_PALETTE = [
    '#ff595e',
    '#ff924c',
    '#ffca3a',
    '#2ec4b6',
    '#3a86ff',
    '#8338ec',
    '#ff4d8d',
    '#4cc9f0',
    '#8ac926',
    '#f77f00',
    '#ef476f',
    '#e2e8f0',
];
const PANTS_PALETTE = ['#2b2d42', '#3d5a80', '#4a4e69', '#5c4d7d', '#3a5a40', '#6c584c', '#264653', '#495057'];
const HAIR_PALETTE = [
    '#1f2421',
    '#582f0e',
    '#c97a3b',
    '#e9c46a',
    '#d94e34',
    '#e5e5e5',
    '#ff70a6',
    '#4ea8de',
    '#72efdd',
    '#9b5de5',
];
const ACCENT_PALETTE = ['#ffd166', '#06d6a0', '#ff6b6b', '#4cc9f0', '#f72585', '#ffffff', '#ff9f1c', '#a8dadc'];

const HEADGEARS: readonly HeadgearType[] = [
    'flatHair',
    'spikyHair',
    'bobHair',
    'cap',
    'beanie',
    'crown',
    'catEars',
    'horns',
    'antenna',
    'headphones',
    'halo',
    'topHat',
    'wizardHat',
    'bunnyEars',
];
const EYE_STYLES: readonly EyeStyle[] = ['square', 'wide', 'sleepy', 'pixel'];
const EYEWEAR_TYPES: readonly EyewearType[] = ['none', 'none', 'glasses', 'visor'];
const MOUTH_STYLES: readonly MouthStyle[] = ['smile', 'open', 'flat', 'cat'];
const BACK_ACCESSORIES: readonly BackAccessory[] = ['none', 'backpack', 'cape', 'jetpack', 'wings', 'bow', 'sword'];
const CHEST_STYLES: readonly ChestStyle[] = ['plain', 'overalls', 'tie', 'stripe', 'vest', 'scarf', 'badge'];
const BODY_TYPES: readonly BodyType[] = ['tall', 'normal', 'scientist'];

export const BODY_TYPE_LABELS: Record<BodyType, string> = {
    tall: '高个子',
    normal: '普通人',
    scientist: '科学家',
};

const RACER_SURNAMES = ['王', '李', '张', '徐'] as const;

/** Generates a character display name using `BODY_TYPE_LABELS` + `小/老` + `王/李/张/徐`. */
export function generateRacerName(params: CharacterParams, index: number): string {
    const typeLabel = BODY_TYPE_LABELS[params.bodyType];
    const base = parseInt(params.hex, 16) || 0x1357;
    let h = Math.imul(base ^ Math.imul(index + 1, 0x9e3779b1), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    const agePrefix = ((h >>> 5) & 1) === 0 ? '小' : '老';
    const surname = RACER_SURNAMES[(h >>> 12) & 3];
    return `${typeLabel}${agePrefix}${surname}`;
}

const HEADGEAR_LABELS: Record<HeadgearType, string> = {
    flatHair: '平头',
    spikyHair: '刺猬头',
    bobHair: '波波头',
    cap: '棒球帽',
    beanie: '毛线帽',
    crown: '小皇冠',
    catEars: '猫耳',
    horns: '小牛角',
    antenna: '天线',
    headphones: '耳机',
    halo: '小光环',
    topHat: '礼帽',
    wizardHat: '巫师帽',
    bunnyEars: '兔耳',
};

const BACK_LABELS: Record<BackAccessory, string> = {
    none: '轻装',
    backpack: '小背包',
    cape: '披风',
    jetpack: '喷射包',
    wings: '小翅膀',
    bow: '蝴蝶结',
    sword: '小木剑',
};

const EYEWEAR_LABELS: Record<EyewearType, string> = {
    none: '',
    glasses: '眼镜',
    visor: '墨镜',
};

/** Normalizes a 4-digit HEX string (optional leading `#`) into uppercase `0000`-`FFFF`, or returns null if invalid. */
export const normalizeCharacterHex = normalizeHex;

/** Generates a random 4-digit uppercase HEX seed (`0000`-`FFFF`). */
export const randomCharacterHex = randomHex;

/** Deterministically derives all character appearance parameters from a 4-digit HEX code. */
export function characterParamsFromHex(rawHex: string, bodyTypeOverride: BodyTypeSetting = 'auto'): CharacterParams {
    const hex = normalizeCharacterHex(rawHex) ?? '0000';
    const rng = createHexRng(hex);

    const skinColor = pick(SKIN_PALETTE, rng);
    const shirtColor = pick(SHIRT_PALETTE, rng);
    const pantsColor = pick(PANTS_PALETTE, rng);
    const hairColor = pick(HAIR_PALETTE, rng);
    const accentColor = pick(ACCENT_PALETTE, rng);
    const headgear = pick(HEADGEARS, rng);
    const eyeStyle = pick(EYE_STYLES, rng);
    const baseEyewear = pick(EYEWEAR_TYPES, rng);
    const mouthStyle = pick(MOUTH_STYLES, rng);
    const blush = rng() < 0.45;
    const backAccessory = pick(BACK_ACCESSORIES, rng);
    const chestStyle = pick(CHEST_STYLES, rng);
    const headScale = range(0.92, 1.14, rng);
    const bodyWidth = range(0.9, 1.14, rng);
    const heightScale = range(0.93, 1.09, rng);
    const armThickness = range(0.9, 1.12, rng);
    const seedBodyType = pick(BODY_TYPES, rng);
    const bodyType = bodyTypeOverride !== 'auto' ? bodyTypeOverride : seedBodyType;

    return {
        hex,
        bodyType,
        skinColor,
        shirtColor,
        pantsColor,
        hairColor,
        accentColor,
        headgear,
        eyeStyle,
        eyewear: bodyType === 'scientist' ? 'glasses' : baseEyewear,
        mouthStyle,
        blush,
        backAccessory,
        chestStyle,
        headScale,
        bodyWidth,
        heightScale,
        armThickness,
    };
}

/** Short human-readable trait summary for the HUD. */
export function describeCharacter(params: CharacterParams): string {
    const parts = [BODY_TYPE_LABELS[params.bodyType], HEADGEAR_LABELS[params.headgear]];
    if (params.eyewear !== 'none') parts.push(EYEWEAR_LABELS[params.eyewear]);
    if (params.backAccessory !== 'none') parts.push(BACK_LABELS[params.backAccessory]);
    return parts.join(' · ');
}

function createMaterial(
    hex: string,
    roughness = 0.64,
    useVertexColor = false,
    emissiveHex?: string,
    emissiveIntensity = 0.5,
): StandardMaterial {
    const material = new StandardMaterial();
    material.diffuse = new Color().fromString(hex);
    material.useMetalness = true;
    material.metalness = 0.05;
    material.glossInvert = true;
    material.gloss = roughness;
    if (useVertexColor) {
        material.diffuseVertexColor = true;
    }
    if (emissiveHex) {
        material.emissive = new Color().fromString(emissiveHex);
        material.emissiveIntensity = emissiveIntensity;
    }
    material.update();
    return material;
}

const INNER_STOPS = [-1, -1, -1, 1, 1, 1] as const;
const DIR_STOPS = [-1, -0.41421356, 0, 0, 0.41421356, 1] as const;

type Vec3Tuple = readonly [number, number, number];

const FACE_BASES: ReadonlyArray<{ u: Vec3Tuple; v: Vec3Tuple; w: Vec3Tuple }> = [
    { u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1] }, // +Z
    { u: [-1, 0, 0], v: [0, 1, 0], w: [0, 0, -1] }, // -Z
    { u: [0, 0, -1], v: [0, 1, 0], w: [1, 0, 0] }, // +X
    { u: [0, 0, 1], v: [0, 1, 0], w: [-1, 0, 0] }, // -X
    { u: [1, 0, 0], v: [0, 0, -1], w: [0, 1, 0] }, // +Y
    { u: [1, 0, 0], v: [0, 0, 1], w: [0, -1, 0] }, // -Y
];

/**
 * Builds a low-poly rounded-corner square block (2-step 22.5°/45° edge arc) with baked
 * top-to-bottom and front-to-back vertex color gradient for soft toy-like shading.
 */
function createRoundedBlockMesh(
    device: GraphicsDevice,
    width: number,
    height: number,
    depth: number,
    bevel: number,
    bottomShade = 0.78,
): Mesh {
    const hx = width / 2;
    const hy = height / 2;
    const hz = depth / 2;
    const r = Math.min(bevel, hx * 0.45, hy * 0.45, hz * 0.45);
    const ix = hx - r;
    const iy = hy - r;
    const iz = hz - r;

    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    let vertexOffset = 0;

    for (const { u, v, w } of FACE_BASES) {
        const innerU = Math.abs(u[0]) * ix + Math.abs(u[1]) * iy + Math.abs(u[2]) * iz;
        const innerV = Math.abs(v[0]) * ix + Math.abs(v[1]) * iy + Math.abs(v[2]) * iz;
        const innerW = Math.abs(w[0]) * ix + Math.abs(w[1]) * iy + Math.abs(w[2]) * iz;

        for (let j = 0; j < 6; j++) {
            const iv = INNER_STOPS[j] * innerV;
            const dv = DIR_STOPS[j];
            for (let i = 0; i < 6; i++) {
                const iu = INNER_STOPS[i] * innerU;
                const du = DIR_STOPS[i];

                const dx = w[0] + u[0] * du + v[0] * dv;
                const dy = w[1] + u[1] * du + v[1] * dv;
                const dz = w[2] + u[2] * du + v[2] * dv;
                const len = Math.hypot(dx, dy, dz) || 1;
                const nx = dx / len;
                const ny = dy / len;
                const nz = dz / len;

                const px = w[0] * innerW + u[0] * iu + v[0] * iv + nx * r;
                const py = w[1] * innerW + u[1] * iu + v[1] * iv + ny * r;
                const pz = w[2] * innerW + u[2] * iu + v[2] * iv + nz * r;

                positions.push(px, py, pz);
                normals.push(nx, ny, nz);

                const ty = (py + hy) / (2 * hy || 1);
                const tz = (pz + hz) / (2 * hz || 1);
                const shade = Math.min(1, (bottomShade + (1 - bottomShade) * ty) * (0.93 + 0.07 * tz));
                colors.push(shade, shade, shade, 1);
            }
        }

        for (let j = 0; j < 5; j++) {
            for (let i = 0; i < 5; i++) {
                const a = vertexOffset + j * 6 + i;
                const b = a + 1;
                const c = a + 7;
                const d = a + 6;
                indices.push(a, b, c, a, c, d);
            }
        }
        vertexOffset += 36;
    }

    const mesh = new Mesh(device);
    mesh.setPositions(positions);
    mesh.setNormals(normals);
    mesh.setColors(colors);
    mesh.setIndices(indices);
    mesh.update();
    return mesh;
}

function addBoxPart(
    parent: Entity,
    name: string,
    material: StandardMaterial,
    pos: [number, number, number],
    scale: [number, number, number],
    rot: [number, number, number] = [0, 0, 0],
    castShadows = true,
): Entity {
    const part = new Entity(name);
    part.addComponent('render', { type: 'box', material });
    part.setLocalPosition(pos[0], pos[1], pos[2]);
    part.setLocalScale(scale[0], scale[1], scale[2]);
    if (rot[0] !== 0 || rot[1] !== 0 || rot[2] !== 0) {
        part.setLocalEulerAngles(rot[0], rot[1], rot[2]);
    }
    if (part.render) {
        part.render.castShadows = castShadows;
        part.render.receiveShadows = castShadows;
    }
    parent.addChild(part);
    return part;
}

function addMeshPart(
    parent: Entity,
    name: string,
    mesh: Mesh,
    material: StandardMaterial,
    pos: [number, number, number],
    castShadows = true,
): Entity {
    const part = new Entity(name);
    const instance = new MeshInstance(mesh, material, part);
    instance.castShadows = castShadows;
    instance.receiveShadows = castShadows;
    part.addComponent('render', { meshInstances: [instance] });
    part.setLocalPosition(pos[0], pos[1], pos[2]);
    if (part.render) {
        part.render.castShadows = castShadows;
        part.render.receiveShadows = castShadows;
    }
    parent.addChild(part);
    return part;
}

function createBone(parent: Entity, name: string, pos: [number, number, number]): Entity {
    const bone = new Entity(name);
    bone.setLocalPosition(pos[0], pos[1], pos[2]);
    parent.addChild(bone);
    return bone;
}

function damp(current: number, target: number, lambda: number, dt: number): number {
    return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

function setEulerX(entity: Entity, angleX: number) {
    const e = entity.getLocalEulerAngles();
    entity.setLocalEulerAngles(angleX, e.y, e.z);
}

/** Builds a small red pennant flag prop (pole + red banner + gold finial). */
export function buildFlagProp(
    name: string,
    trackMat?: (mat: StandardMaterial) => StandardMaterial,
): {
    entity: Entity;
    cloth: Entity;
    materials: StandardMaterial[];
} {
    const materials: StandardMaterial[] = [];
    const register = (mat: StandardMaterial) => {
        materials.push(mat);
        return trackMat ? trackMat(mat) : mat;
    };

    const poleMat = register(createMaterial('#e2e8f0', 0.4));
    const flagMat = register(createMaterial('#ef233c', 0.52, false, '#b5172a', 0.32));
    const finialMat = register(createMaterial('#ffd166', 0.35, false, '#996b00', 0.25));

    const entity = new Entity(name);
    // Pole grows upward from local origin (0, 0, 0) so base sits cleanly at hand or ground.
    addBoxPart(entity, `${name}_pole`, poleMat, [0, 0.36, 0], [0.032, 0.72, 0.032]);
    addBoxPart(entity, `${name}_finial`, finialMat, [0, 0.74, 0], [0.056, 0.056, 0.056]);

    const cloth = createBone(entity, `${name}_cloth_pivot`, [0, 0.58, 0]);
    addBoxPart(cloth, `${name}_cloth_main`, flagMat, [0.16, 0, 0], [0.3, 0.2, 0.022]);
    addBoxPart(cloth, `${name}_cloth_tip`, flagMat, [0.33, 0.02, 0], [0.09, 0.12, 0.02]);

    return { entity, cloth, materials };
}

/** Builds a handheld flashlight prop (handle, bezel, glowing lens, and downward -Y spotlight). */
function buildFlashlightProp(trackMat: (mat: StandardMaterial) => StandardMaterial): {
    entity: Entity;
    spot: Entity;
    lensMat: StandardMaterial;
} {
    const bodyMat = trackMat(createMaterial('#273042', 0.55));
    const bezelMat = trackMat(createMaterial('#cbd5e1', 0.32));
    const lensMat = trackMat(createMaterial('#fff3cc', 0.25, false, '#ffe699', 2.4));

    const entity = new Entity('held_flashlight');
    // Extends along local -Y so when the left arm points forward, the beam shines ahead.
    addBoxPart(entity, 'flashlight_handle', bodyMat, [0, -0.025, 0], [0.05, 0.14, 0.05], [0, 0, 0], false);
    addBoxPart(entity, 'flashlight_bezel', bezelMat, [0, -0.105, 0], [0.072, 0.048, 0.072], [0, 0, 0], false);
    addBoxPart(entity, 'flashlight_lens', lensMat, [0, -0.132, 0], [0.056, 0.012, 0.056], [0, 0, 0], false);

    const spot = new Entity('flashlight_spot');
    spot.setLocalPosition(0, -0.14, 0);
    spot.addComponent('light', {
        type: 'spot',
        color: new Color().fromString('#fff2cc'),
        intensity: 6.5,
        range: 18,
        innerConeAngle: 15,
        outerConeAngle: 34,
        castShadows: true,
        shadowResolution: 1024,
        shadowBias: 0.04,
        normalOffsetBias: 0.015,
    });
    entity.addChild(spot);
    entity.enabled = false;

    return { entity, spot, lensMat };
}

/** Builds a handheld brass compass prop with a rotating red-tipped needle. */
function buildCompassProp(trackMat: (mat: StandardMaterial) => StandardMaterial): {
    entity: Entity;
    needle: Entity;
} {
    const brassMat = trackMat(createMaterial('#f5c451', 0.32, false, '#6b4e00', 0.2));
    const dialMat = trackMat(createMaterial('#132036', 0.45, false, '#1e3a5f', 0.35));
    const needleNorthMat = trackMat(createMaterial('#ef4444', 0.35, false, '#ff6b6b', 0.9));
    const needleSouthMat = trackMat(createMaterial('#e2e8f0', 0.35));

    const entity = new Entity('held_compass');
    addBoxPart(entity, 'compass_case', brassMat, [0, 0, 0], [0.16, 0.036, 0.16]);
    addBoxPart(entity, 'compass_dial', dialMat, [0, 0.016, 0], [0.125, 0.012, 0.125]);

    const needle = new Entity('compass_needle');
    needle.setLocalPosition(0, 0.026, 0);
    addBoxPart(needle, 'compass_needle_n', needleNorthMat, [0, 0, 0.024], [0.022, 0.01, 0.048], [0, 0, 0], false);
    addBoxPart(needle, 'compass_needle_s', needleSouthMat, [0, 0, -0.024], [0.022, 0.01, 0.048], [0, 0, 0], false);
    entity.addChild(needle);
    entity.enabled = false;

    return { entity, needle };
}

/** Builds a white ivory die prop with dark pips for the dice-throwing animation. */
function buildDiceProp(trackMat: (mat: StandardMaterial) => StandardMaterial): Entity {
    const bodyMat = trackMat(createMaterial('#f8fafc', 0.28, false, '#cbd5e1', 0.15));
    const pipMat = trackMat(createMaterial('#0f172a', 0.45));
    const redPipMat = trackMat(createMaterial('#ef4444', 0.35, false, '#dc2626', 0.35));

    const entity = new Entity('held_dice');
    addBoxPart(entity, 'dice_cube', bodyMat, [0, 0, 0], [0.11, 0.11, 0.11]);
    // Top face (1 red pip), front/side faces (dark pips)
    addBoxPart(entity, 'dice_pip_top', redPipMat, [0, 0.056, 0], [0.028, 0.008, 0.028], [0, 0, 0], false);
    addBoxPart(entity, 'dice_pip_f1', pipMat, [-0.022, 0.022, 0.056], [0.02, 0.02, 0.008], [0, 0, 0], false);
    addBoxPart(entity, 'dice_pip_f2', pipMat, [0.022, -0.022, 0.056], [0.02, 0.02, 0.008], [0, 0, 0], false);
    addBoxPart(entity, 'dice_pip_r1', pipMat, [0.056, 0.022, 0.022], [0.008, 0.02, 0.02], [0, 0, 0], false);
    addBoxPart(entity, 'dice_pip_r2', pipMat, [0.056, 0, 0], [0.008, 0.02, 0.02], [0, 0, 0], false);
    addBoxPart(entity, 'dice_pip_r3', pipMat, [0.056, -0.022, -0.022], [0.008, 0.02, 0.02], [0, 0, 0], false);
    entity.enabled = false;
    return entity;
}

/**
 * Low-poly hierarchical skeletal rig for the square-headed cartoon character.
 * Bone structure:
 *   pelvis -> spine -> neck -> head
 *                  |-> shoulderL -> elbowL
 *                  |-> shoulderR -> elbowR -> handR (held flag socket)
 *         -> hipL -> kneeL
 *         -> hipR -> kneeR
 */
export class CartoonCharacterRig {
    readonly params: CharacterParams;
    private readonly root: Entity;
    private readonly materials: StandardMaterial[] = [];
    private readonly meshes: Mesh[] = [];

    private readonly pelvis: Entity;
    private readonly spine: Entity;
    private readonly neck: Entity;
    private readonly head: Entity;
    private readonly shoulderL: Entity;
    private readonly shoulderR: Entity;
    private readonly elbowL: Entity;
    private readonly elbowR: Entity;
    private readonly handL: Entity;
    private readonly handR: Entity;
    private readonly fpFlashlightSocket: Entity;
    private readonly heldFlag: Entity;
    private readonly heldCompass: Entity;
    private readonly compassNeedle: Entity;
    private readonly heldDice: Entity;
    private readonly heldMedal: Entity;
    private readonly medalDiscMat: StandardMaterial;
    private readonly heldFlashlight: Entity;
    private readonly flashlightSpot: Entity;
    private readonly flashlightLensMat: StandardMaterial;
    private readonly hipL: Entity;
    private readonly hipR: Entity;
    private readonly kneeL: Entity;
    private readonly kneeR: Entity;

    private readonly baseHipY: number;
    private walkPhase = 0;
    private idleTime = 0;
    private winTime = 0;
    private lossTime = 0;
    private compassTime = 0;
    private diceTime = 0;
    private medalRank: 1 | 2 | 3 | null = null;
    private strideBlend = 0;
    private flagPlantedFired = false;
    private flashlightEnabled = false;
    private firstPersonMode = false;
    private fpPitchDeg = 0;
    private currentYawDeg = 0;

    onFlagPlant: (() => void) | null = null;

    constructor(
        parent: Entity,
        device: GraphicsDevice,
        params: CharacterParams,
        options?: { headOnly?: boolean; layerId?: number },
    ) {
        this.params = params;
        this.root = new Entity('character_rig');
        parent.addChild(this.root);

        const skinMat = this.trackMat(createMaterial(params.skinColor, 0.68, true));
        const shirtMat = this.trackMat(createMaterial(params.shirtColor, 0.62, true));
        const pantsMat = this.trackMat(createMaterial(params.pantsColor, 0.72, true));
        const hairMat = this.trackMat(createMaterial(params.hairColor, 0.66, true));
        const accentMat = this.trackMat(createMaterial(params.accentColor, 0.52, true));
        const darkMat = this.trackMat(createMaterial('#1a1f2c', 0.45));
        const whiteMat = this.trackMat(createMaterial('#f8fafc', 0.42));
        const blushMat = this.trackMat(createMaterial('#ff758f', 0.65));
        const goldMat = this.trackMat(createMaterial('#ffd166', 0.35, false, '#996b00', 0.25));

        const tallMul = params.bodyType === 'tall' ? 1.18 : 1;
        const armMul = params.bodyType === 'scientist' ? 1.24 : 1;
        const headWidthMul = params.bodyType === 'tall' ? 0.82 : 1;
        const headDepthMul = params.bodyType === 'tall' ? 0.88 : 1;

        const thighH = 0.16 * params.heightScale * tallMul;
        const shinH = 0.16 * params.heightScale * tallMul;
        const shoeH = 0.07;
        const legW = 0.125 * params.bodyWidth;
        const legD = 0.13 * params.bodyWidth;
        const hipOffsetX = 0.088 * params.bodyWidth;

        const torsoW = 0.34 * params.bodyWidth;
        const torsoH = 0.34 * params.heightScale * tallMul;
        const torsoD = 0.21 * (0.65 + 0.35 * params.bodyWidth);

        const armW = 0.1 * params.armThickness;
        const upperArmH = 0.16 * params.heightScale * tallMul * armMul;
        const forearmH = 0.15 * params.heightScale * tallMul * armMul;

        // Head ~10% smaller than initial 0.54, with subtle rounded corners and gradient shading.
        const baseHead = 0.48 * params.headScale;
        const headW = baseHead * headWidthMul;
        const headH = baseHead * 0.92;
        const headD = baseHead * 0.94 * headDepthMul;
        const headBevel = Math.min(headW, headH, headD) * 0.135;

        // Place pelvis at exact leg length so shoes rest cleanly on y = 0.
        this.baseHipY = thighH + shinH;
        this.pelvis = createBone(this.root, 'bone_pelvis', [0, this.baseHipY, 0]);
        addBoxPart(this.pelvis, 'pelvis_mesh', pantsMat, [0, 0.015, 0], [torsoW * 0.94, 0.07, torsoD * 0.94]);

        // Left & Right Legs (hip -> thigh -> knee -> shin + shoe)
        this.hipL = createBone(this.pelvis, 'bone_hip_L', [-hipOffsetX, 0, 0]);
        this.hipR = createBone(this.pelvis, 'bone_hip_R', [hipOffsetX, 0, 0]);
        this.kneeL = this.buildLeg(device, this.hipL, 'L', legW, legD, thighH, shinH, shoeH, pantsMat, accentMat);
        this.kneeR = this.buildLeg(device, this.hipR, 'R', legW, legD, thighH, shinH, shoeH, pantsMat, accentMat);

        // Spine & Rounded-Gradient Torso
        this.spine = createBone(this.pelvis, 'bone_spine', [0, 0.03, 0]);
        const torsoMesh = this.trackMesh(createRoundedBlockMesh(device, torsoW, torsoH, torsoD, 0.03, 0.8));
        addMeshPart(this.spine, 'torso_mesh', torsoMesh, shirtMat, [0, torsoH / 2, 0]);
        this.buildChestDetail(this.spine, torsoW, torsoH, torsoD, pantsMat, accentMat);
        this.buildBackAccessory(this.spine, torsoW, torsoH, torsoD, accentMat, shirtMat, whiteMat, goldMat);

        // Left & Right Arms (shoulder -> upperArm -> elbow -> forearm/hand)
        const shoulderX = torsoW / 2 + armW / 2 + 0.018;
        const shoulderY = torsoH - 0.045;
        this.shoulderL = createBone(this.spine, 'bone_shoulder_L', [-shoulderX, shoulderY, 0]);
        this.shoulderR = createBone(this.spine, 'bone_shoulder_R', [shoulderX, shoulderY, 0]);
        this.elbowL = this.buildArm(device, this.shoulderL, 'L', armW, upperArmH, forearmH, shirtMat, skinMat);
        this.elbowR = this.buildArm(device, this.shoulderR, 'R', armW, upperArmH, forearmH, shirtMat, skinMat);

        // Left hand socket + held flashlight prop for night mode.
        this.handL = createBone(this.elbowL, 'bone_hand_L', [0, -forearmH, 0.02]);
        this.fpFlashlightSocket = createBone(this.root, 'fp_flashlight_socket', [-0.2, 0.89, 0.36]);
        this.fpFlashlightSocket.setLocalEulerAngles(-90, 10, 0);
        const flashlightProp = buildFlashlightProp((m) => this.trackMat(m));
        this.heldFlashlight = flashlightProp.entity;
        this.flashlightSpot = flashlightProp.spot;
        this.flashlightLensMat = flashlightProp.lensMat;
        this.handL.addChild(this.heldFlashlight);

        // Right hand socket + held red flag & compass props.
        this.handR = createBone(this.elbowR, 'bone_hand_R', [0, -forearmH, 0.02]);
        const flagProp = buildFlagProp('held_flag', (m) => this.trackMat(m));
        this.heldFlag = flagProp.entity;
        this.heldFlag.setLocalPosition(0, -0.08, 0.02);
        this.heldFlag.setLocalEulerAngles(85, 0, 0);
        this.heldFlag.enabled = false;
        this.handR.addChild(this.heldFlag);

        const compassProp = buildCompassProp((m) => this.trackMat(m));
        this.heldCompass = compassProp.entity;
        this.compassNeedle = compassProp.needle;
        this.heldCompass.setLocalPosition(-0.02, -0.04, 0.06);
        this.heldCompass.setLocalEulerAngles(28, 0, 0);
        this.heldCompass.enabled = false;
        this.handR.addChild(this.heldCompass);

        this.heldDice = buildDiceProp((m) => this.trackMat(m));
        this.heldDice.setLocalPosition(0, -0.04, 0.04);
        this.handR.addChild(this.heldDice);

        // Chest-mounted 3D Medal prop (Gold / Silver / Bronze) for podium celebration
        this.heldMedal = new Entity('held_medal');
        this.heldMedal.setLocalPosition(0, torsoH * 0.54, torsoD * 0.5 + 0.14);
        this.heldMedal.enabled = false;
        this.spine.addChild(this.heldMedal);

        this.medalDiscMat = this.trackMat(createMaterial('#ffd700', 0.85, true, '#f59e0b', 0.45));
        const ribbonMat = this.trackMat(createMaterial('#ef4444', 0.4, false, '#b91c1c', 0.15));
        const disc = new Entity('medal_disc');
        disc.addComponent('render', { type: 'cylinder', material: this.medalDiscMat, castShadows: true });
        disc.setLocalEulerAngles(90, 0, 0);
        disc.setLocalScale(0.24, 0.045, 0.24);
        this.heldMedal.addChild(disc);

        const strapL = new Entity('medal_strap_l');
        strapL.addComponent('render', { type: 'box', material: ribbonMat, castShadows: false });
        strapL.setLocalPosition(-0.055, 0.15, -0.04);
        strapL.setLocalEulerAngles(-18, 0, -20);
        strapL.setLocalScale(0.04, 0.2, 0.02);
        this.heldMedal.addChild(strapL);

        const strapR = new Entity('medal_strap_r');
        strapR.addComponent('render', { type: 'box', material: ribbonMat, castShadows: false });
        strapR.setLocalPosition(0.055, 0.15, -0.04);
        strapR.setLocalEulerAngles(-18, 0, 20);
        strapR.setLocalScale(0.04, 0.2, 0.02);
        this.heldMedal.addChild(strapR);

        // Neck & Rounded-Corner Square Head with Gradient
        this.neck = createBone(this.spine, 'bone_neck', [0, torsoH, 0]);
        addBoxPart(this.neck, 'neck_mesh', skinMat, [0, 0.025, 0], [0.11, 0.055, 0.11]);
        this.head = createBone(this.neck, 'bone_head', [0, 0.04, 0]);
        const headMesh = this.trackMesh(createRoundedBlockMesh(device, headW, headH, headD, headBevel, 0.78));
        addMeshPart(this.head, 'head_mesh', headMesh, skinMat, [0, headH / 2, 0]);

        this.buildFace(this.head, headW, headH, headD, darkMat, whiteMat, blushMat, accentMat);
        this.buildHeadgear(device, this.head, headW, headH, headD, hairMat, accentMat, goldMat, skinMat);

        if (options?.headOnly) {
            this.root.addChild(this.neck);
            this.neck.setLocalPosition(0, -headH * 0.5, 0);
            this.pelvis.enabled = false;
        }
        if (options?.layerId !== undefined) {
            this.assignLayerRecursive(this.root, options.layerId);
        }
    }

    private assignLayerRecursive(entity: Entity, layerId: number) {
        if (entity.render) {
            entity.render.layers = [layerId];
            entity.render.castShadows = false;
            entity.render.receiveShadows = false;
        }
        for (const child of entity.children) {
            if (child instanceof Entity) this.assignLayerRecursive(child, layerId);
        }
    }

    /** Sets head orientation directly when used as a 3D head portrait. */
    setPortraitHeadPose(pitchDeg: number, yawDeg: number) {
        this.head.setLocalEulerAngles(pitchDeg, yawDeg, 0);
    }

    private trackMat(mat: StandardMaterial): StandardMaterial {
        this.materials.push(mat);
        return mat;
    }

    private trackMesh(mesh: Mesh): Mesh {
        this.meshes.push(mesh);
        return mesh;
    }

    private buildLeg(
        device: GraphicsDevice,
        hipBone: Entity,
        side: 'L' | 'R',
        legW: number,
        legD: number,
        thighH: number,
        shinH: number,
        shoeH: number,
        pantsMat: StandardMaterial,
        shoeMat: StandardMaterial,
    ): Entity {
        const thighMesh = this.trackMesh(createRoundedBlockMesh(device, legW, thighH, legD, 0.016, 0.84));
        addMeshPart(hipBone, `thigh_${side}`, thighMesh, pantsMat, [0, -thighH / 2, 0]);
        const knee = createBone(hipBone, `bone_knee_${side}`, [0, -thighH, 0]);
        const shinMesh = this.trackMesh(createRoundedBlockMesh(device, legW * 0.92, shinH, legD * 0.92, 0.014, 0.82));
        addMeshPart(knee, `shin_${side}`, shinMesh, pantsMat, [0, -shinH / 2, 0]);
        const shoeMesh = this.trackMesh(createRoundedBlockMesh(device, legW * 1.06, shoeH, legD * 1.38, 0.018, 0.8));
        addMeshPart(knee, `shoe_${side}`, shoeMesh, shoeMat, [0, -shinH + shoeH / 2, legD * 0.16]);
        // 鞋底浅色边缘与鞋头细节，提升近景质感
        const soleMat = this.trackMat(createMaterial('#f1f5f9', 0.82));
        addBoxPart(
            knee,
            `shoe_sole_${side}`,
            soleMat,
            [0, -shinH + 0.011, legD * 0.16],
            [legW * 1.09, 0.02, legD * 1.41],
            [0, 0, 0],
            false,
        );
        return knee;
    }

    private buildArm(
        device: GraphicsDevice,
        shoulderBone: Entity,
        side: 'L' | 'R',
        armW: number,
        upperArmH: number,
        forearmH: number,
        shirtMat: StandardMaterial,
        skinMat: StandardMaterial,
    ): Entity {
        const upperMesh = this.trackMesh(createRoundedBlockMesh(device, armW, upperArmH, armW, 0.015, 0.84));
        addMeshPart(shoulderBone, `upper_arm_${side}`, upperMesh, shirtMat, [0, -upperArmH / 2, 0]);
        const elbow = createBone(shoulderBone, `bone_elbow_${side}`, [0, -upperArmH, 0]);

        // 袖口收边环：让短袖/上衣与皮肤前臂的衔接更有层次感
        const cuffH = Math.max(0.022, forearmH * 0.16);
        const cuffMesh = this.trackMesh(
            createRoundedBlockMesh(device, armW * 0.98, cuffH, armW * 0.98, 0.01, 0.82),
        );
        addMeshPart(elbow, `wrist_cuff_${side}`, cuffMesh, shirtMat, [0, -cuffH * 0.45, 0]);

        const foreMesh = this.trackMesh(createRoundedBlockMesh(device, armW * 0.9, forearmH, armW * 0.9, 0.015, 0.84));
        addMeshPart(elbow, `forearm_${side}`, foreMesh, skinMat, [0, -forearmH / 2, 0]);

        // 手部细节组装：圆润手掌 + 4 根错落微曲的手指 + 对向大拇指
        const handGroup = new Entity(`hand_detail_${side}`);
        handGroup.setLocalPosition(0, -forearmH, 0);
        elbow.addChild(handGroup);

        const palmW = armW * 0.92;
        const palmH = armW * 0.72;
        const palmD = armW * 0.54;
        const palmMesh = this.trackMesh(createRoundedBlockMesh(device, palmW, palmH, palmD, 0.014, 0.82));
        addMeshPart(handGroup, `palm_${side}`, palmMesh, skinMat, [0, -palmH * 0.32, 0.008]);

        // 4 根手指（食指、中指、无名指、小指），长度略有起伏并微微前屈
        const innerSign = side === 'L' ? -1 : 1;
        const fingerLenRatios = [0.42, 0.48, 0.44, 0.34] as const;
        const fingerW = palmW * 0.21;
        const fingerD = palmD * 0.56;
        const fingerSpacing = palmW * 0.23;

        for (let i = 0; i < 4; i++) {
            const fingerH = armW * fingerLenRatios[i];
            const fx = (1.5 - i) * fingerSpacing * -innerSign;
            const fy = -palmH * 0.68 - fingerH * 0.32;
            const fz = 0.016 + (i === 1 ? 0.003 : 0);
            addBoxPart(
                handGroup,
                `finger_${side}_${i}`,
                skinMat,
                [fx, fy, fz],
                [fingerW, fingerH, fingerD],
                [-14, 0, 0],
                false,
            );
        }

        // 大拇指：朝向身体内侧并略微向前张开
        const thumbH = armW * 0.38;
        const thumbW = palmW * 0.26;
        const thumbD = palmD * 0.62;
        addBoxPart(
            handGroup,
            `thumb_${side}`,
            skinMat,
            [innerSign * (palmW * 0.48), -palmH * 0.28, palmD * 0.28],
            [thumbW, thumbH, thumbD],
            [-18, 0, innerSign * -28],
            false,
        );

        return elbow;
    }

    private buildChestDetail(
        spine: Entity,
        torsoW: number,
        torsoH: number,
        torsoD: number,
        pantsMat: StandardMaterial,
        accentMat: StandardMaterial,
    ) {
        const frontZ = torsoD / 2 + 0.008;
        switch (this.params.chestStyle) {
            case 'stripe':
                addBoxPart(
                    spine,
                    'chest_stripe',
                    accentMat,
                    [0, torsoH * 0.56, frontZ],
                    [torsoW * 0.92, torsoH * 0.22, 0.02],
                    [0, 0, 0],
                    false,
                );
                break;
            case 'tie':
                addBoxPart(
                    spine,
                    'chest_tie',
                    accentMat,
                    [0, torsoH * 0.58, frontZ],
                    [0.055, torsoH * 0.52, 0.02],
                    [0, 0, 0],
                    false,
                );
                break;
            case 'overalls':
                addBoxPart(
                    spine,
                    'overalls_bib',
                    pantsMat,
                    [0, torsoH * 0.28, frontZ],
                    [torsoW * 0.66, torsoH * 0.46, 0.022],
                    [0, 0, 0],
                    false,
                );
                addBoxPart(
                    spine,
                    'overalls_strap_L',
                    pantsMat,
                    [-torsoW * 0.24, torsoH * 0.72, frontZ],
                    [0.05, torsoH * 0.42, 0.02],
                    [0, 0, 0],
                    false,
                );
                addBoxPart(
                    spine,
                    'overalls_strap_R',
                    pantsMat,
                    [torsoW * 0.24, torsoH * 0.72, frontZ],
                    [0.05, torsoH * 0.42, 0.02],
                    [0, 0, 0],
                    false,
                );
                break;
            case 'vest':
                // 马甲前片与中缝纽扣
                addBoxPart(
                    spine,
                    'vest_L',
                    pantsMat,
                    [-torsoW * 0.27, torsoH * 0.46, frontZ],
                    [torsoW * 0.4, torsoH * 0.84, 0.02],
                    [0, 0, 0],
                    false,
                );
                addBoxPart(
                    spine,
                    'vest_R',
                    pantsMat,
                    [torsoW * 0.27, torsoH * 0.46, frontZ],
                    [torsoW * 0.4, torsoH * 0.84, 0.02],
                    [0, 0, 0],
                    false,
                );
                addBoxPart(
                    spine,
                    'vest_btn_top',
                    accentMat,
                    [0, torsoH * 0.34, frontZ + 0.008],
                    [0.036, 0.036, 0.012],
                    [0, 0, 0],
                    false,
                );
                addBoxPart(
                    spine,
                    'vest_btn_bot',
                    accentMat,
                    [0, torsoH * 0.18, frontZ + 0.008],
                    [0.036, 0.036, 0.012],
                    [0, 0, 0],
                    false,
                );
                break;
            case 'scarf':
                // 绕颈围巾与前胸垂尾
                addBoxPart(
                    spine,
                    'scarf_wrap',
                    accentMat,
                    [0, torsoH - 0.015, 0],
                    [torsoW * 1.08, 0.075, torsoD * 1.18],
                    [0, 0, 0],
                    false,
                );
                addBoxPart(
                    spine,
                    'scarf_tail',
                    accentMat,
                    [torsoW * 0.18, torsoH * 0.66, frontZ + 0.012],
                    [0.075, torsoH * 0.48, 0.026],
                    [0, 0, -8],
                    false,
                );
                break;
            case 'badge':
                // 左胸小徽章（底托 + 十字/高光芯）
                addBoxPart(
                    spine,
                    'chest_badge_base',
                    accentMat,
                    [-torsoW * 0.22, torsoH * 0.64, frontZ + 0.004],
                    [0.095, 0.095, 0.018],
                    [0, 0, 45],
                    false,
                );
                addBoxPart(
                    spine,
                    'chest_badge_core',
                    pantsMat,
                    [-torsoW * 0.22, torsoH * 0.64, frontZ + 0.012],
                    [0.048, 0.048, 0.012],
                    [0, 0, 0],
                    false,
                );
                break;
            case 'plain':
                break;
        }
    }

    private buildBackAccessory(
        spine: Entity,
        torsoW: number,
        torsoH: number,
        torsoD: number,
        accentMat: StandardMaterial,
        shirtMat: StandardMaterial,
        whiteMat: StandardMaterial,
        goldMat: StandardMaterial,
    ) {
        const backZ = -(torsoD / 2 + 0.06);
        switch (this.params.backAccessory) {
            case 'backpack':
                addBoxPart(
                    spine,
                    'backpack_main',
                    accentMat,
                    [0, torsoH * 0.52, backZ],
                    [torsoW * 0.78, torsoH * 0.72, 0.13],
                );
                addBoxPart(
                    spine,
                    'backpack_pocket',
                    goldMat,
                    [0, torsoH * 0.34, backZ - 0.07],
                    [torsoW * 0.52, torsoH * 0.28, 0.03],
                );
                break;
            case 'cape': {
                // 分层飘逸披风：肩扣领襟 + 三段渐宽披风主体 + 竖向褶皱 + 金色下摆滚边
                const capeZ = -(torsoD / 2 + 0.025);
                addBoxPart(
                    spine,
                    'cape_collar',
                    accentMat,
                    [0, torsoH * 0.9, -(torsoD / 2 + 0.01)],
                    [torsoW * 0.98, 0.06, torsoD * 0.55],
                );
                addBoxPart(
                    spine,
                    'cape_clasp_L',
                    goldMat,
                    [-torsoW * 0.34, torsoH * 0.89, capeZ - 0.01],
                    [0.055, 0.055, 0.03],
                    [0, 0, 0],
                    false,
                );
                addBoxPart(
                    spine,
                    'cape_clasp_R',
                    goldMat,
                    [torsoW * 0.34, torsoH * 0.89, capeZ - 0.01],
                    [0.055, 0.055, 0.03],
                    [0, 0, 0],
                    false,
                );
                addBoxPart(
                    spine,
                    'cape_upper',
                    accentMat,
                    [0, torsoH * 0.68, capeZ - 0.02],
                    [torsoW * 0.9, torsoH * 0.42, 0.03],
                    [8, 0, 0],
                );
                addBoxPart(
                    spine,
                    'cape_mid',
                    accentMat,
                    [0, torsoH * 0.34, capeZ - 0.065],
                    [torsoW * 1.04, torsoH * 0.44, 0.028],
                    [15, 0, 0],
                );
                addBoxPart(
                    spine,
                    'cape_hem',
                    accentMat,
                    [0, torsoH * 0.03, capeZ - 0.13],
                    [torsoW * 1.16, torsoH * 0.34, 0.026],
                    [22, 0, 0],
                );
                // 披风金色下摆滚边
                addBoxPart(
                    spine,
                    'cape_trim',
                    goldMat,
                    [0, -torsoH * 0.125, capeZ - 0.19],
                    [torsoW * 1.18, 0.048, 0.03],
                    [22, 0, 0],
                    false,
                );
                // 两侧立体竖向褶皱，增加层次感
                for (const [label, sign] of [
                    ['L', -1],
                    ['R', 1],
                ] as const) {
                    addBoxPart(
                        spine,
                        `cape_pleat_${label}`,
                        shirtMat,
                        [sign * torsoW * 0.32, torsoH * 0.32, capeZ - 0.088],
                        [0.045, torsoH * 0.86, 0.018],
                        [15, 0, sign * 4],
                        false,
                    );
                }
                break;
            }
            case 'jetpack':
                addBoxPart(
                    spine,
                    'jetpack_L',
                    whiteMat,
                    [-torsoW * 0.24, torsoH * 0.55, backZ],
                    [0.09, torsoH * 0.65, 0.1],
                );
                addBoxPart(
                    spine,
                    'jetpack_R',
                    whiteMat,
                    [torsoW * 0.24, torsoH * 0.55, backZ],
                    [0.09, torsoH * 0.65, 0.1],
                );
                addBoxPart(
                    spine,
                    'jetpack_nozzle_L',
                    shirtMat,
                    [-torsoW * 0.24, torsoH * 0.18, backZ],
                    [0.06, 0.07, 0.06],
                );
                addBoxPart(
                    spine,
                    'jetpack_nozzle_R',
                    shirtMat,
                    [torsoW * 0.24, torsoH * 0.18, backZ],
                    [0.06, 0.07, 0.06],
                );
                break;
            case 'wings': {
                // 分层羽翼：肩背挂点 + 金边前缘翼骨 + 4 层阶梯状外展羽毛
                const wingRootZ = -(torsoD / 2 + 0.032);
                const featherSpecs: ReadonlyArray<[number, number, number, number, number]> = [
                    // [横向偏移, 纵向偏移, 长度, 高度, 俯仰倾角(deg)]
                    [0.24, 0.085, 0.3, 0.082, 22],
                    [0.2, 0.02, 0.25, 0.072, 10],
                    [0.16, -0.04, 0.2, 0.064, -2],
                    [0.12, -0.095, 0.14, 0.056, -14],
                ];
                for (const [label, sign] of [
                    ['L', -1],
                    ['R', 1],
                ] as const) {
                    const wingPivot = new Entity(`wing_pivot_${label}`);
                    wingPivot.setLocalPosition(sign * torsoW * 0.26, torsoH * 0.64, wingRootZ);
                    wingPivot.setLocalEulerAngles(0, -sign * 26, sign * 8);
                    spine.addChild(wingPivot);

                    // 翼根衔接点
                    addBoxPart(wingPivot, `wing_joint_${label}`, goldMat, [sign * 0.04, 0.02, 0], [0.08, 0.09, 0.052]);
                    // 上缘金色翼骨饰条
                    addBoxPart(
                        wingPivot,
                        `wing_edge_${label}`,
                        goldMat,
                        [sign * 0.22, 0.115, 0.008],
                        [0.32, 0.032, 0.038],
                        [0, 0, sign * 24],
                        false,
                    );
                    // 4 片层叠羽毛（略微前后错开防止 Z-fighting）
                    featherSpecs.forEach(([ox, oy, fw, fh, angle], idx) => {
                        addBoxPart(
                            wingPivot,
                            `wing_feather_${label}_${idx}`,
                            whiteMat,
                            [sign * ox, oy, -idx * 0.007],
                            [fw, fh, 0.03 - idx * 0.003],
                            [0, 0, sign * angle],
                        );
                    });
                }
                break;
            }
            case 'bow':
                // 背部双叶蝴蝶结与中央结扣
                addBoxPart(
                    spine,
                    'bow_knot',
                    goldMat,
                    [0, torsoH * 0.6, backZ + 0.02],
                    [0.075, 0.075, 0.045],
                );
                addBoxPart(
                    spine,
                    'bow_loop_L',
                    accentMat,
                    [-0.125, torsoH * 0.6, backZ + 0.02],
                    [0.18, 0.115, 0.04],
                    [0, 0, 12],
                );
                addBoxPart(
                    spine,
                    'bow_loop_R',
                    accentMat,
                    [0.125, torsoH * 0.6, backZ + 0.02],
                    [0.18, 0.115, 0.04],
                    [0, 0, -12],
                );
                addBoxPart(
                    spine,
                    'bow_tail_L',
                    accentMat,
                    [-0.06, torsoH * 0.43, backZ + 0.02],
                    [0.06, 0.18, 0.026],
                    [8, 0, 16],
                );
                addBoxPart(
                    spine,
                    'bow_tail_R',
                    accentMat,
                    [0.06, torsoH * 0.43, backZ + 0.02],
                    [0.06, 0.18, 0.026],
                    [8, 0, -16],
                );
                break;
            case 'sword': {
                // 斜背的小木剑（剑身 + 护手 + 剑柄 + 剑首）
                const sword = new Entity('back_sword');
                sword.setLocalPosition(0, torsoH * 0.56, backZ + 0.02);
                sword.setLocalEulerAngles(0, 0, -34);
                spine.addChild(sword);
                addBoxPart(sword, 'sword_blade', whiteMat, [0, -0.06, 0], [0.065, 0.46, 0.028]);
                addBoxPart(sword, 'sword_guard', goldMat, [0, 0.18, 0], [0.18, 0.04, 0.045]);
                addBoxPart(sword, 'sword_grip', accentMat, [0, 0.27, 0], [0.045, 0.14, 0.038]);
                addBoxPart(sword, 'sword_pommel', goldMat, [0, 0.355, 0], [0.062, 0.055, 0.052]);
                break;
            }
            case 'none':
                break;
        }
    }

    private buildFace(
        head: Entity,
        headW: number,
        headH: number,
        headD: number,
        darkMat: StandardMaterial,
        whiteMat: StandardMaterial,
        blushMat: StandardMaterial,
        accentMat: StandardMaterial,
    ) {
        const faceZ = headD / 2 + 0.008;
        const eyeX = headW * 0.21;
        const eyeY = headH * 0.52;

        if (this.params.eyewear === 'visor') {
            addBoxPart(
                head,
                'face_visor',
                darkMat,
                [0, eyeY, faceZ + 0.015],
                [headW * 0.78, headH * 0.23, 0.036],
                [0, 0, 0],
                false,
            );
            addBoxPart(
                head,
                'face_visor_glint',
                accentMat,
                [-headW * 0.2, eyeY + 0.018, faceZ + 0.035],
                [headW * 0.18, 0.024, 0.008],
                [0, 0, 0],
                false,
            );
        } else {
            const eyeSize = this.params.eyeStyle === 'wide' ? 0.084 : this.params.eyeStyle === 'pixel' ? 0.058 : 0.068;
            const eyeHeight = this.params.eyeStyle === 'sleepy' ? 0.03 : eyeSize;

            for (const [label, sign] of [
                ['L', -1],
                ['R', 1],
            ] as const) {
                addBoxPart(
                    head,
                    `eye_${label}`,
                    darkMat,
                    [sign * eyeX, eyeY, faceZ],
                    [eyeSize, eyeHeight, 0.018],
                    [0, 0, 0],
                    false,
                );
                if (this.params.eyeStyle === 'wide') {
                    addBoxPart(
                        head,
                        `eye_shine_${label}`,
                        whiteMat,
                        [sign * eyeX + 0.016, eyeY + 0.018, faceZ + 0.01],
                        [0.023, 0.023, 0.008],
                        [0, 0, 0],
                        false,
                    );
                }
            }

            if (this.params.eyewear === 'glasses') {
                addBoxPart(
                    head,
                    'glasses_bridge',
                    accentMat,
                    [0, eyeY + 0.012, faceZ + 0.02],
                    [headW * 0.2, 0.02, 0.018],
                    [0, 0, 0],
                    false,
                );
                for (const [label, sign] of [
                    ['L', -1],
                    ['R', 1],
                ] as const) {
                    addBoxPart(
                        head,
                        `glasses_frame_${label}`,
                        accentMat,
                        [sign * eyeX, eyeY, faceZ + 0.015],
                        [eyeSize + 0.04, eyeSize + 0.04, 0.014],
                        [0, 0, 0],
                        false,
                    );
                    addBoxPart(
                        head,
                        `glasses_lens_${label}`,
                        whiteMat,
                        [sign * eyeX, eyeY, faceZ + 0.021],
                        [eyeSize + 0.01, eyeSize + 0.01, 0.008],
                        [0, 0, 0],
                        false,
                    );
                    addBoxPart(
                        head,
                        `glasses_pupil_${label}`,
                        darkMat,
                        [sign * eyeX, eyeY, faceZ + 0.025],
                        [eyeSize * 0.65, eyeHeight * 0.65, 0.008],
                        [0, 0, 0],
                        false,
                    );
                }
            }
        }

        if (this.params.blush) {
            for (const [label, sign] of [
                ['L', -1],
                ['R', 1],
            ] as const) {
                addBoxPart(
                    head,
                    `blush_${label}`,
                    blushMat,
                    [sign * headW * 0.29, headH * 0.35, faceZ],
                    [0.056, 0.032, 0.014],
                    [0, 0, 0],
                    false,
                );
            }
        }

        const mouthY = headH * 0.25;
        switch (this.params.mouthStyle) {
            case 'smile':
                addBoxPart(head, 'mouth_base', darkMat, [0, mouthY, faceZ], [0.095, 0.022, 0.015], [0, 0, 0], false);
                addBoxPart(
                    head,
                    'mouth_corner_L',
                    darkMat,
                    [-0.052, mouthY + 0.014, faceZ],
                    [0.022, 0.022, 0.015],
                    [0, 0, 0],
                    false,
                );
                addBoxPart(
                    head,
                    'mouth_corner_R',
                    darkMat,
                    [0.052, mouthY + 0.014, faceZ],
                    [0.022, 0.022, 0.015],
                    [0, 0, 0],
                    false,
                );
                break;
            case 'open':
                addBoxPart(head, 'mouth_open', darkMat, [0, mouthY, faceZ], [0.078, 0.056, 0.016], [0, 0, 0], false);
                break;
            case 'cat':
                addBoxPart(
                    head,
                    'mouth_cat_L',
                    darkMat,
                    [-0.028, mouthY, faceZ],
                    [0.042, 0.02, 0.015],
                    [0, 0, 18],
                    false,
                );
                addBoxPart(
                    head,
                    'mouth_cat_R',
                    darkMat,
                    [0.028, mouthY, faceZ],
                    [0.042, 0.02, 0.015],
                    [0, 0, -18],
                    false,
                );
                break;
            case 'flat':
                addBoxPart(head, 'mouth_flat', darkMat, [0, mouthY, faceZ], [0.078, 0.02, 0.015], [0, 0, 0], false);
                break;
        }
    }

    private buildHeadgear(
        device: GraphicsDevice,
        head: Entity,
        headW: number,
        headH: number,
        headD: number,
        hairMat: StandardMaterial,
        accentMat: StandardMaterial,
        goldMat: StandardMaterial,
        skinMat: StandardMaterial,
    ) {
        const topY = headH;
        const capMesh = (w: number, h: number, d: number) =>
            this.trackMesh(createRoundedBlockMesh(device, w, h, d, Math.min(w, h, d) * 0.25, 0.8));

        switch (this.params.headgear) {
            case 'flatHair':
                addMeshPart(head, 'hair_top', capMesh(headW * 1.03, 0.095, headD * 1.03), hairMat, [
                    0,
                    topY + 0.032,
                    -0.01,
                ]);
                addBoxPart(
                    head,
                    'hair_bangs',
                    hairMat,
                    [0, topY - 0.025, headD / 2 + 0.008],
                    [headW * 0.84, 0.07, 0.035],
                );
                addBoxPart(
                    head,
                    'hair_back',
                    hairMat,
                    [0, headH * 0.62, -(headD / 2 + 0.008)],
                    [headW * 0.94, headH * 0.64, 0.035],
                );
                break;

            case 'spikyHair':
                addMeshPart(head, 'hair_base', capMesh(headW * 1.02, 0.078, headD * 1.02), hairMat, [
                    0,
                    topY + 0.022,
                    0,
                ]);
                for (let i = -1; i <= 1; i++) {
                    addBoxPart(
                        head,
                        `hair_spike_${i}`,
                        hairMat,
                        [i * headW * 0.25, topY + 0.115, 0.02],
                        [0.098, 0.145, 0.11],
                        [0, 0, -i * 14],
                    );
                }
                addBoxPart(
                    head,
                    'hair_back_spike',
                    hairMat,
                    [0, topY + 0.09, -headD * 0.25],
                    [0.12, 0.13, 0.12],
                    [-18, 0, 0],
                );
                break;

            case 'bobHair':
                addMeshPart(head, 'hair_top', capMesh(headW * 1.05, 0.095, headD * 1.05), hairMat, [
                    0,
                    topY + 0.035,
                    0,
                ]);
                addBoxPart(
                    head,
                    'hair_side_L',
                    hairMat,
                    [-(headW / 2 + 0.02), headH * 0.45, -0.02],
                    [0.055, headH * 0.8, headD * 0.86],
                );
                addBoxPart(
                    head,
                    'hair_side_R',
                    hairMat,
                    [headW / 2 + 0.02, headH * 0.45, -0.02],
                    [0.055, headH * 0.8, headD * 0.86],
                );
                addBoxPart(
                    head,
                    'hair_back',
                    hairMat,
                    [0, headH * 0.48, -(headD / 2 + 0.015)],
                    [headW * 1.02, headH * 0.82, 0.055],
                );
                break;

            case 'cap':
                addMeshPart(head, 'cap_dome', capMesh(headW * 1.04, 0.11, headD * 1.04), accentMat, [
                    0,
                    topY + 0.04,
                    -0.01,
                ]);
                addBoxPart(head, 'cap_brim', accentMat, [0, topY - 0.01, headD / 2 + 0.09], [headW * 0.9, 0.035, 0.2]);
                addBoxPart(head, 'cap_button', goldMat, [0, topY + 0.105, -0.01], [0.055, 0.028, 0.055]);
                break;

            case 'beanie':
                addMeshPart(head, 'beanie_cuff', capMesh(headW * 1.06, 0.075, headD * 1.06), hairMat, [
                    0,
                    topY + 0.005,
                    0,
                ]);
                addMeshPart(head, 'beanie_top', capMesh(headW * 0.94, 0.11, headD * 0.94), accentMat, [
                    0,
                    topY + 0.075,
                    0,
                ]);
                addBoxPart(head, 'beanie_pom', goldMat, [0, topY + 0.16, 0], [0.1, 0.1, 0.1]);
                break;

            case 'crown':
                addMeshPart(head, 'hair_base', capMesh(headW, 0.055, headD), hairMat, [0, topY + 0.018, 0]);
                addBoxPart(head, 'crown_band', goldMat, [0, topY + 0.08, 0], [headW * 0.72, 0.065, headD * 0.72]);
                for (const [idx, [x, z]] of [
                    [-1, -1],
                    [1, -1],
                    [-1, 1],
                    [1, 1],
                ].entries()) {
                    addBoxPart(
                        head,
                        `crown_tip_${idx}`,
                        goldMat,
                        [x * headW * 0.27, topY + 0.145, z * headD * 0.27],
                        [0.068, 0.078, 0.068],
                    );
                }
                break;

            case 'catEars':
                addMeshPart(head, 'hair_base', capMesh(headW * 1.02, 0.065, headD * 1.02), hairMat, [
                    0,
                    topY + 0.022,
                    0,
                ]);
                for (const [label, sign] of [
                    ['L', -1],
                    ['R', 1],
                ] as const) {
                    addBoxPart(
                        head,
                        `ear_outer_${label}`,
                        hairMat,
                        [sign * headW * 0.31, topY + 0.115, 0],
                        [0.115, 0.125, 0.08],
                        [0, 0, -sign * 10],
                    );
                    addBoxPart(
                        head,
                        `ear_inner_${label}`,
                        skinMat,
                        [sign * headW * 0.31, topY + 0.108, 0.028],
                        [0.058, 0.072, 0.036],
                        [0, 0, -sign * 10],
                        false,
                    );
                }
                break;

            case 'horns':
                addMeshPart(head, 'hair_base', capMesh(headW * 1.01, 0.055, headD * 1.01), hairMat, [
                    0,
                    topY + 0.018,
                    0,
                ]);
                for (const [label, sign] of [
                    ['L', -1],
                    ['R', 1],
                ] as const) {
                    addBoxPart(
                        head,
                        `horn_base_${label}`,
                        goldMat,
                        [sign * headW * 0.33, topY + 0.09, 0.02],
                        [0.082, 0.11, 0.082],
                        [0, 0, -sign * 18],
                    );
                    addBoxPart(
                        head,
                        `horn_tip_${label}`,
                        goldMat,
                        [sign * headW * 0.39, topY + 0.17, 0.02],
                        [0.055, 0.09, 0.055],
                        [0, 0, -sign * 8],
                    );
                }
                break;

            case 'antenna':
                addMeshPart(head, 'hair_base', capMesh(headW, 0.05, headD), hairMat, [0, topY + 0.015, 0]);
                addBoxPart(head, 'antenna_stem', hairMat, [0, topY + 0.11, 0], [0.036, 0.145, 0.036]);
                addBoxPart(head, 'antenna_bulb', goldMat, [0, topY + 0.21, 0], [0.1, 0.1, 0.1]);
                break;

            case 'headphones':
                addMeshPart(head, 'hair_base', capMesh(headW, 0.055, headD), hairMat, [0, topY + 0.018, 0]);
                addBoxPart(head, 'hp_band', accentMat, [0, topY + 0.072, 0], [headW * 1.1, 0.045, 0.08]);
                addBoxPart(
                    head,
                    'hp_arm_L',
                    accentMat,
                    [-(headW / 2 + 0.026), headH * 0.72, 0],
                    [0.04, headH * 0.56, 0.065],
                );
                addBoxPart(
                    head,
                    'hp_arm_R',
                    accentMat,
                    [headW / 2 + 0.026, headH * 0.72, 0],
                    [0.04, headH * 0.56, 0.065],
                );
                addBoxPart(head, 'hp_cup_L', accentMat, [-(headW / 2 + 0.05), headH * 0.5, 0], [0.065, 0.155, 0.155]);
                addBoxPart(head, 'hp_cup_R', accentMat, [headW / 2 + 0.05, headH * 0.5, 0], [0.065, 0.155, 0.155]);
                break;

            case 'halo': {
                // 头发底帽 + 悬浮金色方环光环
                addMeshPart(head, 'hair_base', capMesh(headW * 1.02, 0.06, headD * 1.02), hairMat, [
                    0,
                    topY + 0.02,
                    0,
                ]);
                const haloY = topY + 0.2;
                const haloR = headW * 0.34;
                const thick = 0.036;
                addBoxPart(head, 'halo_F', goldMat, [0, haloY, haloR], [haloR * 2.1, thick, thick], [0, 0, 0], false);
                addBoxPart(head, 'halo_B', goldMat, [0, haloY, -haloR], [haloR * 2.1, thick, thick], [0, 0, 0], false);
                addBoxPart(head, 'halo_L', goldMat, [-haloR, haloY, 0], [thick, thick, haloR * 1.9], [0, 0, 0], false);
                addBoxPart(head, 'halo_R', goldMat, [haloR, haloY, 0], [thick, thick, haloR * 1.9], [0, 0, 0], false);
                break;
            }

            case 'topHat':
                // 优雅小礼帽（帽檐 + 帽筒 + 金色丝带）
                addMeshPart(head, 'hair_base', capMesh(headW * 1.01, 0.05, headD * 1.01), hairMat, [
                    0,
                    topY + 0.015,
                    0,
                ]);
                addBoxPart(head, 'tophat_brim', accentMat, [0, topY + 0.045, 0], [headW * 1.18, 0.036, headD * 1.18]);
                addBoxPart(head, 'tophat_ribbon', goldMat, [0, topY + 0.088, 0], [headW * 0.78, 0.048, headD * 0.78]);
                addBoxPart(head, 'tophat_crown', accentMat, [0, topY + 0.21, 0], [headW * 0.74, 0.22, headD * 0.74]);
                break;

            case 'wizardHat':
                // 层叠尖顶巫师帽（略微后倾更显俏皮）
                addMeshPart(head, 'hair_base', capMesh(headW * 1.02, 0.05, headD * 1.02), hairMat, [
                    0,
                    topY + 0.014,
                    0,
                ]);
                addBoxPart(head, 'wiz_brim', accentMat, [0, topY + 0.042, 0], [headW * 1.28, 0.036, headD * 1.28]);
                addBoxPart(head, 'wiz_band', goldMat, [0, topY + 0.082, 0], [headW * 0.8, 0.045, headD * 0.8]);
                addBoxPart(
                    head,
                    'wiz_mid',
                    accentMat,
                    [0, topY + 0.17, -0.02],
                    [headW * 0.62, 0.14, headD * 0.62],
                    [-10, 0, 0],
                );
                addBoxPart(
                    head,
                    'wiz_tip',
                    accentMat,
                    [0, topY + 0.29, -0.06],
                    [headW * 0.34, 0.14, headD * 0.34],
                    [-22, 0, 0],
                );
                break;

            case 'bunnyEars':
                // 长兔耳（外耳 + 浅肤色内耳）
                addMeshPart(head, 'hair_base', capMesh(headW * 1.02, 0.06, headD * 1.02), hairMat, [
                    0,
                    topY + 0.02,
                    0,
                ]);
                for (const [label, sign] of [
                    ['L', -1],
                    ['R', 1],
                ] as const) {
                    addBoxPart(
                        head,
                        `bunny_outer_${label}`,
                        hairMat,
                        [sign * headW * 0.24, topY + 0.2, -0.01],
                        [0.092, 0.29, 0.068],
                        [-6, 0, -sign * 8],
                    );
                    addBoxPart(
                        head,
                        `bunny_inner_${label}`,
                        skinMat,
                        [sign * headW * 0.24, topY + 0.19, 0.018],
                        [0.046, 0.2, 0.028],
                        [-6, 0, -sign * 8],
                        false,
                    );
                }
                break;
        }
    }

    /** Enables or updates the handheld flashlight (used in night styles). */
    setFlashlight(enabled: boolean, colorHex = '#fff2cc', intensity = 6.5) {
        this.flashlightEnabled = enabled;
        this.heldFlashlight.enabled = enabled;
        if (enabled && this.flashlightSpot.light) {
            const color = new Color().fromString(colorHex);
            this.flashlightSpot.light.color = color;
            this.flashlightSpot.light.intensity = intensity;
            this.flashlightLensMat.emissive = color;
            this.flashlightLensMat.update();
        }
    }

    /** Hides character body meshes in first-person mode while keeping the flashlight viewmodel & spotlight active. */
    setFirstPerson(enabled: boolean) {
        this.firstPersonMode = enabled;
        const toggleMeshes = (entity: Entity) => {
            if (entity === this.heldFlashlight || entity === this.flashlightSpot) return;
            if (entity.render) {
                entity.render.enabled = !enabled;
            }
            for (const child of entity.children) {
                if (child instanceof Entity) toggleMeshes(child);
            }
        };
        toggleMeshes(this.root);

        if (enabled) {
            this.fpFlashlightSocket.addChild(this.heldFlashlight);
            this.heldFlashlight.setLocalPosition(0, 0, 0);
            this.heldFlashlight.setLocalEulerAngles(0, 0, 0);
            this.flashlightSpot.setLocalPosition(0, -0.14, 0);
            this.flashlightSpot.setLocalEulerAngles(0, 0, 0);
            this.setFlashlightPitch(this.fpPitchDeg);
        } else {
            this.handL.addChild(this.heldFlashlight);
            this.heldFlashlight.setLocalPosition(0, 0, 0);
            this.heldFlashlight.setLocalEulerAngles(0, 0, 0);
            this.flashlightSpot.setLocalPosition(0, -0.14, 0);
            this.flashlightSpot.setLocalEulerAngles(0, 0, 0);
        }
    }

    /**
     * Prevents the flashlight spotlight (and first-person viewmodel) from poking into walls
     * when the character stands right next to a wall.
     */
    clampFlashlightToWalls(
        resolveSegment: (ax: number, az: number, bx: number, bz: number, y: number) => [number, number] | null,
    ) {
        if (!this.flashlightEnabled) return;
        if (this.firstPersonMode) {
            this.heldFlashlight.setLocalPosition(0, 0, 0);
        }
        this.flashlightSpot.setLocalPosition(0, -0.14, 0);

        const rootPos = this.root.getPosition();
        const spotPos = this.flashlightSpot.getPosition();
        const clamped = resolveSegment(rootPos.x, rootPos.z, spotPos.x, spotPos.z, spotPos.y);
        if (!clamped) return;

        const [cx, cz] = clamped;
        if (this.firstPersonMode) {
            const propPos = this.heldFlashlight.getPosition();
            this.heldFlashlight.setPosition(propPos.x + (cx - spotPos.x), propPos.y, propPos.z + (cz - spotPos.z));
        } else {
            this.flashlightSpot.setPosition(cx, spotPos.y, cz);
        }
    }

    /** Tilts the flashlight viewmodel and spotlight pitch in first-person mode (degrees, positive = up). */
    setFlashlightPitch(pitchDeg: number) {
        this.fpPitchDeg = pitchDeg;
        if (this.firstPersonMode) {
            this.fpFlashlightSocket.setLocalEulerAngles(-90 - pitchDeg, 10, 0);
        } else {
            this.flashlightSpot.setLocalEulerAngles(-pitchDeg, 0, 0);
        }
    }

    /** Equips a 3D Gold (1), Silver (2), or Bronze (3) medal for podium celebration, or clears it with null. */
    setMedalRank(rank: 1 | 2 | 3 | null) {
        this.medalRank = rank;
        if (!rank) {
            this.heldMedal.enabled = false;
            return;
        }
        const colors: Record<1 | 2 | 3, { diffuse: string; emissive: string }> = {
            1: { diffuse: '#ffd700', emissive: '#f59e0b' },
            2: { diffuse: '#e2e8f0', emissive: '#94a3b8' },
            3: { diffuse: '#cd7f32', emissive: '#9a3412' },
        };
        const c = colors[rank];
        this.medalDiscMat.diffuse = new Color().fromString(c.diffuse);
        this.medalDiscMat.emissive = new Color().fromString(c.emissive);
        this.medalDiscMat.emissiveIntensity = rank === 1 ? 0.65 : 0.4;
        this.medalDiscMat.update();
        this.heldMedal.enabled = true;
    }

    /** Resets victory/loss/compass animation state (e.g. when starting a new maze). */
    resetVictory() {
        this.winTime = 0;
        this.lossTime = 0;
        this.compassTime = 0;
        this.diceTime = 0;
        this.medalRank = null;
        this.flagPlantedFired = false;
        this.heldFlag.enabled = false;
        this.heldCompass.enabled = false;
        this.heldDice.enabled = false;
        this.heldMedal.enabled = false;
    }

    /** Updates all skeletal bone transforms for idle, walk/run, compass reading, dice throwing, victory, and sitting loss. */
    animate(dt: number, state: CharacterAnimateState) {
        if (state.won) {
            this.heldCompass.enabled = false;
            this.heldDice.enabled = false;
            if (this.medalRank !== null) {
                this.heldFlag.enabled = false;
                this.animateMedalHug(dt);
                return;
            }
            this.animateVictoryFlagPlant(dt);
            return;
        }
        if (state.lost) {
            this.heldCompass.enabled = false;
            this.heldDice.enabled = false;
            this.heldFlag.enabled = false;
            this.animateLossSit(dt);
            return;
        }

        if (this.winTime > 0 || this.lossTime > 0 || this.flagPlantedFired) {
            this.resetVictory();
        }
        this.idleTime += dt;

        if (state.rollingDice && !state.airborne) {
            this.heldCompass.enabled = false;
            this.compassTime = 0;
            this.animateDiceRoll(dt);
            return;
        }
        if (this.heldDice.enabled) {
            this.heldDice.enabled = false;
        }
        this.diceTime = 0;

        if (state.lookingCompass && !state.airborne) {
            this.animateCompassLook(dt);
            return;
        }
        if (this.heldCompass.enabled) {
            this.heldCompass.enabled = false;
        }
        this.compassTime = 0;

        const airborne = Boolean(state.airborne);
        const targetBlend = state.moving && !airborne ? 1 : 0;
        this.strideBlend = damp(this.strideBlend, targetBlend, 14, dt);

        if (state.moving && !airborne) {
            const freq = 9 + (state.speedMultiplier - 1) * 6;
            this.walkPhase += dt * freq;
        }

        if (airborne) {
            this.pelvis.setLocalPosition(0, this.baseHipY + 0.04, 0);
            this.pelvis.setLocalEulerAngles(0, 0, 0);
            this.spine.setLocalEulerAngles(10, 0, 0);
            this.head.setLocalEulerAngles(-8, 0, 0);

            if (this.flashlightEnabled) {
                this.shoulderL.setLocalEulerAngles(-70, 0, -8);
                this.elbowL.setLocalEulerAngles(-20, 0, 0);
            } else {
                this.shoulderL.setLocalEulerAngles(-115, 0, -24);
                this.elbowL.setLocalEulerAngles(-28, 0, 0);
            }
            this.shoulderR.setLocalEulerAngles(-115, 0, 24);
            this.elbowR.setLocalEulerAngles(-28, 0, 0);

            setEulerX(this.hipL, -24);
            setEulerX(this.hipR, 14);
            setEulerX(this.kneeL, 52);
            setEulerX(this.kneeR, 26);
            return;
        }

        const swing = Math.sin(this.walkPhase);
        const speedBoost = 1 + (state.speedMultiplier - 1) * 0.4;
        const hipMaxAngle = 36 * speedBoost * this.strideBlend;
        const armMaxAngle = 42 * speedBoost * this.strideBlend;

        // Right-handed +X rotation: negative pitches hanging limbs forward (+Z), positive bends knees back (-Z).
        const legL = -swing * hipMaxAngle;
        const legR = swing * hipMaxAngle;
        const kneeL = Math.max(0, swing) * 44 * this.strideBlend + 6 * this.strideBlend;
        const kneeR = Math.max(0, -swing) * 44 * this.strideBlend + 6 * this.strideBlend;

        const armL = swing * armMaxAngle;
        const armR = -swing * armMaxAngle;
        const elbowBend = -(14 + 18 * this.strideBlend);

        const walkBounce = Math.abs(Math.sin(this.walkPhase)) * 0.055 * this.strideBlend;
        const idleBreath = Math.sin(this.idleTime * 2.4) * 0.008 * (1 - this.strideBlend);
        const pelvisRoll = Math.cos(this.walkPhase) * 3.5 * this.strideBlend;

        this.pelvis.setLocalPosition(0, this.baseHipY + walkBounce + idleBreath, 0);
        this.pelvis.setLocalEulerAngles(0, 0, pelvisRoll);

        if (this.firstPersonMode) {
            const fpBobY = Math.sin(this.walkPhase * 2) * 0.014 * this.strideBlend + idleBreath * 0.5;
            const fpBobX = Math.cos(this.walkPhase) * 0.012 * this.strideBlend;
            this.fpFlashlightSocket.setLocalPosition(-0.2 + fpBobX, 0.89 + fpBobY, 0.36);
        }

        const torsoLean = (6 + (state.speedMultiplier - 1) * 7) * this.strideBlend;
        const torsoTwist = swing * 7 * this.strideBlend;
        this.spine.setLocalEulerAngles(torsoLean, torsoTwist, 0);

        const idleHeadYaw = Math.sin(this.idleTime * 1.1) * 7 * (1 - this.strideBlend);
        const headBob = Math.sin(this.walkPhase * 2) * 3.5 * this.strideBlend;
        this.head.setLocalEulerAngles(-torsoLean * 0.6 + headBob, idleHeadYaw, 0);

        if (this.flashlightEnabled) {
            const beamSway = swing * 4 * this.strideBlend;
            this.shoulderL.setLocalEulerAngles(-66 + beamSway, 0, -8);
            this.elbowL.setLocalEulerAngles(-22, 0, 0);
        } else {
            this.shoulderL.setLocalEulerAngles(armL, 0, -6);
            this.elbowL.setLocalEulerAngles(elbowBend, 0, 0);
        }
        this.shoulderR.setLocalEulerAngles(armR, 0, 6);
        this.elbowR.setLocalEulerAngles(elbowBend, 0, 0);

        setEulerX(this.hipL, legL);
        setEulerX(this.hipR, legR);
        setEulerX(this.kneeL, kneeL);
        setEulerX(this.kneeR, kneeR);
    }

    /**
     * 1.5-second flag-planting sequence:
     *   0.00 - 0.45s: raise red flag high in right hand
     *   0.45 - 0.85s: lunge forward & drive flagpole into the goal disc
     *   0.85s:        flag transfers to the goal disc
     *   0.85 - 1.50s: spring upright & celebratory hop, then proud idle
     */
    private animateMedalHug(dt: number) {
        this.winTime += dt;
        const bounce = Math.abs(Math.sin(this.winTime * 5.2)) * 0.08;
        this.pelvis.setLocalPosition(0, this.baseHipY + bounce, 0);
        this.pelvis.setLocalEulerAngles(0, 0, Math.sin(this.winTime * 3.5) * 3);
        this.spine.setLocalEulerAngles(-6, Math.sin(this.winTime * 2.5) * 4, 0);
        this.head.setLocalEulerAngles(-8 + Math.sin(this.winTime * 6) * 4, Math.sin(this.winTime * 3) * 8, 0);

        // Both arms hug inward in front of chest around the medal
        this.shoulderL.setLocalEulerAngles(-54, 24, 18);
        this.elbowL.setLocalEulerAngles(-68, 0, 0);
        this.shoulderR.setLocalEulerAngles(-54, -24, -18);
        this.elbowR.setLocalEulerAngles(-68, 0, 0);

        setEulerX(this.hipL, -bounce * 120);
        setEulerX(this.hipR, -bounce * 120);
        setEulerX(this.kneeL, bounce * 220);
        setEulerX(this.kneeR, bounce * 220);
    }

    private animateVictoryFlagPlant(dt: number) {
        this.winTime += dt;
        const t = this.winTime;

        if (!this.flagPlantedFired) {
            this.heldFlag.enabled = t < 0.85;
            if (t >= 0.85) {
                this.flagPlantedFired = true;
                this.heldFlag.enabled = false;
                this.onFlagPlant?.();
            }
        }

        if (t < 0.45) {
            const u = smoothstep(0, 0.45, t);
            this.pelvis.setLocalPosition(0, this.baseHipY + Math.sin(u * Math.PI) * 0.035, 0);
            this.pelvis.setLocalEulerAngles(0, 0, 0);
            this.spine.setLocalEulerAngles(lerp(0, -10, u), lerp(0, -14, u), 0);
            this.head.setLocalEulerAngles(lerp(0, -8, u), lerp(0, 10, u), 0);

            this.shoulderR.setLocalEulerAngles(lerp(0, -148, u), 0, lerp(6, 16, u));
            this.elbowR.setLocalEulerAngles(lerp(-14, -32, u), 0, 0);
            this.heldFlag.setLocalEulerAngles(lerp(85, 130, u), 0, 0);

            this.shoulderL.setLocalEulerAngles(lerp(0, -26, u), 0, lerp(-6, -20, u));
            this.elbowL.setLocalEulerAngles(-20, 0, 0);

            setEulerX(this.hipL, lerp(0, 8, u));
            setEulerX(this.hipR, lerp(0, -8, u));
            setEulerX(this.kneeL, lerp(0, 12, u));
            setEulerX(this.kneeR, lerp(0, 10, u));
        } else if (t < 0.85) {
            const u = smoothstep(0.45, 0.85, t);
            const thrust = u * u;
            this.pelvis.setLocalPosition(0, this.baseHipY - 0.045 * thrust, 0.04 * thrust);
            this.pelvis.setLocalEulerAngles(0, 0, 0);
            this.spine.setLocalEulerAngles(lerp(-10, 26, thrust), lerp(-14, 18, thrust), 0);
            this.head.setLocalEulerAngles(lerp(-8, 16, thrust), lerp(10, -8, thrust), 0);

            this.shoulderR.setLocalEulerAngles(lerp(-148, -56, thrust), 0, lerp(16, 4, thrust));
            this.elbowR.setLocalEulerAngles(lerp(-32, -10, thrust), 0, 0);
            this.heldFlag.setLocalEulerAngles(lerp(130, 56, thrust), 0, 0);

            this.shoulderL.setLocalEulerAngles(lerp(-26, 22, thrust), 0, -20);
            this.elbowL.setLocalEulerAngles(-24, 0, 0);

            setEulerX(this.hipL, lerp(8, -28, thrust));
            setEulerX(this.hipR, lerp(-8, 18, thrust));
            setEulerX(this.kneeL, lerp(12, 42, thrust));
            setEulerX(this.kneeR, lerp(10, 22, thrust));
        } else if (t < 1.5) {
            const recover = smoothstep(0.85, 1.15, t);
            const cheer = t >= 1.12 ? Math.sin(((t - 1.12) / 0.38) * Math.PI) : 0;
            const hop = Math.max(0, cheer) * 0.14;

            this.pelvis.setLocalPosition(
                0,
                lerp(this.baseHipY - 0.045, this.baseHipY, recover) + hop,
                lerp(0.04, 0, recover),
            );
            this.pelvis.setLocalEulerAngles(0, 0, 0);
            this.spine.setLocalEulerAngles(lerp(26, -6, recover), lerp(18, 0, recover), 0);
            this.head.setLocalEulerAngles(lerp(16, -6, recover) - hop * 25, 0, 0);

            const raise = smoothstep(0.85, 1.22, t);
            this.shoulderR.setLocalEulerAngles(lerp(-56, -138, raise), 0, lerp(4, 20, raise));
            this.shoulderL.setLocalEulerAngles(lerp(22, -138, raise), 0, lerp(-20, -20, raise));
            this.elbowR.setLocalEulerAngles(-26, 0, 0);
            this.elbowL.setLocalEulerAngles(-26, 0, 0);

            setEulerX(this.hipL, lerp(-28, -4, recover));
            setEulerX(this.hipR, lerp(18, -4, recover));
            setEulerX(this.kneeL, lerp(42, 8, recover));
            setEulerX(this.kneeR, lerp(22, 8, recover));
        } else {
            const idle = t - 1.5;
            const breath = Math.sin(idle * 2.6) * 0.008;
            this.pelvis.setLocalPosition(0, this.baseHipY + breath, 0);
            this.pelvis.setLocalEulerAngles(0, 0, 0);
            this.spine.setLocalEulerAngles(-2, 0, 0);
            this.head.setLocalEulerAngles(Math.sin(idle * 2) * 3, Math.sin(idle * 1.1) * 5, 0);

            this.shoulderL.setLocalEulerAngles(-12, 0, -10);
            this.shoulderR.setLocalEulerAngles(-18, 0, 10);
            this.elbowL.setLocalEulerAngles(-16, 0, 0);
            this.elbowR.setLocalEulerAngles(-22, 0, 0);

            setEulerX(this.hipL, 0);
            setEulerX(this.hipR, 0);
            setEulerX(this.kneeL, 0);
            setEulerX(this.kneeR, 0);
        }
    }

    /** Tosses and spins a die in the right hand while watching it tumble. */
    private animateDiceRoll(dt: number) {
        this.diceTime += dt;
        const t = this.diceTime;
        const u = smoothstep(0, 0.2, t);
        const tossPhase = Math.abs(Math.sin(t * 4.4));

        this.heldDice.enabled = true;
        this.heldDice.setLocalPosition(0, -0.02 + tossPhase * 0.26, 0.06);
        this.heldDice.setLocalEulerAngles(t * 520, t * 680, t * 340);

        this.pelvis.setLocalPosition(0, this.baseHipY + tossPhase * 0.025, 0);
        this.pelvis.setLocalEulerAngles(0, 0, 0);
        this.spine.setLocalEulerAngles(lerp(0, -6, u), lerp(0, -8, u), 0);
        this.head.setLocalEulerAngles(lerp(0, -14, u) - tossPhase * 6, Math.sin(t * 3.5) * 6, 0);

        this.shoulderR.setLocalEulerAngles(lerp(0, -82, u) - tossPhase * 22, 0, lerp(6, 14, u));
        this.elbowR.setLocalEulerAngles(lerp(-14, -48, u) + tossPhase * 18, 0, 0);

        if (this.flashlightEnabled) {
            this.shoulderL.setLocalEulerAngles(-62, 0, -10);
            this.elbowL.setLocalEulerAngles(-22, 0, 0);
        } else {
            this.shoulderL.setLocalEulerAngles(lerp(0, -24, u), 0, -12);
            this.elbowL.setLocalEulerAngles(-26, 0, 0);
        }

        setEulerX(this.hipL, 0);
        setEulerX(this.hipR, 0);
        setEulerX(this.kneeL, 0);
        setEulerX(this.kneeR, 0);
    }

    /** Raises the right hand to read a handheld brass compass while glancing down at the needle. */
    private animateCompassLook(dt: number) {
        this.compassTime += dt;
        const u = smoothstep(0, 0.22, this.compassTime);
        const t = this.compassTime;

        this.heldCompass.enabled = true;
        this.compassNeedle.setLocalEulerAngles(0, Math.sin(t * 7.5) * 32 + Math.cos(t * 3.1) * 12, 0);

        this.pelvis.setLocalPosition(0, this.baseHipY + Math.sin(t * 2.4) * 0.006, 0);
        this.pelvis.setLocalEulerAngles(0, 0, 0);
        this.spine.setLocalEulerAngles(lerp(0, 8, u), lerp(0, -10, u), 0);
        this.head.setLocalEulerAngles(lerp(0, 18, u), Math.sin(t * 4.2) * 8 * u, 0);

        this.shoulderR.setLocalEulerAngles(lerp(0, -64, u), lerp(0, 22, u), lerp(6, -12, u));
        this.elbowR.setLocalEulerAngles(lerp(-14, -74, u), 0, 0);

        if (this.flashlightEnabled) {
            this.shoulderL.setLocalEulerAngles(-62, 0, -10);
            this.elbowL.setLocalEulerAngles(-22, 0, 0);
        } else {
            this.shoulderL.setLocalEulerAngles(lerp(0, -18, u), 0, -10);
            this.elbowL.setLocalEulerAngles(-22, 0, 0);
        }

        setEulerX(this.hipL, 0);
        setEulerX(this.hipR, 0);
        setEulerX(this.kneeL, 0);
        setEulerX(this.kneeR, 0);
    }

    /** Dejectedly sits down on the ground when another racer wins the maze first. */
    private animateLossSit(dt: number) {
        this.lossTime += dt;
        const u = smoothstep(0, 0.42, this.lossTime);
        const idle = Math.max(0, this.lossTime - 0.42);
        const sigh = Math.sin(idle * 2.1);

        const sitHipY = 0.13;
        this.pelvis.setLocalPosition(0, lerp(this.baseHipY, sitHipY, u), lerp(0, -0.04, u));
        this.pelvis.setLocalEulerAngles(lerp(0, -8, u), 0, 0);

        this.spine.setLocalEulerAngles(lerp(0, 16, u) + sigh * 1.8 * u, 0, 0);
        this.head.setLocalEulerAngles(lerp(0, 20, u) + sigh * 3.5 * u, Math.sin(idle * 1.3) * 7 * u, 0);

        this.shoulderL.setLocalEulerAngles(lerp(0, -28, u), 0, lerp(-6, -16, u));
        this.shoulderR.setLocalEulerAngles(lerp(0, -28, u), 0, lerp(6, 16, u));
        this.elbowL.setLocalEulerAngles(lerp(-14, -36, u), 0, 0);
        this.elbowR.setLocalEulerAngles(lerp(-14, -36, u), 0, 0);

        this.hipL.setLocalEulerAngles(lerp(0, -82, u), 0, lerp(0, -10, u));
        this.hipR.setLocalEulerAngles(lerp(0, -82, u), 0, lerp(0, 10, u));
        setEulerX(this.kneeL, lerp(0, 18, u));
        setEulerX(this.kneeR, lerp(0, 18, u));
    }

    /** Smoothly rotates the character root toward the target yaw (degrees, +Z = 0). */
    faceYaw(targetYawDeg: number, dt: number, rate = 8.5) {
        const delta = ((((targetYawDeg - this.currentYawDeg) % 360) + 540) % 360) - 180;
        this.currentYawDeg += delta * (1 - Math.exp(-rate * dt));
        this.root.setLocalEulerAngles(0, this.currentYawDeg, 0);
    }

    snapYaw(targetYawDeg: number) {
        this.currentYawDeg = targetYawDeg;
        this.root.setLocalEulerAngles(0, targetYawDeg, 0);
    }

    setVisible(visible: boolean) {
        this.root.enabled = visible;
    }

    /** Destroys all child entities, procedural meshes, and materials created for this character. */
    destroy() {
        this.root.destroy();
        for (const mesh of this.meshes) {
            mesh.destroy();
        }
        this.meshes.length = 0;
        for (const material of this.materials) {
            material.destroy();
        }
        this.materials.length = 0;
    }
}

export const DIRECTION_YAW: Record<'north' | 'south' | 'east' | 'west', number> = {
    south: 0,
    east: 90,
    north: 180,
    west: -90,
};
