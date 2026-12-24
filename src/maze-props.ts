import { BLEND_ADDITIVE, CULLFACE_NONE, Color, Entity, StandardMaterial, type Texture, type Vec3 } from 'playcanvas';

import { createHexRng } from './hex';
import { DIRECTION_DELTAS, canMove, type Direction, type MazeData } from './maze';
import type { TimeOfDay } from './maze-style';

/** 中立道具类型：纯装饰，不参与碰撞、不影响 AI 寻路。 */
export type MazePropKind = 'trashCan' | 'mailbox' | 'broom' | 'flowerPot' | 'streetLamp';

export interface MazePropPlacement {
    kind: MazePropKind;
    cellX: number;
    cellY: number;
    /** 道具贴靠的墙体方向（道具背对该墙）。 */
    wallDir: Direction;
}

export interface MazePropsLayout {
    /** 格子边长（世界单位）。 */
    cellSize: number;
    /** 内墙厚度（世界单位），用于让道具紧贴墙面而不穿模。 */
    wallThickness: number;
    /** 格子坐标 -> 世界坐标（格子中心）。 */
    cellToWorld: (cx: number, cy: number) => { x: number; z: number };
}

interface StreetLamp {
    light: Entity;
    hasLightComponent: boolean;
    lightRank: number;
    glassMat: StandardMaterial;
    haloPivot: Entity | null;
    haloPlane: Entity | null;
    phase: number;
}

const DIRS: readonly Direction[] = ['north', 'east', 'south', 'west'];

/** 道具背对墙体时的朝向偏航角（模型正面默认朝 +Z）。 */
const FACE_AWAY_YAW: Record<Direction, number> = {
    north: 0,
    south: 180,
    east: -90,
    west: 90,
};

/** 最多为多少盏均匀分布的路灯预先挂载 omni 光源，实际启用的数量由画质预设动态控制。 */
const MAX_LIT_CANDIDATES = 16;
const MAX_PROPS = 96;

function mat(
    hex: string,
    gloss = 0.45,
    metalness = 0.05,
    emissiveHex?: string,
    emissiveIntensity = 1,
): StandardMaterial {
    const m = new StandardMaterial();
    m.diffuse = new Color().fromString(hex);
    m.useMetalness = true;
    m.metalness = metalness;
    m.gloss = gloss;
    if (emissiveHex) {
        m.emissive = new Color().fromString(emissiveHex);
        m.emissiveIntensity = emissiveIntensity;
    }
    m.update();
    return m;
}

function part(
    parent: Entity,
    type: 'box' | 'cylinder' | 'sphere' | 'cone' | 'capsule',
    material: StandardMaterial,
    pos: [number, number, number],
    scale: [number, number, number],
    rot: [number, number, number] = [0, 0, 0],
    castShadows = true,
): Entity {
    const e = new Entity(`prop_${type}`);
    e.addComponent('render', { type, material, castShadows, receiveShadows: true });
    e.setLocalPosition(pos[0], pos[1], pos[2]);
    e.setLocalScale(scale[0], scale[1], scale[2]);
    if (rot[0] || rot[1] || rot[2]) e.setLocalEulerAngles(rot[0], rot[1], rot[2]);
    parent.addChild(e);
    return e;
}

/**
 * 根据迷宫布局确定性地挑选道具摆放位置：
 * - 死胡同（仅 1 个出口）优先摆放垃圾桶 / 邮筒 / 扫把 / 花盆，贴靠出口对面的墙；
 * - 有侧墙的直道放置路灯，按格数比例控制数量；
 * - 起点、终点及其相邻格不摆放，避免遮挡关键区域。
 * 纯函数，便于单元测试。
 */
export function planMazeProps(maze: MazeData, seedHex: string): MazePropPlacement[] {
    const rng = createHexRng(seedHex, 0x7e0b);
    const goalX = maze.width - 1;
    const goalY = maze.height - 1;
    const total = maze.width * maze.height;
    const reserved = (x: number, y: number) => (x <= 1 && y <= 1) || (x >= goalX - 1 && y >= goalY - 1);

    const deadEnds: Array<{ x: number; y: number; back: Direction }> = [];
    const corridors: Array<{ x: number; y: number; wall: Direction }> = [];

    for (let y = 0; y < maze.height; y++) {
        for (let x = 0; x < maze.width; x++) {
            if (reserved(x, y)) continue;
            const open = DIRS.filter((d) => canMove(maze, x, y, d));
            if (open.length === 1) {
                const opening = open[0];
                const back = DIRS[(DIRS.indexOf(opening) + 2) % 4];
                deadEnds.push({ x, y, back });
            } else if (open.length === 2) {
                const closed = DIRS.filter((d) => !open.includes(d));
                corridors.push({ x, y, wall: closed[Math.floor(rng() * closed.length)] });
            }
        }
    }

    // Fisher-Yates 洗牌（使用确定性 PRNG）
    const shuffle = <T>(arr: T[]) => {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
    };
    shuffle(deadEnds);
    shuffle(corridors);

    const placements: MazePropPlacement[] = [];
    const used = new Set<string>();
    const decorKinds: readonly MazePropKind[] = ['trashCan', 'mailbox', 'broom', 'flowerPot'];

    const decorCount = Math.min(deadEnds.length, Math.max(3, Math.round(total * 0.028)), MAX_PROPS);
    for (let i = 0; i < decorCount; i++) {
        const d = deadEnds[i];
        used.add(`${d.x},${d.y}`);
        placements.push({
            kind: decorKinds[Math.floor(rng() * decorKinds.length)],
            cellX: d.x,
            cellY: d.y,
            wallDir: d.back,
        });
    }

    // 路灯之间保持最小曼哈顿间距，避免扎堆
    const lampTarget = Math.min(Math.max(2, Math.round(total * 0.012)), 40);
    const lamps: Array<{ x: number; y: number }> = [];
    const minGap = Math.max(3, Math.round(Math.sqrt(total) / 4));
    for (const c of corridors) {
        if (lamps.length >= lampTarget || placements.length >= MAX_PROPS) break;
        if (used.has(`${c.x},${c.y}`)) continue;
        if (lamps.some((l) => Math.abs(l.x - c.x) + Math.abs(l.y - c.y) < minGap)) continue;
        lamps.push({ x: c.x, y: c.y });
        used.add(`${c.x},${c.y}`);
        placements.push({ kind: 'streetLamp', cellX: c.x, cellY: c.y, wallDir: c.wall });
    }

    return placements;
}

/** 中立道具的轻量圆柱碰撞体（用于防止小人与道具穿模，仅在角色低于 `height` 时生效）。 */
export interface PropCollider {
    x: number;
    z: number;
    radius: number;
    height: number;
}

const PROP_COLLIDER_SPECS: Record<MazePropKind, { radius: number; height: number }> = {
    trashCan: { radius: 0.21, height: 0.65 },
    mailbox: { radius: 0.22, height: 0.92 },
    broom: { radius: 0.13, height: 0.95 },
    flowerPot: { radius: 0.21, height: 0.72 },
    streetLamp: { radius: 0.12, height: 2.0 },
};

/** 迷宫中立装饰道具管理器：负责道具建模、摆放、昼夜灯光切换与轻微动画。
 * 所有道具均为 PlayCanvas 基础图元拼装，材质在实例内共享复用。
 */
export class MazeProps {
    readonly root = new Entity('maze_props');
    /** 当前迷宫所有道具的圆柱碰撞体列表，供 PlayerMover 做防穿模推离。 */
    readonly colliders: PropCollider[] = [];
    private readonly lamps: StreetLamp[] = [];
    private time = 0;
    private lampIntensity = 0;
    private timeOfDay: TimeOfDay = 'noon';
    private maxLitLamps = 10;
    private haloEnabled = true;
    private haloMat: StandardMaterial | null = null;
    private haloTexture: Texture | null = null;

    /** 设置用于路灯柔和光晕面片（Billboard Halo）的径向渐变贴图。 */
    setHaloTexture(texture: Texture) {
        this.haloTexture = texture;
        if (!this.haloMat) {
            this.haloMat = new StandardMaterial();
            this.haloMat.diffuse = new Color(0, 0, 0);
            this.haloMat.emissive = new Color().fromString('#ffcb7d');
            this.haloMat.emissiveMap = texture;
            this.haloMat.emissiveIntensity = 0.36;
            this.haloMat.opacity = 0;
            this.haloMat.blendType = BLEND_ADDITIVE;
            this.haloMat.depthWrite = false;
            this.haloMat.useFog = false;
            this.haloMat.useLighting = false;
            this.haloMat.cull = CULLFACE_NONE;
            this.haloMat.update();
        } else {
            this.haloMat.emissiveMap = texture;
            this.haloMat.update();
        }
        this.applyLampState();
    }

    /** 按画质预设动态调整最大发光路灯数与光晕开关（无需重建道具）。 */
    setQuality(maxLitLamps: number, haloEnabled: boolean) {
        this.maxLitLamps = Math.max(0, Math.min(MAX_LIT_CANDIDATES, maxLitLamps));
        this.haloEnabled = haloEnabled;
        this.applyLampState();
    }

    // 共享材质
    private readonly ironMat = mat('#2a3140', 0.62, 0.7);
    private readonly darkMetalMat = mat('#1b2029', 0.5, 0.6);
    private readonly trashBodyMat = mat('#3f7d6b', 0.55, 0.35);
    private readonly trashBandMat = mat('#2c5a4d', 0.5, 0.45);
    private readonly mailGreenMat = mat('#1f7a43', 0.62, 0.25);
    private readonly mailRedMat = mat('#c8323a', 0.62, 0.25);
    private readonly mailStripeMat = mat('#f2c94c', 0.5, 0.3);
    private readonly woodMat = mat('#9a6a3c', 0.35, 0.02);
    private readonly strawMat = mat('#d9b45a', 0.22, 0.0);
    private readonly bindMat = mat('#b0413e', 0.4, 0.05);
    private readonly potMat = mat('#c46a42', 0.4, 0.02);
    private readonly soilMat = mat('#4a3423', 0.15, 0.0);
    private readonly leafMat = mat('#4f9a4a', 0.3, 0.0);
    private readonly leafDarkMat = mat('#3a7a3a', 0.3, 0.0);
    private readonly flowerMats = ['#ff7aa2', '#ffd166', '#ffffff', '#c084fc'].map((c) => mat(c, 0.35, 0, c, 0.15));
    private readonly paperMat = mat('#e8e4d8', 0.2, 0.0);

    /** 清空并按迷宫布局重建全部道具。 */
    build(maze: MazeData, seedHex: string, layout: MazePropsLayout) {
        this.clear();
        const placements = planMazeProps(maze, seedHex);
        const rng = createHexRng(seedHex, 0x1a2b);
        let litCount = 0;
        const lampCount = placements.filter((p) => p.kind === 'streetLamp').length;
        // 让带真实光源的路灯在全部路灯中均匀分布（预留 MAX_LIT_CANDIDATES 供画质预设动态开关）
        const litEvery = Math.max(1, Math.ceil(lampCount / MAX_LIT_CANDIDATES));
        let lampIndex = 0;

        for (const p of placements) {
            const center = layout.cellToWorld(p.cellX, p.cellY);
            const delta = DIRECTION_DELTAS[p.wallDir];
            const toWall = layout.cellSize / 2 - layout.wallThickness / 2;
            const holder = new Entity(`prop_${p.kind}`);
            holder.setLocalEulerAngles(0, FACE_AWAY_YAW[p.wallDir], 0);

            if (p.kind === 'streetLamp') {
                const lit = lampIndex % litEvery === 0 && litCount < MAX_LIT_CANDIDATES;
                const rank = lit ? litCount : Number.POSITIVE_INFINITY;
                lampIndex++;
                if (lit) litCount++;
                const px = center.x + delta.dx * (toWall - 0.16);
                const pz = center.z + delta.dy * (toWall - 0.16);
                holder.setLocalPosition(px, 0, pz);
                this.buildStreetLamp(holder, lit, rank, rng());
                const spec = PROP_COLLIDER_SPECS.streetLamp;
                this.colliders.push({ x: px, z: pz, radius: spec.radius, height: spec.height });
            } else {
                // 死胡同道具：贴靠背墙，并向一侧偏移到角落，减少与角色重叠
                const side = rng() < 0.5 ? -1 : 1;
                const lateral = 0.42 * side;
                const lx = delta.dy !== 0 ? lateral : 0;
                const lz = delta.dx !== 0 ? lateral : 0;
                const inset = toWall - 0.3;
                const px = center.x + delta.dx * inset + lx;
                const pz = center.z + delta.dy * inset + lz;
                holder.setLocalPosition(px, 0, pz);
                holder.rotateLocal(0, (rng() - 0.5) * 24, 0);
                const spec = PROP_COLLIDER_SPECS[p.kind];
                this.colliders.push({ x: px, z: pz, radius: spec.radius, height: spec.height });
                switch (p.kind) {
                    case 'trashCan':
                        this.buildTrashCan(holder, rng);
                        break;
                    case 'mailbox':
                        this.buildMailbox(holder, rng() < 0.5);
                        break;
                    case 'broom':
                        this.buildBroom(holder);
                        break;
                    case 'flowerPot':
                        this.buildFlowerPot(holder, rng);
                        break;
                }
            }
            this.root.addChild(holder);
        }
        this.applyLampState();
    }

    /** 按时间段调整路灯亮度：夜晚明亮温暖、清晨微亮、正午熄灭。 */
    setTimeOfDay(timeOfDay: TimeOfDay) {
        this.timeOfDay = timeOfDay;
        this.applyLampState();
    }

    private applyLampState() {
        const timeOfDay = this.timeOfDay;
        this.lampIntensity = timeOfDay === 'night' ? 2.6 : timeOfDay === 'morning' ? 0.7 : 0;
        const glassGlow = timeOfDay === 'night' ? 2.4 : timeOfDay === 'morning' ? 1.0 : 0.35;
        const showHalo = this.haloEnabled && this.lampIntensity > 0 && Boolean(this.haloMat);
        if (this.haloMat) {
            const targetEmissive = timeOfDay === 'night' ? 0.36 : timeOfDay === 'morning' ? 0.14 : 0;
            this.haloMat.emissiveIntensity = targetEmissive;
            this.haloMat.opacity = timeOfDay === 'night' ? 0.24 : timeOfDay === 'morning' ? 0.1 : 0;
            this.haloMat.update();
        }
        for (const lamp of this.lamps) {
            lamp.glassMat.emissiveIntensity = glassGlow;
            lamp.glassMat.update();
            if (lamp.light.light) {
                const shouldLight =
                    this.lampIntensity > 0 && lamp.hasLightComponent && lamp.lightRank < this.maxLitLamps;
                lamp.light.enabled = shouldLight;
                lamp.light.light.intensity = this.lampIntensity;
            }
            if (lamp.haloPivot) {
                lamp.haloPivot.enabled = showHalo;
            }
        }
    }

    /** 每帧更新：路灯极轻微的呼吸闪烁，并让柔和光晕面片（Billboard Halo）始终朝向相机。 */
    update(dt: number, cameraPos?: Vec3) {
        if (this.lampIntensity <= 0 || !this.root.enabled) return;
        this.time += dt;
        const showHalo = this.haloEnabled && Boolean(this.haloMat);
        for (const lamp of this.lamps) {
            const flicker =
                1 + Math.sin(this.time * 2.1 + lamp.phase) * 0.035 + Math.sin(this.time * 7.3 + lamp.phase * 2) * 0.015;
            if (lamp.light.enabled && lamp.light.light) {
                lamp.light.light.intensity = this.lampIntensity * flicker;
            }
            if (showHalo && lamp.haloPivot && lamp.haloPlane) {
                if (cameraPos) lamp.haloPivot.lookAt(cameraPos);
                const baseSize = this.timeOfDay === 'night' ? 0.74 : 0.5;
                const s = baseSize * (0.97 + flicker * 0.03);
                lamp.haloPlane.setLocalScale(s, 1, s);
            }
        }
    }

    clear() {
        while (this.root.children.length > 0) {
            this.root.children[0].destroy();
        }
        for (const lamp of this.lamps) lamp.glassMat.destroy();
        this.lamps.length = 0;
        this.colliders.length = 0;
    }

    /** 垃圾桶：圆柱桶身 + 加强箍 + 带把手的桶盖，偶尔在旁边散落纸团。 */
    private buildTrashCan(holder: Entity, rng: () => number) {
        part(holder, 'cylinder', this.trashBodyMat, [0, 0.28, 0], [0.38, 0.56, 0.38]);
        part(holder, 'cylinder', this.trashBandMat, [0, 0.12, 0], [0.4, 0.04, 0.4], [0, 0, 0], false);
        part(holder, 'cylinder', this.trashBandMat, [0, 0.44, 0], [0.4, 0.04, 0.4], [0, 0, 0], false);
        part(holder, 'cylinder', this.darkMetalMat, [0, 0.585, 0], [0.43, 0.05, 0.43]);
        part(holder, 'box', this.darkMetalMat, [0, 0.64, 0], [0.16, 0.035, 0.04]);
        part(holder, 'box', this.darkMetalMat, [-0.07, 0.62, 0], [0.025, 0.05, 0.035], [0, 0, 0], false);
        part(holder, 'box', this.darkMetalMat, [0.07, 0.62, 0], [0.025, 0.05, 0.035], [0, 0, 0], false);
        if (rng() < 0.6) {
            part(holder, 'sphere', this.paperMat, [0.28, 0.05, 0.12], [0.1, 0.09, 0.1], [0, 0, 0], false);
        }
    }

    /** 邮筒：圆柱筒身 + 半球顶 + 投信口 + 黄色腰带 + 底座。 */
    private buildMailbox(holder: Entity, green: boolean) {
        const bodyMat = green ? this.mailGreenMat : this.mailRedMat;
        part(holder, 'cylinder', this.darkMetalMat, [0, 0.04, 0], [0.42, 0.08, 0.42]);
        part(holder, 'cylinder', bodyMat, [0, 0.42, 0], [0.36, 0.7, 0.36]);
        part(holder, 'sphere', bodyMat, [0, 0.77, 0], [0.36, 0.26, 0.36]);
        part(holder, 'cylinder', this.mailStripeMat, [0, 0.56, 0], [0.37, 0.05, 0.37], [0, 0, 0], false);
        part(holder, 'box', this.darkMetalMat, [0, 0.66, 0.17], [0.16, 0.03, 0.03], [0, 0, 0], false);
        part(holder, 'box', this.mailStripeMat, [0, 0.36, 0.175], [0.1, 0.1, 0.02], [0, 0, 0], false);
        part(holder, 'sphere', this.mailStripeMat, [0, 0.9, 0], [0.06, 0.05, 0.06], [0, 0, 0], false);
    }

    /** 扫把：木柄斜靠墙面，草扎扫帚头带红色捆绑线。 */
    private buildBroom(holder: Entity) {
        const broom = new Entity('broom');
        broom.setLocalPosition(0, 0, -0.06);
        broom.setLocalEulerAngles(-16, 0, 6);
        holder.addChild(broom);
        part(broom, 'cylinder', this.woodMat, [0, 0.62, 0], [0.035, 0.9, 0.035]);
        part(broom, 'cylinder', this.bindMat, [0, 0.19, 0], [0.09, 0.04, 0.09], [0, 0, 0], false);
        part(broom, 'cone', this.strawMat, [0, 0.1, 0], [0.24, 0.2, 0.1], [180, 0, 0]);
        part(broom, 'box', this.strawMat, [0, 0.015, 0], [0.26, 0.03, 0.1], [0, 0, 0], false);
    }

    /** 花盆：陶土盆 + 泥土 + 球状灌木与随机小花。 */
    private buildFlowerPot(holder: Entity, rng: () => number) {
        part(holder, 'cylinder', this.potMat, [0, 0.16, 0], [0.36, 0.32, 0.36]);
        part(holder, 'cylinder', this.potMat, [0, 0.33, 0], [0.42, 0.05, 0.42], [0, 0, 0], false);
        part(holder, 'cylinder', this.soilMat, [0, 0.345, 0], [0.34, 0.02, 0.34], [0, 0, 0], false);
        part(holder, 'sphere', this.leafMat, [0, 0.5, 0], [0.38, 0.32, 0.38]);
        part(holder, 'sphere', this.leafDarkMat, [0.1, 0.6, -0.04], [0.22, 0.2, 0.22], [0, 0, 0], false);
        const flowers = 3 + Math.floor(rng() * 3);
        for (let i = 0; i < flowers; i++) {
            const a = rng() * Math.PI * 2;
            const r = 0.12 + rng() * 0.06;
            const fm = this.flowerMats[Math.floor(rng() * this.flowerMats.length)];
            part(
                holder,
                'sphere',
                fm,
                [Math.cos(a) * r, 0.58 + rng() * 0.1, Math.sin(a) * r],
                [0.07, 0.07, 0.07],
                [0, 0, 0],
                false,
            );
        }
    }

    /** 路灯：底座 + 灯柱 + 悬臂 + 灯笼式灯罩；附带柔和光晕面片与可选的暖色 omni 点光源（不投射阴影）。 */
    private buildStreetLamp(holder: Entity, lit: boolean, lightRank: number, phase: number) {
        part(holder, 'cylinder', this.ironMat, [0, 0.06, 0], [0.24, 0.12, 0.24]);
        part(holder, 'cylinder', this.ironMat, [0, 1.0, 0], [0.07, 1.9, 0.07]);
        part(holder, 'cylinder', this.darkMetalMat, [0, 0.4, 0], [0.11, 0.06, 0.11], [0, 0, 0], false);
        // 悬臂向通道一侧（+Z）伸出
        part(holder, 'box', this.ironMat, [0, 1.92, 0.22], [0.05, 0.05, 0.46], [0, 0, 0], false);
        part(holder, 'box', this.ironMat, [0, 1.8, 0.1], [0.035, 0.035, 0.26], [-40, 0, 0], false);

        const glassMat = mat('#fff1c9', 0.85, 0, '#ffc977', 1);
        glassMat.useFog = false;
        glassMat.update();
        part(holder, 'cone', this.darkMetalMat, [0, 1.93, 0.44], [0.24, 0.1, 0.24], [0, 0, 0], false);
        part(holder, 'box', glassMat, [0, 1.79, 0.44], [0.15, 0.18, 0.15], [0, 0, 0], false);
        part(holder, 'box', this.darkMetalMat, [0, 1.69, 0.44], [0.18, 0.025, 0.18], [0, 0, 0], false);

        const lightEntity = new Entity('lamp_light');
        lightEntity.setLocalPosition(0, 1.72, 0.44);
        if (lit) {
            lightEntity.addComponent('light', {
                type: 'omni',
                color: new Color().fromString('#ffc98a'),
                intensity: 0,
                range: 5.2,
                falloffMode: 1, // LIGHTFALLOFF_INVERSESQUARED：更自然柔和的衰减
                castShadows: false,
            });
        }
        holder.addChild(lightEntity);

        let haloPivot: Entity | null = null;
        let haloPlane: Entity | null = null;
        if (this.haloTexture && this.haloMat) {
            haloPivot = new Entity('lamp_halo_pivot');
            haloPivot.setLocalPosition(0, 1.77, 0.44);
            haloPlane = new Entity('lamp_halo');
            haloPlane.addComponent('render', {
                type: 'plane',
                material: this.haloMat,
                castShadows: false,
                receiveShadows: false,
            });
            // PlayCanvas plane 法线默认朝 +Y，旋转 90° 让其对齐 pivot 的 -Z（lookAt 目标方向）
            haloPlane.setLocalEulerAngles(90, 0, 0);
            haloPlane.setLocalScale(0.74, 1, 0.74);
            haloPivot.addChild(haloPlane);
            holder.addChild(haloPivot);
        }

        this.lamps.push({
            light: lightEntity,
            hasLightComponent: lit,
            lightRank,
            glassMat,
            haloPivot,
            haloPlane,
            phase: phase * Math.PI * 2,
        });
    }
}
