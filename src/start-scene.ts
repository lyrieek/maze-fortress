import {
    ADDRESS_CLAMP_TO_EDGE,
    type AppBase,
    BLEND_ADDITIVE,
    BoundingBox,
    type CameraComponent,
    Color,
    Entity,
    FILTER_LINEAR,
    FILTER_LINEAR_MIPMAP_LINEAR,
    type GraphicsDevice,
    PIXELFORMAT_RGBA8,
    Ray,
    StandardMaterial,
    Texture,
    Vec3,
} from 'playcanvas';

export type StartAction = 'play' | 'spectate' | 'settings';

export interface StartSceneCallbacks {
    onSelectPlay: () => void;
    onSelectSpectate: () => void;
    onOpenSettings: () => void;
}

interface InteractiveTarget {
    id: StartAction;
    box: BoundingBox;
    labelAnchor?: Vec3;
    labelEl?: HTMLButtonElement;
}

function createPlaqueTexture(
    device: GraphicsDevice,
    title: string,
    subtitle: string,
    bgTop: string,
    bgBottom: string,
    accentHex: string,
): Texture {
    const width = 512;
    const height = 160;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;

    // Rich lacquered plaque background
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, bgTop);
    bg.addColorStop(1, bgBottom);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Subtle decorative wood/stone sheen
    const sheen = ctx.createLinearGradient(0, 0, width, height);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
    sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0.0)');
    sheen.addColorStop(1, 'rgba(0, 0, 0, 0.16)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, width, height);

    // Traditional double-line plaque border
    ctx.strokeStyle = '#d9a441';
    ctx.lineWidth = 5;
    ctx.strokeRect(10, 10, width - 20, height - 20);

    ctx.strokeStyle = accentHex;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 2;
    ctx.strokeRect(20, 20, width - 40, height - 40);
    ctx.globalAlpha = 1;

    // Corner ornaments
    const cornerSize = 14;
    ctx.fillStyle = '#f6d365';
    for (const [cx, cy] of [
        [20, 20],
        [width - 20 - cornerSize, 20],
        [20, height - 20 - cornerSize],
        [width - 20 - cornerSize, height - 20 - cornerSize],
    ]) {
        ctx.fillRect(cx, cy, cornerSize, 3);
        ctx.fillRect(cx, cy + cornerSize - 3, cornerSize, 3);
    }

    // Main title
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#fff8e1';
    ctx.font = '700 62px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText(title, width / 2, height * 0.44);

    // Subtitle
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = accentHex;
    ctx.font = '600 22px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", system-ui, sans-serif';
    ctx.fillText(subtitle, width / 2, height * 0.78);

    const texture = new Texture(device, {
        width,
        height,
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

function makeMaterial(
    diffuseHex: string,
    options?: {
        emissiveHex?: string;
        emissiveIntensity?: number;
        metalness?: number;
        gloss?: number;
        opacity?: number;
        additive?: boolean;
    },
): StandardMaterial {
    const mat = new StandardMaterial();
    mat.diffuse = new Color().fromString(diffuseHex);
    if (options?.emissiveHex) {
        mat.emissive = new Color().fromString(options.emissiveHex);
        mat.emissiveIntensity = options.emissiveIntensity ?? 1;
    }
    if (options?.metalness !== undefined) {
        mat.useMetalness = true;
        mat.metalness = options.metalness;
    }
    if (options?.gloss !== undefined) {
        mat.gloss = options.gloss;
    }
    if (options?.opacity !== undefined) {
        mat.opacity = options.opacity;
        mat.depthWrite = false;
        mat.blendType = options.additive ? BLEND_ADDITIVE : 2; // BLEND_NORMAL = 2
    }
    mat.update();
    return mat;
}

function addBox(
    parent: Entity,
    name: string,
    pos: [number, number, number],
    scale: [number, number, number],
    material: StandardMaterial,
    shadows = true,
): Entity {
    const e = new Entity(name);
    e.addComponent('render', {
        type: 'box',
        material,
        castShadows: shadows,
        receiveShadows: shadows,
    });
    e.setLocalPosition(pos[0], pos[1], pos[2]);
    e.setLocalScale(scale[0], scale[1], scale[2]);
    parent.addChild(e);
    return e;
}

function easeOutCubic(t: number): number {
    return 1 - Math.pow(1 - t, 3);
}

interface DoorRig {
    root: Entity;
    hinge: Entity;
    portalMat: StandardMaterial;
    trimMat: StandardMaterial;
    plaqueFaceMat: StandardMaterial;
    baseTrimEmissive: Color;
    basePortalIntensity: number;
    angle: number;
    doorCenterWorld: Vec3;
}

/**
 * 3D Start Page built in PlayCanvas:
 * - Two 3D fortress doors ("我来闯关" & "观战") that swing open when clicked/pushed
 * - One 3D toolbox ("设置") whose lid pops open when hovered/clicked
 * - Projected 3D-tracked HTML labels & title header
 */
export class StartScene {
    readonly root = new Entity('start_scene_root');

    private readonly app: AppBase;
    private readonly cameraEntity: Entity;
    private readonly callbacks: StartSceneCallbacks;

    private readonly overlayEl: HTMLDivElement;
    private readonly targets: InteractiveTarget[] = [];

    private readonly playDoor: DoorRig;
    private readonly spectateDoor: DoorRig;
    private readonly toolboxLidPivot: Entity;
    private readonly toolboxAccentMat: StandardMaterial;
    private readonly torches: Entity[] = [];
    private readonly torchLights: Entity[] = [];

    private active = false;
    private hovered: StartAction | null = null;
    private transitioning: { action: 'play' | 'spectate'; elapsed: number; duration: number } | null = null;
    private settingsOpen = false;
    private time = 0;
    private pointerNormX = 0;
    private pointerNormY = 0;
    private toolboxAngle = 0;

    private readonly ray = new Ray();
    private readonly tmpVec = new Vec3();
    private readonly baseCamPos = new Vec3(0.45, 3.05, 8.7);
    private readonly baseCamLook = new Vec3(0.45, 1.35, -0.6);
    private readonly currentCamPos = new Vec3(0.45, 3.05, 8.7);
    private readonly currentCamLook = new Vec3(0.45, 1.35, -0.6);

    constructor(app: AppBase, cameraEntity: Entity, callbacks: StartSceneCallbacks) {
        this.app = app;
        this.cameraEntity = cameraEntity;
        this.callbacks = callbacks;

        this.overlayEl = this.createOverlay();
        document.body.appendChild(this.overlayEl);

        // Materials
        const stoneDark = makeMaterial('#242f45', { gloss: 0.25 });
        const stoneMid = makeMaterial('#364663', { gloss: 0.3 });
        const stoneLight = makeMaterial('#4c6085', { gloss: 0.35 });
        const goldTrim = makeMaterial('#d9a441', {
            emissiveHex: '#593d08',
            emissiveIntensity: 0.4,
            metalness: 0.7,
            gloss: 0.75,
        });
        const torchFlameMat = makeMaterial('#ffbe55', {
            emissiveHex: '#ff8c2b',
            emissiveIntensity: 2.2,
        });

        // Courtyard floor & steps
        addBox(this.root, 'courtyard_floor', [0.5, -0.25, 1.4], [14.5, 0.5, 9.2], stoneDark);
        addBox(this.root, 'courtyard_inlay', [0.5, 0.01, 1.1], [11.2, 0.04, 5.8], stoneMid);

        // Back wall & decorative pilasters (non-overlapping heights/depths to prevent Z-fighting)
        addBox(this.root, 'back_wall_left', [-4.6, 1.65, -1.6], [2.4, 3.3, 0.6], stoneMid);
        addBox(this.root, 'back_wall_center', [-0.85, 1.65, -1.6], [1.1, 3.3, 0.6], stoneMid);
        addBox(this.root, 'back_wall_right', [2.9, 1.65, -1.6], [2.4, 3.3, 0.6], stoneMid);
        addBox(this.root, 'back_wall_top', [-0.85, 3.85, -1.6], [9.8, 1.1, 0.64], stoneDark);

        // Decorative pillars (slightly taller and proud of the wall to avoid coplanar faces)
        for (const px of [-5.5, -3.7, -1.45, -0.25, 2.05, 3.85]) {
            addBox(this.root, `pillar_${px}`, [px, 2.24, -1.24], [0.36, 4.48, 0.36], stoneLight);
        }

        // Torch sconces flanking the doors (with warm point lights for night mode visibility)
        for (const tx of [-4.05, -0.85, 2.45]) {
            addBox(this.root, `sconce_base_${tx}`, [tx, 2.15, -1.22], [0.16, 0.42, 0.18], stoneDark);
            const flame = addBox(
                this.root,
                `sconce_flame_${tx}`,
                [tx, 2.48, -1.2],
                [0.22, 0.28, 0.22],
                torchFlameMat,
                false,
            );
            flame.setLocalEulerAngles(15, 45, 0);
            this.torches.push(flame);

            const torchLight = new Entity(`sconce_light_${tx}`);
            torchLight.setLocalPosition(tx, 2.55, -0.85);
            torchLight.addComponent('light', {
                type: 'point',
                color: new Color().fromString('#ffbe78'),
                intensity: 1.5,
                range: 9.5,
                castShadows: false,
            });
            this.root.addChild(torchLight);
            this.torchLights.push(torchLight);
        }

        // Door 1: 我来闯关 (Play)
        this.playDoor = this.buildDoor(
            'door_play',
            -2.6,
            -1.45,
            '我来闯关',
            '亲自操控小人挑战迷宫',
            '#6e472b',
            '#2ee6a8',
            '#10b981',
            '#122e27',
            '#091915',
            goldTrim,
            stoneLight,
        );

        // Door 2: 观战 (Spectate)
        this.spectateDoor = this.buildDoor(
            'door_spectate',
            0.9,
            -1.45,
            '观战',
            'AI 小人自动连续闯关',
            '#3c4a6b',
            '#38bdf8',
            '#0284c7',
            '#10243d',
            '#081324',
            goldTrim,
            stoneLight,
        );

        // Toolbox: 设置 (Settings) on a stone pedestal on the right
        addBox(this.root, 'toolbox_pedestal', [3.85, 0.36, 0.85], [1.65, 0.72, 1.25], stoneMid);
        addBox(this.root, 'toolbox_pedestal_top', [3.85, 0.74, 0.85], [1.75, 0.08, 1.35], stoneLight);

        const toolboxRoot = new Entity('toolbox_settings');
        toolboxRoot.setLocalPosition(3.85, 0.78, 0.85);
        toolboxRoot.setLocalEulerAngles(0, -24, 0);
        this.root.addChild(toolboxRoot);

        const boxRedMat = makeMaterial('#e04f44', { gloss: 0.55, metalness: 0.2 });
        const steelMat = makeMaterial('#94a3b8', { metalness: 0.8, gloss: 0.75 });
        this.toolboxAccentMat = makeMaterial('#ffd166', {
            emissiveHex: '#b45309',
            emissiveIntensity: 0.5,
            metalness: 0.75,
            gloss: 0.8,
        });

        // Toolbox lower body
        addBox(toolboxRoot, 'tb_body', [0, 0.24, 0], [1.18, 0.48, 0.72], boxRedMat);
        addBox(toolboxRoot, 'tb_rim', [0, 0.47, 0], [1.22, 0.05, 0.76], steelMat);
        // Front latches
        addBox(toolboxRoot, 'tb_latch_l', [-0.32, 0.42, 0.38], [0.12, 0.16, 0.05], this.toolboxAccentMat);
        addBox(toolboxRoot, 'tb_latch_r', [0.32, 0.42, 0.38], [0.12, 0.16, 0.05], this.toolboxAccentMat);

        // Lid pivot at the back edge (z = -0.36, y = 0.49)
        this.toolboxLidPivot = new Entity('tb_lid_pivot');
        this.toolboxLidPivot.setLocalPosition(0, 0.49, -0.36);
        toolboxRoot.addChild(this.toolboxLidPivot);

        addBox(this.toolboxLidPivot, 'tb_lid', [0, 0.08, 0.36], [1.22, 0.16, 0.76], boxRedMat);
        // Handle on top of lid
        addBox(this.toolboxLidPivot, 'tb_handle_l', [-0.22, 0.2, 0.36], [0.06, 0.1, 0.06], steelMat);
        addBox(this.toolboxLidPivot, 'tb_handle_r', [0.22, 0.2, 0.36], [0.06, 0.1, 0.06], steelMat);
        addBox(this.toolboxLidPivot, 'tb_handle_bar', [0, 0.25, 0.36], [0.54, 0.06, 0.07], this.toolboxAccentMat);

        // Interactive bounding boxes (door boxes include the 3D header plaques)
        const settingsLabel = this.createFloatingLabel('settings', '设置', '调整本次游玩参数', 'is-settings');

        this.targets.push(
            {
                id: 'play',
                box: new BoundingBox(new Vec3(-2.6, 1.9, -1.35), new Vec3(1.12, 1.92, 0.55)),
            },
            {
                id: 'spectate',
                box: new BoundingBox(new Vec3(0.9, 1.9, -1.35), new Vec3(1.12, 1.92, 0.55)),
            },
            {
                id: 'settings',
                box: new BoundingBox(new Vec3(3.85, 1.15, 0.85), new Vec3(0.85, 0.65, 0.65)),
                labelAnchor: new Vec3(3.85, 2.05, 0.85),
                labelEl: settingsLabel,
            },
        );

        this.bindPointerEvents();
        this.root.enabled = false;
        this.app.root.addChild(this.root);
    }

    private buildDoor(
        name: string,
        x: number,
        z: number,
        plaqueTitle: string,
        plaqueSubtitle: string,
        woodHex: string,
        glowHex: string,
        portalHex: string,
        plaqueBgTop: string,
        plaqueBgBottom: string,
        goldTrim: StandardMaterial,
        frameMat: StandardMaterial,
    ): DoorRig {
        const doorRoot = new Entity(name);
        doorRoot.setLocalPosition(x, 0, z);
        this.root.addChild(doorRoot);

        // Threshold step
        addBox(doorRoot, `${name}_step`, [0, 0.06, 0.2], [2.1, 0.12, 0.75], frameMat);

        // Glowing trim & portal backdrop behind the door
        const baseTrimEmissive = new Color().fromString(glowHex);
        const trimMat = makeMaterial(glowHex, {
            emissiveHex: glowHex,
            emissiveIntensity: 0.75,
            gloss: 0.6,
        });
        const portalMat = makeMaterial(portalHex, {
            emissiveHex: glowHex,
            emissiveIntensity: 1.5,
            opacity: 0.85,
            additive: true,
        });

        // Glowing portal plane inside the frame
        addBox(doorRoot, `${name}_portal`, [0, 1.45, -0.22], [1.62, 2.68, 0.08], portalMat, false);
        // Glowing arch bar (proud in front of frame_top's +0.25 face to avoid Z-fighting)
        addBox(doorRoot, `${name}_glow_bar`, [0, 2.95, 0.28], [1.74, 0.08, 0.06], trimMat, false);

        // Door frame (side pillars stop cleanly below frame_top at y = 2.81)
        addBox(doorRoot, `${name}_frame_l`, [-0.95, 1.405, 0], [0.24, 2.81, 0.44], frameMat);
        addBox(doorRoot, `${name}_frame_r`, [0.95, 1.405, 0], [0.24, 2.81, 0.44], frameMat);
        addBox(doorRoot, `${name}_frame_top`, [0, 2.95, 0], [2.18, 0.28, 0.5], frameMat);

        // 3D Signboard Plaque (牌匾) mounted on top of the door header (y = 3.09..3.81)
        const plaqueBackMat = makeMaterial('#1a1f2e', { gloss: 0.4 });
        const plaqueTexture = createPlaqueTexture(
            this.app.graphicsDevice,
            plaqueTitle,
            plaqueSubtitle,
            plaqueBgTop,
            plaqueBgBottom,
            glowHex,
        );
        const plaqueFaceMat = new StandardMaterial();
        plaqueFaceMat.diffuse = Color.WHITE;
        plaqueFaceMat.diffuseMap = plaqueTexture;
        plaqueFaceMat.emissive = Color.WHITE;
        plaqueFaceMat.emissiveMap = plaqueTexture;
        plaqueFaceMat.emissiveIntensity = 0.85;
        plaqueFaceMat.gloss = 0.45;
        plaqueFaceMat.update();

        // Backing board sits flush on top of frame_top (y = 3.09)
        addBox(doorRoot, `${name}_plaque_back`, [0, 3.45, 0.14], [2.04, 0.64, 0.12], plaqueBackMat);
        // Sculpted golden border around plaque
        addBox(doorRoot, `${name}_plaque_border_top`, [0, 3.81, 0.16], [2.2, 0.08, 0.18], goldTrim);
        addBox(doorRoot, `${name}_plaque_border_bot`, [0, 3.11, 0.16], [2.2, 0.04, 0.18], goldTrim);
        addBox(doorRoot, `${name}_plaque_border_l`, [-1.06, 3.45, 0.16], [0.08, 0.64, 0.18], goldTrim);
        addBox(doorRoot, `${name}_plaque_border_r`, [1.06, 3.45, 0.16], [0.08, 0.64, 0.18], goldTrim);
        // Textured front plaque face (proud of backing at z = 0.20..0.23, zero Z-fighting)
        addBox(doorRoot, `${name}_plaque_face`, [0, 3.45, 0.215], [1.96, 0.6, 0.03], plaqueFaceMat, false);

        // Hinge pivot at left inner edge (x = -0.82, z = 0.06)
        const hinge = new Entity(`${name}_hinge`);
        hinge.setLocalPosition(-0.82, 0.12, 0.06);
        doorRoot.addChild(hinge);

        const woodMat = makeMaterial(woodHex, { gloss: 0.35 });
        const ironMat = makeMaterial('#1e293b', { metalness: 0.75, gloss: 0.55 });

        // Door leaf (centered at x = +0.82 relative to hinge)
        addBox(hinge, `${name}_leaf`, [0.82, 1.32, 0], [1.62, 2.64, 0.14], woodMat);
        // Iron horizontal bands
        addBox(hinge, `${name}_band_top`, [0.82, 2.18, 0], [1.64, 0.12, 0.17], ironMat);
        addBox(hinge, `${name}_band_mid`, [0.82, 1.32, 0], [1.64, 0.12, 0.17], ironMat);
        addBox(hinge, `${name}_band_bot`, [0.82, 0.46, 0], [1.64, 0.12, 0.17], ironMat);
        // Glowing emblem plate on door front
        addBox(hinge, `${name}_emblem`, [0.82, 1.72, 0.095], [0.46, 0.46, 0.04], trimMat, false);
        // Gold handle on the right side
        addBox(hinge, `${name}_handle_plate`, [1.4, 1.24, 0.095], [0.12, 0.28, 0.04], goldTrim);
        addBox(hinge, `${name}_handle_knob`, [1.4, 1.24, 0.165], [0.09, 0.09, 0.12], goldTrim);

        return {
            root: doorRoot,
            hinge,
            portalMat,
            trimMat,
            plaqueFaceMat,
            baseTrimEmissive,
            basePortalIntensity: 1.5,
            angle: 0,
            doorCenterWorld: new Vec3(x, 1.45, z - 0.8),
        };
    }

    private createOverlay(): HTMLDivElement {
        const overlay = document.createElement('div');
        overlay.id = 'start-overlay';

        const header = document.createElement('div');
        header.className = 'start-header';
        header.innerHTML = `
            <div class="start-badge">PLAYCANVAS · 3D 迷宫冒险</div>
            <h1 class="start-title">Maze Fortress</h1>
            <p class="start-subtitle">推开一扇大门进入迷宫，或点击右侧工具箱调整设置</p>
        `;
        overlay.appendChild(header);
        return overlay;
    }

    private createFloatingLabel(
        id: StartAction,
        title: string,
        subtitle: string,
        variantClass: string,
    ): HTMLButtonElement {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `start-label-pill ${variantClass}`;
        btn.innerHTML = `<span class="pill-title">${title}</span><span class="pill-sub">${subtitle}</span>`;
        btn.addEventListener('pointerenter', () => {
            if (!this.active || this.transitioning || this.settingsOpen) return;
            this.hovered = id;
        });
        btn.addEventListener('pointerleave', () => {
            if (this.hovered === id) this.hovered = null;
        });
        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            this.triggerAction(id);
        });
        this.overlayEl.appendChild(btn);
        return btn;
    }

    private bindPointerEvents() {
        const canvas = this.app.graphicsDevice.canvas;

        window.addEventListener('pointermove', (event) => {
            if (!this.active) return;
            const rect = canvas.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;

            const x = event.clientX - rect.left;
            const y = event.clientY - rect.top;
            this.pointerNormX = Math.max(-1, Math.min(1, (x / rect.width) * 2 - 1));
            this.pointerNormY = Math.max(-1, Math.min(1, (y / rect.height) * 2 - 1));

            if (this.transitioning || this.settingsOpen) {
                canvas.style.cursor = '';
                return;
            }

            // Don't override if pointer is hovering over an HTML label pill
            if ((event.target as Element | null)?.closest?.('.start-label-pill')) {
                canvas.style.cursor = 'pointer';
                return;
            }

            const hit = this.pickAt(x, y);
            this.hovered = hit;
            canvas.style.cursor = hit ? 'pointer' : '';
        });

        canvas.addEventListener('pointerdown', (event) => {
            if (!this.active || this.transitioning || this.settingsOpen || event.button !== 0) return;
            const rect = canvas.getBoundingClientRect();
            const x = event.clientX - rect.left;
            const y = event.clientY - rect.top;
            const hit = this.pickAt(x, y);
            if (hit) {
                this.triggerAction(hit);
            }
        });
    }

    private pickAt(canvasX: number, canvasY: number): StartAction | null {
        const cam = this.cameraEntity.camera as CameraComponent | undefined;
        if (!cam) return null;

        const start = cam.screenToWorld(canvasX, canvasY, cam.nearClip);
        const end = cam.screenToWorld(canvasX, canvasY, cam.farClip);
        const dir = end.sub(start).normalize();
        this.ray.set(start, dir);

        let best: StartAction | null = null;
        let bestDistSq = Infinity;
        for (const target of this.targets) {
            if (target.box.intersectsRay(this.ray, this.tmpVec)) {
                const distSq = start.distanceSq(this.tmpVec);
                if (distSq < bestDistSq) {
                    bestDistSq = distSq;
                    best = target.id;
                }
            }
        }
        return best;
    }

    private triggerAction(action: StartAction) {
        if (!this.active || this.transitioning || this.settingsOpen) return;
        if (action === 'settings') {
            this.toolboxAngle = 38;
            this.callbacks.onOpenSettings();
            return;
        }
        this.hovered = action;
        this.transitioning = { action, elapsed: 0, duration: 0.6 };
        this.app.graphicsDevice.canvas.style.cursor = '';
    }

    get hoveredAction(): StartAction | null {
        return this.transitioning?.action ?? this.hovered;
    }

    setNightMode(isNight: boolean) {
        for (const lightEnt of this.torchLights) {
            if (lightEnt.light) {
                lightEnt.light.intensity = isNight ? 2.4 : 0.9;
            }
        }
    }

    setSettingsOpen(open: boolean) {
        this.settingsOpen = open;
        if (open) {
            this.hovered = null;
            this.app.graphicsDevice.canvas.style.cursor = '';
        }
    }

    setActive(active: boolean) {
        this.active = active;
        this.root.enabled = active;
        this.overlayEl.classList.toggle('is-visible', active);
        if (active) {
            this.hovered = null;
            this.transitioning = null;
            this.playDoor.angle = 0;
            this.spectateDoor.angle = 0;
            this.toolboxAngle = 0;
            this.playDoor.hinge.setLocalEulerAngles(0, 0, 0);
            this.spectateDoor.hinge.setLocalEulerAngles(0, 0, 0);
            this.toolboxLidPivot.setLocalEulerAngles(0, 0, 0);
            this.currentCamPos.copy(this.baseCamPos);
            this.currentCamLook.copy(this.baseCamLook);
            this.cameraEntity.setPosition(this.currentCamPos);
            this.cameraEntity.lookAt(this.currentCamLook);
            this.overlayEl.classList.remove('is-transitioning');
        } else {
            this.app.graphicsDevice.canvas.style.cursor = '';
        }
    }

    update(dt: number) {
        if (!this.active) return;
        this.time += dt;

        // Subtle torch flame flicker
        for (let i = 0; i < this.torches.length; i++) {
            const torch = this.torches[i];
            const s = 1 + Math.sin(this.time * 7.5 + i * 2.1) * 0.14;
            torch.setLocalScale(0.22 * s, 0.28 * (1 + Math.cos(this.time * 9 + i) * 0.12), 0.22 * s);
            torch.rotateLocal(0, 80 * dt, 0);
        }

        // Update door & toolbox hover/opening animations
        const playTargetAngle =
            this.transitioning?.action === 'play'
                ? -106 * easeOutCubic(Math.min(1, this.transitioning.elapsed / (this.transitioning.duration * 0.75)))
                : this.hovered === 'play'
                  ? -14
                  : 0;
        const spectateTargetAngle =
            this.transitioning?.action === 'spectate'
                ? -106 * easeOutCubic(Math.min(1, this.transitioning.elapsed / (this.transitioning.duration * 0.75)))
                : this.hovered === 'spectate'
                  ? -14
                  : 0;
        const toolboxTargetAngle = this.settingsOpen ? 42 : this.hovered === 'settings' ? 18 : 0;

        const animK = 1 - Math.exp(-dt * 12);
        this.playDoor.angle += (playTargetAngle - this.playDoor.angle) * animK;
        this.spectateDoor.angle += (spectateTargetAngle - this.spectateDoor.angle) * animK;
        this.toolboxAngle += (toolboxTargetAngle - this.toolboxAngle) * animK;

        this.playDoor.hinge.setLocalEulerAngles(0, this.playDoor.angle, 0);
        this.spectateDoor.hinge.setLocalEulerAngles(0, this.spectateDoor.angle, 0);
        this.toolboxLidPivot.setLocalEulerAngles(-this.toolboxAngle, 0, 0);

        this.updateDoorGlow(this.playDoor, this.hovered === 'play' || this.transitioning?.action === 'play');
        this.updateDoorGlow(
            this.spectateDoor,
            this.hovered === 'spectate' || this.transitioning?.action === 'spectate',
        );

        const tbHover = this.hovered === 'settings' || this.settingsOpen;
        this.toolboxAccentMat.emissiveIntensity = tbHover ? 1.45 : 0.5;
        this.toolboxAccentMat.update();

        // Camera idle sway or doorway dolly transition
        if (this.transitioning) {
            this.overlayEl.classList.add('is-transitioning');
            this.transitioning.elapsed += dt;
            const t = Math.min(1, this.transitioning.elapsed / this.transitioning.duration);
            const eased = easeOutCubic(t);
            const door = this.transitioning.action === 'play' ? this.playDoor : this.spectateDoor;

            this.currentCamPos.lerp(this.baseCamPos, door.doorCenterWorld, eased);
            this.currentCamLook.lerp(
                this.baseCamLook,
                new Vec3(door.doorCenterWorld.x, 1.45, door.doorCenterWorld.z - 2.2),
                eased,
            );
            this.cameraEntity.setPosition(this.currentCamPos);
            this.cameraEntity.lookAt(this.currentCamLook);

            if (t >= 1) {
                const action = this.transitioning.action;
                this.transitioning = null;
                if (action === 'play') this.callbacks.onSelectPlay();
                else this.callbacks.onSelectSpectate();
                return;
            }
        } else {
            const swayX = Math.sin(this.time * 0.7) * 0.14 + this.pointerNormX * 0.38;
            const swayY = Math.cos(this.time * 0.55) * 0.06 - this.pointerNormY * 0.18;
            const desiredPos = new Vec3(this.baseCamPos.x + swayX, this.baseCamPos.y + swayY, this.baseCamPos.z);
            const camK = 1 - Math.exp(-dt * 5);
            this.currentCamPos.lerp(this.currentCamPos, desiredPos, camK);
            this.currentCamLook.lerp(this.currentCamLook, this.baseCamLook, camK);
            this.cameraEntity.setPosition(this.currentCamPos);
            this.cameraEntity.lookAt(this.currentCamLook);
        }

        // Project 3D anchors to screen-space floating labels (if any)
        const cam = this.cameraEntity.camera as CameraComponent | undefined;
        if (cam) {
            for (const target of this.targets) {
                if (!target.labelAnchor || !target.labelEl) continue;
                cam.worldToScreen(target.labelAnchor, this.tmpVec);
                target.labelEl.style.left = `${this.tmpVec.x}px`;
                target.labelEl.style.top = `${this.tmpVec.y}px`;
                target.labelEl.classList.toggle('is-hovered', this.hovered === target.id);
            }
        }
    }

    private updateDoorGlow(door: DoorRig, active: boolean) {
        const targetTrim = active ? 1.65 : 0.75;
        const targetPortal = active ? 2.6 : door.basePortalIntensity;
        const targetPlaque = active ? 1.5 : 0.85;
        if (Math.abs(door.trimMat.emissiveIntensity - targetTrim) > 0.01) {
            door.trimMat.emissiveIntensity = targetTrim;
            door.trimMat.update();
            door.portalMat.emissiveIntensity = targetPortal;
            door.portalMat.update();
            door.plaqueFaceMat.emissiveIntensity = targetPlaque;
            door.plaqueFaceMat.update();
        }
    }
}
