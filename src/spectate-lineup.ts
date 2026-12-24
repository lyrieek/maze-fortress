import {
    ADDRESS_CLAMP_TO_EDGE,
    type AppBase,
    BLEND_NORMAL,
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
import type { MazeAIController, RobotBodyType } from './ai/ai-api';
import { ExplorerAI, type ExplorerPersonalityId } from './ai/explorer-ai';
import { CartoonCharacterRig, characterParamsFromHex, getBodyTypeTraits, type CharacterParams } from './character';

const EXPLORER_PERSONALITIES: readonly ExplorerPersonalityId[] = ['compass', 'gambler', 'sprinter'];
const MAX_APPROVED = 6;
const MIN_APPROVED = 1;

const CARD_W = 2.66;
const CARD_H = 1.58;
const CARD_D = 0.08;
const GRID_COLS = 3;
const GAP_X = 0.28;
const GAP_Y = 0.22;
const GRID_TOTAL_W = GRID_COLS * CARD_W + (GRID_COLS - 1) * GAP_X; // 8.54
const CAM_Z = 10.4;
const VIEWPORT_TOP_Y = 2.56;
const VIEWPORT_BOTTOM_Y = -2.56;
const CARD_ROW_TOP_Y = 1.76;
const SCROLL_TRACK_H = VIEWPORT_TOP_Y - VIEWPORT_BOTTOM_Y - 0.16;
const CARD_CLIP_HALF_H = VIEWPORT_TOP_Y * (CAM_Z / (CAM_Z - 0.88));

const TALL_HEADGEARS = new Set(['bunnyEars', 'wizardHat', 'topHat', 'antenna']);

export interface ApprovedRacerEntry {
    key: string;
    bot: MazeAIController;
    params: CharacterParams;
    displayName: string;
    personalityText: string;
}

type ButtonActionId = 'back' | 'top3' | 'top6' | 'clear' | 'pistol';

interface Button3D {
    id: ButtonActionId;
    root: Entity;
    basePos: Vec3;
    size: Vec3;
    box: BoundingBox;
    mat: StandardMaterial;
    slabMat: StandardMaterial;
    tex: Texture;
    canvas: HTMLCanvasElement;
    disabled: boolean;
    liftZ: number;
}

interface RosterCard3D {
    index: number;
    entry: ApprovedRacerEntry;
    approved: boolean;
    baseX: number;
    baseY: number;
    root: Entity;
    frameMat: StandardMaterial;
    faceTex: Texture;
    faceMat: StandardMaterial;
    canvas: HTMLCanvasElement;
    headAnchor: Entity;
    headRig: CartoonCharacterRig;
    box: BoundingBox;
    tiltX: number;
    tiltY: number;
    liftZ: number;
    shakeTime: number;
}

export function hashKeyToHex(key: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return ((h >>> 0) & 0xffff).toString(16).padStart(4, '0').toUpperCase();
}

function bodyTypeLabel(bodyType?: RobotBodyType): string {
    if (bodyType === 'tall') return '高个子 +1视野';
    if (bodyType === 'scientist') return '科学家 0.5s指南针';
    return '标准型';
}

function playStartingPistolSound(): void {
    try {
        const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;

        const bufferSize = Math.floor(ctx.sampleRate * 0.22);
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            const env = Math.exp((-i / bufferSize) * 10);
            data[i] = (Math.random() * 2 - 1) * env;
        }
        const noise = ctx.createBufferSource();
        noise.buffer = buffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1400, now);
        filter.Q.setValueAtTime(0.8, now);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.45, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        noise.start(now);

        const osc = ctx.createOscillator();
        const oscGain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(190, now);
        osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
        oscGain.gain.setValueAtTime(0.4, now);
        oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        osc.connect(oscGain);
        oscGain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.16);

        window.setTimeout(() => {
            void ctx.close();
        }, 500);
    } catch {
        // Ignore audio errors
    }
}

export function buildSpectateRosterEntries(bots: readonly MazeAIController[]): ApprovedRacerEntry[] {
    const entries: ApprovedRacerEntry[] = [];
    for (const bot of bots) {
        if (bot.id === 'gemini-explorer-v1') {
            for (const personality of EXPLORER_PERSONALITIES) {
                const variant = new ExplorerAI(personality);
                const key = `${variant.id}::${personality}`;
                const hex = hashKeyToHex(key);
                const params = characterParamsFromHex(hex, variant.bodyType ?? 'normal');
                entries.push({
                    key,
                    bot: variant,
                    params,
                    displayName: `${variant.name} · ${variant.personality}`,
                    personalityText: variant.personality,
                });
            }
        } else {
            const key = bot.id;
            const hex = hashKeyToHex(key);
            const params = characterParamsFromHex(hex, bot.bodyType ?? 'normal');
            entries.push({
                key,
                bot,
                params,
                displayName: bot.name,
                personalityText: bot.personality || '标准迷宫探索',
            });
        }
    }
    return entries;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

function tokenizeForWrap(text: string): string[] {
    const tokens: string[] = [];
    let asciiBuf = '';
    for (const ch of text) {
        if (/[A-Za-z0-9*_.-]/.test(ch)) {
            asciiBuf += ch;
        } else {
            if (asciiBuf) {
                tokens.push(asciiBuf);
                asciiBuf = '';
            }
            tokens.push(ch);
        }
    }
    if (asciiBuf) tokens.push(asciiBuf);
    return tokens;
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
    const tokens = tokenizeForWrap(text);
    const lines: string[] = [];
    let current = '';
    let idx = 0;

    while (idx < tokens.length) {
        const token = tokens[idx];
        // Don't start a new line with a space
        if (current === '' && token === ' ') {
            idx++;
            continue;
        }
        const next = current + token;
        if (ctx.measureText(next).width > maxWidth && current.length > 0) {
            lines.push(current.trimEnd());
            current = '';
            if (lines.length >= maxLines) break;
        } else {
            current = next;
            idx++;
        }
    }

    const remaining = tokens.slice(idx).join('').trim();
    if (lines.length < maxLines && current.trim().length > 0) {
        lines.push(current.trim());
    } else if (lines.length === maxLines && (remaining.length > 0 || current.trim().length > 0)) {
        let last = lines[maxLines - 1];
        while (last.length > 1 && ctx.measureText(last + '…').width > maxWidth) {
            last = last.slice(0, -1);
        }
        lines[maxLines - 1] = last.trimEnd() + '…';
    }

    // Avoid tiny 1–2 char orphan on the second line when wrapping exactly 2 lines
    if (lines.length === 2 && !lines[1].endsWith('…') && lines[1].length <= 2) {
        const combined = lines[0] + lines[1];
        const target = Math.floor(combined.length * 0.58);
        const l1 = combined.slice(0, target);
        const l2 = combined.slice(target);
        if (ctx.measureText(l1).width <= maxWidth && ctx.measureText(l2).width <= maxWidth) {
            return [l1, l2];
        }
    }

    return lines;
}

function drawResumeCardCanvas(
    canvas: HTMLCanvasElement,
    entry: ApprovedRacerEntry,
    approved: boolean,
    hovered: boolean,
): void {
    const W = canvas.width;
    const H = canvas.height;
    const ctx = canvas.getContext('2d')!;
    const { bot, displayName, personalityText } = entry;
    const traits = getBodyTypeTraits(bot.bodyType ?? 'normal');

    ctx.clearRect(0, 0, W, H);

    const bg = ctx.createLinearGradient(0, 0, W, H);
    if (approved) {
        bg.addColorStop(0, '#13544e');
        bg.addColorStop(1, '#102f3d');
    } else {
        bg.addColorStop(0, '#263959');
        bg.addColorStop(1, '#192840');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    if (hovered) {
        const sheen = ctx.createRadialGradient(W * 0.5, H * 0.25, 28, W * 0.5, H * 0.25, W * 0.65);
        sheen.addColorStop(0, 'rgba(255,255,255,0.18)');
        sheen.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = sheen;
        ctx.fillRect(0, 0, W, H);
    }

    // Portrait alcove background (top-left, sized to keep tall ears/hats cleanly inside)
    const photoX = 28;
    const photoY = 26;
    const photoW = 228;
    const photoH = 260;
    const alcoveGrad = ctx.createLinearGradient(photoX, photoY, photoX, photoY + photoH);
    alcoveGrad.addColorStop(0, approved ? '#2c9c91' : '#4a6b9e');
    alcoveGrad.addColorStop(1, approved ? '#154d4e' : '#263c63');
    ctx.fillStyle = alcoveGrad;
    roundRectPath(ctx, photoX, photoY, photoW, photoH, 20);
    ctx.fill();

    // Soft radial backlight inside alcove so dark-skinned/dark-haired robots stand out crisply
    const spot = ctx.createRadialGradient(
        photoX + photoW / 2,
        photoY + photoH * 0.48,
        10,
        photoX + photoW / 2,
        photoY + photoH * 0.48,
        photoW * 0.62,
    );
    spot.addColorStop(0, 'rgba(226, 240, 255, 0.34)');
    spot.addColorStop(1, 'rgba(226, 240, 255, 0)');
    ctx.fillStyle = spot;
    roundRectPath(ctx, photoX, photoY, photoW, photoH, 20);
    ctx.fill();

    ctx.strokeStyle = approved ? 'rgba(94, 234, 212, 0.9)' : 'rgba(196, 218, 246, 0.55)';
    ctx.lineWidth = 4;
    ctx.stroke();

    const infoX = photoX + photoW + 24;
    const infoW = W - infoX - 28;

    // Single crisp approval status pill (no redundant bottom-right stamp)
    const pillW = 152;
    const pillH = 46;
    const pillX = W - 28 - pillW;
    const pillY = 26;
    roundRectPath(ctx, pillX, pillY, pillW, pillH, 23);
    ctx.fillStyle = approved ? 'rgba(16, 185, 129, 0.38)' : 'rgba(24, 38, 62, 0.92)';
    ctx.fill();
    ctx.strokeStyle = approved ? '#6ee7b7' : 'rgba(196, 218, 246, 0.6)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = approved ? '#ccfbf1' : '#f1f5f9';
    ctx.font = '800 24px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(approved ? '☑ 已批准' : '☐ 批准', pillX + pillW / 2, pillY + pillH / 2 + 1);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 38px "Microsoft YaHei", "PingFang SC", sans-serif';
    const nameLines = wrapTextLines(ctx, displayName, infoW - pillW - 14, 2);
    nameLines.forEach((line, i) => {
        ctx.fillText(line, infoX, 28 + i * 44);
    });

    const metaY = 28 + Math.max(1, nameLines.length) * 44 + 8;
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '700 24px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText(`by ${bot.author}`, infoX, metaY);

    const bodyText = bodyTypeLabel(bot.bodyType);
    ctx.font = '700 22px "Microsoft YaHei", "PingFang SC", sans-serif';
    const bodyBadgeW = Math.min(infoW, ctx.measureText(bodyText).width + 26);
    const bodyBadgeY = metaY + 38;
    roundRectPath(ctx, infoX, bodyBadgeY, bodyBadgeW, 36, 9);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(bodyText, infoX + 13, bodyBadgeY + 6);

    ctx.fillStyle = '#b4c8e4';
    ctx.font = '600 20px ui-monospace, Consolas, monospace';
    ctx.fillText(`ID: ${bot.id}`, infoX, bodyBadgeY + 46);

    // Section 1: 性格档案 (allows 2 lines so long personalities never truncate awkwardly)
    const sec1Y = 304;
    roundRectPath(ctx, 28, sec1Y, W - 56, 104, 15);
    ctx.fillStyle = 'rgba(16, 27, 45, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(186, 208, 238, 0.28)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#93c5fd';
    ctx.font = '700 19px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText('性格档案', 46, sec1Y + 11);

    ctx.fillStyle = '#fef08a';
    ctx.font = '600 23px "Microsoft YaHei", "PingFang SC", sans-serif';
    const pLines = wrapTextLines(ctx, personalityText, W - 92, 2);
    pLines.forEach((line, i) => {
        ctx.fillText(line, 46, sec1Y + 38 + i * 30);
    });

    // Section 2: 战术简介
    const sec2Y = 420;
    roundRectPath(ctx, 28, sec2Y, W - 56, 114, 15);
    ctx.fillStyle = 'rgba(16, 27, 45, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(186, 208, 238, 0.28)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#93c5fd';
    ctx.font = '700 19px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText('战术简介', 46, sec2Y + 11);

    ctx.fillStyle = '#f1f5f9';
    ctx.font = '500 22px "Microsoft YaHei", "PingFang SC", sans-serif';
    const descLines = wrapTextLines(ctx, bot.description, W - 92, 2);
    descLines.forEach((line, i) => {
        ctx.fillText(line, 46, sec2Y + 41 + i * 32);
    });

    // Bottom stat chips spread cleanly across the card bottom
    const specs = [
        `视野 ${traits.frontVisionCells}格`,
        `指南针 ${traits.compassCostSeconds.toFixed(1)}s`,
        `冲刺CD ${(5 * traits.dashCooldownMultiplier).toFixed(2)}s`,
    ];
    let specX = 28;
    const specY = H - 62;
    ctx.font = '700 22px "Microsoft YaHei", "PingFang SC", sans-serif';
    for (const spec of specs) {
        const sw = ctx.measureText(spec).width + 32;
        roundRectPath(ctx, specX, specY, sw, 42, 10);
        ctx.fillStyle = approved ? 'rgba(18, 70, 68, 0.92)' : 'rgba(42, 62, 94, 0.94)';
        ctx.fill();
        ctx.strokeStyle = approved ? 'rgba(94, 234, 212, 0.5)' : 'rgba(186, 208, 238, 0.42)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#f1f5f9';
        ctx.fillText(spec, specX + 16, specY + 8);
        specX += sw + 14;
    }
}

export interface SpectateLineupCallbacks {
    getRegisteredBots: () => MazeAIController[];
    onLaunch: (approved: ApprovedRacerEntry[]) => void;
    onBack: () => void;
}

/**
 * Pure PlayCanvas 3D Spectate Lineup Stage:
 * - 3D Header Plaque + 3D Quick Action Buttons + 3D Starting Pistol Launch Trigger
 * - 3D Resume Card Grid with live 3D CartoonCharacterRig busts
 * - Mouse-wheel scroll, raycast hover tilt, click to approve 1–6 AIs
 */
export class SpectateLineup {
    private readonly app: AppBase;
    private readonly graphicsDevice: GraphicsDevice;
    private readonly cameraEntity: Entity;
    private readonly callbacks: SpectateLineupCallbacks;

    private readonly sceneRoot: Entity;
    private readonly gridContainer: Entity;
    private readonly uiRoot: Entity;
    private readonly ray = new Ray();
    private readonly tmpVec = new Vec3();

    private headerCanvas!: HTMLCanvasElement;
    private headerTex!: Texture;
    private headerMat!: StandardMaterial;

    private signalBannerEnt!: Entity;
    private pistolModelRoot!: Entity;
    private pistolFlashEnt!: Entity;
    private pistolRingEnt!: Entity;
    private pistolFlashMat!: StandardMaterial;
    private scrollTrackEnt!: Entity;
    private scrollThumbEnt!: Entity;

    private buttons: Button3D[] = [];
    private items: RosterCard3D[] = [];
    private hoveredCardIndex: number | null = null;
    private hoveredButtonId: ButtonActionId | null = null;
    private statusMessage = '';

    private active = false;
    private firing = false;
    private fireElapsed = 0;
    private fireTimer: number | null = null;
    private time = 0;
    private scrollY = 0;
    private targetScrollY = 0;
    private maxScrollY = 0;
    private pointerNormX = 0;
    private pointerNormY = 0;
    private dragging = false;
    private dragMoved = false;
    private dragStartY = 0;
    private dragStartScrollY = 0;

    constructor(
        app: AppBase,
        graphicsDevice: GraphicsDevice,
        cameraEntity: Entity,
        callbacks: SpectateLineupCallbacks,
    ) {
        this.app = app;
        this.graphicsDevice = graphicsDevice;
        this.cameraEntity = cameraEntity;
        this.callbacks = callbacks;

        this.sceneRoot = new Entity('spectate_lineup_3d_root');
        this.sceneRoot.enabled = false;
        this.app.root.addChild(this.sceneRoot);

        this.gridContainer = new Entity('spectate_lineup_grid');
        this.sceneRoot.addChild(this.gridContainer);

        this.uiRoot = new Entity('spectate_lineup_3d_ui');
        this.sceneRoot.addChild(this.uiRoot);

        this.build3DChrome();
        this.bindEvents();
    }

    get isActive(): boolean {
        return this.active;
    }

    private makeCanvasTexture(
        canvas: HTMLCanvasElement,
        intensity = 0.94,
        transparent = false,
    ): { tex: Texture; mat: StandardMaterial } {
        const tex = new Texture(this.graphicsDevice, {
            width: canvas.width,
            height: canvas.height,
            format: PIXELFORMAT_RGBA8,
            mipmaps: true,
            minFilter: FILTER_LINEAR_MIPMAP_LINEAR,
            magFilter: FILTER_LINEAR,
            addressU: ADDRESS_CLAMP_TO_EDGE,
            addressV: ADDRESS_CLAMP_TO_EDGE,
            anisotropy: Math.min(8, this.graphicsDevice.maxAnisotropy),
        });
        tex.setSource(canvas);
        const mat = new StandardMaterial();
        mat.useLighting = false;
        mat.diffuse = Color.BLACK;
        mat.specular = Color.BLACK;
        mat.emissive = Color.WHITE;
        mat.emissiveMap = tex;
        mat.emissiveIntensity = intensity;
        if (transparent) {
            mat.opacityMap = tex;
            mat.opacityMapChannel = 'a';
            mat.blendType = BLEND_NORMAL;
            mat.depthWrite = false;
        }
        mat.update();
        return { tex, mat };
    }

    private create3DButton(id: ButtonActionId, pos: Vec3, size: Vec3, canvasW: number, canvasH: number): Button3D {
        const root = new Entity(`lineup_btn_${id}`);
        root.setLocalPosition(pos);
        this.uiRoot.addChild(root);

        const canvas = document.createElement('canvas');
        canvas.width = canvasW;
        canvas.height = canvasH;
        const { tex, mat } = this.makeCanvasTexture(canvas, 0.96, true);

        const slabMat = new StandardMaterial();
        slabMat.diffuse = new Color().fromString(id === 'pistol' ? '#7c2d12' : '#162238');
        slabMat.emissive = new Color().fromString(id === 'pistol' ? '#431407' : '#0f1829');
        slabMat.emissiveIntensity = 0.6;
        slabMat.update();

        // Inset solid backing slab gives subtle depth without wrapping canvas texture onto top/side faces
        const boxEnt = new Entity(`lineup_btn_box_${id}`);
        boxEnt.addComponent('render', { type: 'box', material: slabMat, castShadows: false, receiveShadows: false });
        boxEnt.setLocalScale(size.x * 0.95, size.y * 0.84, size.z);
        root.addChild(boxEnt);

        // Camera-facing rounded button face plane
        const faceEnt = new Entity(`lineup_btn_face_${id}`);
        faceEnt.addComponent('render', { type: 'plane', material: mat, castShadows: false, receiveShadows: false });
        faceEnt.setLocalEulerAngles(90, 0, 0);
        faceEnt.setLocalScale(size.x, 1, size.y);
        faceEnt.setLocalPosition(0, 0, size.z * 0.5 + 0.005);
        root.addChild(faceEnt);

        return {
            id,
            root,
            basePos: pos.clone(),
            size: size.clone(),
            box: new BoundingBox(pos.clone(), new Vec3(size.x * 0.5, size.y * 0.5, 0.25)),
            mat,
            slabMat,
            tex,
            canvas,
            disabled: false,
            liftZ: 0,
        };
    }

    private build3DChrome(): void {
        // Brighter balanced front fill lights so 3D character busts (including dark tones) stay clearly lit
        const fillLight = new Entity('lineup_front_fill_light');
        fillLight.addComponent('light', {
            type: 'directional',
            color: new Color().fromString('#f4f7ff'),
            intensity: 1.75,
            castShadows: false,
        });
        fillLight.setLocalEulerAngles(10, 4, 0);
        this.sceneRoot.addChild(fillLight);

        const rimLight = new Entity('lineup_warm_rim_light');
        rimLight.addComponent('light', {
            type: 'omni',
            color: new Color().fromString('#fff2d9'),
            intensity: 2.3,
            range: 34,
            castShadows: false,
        });
        rimLight.setLocalPosition(0, 1.5, 8.2);
        this.sceneRoot.addChild(rimLight);

        const sideFillLight = new Entity('lineup_left_fill_light');
        sideFillLight.addComponent('light', {
            type: 'omni',
            color: new Color().fromString('#dbeafe'),
            intensity: 1.15,
            range: 24,
            castShadows: false,
        });
        sideFillLight.setLocalPosition(-4.8, 0.8, 5.5);
        this.sceneRoot.addChild(sideFillLight);

        // 3D Backdrop Stage Wall (brighter slate-indigo studio backdrop)
        const bgMat = new StandardMaterial();
        bgMat.diffuse = new Color().fromString('#1a2842');
        bgMat.emissive = new Color().fromString('#1d2e4c');
        bgMat.emissiveIntensity = 0.72;
        bgMat.update();
        const bgPlane = new Entity('lineup_bg_wall');
        bgPlane.addComponent('render', { type: 'box', material: bgMat, castShadows: false, receiveShadows: false });
        bgPlane.setLocalScale(32, 20, 0.2);
        bgPlane.setLocalPosition(0, 0, -1.2);
        this.sceneRoot.addChild(bgPlane);

        // Solid top & bottom mask curtains so scrolled cards/heads never bleed behind chrome
        const maskMat = new StandardMaterial();
        maskMat.diffuse = new Color().fromString('#152238');
        maskMat.emissive = new Color().fromString('#17253d');
        maskMat.emissiveIntensity = 0.85;
        maskMat.update();

        const dividerMat = new StandardMaterial();
        dividerMat.diffuse = new Color().fromString('#476899');
        dividerMat.emissive = new Color().fromString('#5b84bf');
        dividerMat.emissiveIntensity = 0.9;
        dividerMat.update();

        const topMask = new Entity('lineup_top_mask');
        topMask.addComponent('render', { type: 'box', material: maskMat, castShadows: false, receiveShadows: false });
        topMask.setLocalScale(32, 7.2, 0.06);
        topMask.setLocalPosition(0, VIEWPORT_TOP_Y + 3.6, 0.86);
        this.uiRoot.addChild(topMask);

        const topDivider = new Entity('lineup_top_divider');
        topDivider.addComponent('render', {
            type: 'box',
            material: dividerMat,
            castShadows: false,
            receiveShadows: false,
        });
        topDivider.setLocalScale(GRID_TOTAL_W, 0.025, 0.07);
        topDivider.setLocalPosition(0, VIEWPORT_TOP_Y, 0.88);
        this.uiRoot.addChild(topDivider);

        const bottomMask = new Entity('lineup_bottom_mask');
        bottomMask.addComponent('render', {
            type: 'box',
            material: maskMat,
            castShadows: false,
            receiveShadows: false,
        });
        bottomMask.setLocalScale(32, 7.2, 0.06);
        bottomMask.setLocalPosition(0, VIEWPORT_BOTTOM_Y - 3.6, 0.86);
        this.uiRoot.addChild(bottomMask);

        const bottomDivider = new Entity('lineup_bottom_divider');
        bottomDivider.addComponent('render', {
            type: 'box',
            material: dividerMat,
            castShadows: false,
            receiveShadows: false,
        });
        bottomDivider.setLocalScale(GRID_TOTAL_W, 0.025, 0.07);
        bottomDivider.setLocalPosition(0, VIEWPORT_BOTTOM_Y, 0.88);
        this.uiRoot.addChild(bottomDivider);

        // Right-side 3D scrollbar track + thumb indicating scroll position
        const scrollTrackMat = new StandardMaterial();
        scrollTrackMat.useLighting = false;
        scrollTrackMat.diffuse = Color.BLACK;
        scrollTrackMat.emissive = new Color().fromString('#253754');
        scrollTrackMat.emissiveIntensity = 0.9;
        scrollTrackMat.update();

        const scrollThumbMat = new StandardMaterial();
        scrollThumbMat.useLighting = false;
        scrollThumbMat.diffuse = Color.BLACK;
        scrollThumbMat.emissive = new Color().fromString('#7dd3fc');
        scrollThumbMat.emissiveIntensity = 0.95;
        scrollThumbMat.update();

        const scrollMidY = (VIEWPORT_TOP_Y + VIEWPORT_BOTTOM_Y) * 0.5;
        this.scrollTrackEnt = new Entity('lineup_scroll_track');
        this.scrollTrackEnt.addComponent('render', {
            type: 'box',
            material: scrollTrackMat,
            castShadows: false,
            receiveShadows: false,
        });
        this.scrollTrackEnt.setLocalScale(0.06, SCROLL_TRACK_H, 0.04);
        this.scrollTrackEnt.setLocalPosition(GRID_TOTAL_W * 0.5 + 0.24, scrollMidY, 0.9);
        this.uiRoot.addChild(this.scrollTrackEnt);

        this.scrollThumbEnt = new Entity('lineup_scroll_thumb');
        this.scrollThumbEnt.addComponent('render', {
            type: 'box',
            material: scrollThumbMat,
            castShadows: false,
            receiveShadows: false,
        });
        this.scrollThumbEnt.setLocalScale(0.075, SCROLL_TRACK_H * 0.72, 0.05);
        this.scrollThumbEnt.setLocalPosition(GRID_TOTAL_W * 0.5 + 0.24, scrollMidY, 0.92);
        this.uiRoot.addChild(this.scrollThumbEnt);

        // 3D Header Plaque (aligned flush to the 3-column grid width, plane face avoids edge artifacts)
        this.headerCanvas = document.createElement('canvas');
        this.headerCanvas.width = 1280;
        this.headerCanvas.height = 148;
        const hdr = this.makeCanvasTexture(this.headerCanvas, 0.96, true);
        this.headerTex = hdr.tex;
        this.headerMat = hdr.mat;

        const headerEnt = new Entity('lineup_header_plaque');
        headerEnt.addComponent('render', {
            type: 'plane',
            material: this.headerMat,
            castShadows: false,
            receiveShadows: false,
        });
        headerEnt.setLocalEulerAngles(90, 0, 0);
        headerEnt.setLocalScale(GRID_TOTAL_W, 1, 0.92);
        headerEnt.setLocalPosition(0, 3.66, 0.94);
        this.uiRoot.addChild(headerEnt);

        // Top quick-action buttons aligned flush with grid left/right edges (-4.27 .. +4.27)
        this.buttons.push(
            this.create3DButton('back', new Vec3(-3.55, 2.94, 0.96), new Vec3(1.44, 0.4, 0.07), 296, 82),
            this.create3DButton('top3', new Vec3(0.92, 2.94, 0.96), new Vec3(1.82, 0.4, 0.07), 360, 82),
            this.create3DButton('top6', new Vec3(2.59, 2.94, 0.96), new Vec3(1.24, 0.4, 0.07), 252, 82),
            this.create3DButton('clear', new Vec3(3.81, 2.94, 0.96), new Vec3(0.92, 0.4, 0.07), 192, 82),
        );

        // Bottom 3D Starting Pistol Launch Button (cleanly inside footer bar, zero top-edge texture bleed)
        const pistolBtn = this.create3DButton('pistol', new Vec3(0, -3.44, 0.98), new Vec3(3.55, 0.68, 0.12), 700, 134);
        this.buttons.push(pistolBtn);

        // 3D Starting Pistol prop mounted on the left of the launch button
        this.pistolModelRoot = new Entity('starting_pistol_3d');
        this.pistolModelRoot.setLocalPosition(-1.35, 0.01, 0.16);
        pistolBtn.root.addChild(this.pistolModelRoot);

        const gunMetal = new StandardMaterial();
        gunMetal.diffuse = new Color().fromString('#475569');
        gunMetal.emissive = new Color().fromString('#1e293b');
        gunMetal.emissiveIntensity = 0.55;
        gunMetal.useMetalness = true;
        gunMetal.metalness = 0.35;
        gunMetal.gloss = 0.65;
        gunMetal.update();

        const gunGold = new StandardMaterial();
        gunGold.diffuse = new Color().fromString('#fbbf24');
        gunGold.emissive = new Color().fromString('#f59e0b');
        gunGold.emissiveIntensity = 0.7;
        gunGold.useMetalness = true;
        gunGold.metalness = 0.8;
        gunGold.update();

        const barrel = new Entity('pistol_barrel');
        barrel.addComponent('render', { type: 'box', material: gunMetal, castShadows: false });
        barrel.setLocalScale(0.36, 0.09, 0.08);
        barrel.setLocalPosition(0.08, 0.06, 0);
        this.pistolModelRoot.addChild(barrel);

        const grip = new Entity('pistol_grip');
        grip.addComponent('render', { type: 'box', material: gunMetal, castShadows: false });
        grip.setLocalScale(0.11, 0.22, 0.075);
        grip.setLocalPosition(-0.08, -0.06, 0);
        grip.setLocalEulerAngles(0, 0, -18);
        this.pistolModelRoot.addChild(grip);

        const muzzleTip = new Entity('pistol_muzzle');
        muzzleTip.addComponent('render', { type: 'cylinder', material: gunGold, castShadows: false });
        muzzleTip.setLocalScale(0.07, 0.08, 0.07);
        muzzleTip.setLocalEulerAngles(0, 0, 90);
        muzzleTip.setLocalPosition(0.28, 0.06, 0);
        this.pistolModelRoot.addChild(muzzleTip);

        // 3D Muzzle Flash + Signal Ring
        this.pistolFlashMat = new StandardMaterial();
        this.pistolFlashMat.diffuse = new Color().fromString('#fef08a');
        this.pistolFlashMat.emissive = new Color().fromString('#fbbf24');
        this.pistolFlashMat.emissiveIntensity = 3.5;
        this.pistolFlashMat.update();

        this.pistolFlashEnt = new Entity('pistol_flash_3d');
        this.pistolFlashEnt.addComponent('render', {
            type: 'sphere',
            material: this.pistolFlashMat,
            castShadows: false,
        });
        this.pistolFlashEnt.setLocalPosition(0.36, 0.06, 0.05);
        this.pistolFlashEnt.enabled = false;
        this.pistolModelRoot.addChild(this.pistolFlashEnt);

        this.pistolRingEnt = new Entity('pistol_ring_3d');
        this.pistolRingEnt.addComponent('render', {
            type: 'cylinder',
            material: this.pistolFlashMat,
            castShadows: false,
        });
        this.pistolRingEnt.setLocalEulerAngles(90, 0, 0);
        this.pistolRingEnt.setLocalPosition(0.36, 0.06, 0.05);
        this.pistolRingEnt.enabled = false;
        this.pistolModelRoot.addChild(this.pistolRingEnt);

        // 3D Signal Banner Plaque (appears when pistol fires)
        const sigCanvas = document.createElement('canvas');
        sigCanvas.width = 960;
        sigCanvas.height = 220;
        const sctx = sigCanvas.getContext('2d')!;
        sctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        roundRectPath(sctx, 10, 10, 940, 200, 26);
        sctx.fill();
        sctx.strokeStyle = '#fbbf24';
        sctx.lineWidth = 6;
        sctx.stroke();
        sctx.textAlign = 'center';
        sctx.textBaseline = 'middle';
        sctx.fillStyle = '#fef08a';
        sctx.font = '900 54px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('🔫 砰！发令枪响', 480, 82);
        sctx.fillStyle = '#f8fafc';
        sctx.font = '700 28px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('发令信号已发出，正在初始化迷宫赛场…', 480, 152);

        const sig = this.makeCanvasTexture(sigCanvas);
        this.signalBannerEnt = new Entity('lineup_signal_banner_3d');
        this.signalBannerEnt.addComponent('render', { type: 'plane', material: sig.mat, castShadows: false });
        this.signalBannerEnt.setLocalEulerAngles(90, 0, 0);
        this.signalBannerEnt.setLocalScale(5.6, 1, 1.3);
        this.signalBannerEnt.setLocalPosition(0, 0.2, 2.2);
        this.signalBannerEnt.enabled = false;
        this.uiRoot.addChild(this.signalBannerEnt);
    }

    open(): void {
        this.disposeItems();
        this.firing = false;
        this.fireElapsed = 0;
        this.time = 0;
        this.hoveredCardIndex = null;
        this.hoveredButtonId = null;
        this.statusMessage = '';
        this.scrollY = 0;
        this.targetScrollY = 0;
        this.pistolFlashEnt.enabled = false;
        this.pistolRingEnt.enabled = false;
        this.signalBannerEnt.enabled = false;
        this.pistolModelRoot.setLocalEulerAngles(0, 0, 0);

        const bots = this.callbacks.getRegisteredBots();
        const entries = buildSpectateRosterEntries(bots);

        const totalRows = Math.ceil(entries.length / GRID_COLS);
        const topY = CARD_ROW_TOP_Y;
        this.maxScrollY = Math.max(0, (totalRows - 3) * (CARD_H + GAP_Y));

        entries.forEach((entry, index) => {
            const col = index % GRID_COLS;
            const row = Math.floor(index / GRID_COLS);
            const rowCount = Math.min(GRID_COLS, entries.length - row * GRID_COLS);
            const rowStartX = -((rowCount - 1) * (CARD_W + GAP_X)) / 2;
            const x = rowStartX + col * (CARD_W + GAP_X);
            const y = topY - row * (CARD_H + GAP_Y);
            const approved = index < 3;
            const item = this.createCard3D(entry, index, x, y, approved);
            this.items.push(item);
        });

        this.cameraEntity.setPosition(0, 0, CAM_Z);
        this.cameraEntity.lookAt(0, 0, 0);

        this.active = true;
        this.sceneRoot.enabled = true;
        this.syncSelectionUI();
    }

    close(): void {
        if (this.fireTimer !== null) {
            window.clearTimeout(this.fireTimer);
            this.fireTimer = null;
        }
        this.active = false;
        this.firing = false;
        this.hoveredCardIndex = null;
        this.hoveredButtonId = null;
        this.sceneRoot.enabled = false;
        this.app.graphicsDevice.canvas.style.cursor = '';
        this.disposeItems();
    }

    update(dt: number): void {
        if (!this.active) return;
        this.time += dt;

        this.scrollY += (this.targetScrollY - this.scrollY) * (1 - Math.exp(-dt * 12));
        this.gridContainer.setLocalPosition(0, this.scrollY, 0);

        // Sync 3D scrollbar thumb position & visibility
        const hasScroll = this.maxScrollY > 0.01;
        this.scrollTrackEnt.enabled = hasScroll;
        this.scrollThumbEnt.enabled = hasScroll;
        if (hasScroll) {
            const totalRows = Math.max(3, Math.ceil(this.items.length / GRID_COLS));
            const thumbFrac = Math.min(1, 3 / totalRows);
            const thumbH = Math.max(0.65, SCROLL_TRACK_H * thumbFrac);
            const scrollMidY = (VIEWPORT_TOP_Y + VIEWPORT_BOTTOM_Y) * 0.5;
            const travel = SCROLL_TRACK_H - thumbH;
            const t = Math.max(0, Math.min(1, this.scrollY / this.maxScrollY));
            const thumbY = scrollMidY + travel * 0.5 - t * travel;
            this.scrollThumbEnt.setLocalScale(0.075, thumbH, 0.05);
            this.scrollThumbEnt.setLocalPosition(GRID_TOTAL_W * 0.5 + 0.24, thumbY, 0.92);
        }

        const camX = this.pointerNormX * 0.14;
        const camY = -this.pointerNormY * 0.03;
        this.cameraEntity.setPosition(camX, camY, CAM_Z);
        this.cameraEntity.lookAt(camX * 0.2, 0, 0);

        const k = 1 - Math.exp(-dt * 12);

        // Animate cards
        for (const item of this.items) {
            const isHovered = this.hoveredCardIndex === item.index;
            const targetLift = (item.approved ? 0.16 : 0) + (isHovered ? 0.24 : 0);
            const targetTiltX = isHovered ? -this.pointerNormY * 5 : 0;
            const targetTiltY = isHovered ? this.pointerNormX * 7 : 0;

            item.liftZ += (targetLift - item.liftZ) * k;
            item.tiltX += (targetTiltX - item.tiltX) * k;
            item.tiltY += (targetTiltY - item.tiltY) * k;

            let shakeOffset = 0;
            if (item.shakeTime > 0) {
                item.shakeTime = Math.max(0, item.shakeTime - dt);
                shakeOffset = Math.sin(item.shakeTime * 55) * 0.08 * (item.shakeTime / 0.32);
            }

            item.root.setLocalPosition(item.baseX + shakeOffset, item.baseY, item.liftZ);
            item.root.setLocalEulerAngles(item.tiltX, item.tiltY, 0);

            const worldY = item.baseY + this.scrollY;
            item.box.center.set(item.baseX, worldY, item.liftZ);
            item.box.halfExtents.set(CARD_W * 0.5, CARD_H * 0.5, 0.22);

            // Hide cards scrolled fully outside the projected mask window so zero sliver bleeds past dividers
            const visibleInScrollArea =
                worldY - CARD_H * 0.5 < CARD_CLIP_HALF_H + 0.08 && worldY + CARD_H * 0.5 > -CARD_CLIP_HALF_H - 0.08;
            item.root.enabled = visibleInScrollArea;
            if (!visibleInScrollArea) continue;

            const swayYaw = Math.sin(this.time * 1.6 + item.index * 0.9) * 14 + (isHovered ? 12 : 0);
            const swayPitch = item.approved ? -6 + Math.sin(this.time * 3.2 + item.index) * 4 : 4;
            item.headRig.setPortraitHeadPose(swayPitch, swayYaw);

            const targetEmissive = item.approved ? 1.45 : isHovered ? 1.05 : 0.42;
            if (Math.abs(item.frameMat.emissiveIntensity - targetEmissive) > 0.02) {
                item.frameMat.emissive = new Color().fromString(
                    item.approved ? '#34d399' : isHovered ? '#38bdf8' : '#4d6487',
                );
                item.frameMat.emissiveIntensity = targetEmissive;
                item.frameMat.update();
            }
        }

        // Animate 3D buttons
        for (const btn of this.buttons) {
            const isHovered = this.hoveredButtonId === btn.id && !btn.disabled;
            const targetLift = isHovered ? 0.14 : 0;
            btn.liftZ += (targetLift - btn.liftZ) * k;
            btn.root.setLocalPosition(btn.basePos.x, btn.basePos.y, btn.basePos.z + btn.liftZ);
            btn.box.center.set(btn.basePos.x, btn.basePos.y, btn.basePos.z + btn.liftZ);
        }

        // Animate starting pistol firing effect
        if (this.firing) {
            this.fireElapsed += dt;
            const recoilAngle = Math.max(0, 1 - this.fireElapsed / 0.35) * 28;
            this.pistolModelRoot.setLocalEulerAngles(0, 0, recoilAngle);

            const flashScale = 0.25 + this.fireElapsed * 1.4;
            this.pistolFlashEnt.setLocalScale(flashScale, flashScale, flashScale);
            this.pistolFlashEnt.enabled = this.fireElapsed < 0.28;

            const ringScale = 0.2 + this.fireElapsed * 3.6;
            this.pistolRingEnt.setLocalScale(ringScale, 0.03, ringScale);
            this.pistolRingEnt.enabled = this.fireElapsed < 0.45;
        }
    }

    private bindEvents(): void {
        const canvas = this.app.graphicsDevice.canvas;

        window.addEventListener('pointermove', (event) => {
            if (!this.active || this.firing) return;
            const rect = canvas.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;

            if (this.dragging) {
                const dy = event.clientY - this.dragStartY;
                if (Math.abs(dy) > 6) {
                    this.dragMoved = true;
                }
                if (this.dragMoved) {
                    this.targetScrollY = Math.max(0, Math.min(this.maxScrollY, this.dragStartScrollY - dy * 0.008));
                    canvas.style.cursor = 'grabbing';
                    return;
                }
            }

            const x = event.clientX - rect.left;
            const y = event.clientY - rect.top;
            this.pointerNormX = Math.max(-1, Math.min(1, (x / rect.width) * 2 - 1));
            this.pointerNormY = Math.max(-1, Math.min(1, (y / rect.height) * 2 - 1));

            const pick = this.pickAt(x, y);
            const nextBtn = pick?.kind === 'button' ? pick.id : null;
            const nextCard = pick?.kind === 'card' ? pick.index : null;

            if (nextBtn !== this.hoveredButtonId) {
                const prevBtn = this.hoveredButtonId;
                this.hoveredButtonId = nextBtn;
                if (prevBtn) this.redrawButton(prevBtn);
                if (nextBtn) this.redrawButton(nextBtn);
            }

            if (nextCard !== this.hoveredCardIndex) {
                const prevCard = this.hoveredCardIndex;
                this.hoveredCardIndex = nextCard;
                if (prevCard !== null && this.items[prevCard]) {
                    this.redrawCardFace(this.items[prevCard], false);
                }
                if (nextCard !== null && this.items[nextCard]) {
                    this.redrawCardFace(this.items[nextCard], true);
                }
            }

            const hoverable =
                nextCard !== null || (nextBtn !== null && !this.buttons.find((b) => b.id === nextBtn)?.disabled);
            canvas.style.cursor = hoverable ? 'pointer' : '';
        });

        canvas.addEventListener('pointerdown', (event) => {
            if (!this.active || this.firing || event.button !== 0) return;
            this.dragging = true;
            this.dragMoved = false;
            this.dragStartY = event.clientY;
            this.dragStartScrollY = this.targetScrollY;
        });

        window.addEventListener('pointerup', (event) => {
            if (!this.active || !this.dragging || event.button !== 0) return;
            const wasDrag = this.dragMoved;
            this.dragging = false;
            this.dragMoved = false;
            canvas.style.cursor = '';
            if (this.firing || wasDrag) return;

            const rect = canvas.getBoundingClientRect();
            const x = event.clientX - rect.left;
            const y = event.clientY - rect.top;
            const pick = this.pickAt(x, y);
            if (!pick) return;

            if (pick.kind === 'button') {
                this.triggerButton(pick.id);
            } else if (this.items[pick.index]) {
                this.toggleItem(this.items[pick.index]);
            }
        });

        window.addEventListener(
            'wheel',
            (event) => {
                if (!this.active || this.firing) return;
                this.targetScrollY = Math.max(0, Math.min(this.maxScrollY, this.targetScrollY + event.deltaY * 0.0055));
            },
            { passive: true },
        );
    }

    private pickAt(
        canvasX: number,
        canvasY: number,
    ): { kind: 'button'; id: ButtonActionId } | { kind: 'card'; index: number } | null {
        const cam = this.cameraEntity.camera as CameraComponent | undefined;
        if (!cam) return null;

        const start = cam.screenToWorld(canvasX, canvasY, cam.nearClip);
        const end = cam.screenToWorld(canvasX, canvasY, cam.farClip);
        const dir = end.sub(start).normalize();
        this.ray.set(start, dir);

        // Check 3D UI buttons first (in front of cards)
        for (const btn of this.buttons) {
            if (btn.box.intersectsRay(this.ray, this.tmpVec)) {
                return { kind: 'button', id: btn.id };
            }
        }

        // Check 3D cards (only within the middle scroll area between header & footer)
        let best: number | null = null;
        let bestDistSq = Infinity;
        for (const item of this.items) {
            if (!item.root.enabled) continue;
            if (item.box.intersectsRay(this.ray, this.tmpVec)) {
                if (this.tmpVec.y > CARD_CLIP_HALF_H || this.tmpVec.y < -CARD_CLIP_HALF_H) continue;
                const d = start.distanceSq(this.tmpVec);
                if (d < bestDistSq) {
                    bestDistSq = d;
                    best = item.index;
                }
            }
        }
        return best !== null ? { kind: 'card', index: best } : null;
    }

    private triggerButton(id: ButtonActionId): void {
        if (id === 'back') {
            this.close();
            this.callbacks.onBack();
        } else if (id === 'pistol') {
            this.fireStartingPistol();
        } else {
            this.applyQuickPreset(id);
        }
    }

    private createCard3D(
        entry: ApprovedRacerEntry,
        index: number,
        baseX: number,
        baseY: number,
        approved: boolean,
    ): RosterCard3D {
        const root = new Entity(`lineup_card_3d_${index}`);
        root.setLocalPosition(baseX, baseY, 0);
        this.gridContainer.addChild(root);

        const frameMat = new StandardMaterial();
        frameMat.diffuse = new Color().fromString('#2d3f5e');
        frameMat.emissive = new Color().fromString(approved ? '#34d399' : '#4d6487');
        frameMat.emissiveIntensity = approved ? 1.45 : 0.42;
        frameMat.update();

        const frameEnt = new Entity('card_frame');
        frameEnt.addComponent('render', { type: 'box', material: frameMat, castShadows: false, receiveShadows: false });
        frameEnt.setLocalScale(CARD_W + 0.06, CARD_H + 0.06, CARD_D - 0.02);
        frameEnt.setLocalPosition(0, 0, -0.01);
        root.addChild(frameEnt);

        const slabMat = new StandardMaterial();
        slabMat.diffuse = new Color().fromString('#1d2d47');
        slabMat.useMetalness = true;
        slabMat.metalness = 0.2;
        slabMat.gloss = 0.55;
        slabMat.update();

        const slabEnt = new Entity('card_slab');
        slabEnt.addComponent('render', { type: 'box', material: slabMat, castShadows: false, receiveShadows: false });
        slabEnt.setLocalScale(CARD_W, CARD_H, CARD_D);
        root.addChild(slabEnt);

        const canvas = document.createElement('canvas');
        canvas.width = 1024;
        canvas.height = 608;
        drawResumeCardCanvas(canvas, entry, approved, false);

        const { tex: faceTex, mat: faceMat } = this.makeCanvasTexture(canvas, 0.94);

        const faceEnt = new Entity('card_face');
        faceEnt.addComponent('render', { type: 'plane', material: faceMat, castShadows: false, receiveShadows: false });
        faceEnt.setLocalEulerAngles(90, 0, 0);
        faceEnt.setLocalScale(CARD_W - 0.02, 1, CARD_H - 0.02);
        faceEnt.setLocalPosition(0, 0, CARD_D * 0.5 + 0.004);
        root.addChild(faceEnt);

        // Keep 3D portrait head centered inside the alcove without overflowing left/top edges
        const isTallHeadgear = TALL_HEADGEARS.has(entry.params.headgear);
        const headScale = isTallHeadgear ? 0.52 : 0.64;
        const headCenterY = isTallHeadgear ? 0.285 : 0.365;
        const headAnchor = new Entity(`card_head_anchor_${index}`);
        headAnchor.setLocalPosition(-0.954, headCenterY, CARD_D * 0.5 + 0.14);
        headAnchor.setLocalScale(headScale, headScale, headScale);
        root.addChild(headAnchor);

        const headRig = new CartoonCharacterRig(headAnchor, this.graphicsDevice, entry.params, {
            headOnly: true,
        });

        const box = new BoundingBox(new Vec3(baseX, baseY, 0), new Vec3(CARD_W * 0.5, CARD_H * 0.5, 0.22));

        return {
            index,
            entry,
            approved,
            baseX,
            baseY,
            root,
            frameMat,
            faceTex,
            faceMat,
            canvas,
            headAnchor,
            headRig,
            box,
            tiltX: 0,
            tiltY: 0,
            liftZ: approved ? 0.16 : 0,
            shakeTime: 0,
        };
    }

    private redrawCardFace(item: RosterCard3D, hovered: boolean): void {
        drawResumeCardCanvas(item.canvas, item.entry, item.approved, hovered);
        item.faceTex.upload();
    }

    private redrawHeader(count: number): void {
        const W = this.headerCanvas.width;
        const H = this.headerCanvas.height;
        const ctx = this.headerCanvas.getContext('2d')!;
        ctx.clearRect(0, 0, W, H);

        ctx.fillStyle = 'rgba(26, 40, 66, 0.98)';
        roundRectPath(ctx, 4, 4, W - 8, H - 8, 18);
        ctx.fill();
        ctx.strokeStyle = 'rgba(148, 184, 232, 0.55)';
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#7dd3fc';
        ctx.font = '700 18px "Microsoft YaHei", sans-serif';
        ctx.fillText('SPECTATE ROSTER · 3D 参赛履历墙', 28, 18);

        ctx.fillStyle = '#ffffff';
        ctx.font = '800 34px "Microsoft YaHei", sans-serif';
        ctx.fillText('AI 选手履历墙', 28, 44);

        const totalRows = Math.ceil(this.items.length / GRID_COLS);
        const scrollHint = totalRows > 3 ? ` · 共 ${this.items.length} 名 (${totalRows} 行)，滚轮或拖拽翻页` : '';
        const sub =
            this.statusMessage ||
            `点击 3D 卡片批准 1 ~ ${MAX_APPROVED} 名 AI 参战（内置 gemini-explorer-v1 按 3 种性格展开）${scrollHint}`;
        ctx.fillStyle = this.statusMessage ? '#fde047' : '#cbd5e1';
        ctx.font = '600 18px "Microsoft YaHei", sans-serif';
        ctx.fillText(sub, 28, 98);

        // Count pill
        const ready = count >= MIN_APPROVED && count <= MAX_APPROVED;
        const pillText = `已批准 ${count} / ${MAX_APPROVED}`;
        roundRectPath(ctx, W - 235, 34, 205, 52, 26);
        ctx.fillStyle = ready ? 'rgba(16, 185, 129, 0.22)' : 'rgba(245, 158, 11, 0.2)';
        ctx.fill();
        ctx.strokeStyle = ready ? '#34d399' : '#f59e0b';
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = ready ? '#6ee7b7' : '#fcd34d';
        ctx.font = '800 24px "Microsoft YaHei", sans-serif';
        ctx.fillText(pillText, W - 132, 61);

        this.headerTex.upload();
    }

    private redrawButton(id: ButtonActionId): void {
        const btn = this.buttons.find((b) => b.id === id);
        if (!btn) return;
        const W = btn.canvas.width;
        const H = btn.canvas.height;
        const ctx = btn.canvas.getContext('2d')!;
        const hovered = this.hoveredButtonId === id && !btn.disabled;
        const approvedCount = this.items.filter((it) => it.approved).length;

        ctx.clearRect(0, 0, W, H);

        if (id === 'pistol') {
            const grad = ctx.createLinearGradient(0, 0, W, H);
            if (btn.disabled) {
                grad.addColorStop(0, '#334155');
                grad.addColorStop(1, '#1e293b');
            } else if (hovered) {
                grad.addColorStop(0, '#fbbf24');
                grad.addColorStop(1, '#f97316');
            } else {
                grad.addColorStop(0, '#f59e0b');
                grad.addColorStop(1, '#ea580c');
            }
            ctx.fillStyle = grad;
            roundRectPath(ctx, 4, 4, W - 8, H - 8, 24);
            ctx.fill();
            ctx.strokeStyle = btn.disabled ? '#475569' : '#fde68a';
            ctx.lineWidth = 4;
            ctx.stroke();

            btn.slabMat.diffuse = new Color().fromString(
                btn.disabled ? '#1e293b' : hovered ? '#9a3412' : '#7c2d12',
            );
            btn.slabMat.update();

            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = btn.disabled ? '#94a3b8' : '#fffbeb';
            ctx.font = '900 35px "Microsoft YaHei", sans-serif';
            const label = approvedCount > 0 ? `扣动发令枪 · 开赛 (${approvedCount}人)` : '请至少批准 1 名选手';
            ctx.fillText(label, W * 0.56, H * 0.5 + 2);
        } else {
            const labels: Record<Exclude<ButtonActionId, 'pistol'>, string> = {
                back: '← 返回大门',
                top3: '仅氢基米3性格',
                top6: '选前6名',
                clear: '清空',
            };
            ctx.fillStyle = hovered ? '#35507a' : '#243654';
            roundRectPath(ctx, 3, 3, W - 6, H - 6, 16);
            ctx.fill();
            ctx.strokeStyle = hovered ? '#7dd3fc' : 'rgba(186, 208, 238, 0.55)';
            ctx.lineWidth = 3;
            ctx.stroke();

            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#ffffff';
            ctx.font = '700 26px "Microsoft YaHei", sans-serif';
            ctx.fillText(labels[id], W / 2, H / 2 + 1);
        }

        btn.tex.upload();
    }

    private toggleItem(item: RosterCard3D): void {
        const currentCount = this.items.filter((it) => it.approved).length;
        if (!item.approved && currentCount >= MAX_APPROVED) {
            item.shakeTime = 0.32;
            this.statusMessage = `最多只能批准 ${MAX_APPROVED} 名 AI 参战！`;
            this.redrawHeader(currentCount);
            return;
        }
        this.statusMessage = '';
        item.approved = !item.approved;
        this.redrawCardFace(item, this.hoveredCardIndex === item.index);
        this.syncSelectionUI();
    }

    private applyQuickPreset(action: ButtonActionId): void {
        this.statusMessage = '';
        if (action === 'clear') {
            for (const item of this.items) {
                if (item.approved) {
                    item.approved = false;
                    this.redrawCardFace(item, this.hoveredCardIndex === item.index);
                }
            }
        } else if (action === 'top3') {
            let count = 0;
            for (const item of this.items) {
                const isExplorer = item.entry.bot.id === 'gemini-explorer-v1';
                const pick = isExplorer && count < 3;
                if (pick) count++;
                if (item.approved !== pick) {
                    item.approved = pick;
                    this.redrawCardFace(item, this.hoveredCardIndex === item.index);
                }
            }
        } else if (action === 'top6') {
            this.items.forEach((item, idx) => {
                const pick = idx < MAX_APPROVED;
                if (item.approved !== pick) {
                    item.approved = pick;
                    this.redrawCardFace(item, this.hoveredCardIndex === item.index);
                }
            });
        }
        this.syncSelectionUI();
    }

    private syncSelectionUI(): void {
        const count = this.items.filter((it) => it.approved).length;
        const pistol = this.buttons.find((b) => b.id === 'pistol');
        if (pistol) {
            pistol.disabled = count < MIN_APPROVED || count > MAX_APPROVED;
        }
        this.redrawHeader(count);
        for (const btn of this.buttons) {
            this.redrawButton(btn.id);
        }
    }

    private fireStartingPistol(): void {
        if (this.firing) return;
        const approved = this.items.filter((it) => it.approved).map((it) => it.entry);
        if (approved.length < MIN_APPROVED || approved.length > MAX_APPROVED) return;

        this.firing = true;
        this.fireElapsed = 0;
        this.signalBannerEnt.enabled = true;
        playStartingPistolSound();

        this.fireTimer = window.setTimeout(() => {
            this.fireTimer = null;
            this.close();
            this.callbacks.onLaunch(approved);
        }, 680);
    }

    private disposeItems(): void {
        for (const item of this.items) {
            item.headRig.destroy();
            item.faceTex.destroy();
            item.faceMat.destroy();
            item.frameMat.destroy();
            item.root.destroy();
        }
        this.items = [];
    }
}
