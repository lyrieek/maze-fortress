import { MaterialElement, whenReady } from '@playcanvas/web-components';
import type { EntityElement } from '@playcanvas/web-components';
import {
    BLEND_ADDITIVE,
    BLEND_NONE,
    BLEND_NORMAL,
    CULLFACE_NONE,
    Color,
    Entity,
    FOG_LINEAR,
    Layer,
    Mesh,
    MeshInstance,
    PRIMITIVE_TRIANGLES,
    Script,
    StandardMaterial,
    type Texture,
    Vec2,
    Vec3,
    Vec4,
} from 'playcanvas';

import {
    AIBenchmarkModal,
    ExplorerAI,
    MazeAIRunner,
    exposeMazeAIRegistry,
    getActiveMazeAI,
    listMazeAIs,
    onActiveMazeAIChange,
    type MazeAIController,
} from './ai';
import { computeGoalDistanceMap } from './ai/dice';
import { DiceOverlay } from './dice-overlay';
import {
    CartoonCharacterRig,
    DIRECTION_YAW,
    buildFlagProp,
    characterParamsFromHex,
    describeCharacter,
    generateRacerName,
    getBodyTypeTraits,
    normalizeCharacterHex,
    randomCharacterHex,
    type CharacterParams,
} from './character';
import { createHexRng, normalizeHex, randomHex } from './hex';
import { Hud, formatTime } from './hud';
import type { Direction, MazeData, MazeOptimizationStep, MazeWallSegment } from './maze';
import { DIRECTION_DELTAS, canMove, generateMaze } from './maze';
import { describeMazeStyle, mazeStyleFromHex, type MazeStyleParams } from './maze-style';
import { MazeProps, type PropCollider } from './maze-props';
import { DEFAULT_LAB_CONFIG, MazeLabPanel, type LabViewAngle, type MazeLabConfig } from './maze-lab';
import { PaintTrail } from './paint-trail';
import { SettingsModal, type GameSettings } from './settings-modal';
import { SpectateLineup, hashKeyToHex, type ApprovedRacerEntry } from './spectate-lineup';
import { StartScene } from './start-scene';
import {
    createFloorTexture,
    createGraffitiWallTexture,
    createMoonTexture,
    createOuterWallTexture,
    createSunTexture,
    createWallTexture,
    type TextureSet,
} from './textures';
import './style.css';

const CELL = 2;
const WALL_HEIGHT = 1.25;
const WALL_THICKNESS = 0.32;
const OUTER_WALL_HEIGHT = WALL_HEIGHT * 1.1;
const OUTER_WALL_THICKNESS = WALL_THICKNESS * 2;
const OUTER_WALL_OFFSET = (OUTER_WALL_THICKNESS - WALL_THICKNESS) / 2;
const MOVE_SPEED = 3.2; // cells per second
const FP_MOVE_SPEED = 2.4; // gentler walking speed in first-person
const FP_TURN_SPEED = 115; // degrees per second in first-person
const PLAYER_Y = 0;
const PLAYER_FOCUS_Y = 0.65;
const PLAYER_RADIUS = 0.34;
const RACER_RADIUS = 0.24;
const RACER_LANE_OFFSETS = [-0.36, 0, 0.36, -0.22, 0.22, -0.1] as const;
const RACER_SPEED_FACTORS = [1.0, 0.985, 1.015, 0.992, 1.008, 0.996] as const;
const JUMP_VELOCITY = 7.4;
const GRAVITY = 19.5;
const DASH_DURATION = 0.2;
const DASH_COOLDOWN = 1.2;
const DASH_MULTIPLIER = 2.3;

// ---------------------------------------------------------------------------
// Engine scripts (attached through the entity, see AGENTS.md conventions)
// ---------------------------------------------------------------------------

interface Cell {
    x: number;
    y: number;
}

interface WallBox {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    isOuter: boolean;
}

function resolveCircleAabb(px: number, pz: number, radius: number, box: WallBox): [number, number] {
    const cx = Math.max(box.minX, Math.min(px, box.maxX));
    const cz = Math.max(box.minZ, Math.min(pz, box.maxZ));
    const dx = px - cx;
    const dz = pz - cz;
    const distSq = dx * dx + dz * dz;
    if (distSq >= radius * radius) return [px, pz];

    if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        return [px + (dx / dist) * push, pz + (dz / dist) * push];
    }

    const left = px - box.minX;
    const right = box.maxX - px;
    const top = pz - box.minZ;
    const bottom = box.maxZ - pz;
    const minPen = Math.min(left, right, top, bottom);
    if (minPen === left) return [box.minX - radius, pz];
    if (minPen === right) return [box.maxX + radius, pz];
    if (minPen === top) return [px, box.minZ - radius];
    return [px, box.maxZ + radius];
}

/** 圆-圆水平碰撞推离：防止小人与中立装饰道具穿模，同时允许沿边缘平滑滑过。 */
function resolveCircleCircle(
    px: number,
    pz: number,
    radius: number,
    cx: number,
    cz: number,
    otherRadius: number,
): [number, number] {
    const minDist = radius + otherRadius;
    const dx = px - cx;
    const dz = pz - cz;
    const distSq = dx * dx + dz * dz;
    if (distSq >= minDist * minDist) return [px, pz];
    if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = minDist - dist;
        return [px + (dx / dist) * push, pz + (dz / dist) * push];
    }
    return [px + minDist, pz];
}

const FLASHLIGHT_WALL_MARGIN = 0.08;

/** Returns the earliest normalized entry parameter t in [0, 1] for segment A->B against an AABB, or null. */
function segmentAabbEntryT(
    ax: number,
    az: number,
    dx: number,
    dz: number,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
): number | null {
    let tMin = 0;
    let tMax = 1;

    if (Math.abs(dx) < 1e-8) {
        if (ax < minX || ax > maxX) return null;
    } else {
        const inv = 1 / dx;
        let t1 = (minX - ax) * inv;
        let t2 = (maxX - ax) * inv;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) return null;
    }

    if (Math.abs(dz) < 1e-8) {
        if (az < minZ || az > maxZ) return null;
    } else {
        const inv = 1 / dz;
        let t1 = (minZ - az) * inv;
        let t2 = (maxZ - az) * inv;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tMin = Math.max(tMin, t1);
        tMax = Math.min(tMax, t2);
        if (tMin > tMax) return null;
    }

    return tMin;
}

/** Clamps segment (ax,az)->(bx,bz) so it stays at least FLASHLIGHT_WALL_MARGIN outside every blocking wall. */
function clampSegmentToWalls(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    y: number,
    walls: readonly WallBox[],
): [number, number] | null {
    if (y > WALL_HEIGHT + 0.05) return null;
    const dx = bx - ax;
    const dz = bz - az;
    let bestT = 1;

    for (const box of walls) {
        const t = segmentAabbEntryT(
            ax,
            az,
            dx,
            dz,
            box.minX - FLASHLIGHT_WALL_MARGIN,
            box.maxX + FLASHLIGHT_WALL_MARGIN,
            box.minZ - FLASHLIGHT_WALL_MARGIN,
            box.maxZ + FLASHLIGHT_WALL_MARGIN,
        );
        if (t !== null && t < bestT) bestT = t;
    }

    if (bestT >= 1) return null;
    return [ax + dx * bestT, az + dz * bestT];
}

/** Smooth continuous 8-direction movement with wall sliding, jump-over-wall, and dash. */
class PlayerMover extends Script {
    static scriptName = 'playerMover';

    cell: Cell = { x: 0, y: 0 };
    mazeSize = 13;
    walls: WallBox[] = [];
    propColliders: PropCollider[] = [];
    goalPos = new Vec3(0, 0, 0);
    onStep: ((cell: Cell) => void) | null = null;
    onMoveTick: ((x: number, z: number, moving: boolean, onGround: boolean, dashing: boolean) => void) | null = null;
    onReachGoal: (() => void) | null = null;
    onMoveStart: (() => void) | null = null;
    character: CartoonCharacterRig | null = null;
    facingYaw = DIRECTION_YAW.south;
    firstPerson = false;
    won = false;
    lost = false;
    lookingCompass = false;
    rollingDice = false;
    collisionRadius = PLAYER_RADIUS;
    dashCooldownMultiplier = 1;

    /** 1 at a standstill, up to 1.85 after moving continuously for ~2 seconds. */
    get speedMultiplier() {
        return 1 + Math.min(this.moveTime * 0.45, 0.85);
    }

    private activeDirs = new Set<Direction>();
    private moveTime = 0;
    private posY = PLAYER_Y;
    private velY = 0;
    private velX = 0;
    private velZ = 0;
    private turnVel = 0;
    private dashTime = 0;
    private dashCooldown = 0;
    private autoSteer: { x: number; z: number; speedScale: number; dashing: boolean } | null = null;

    setDirection(dir: Direction, pressed: boolean) {
        if (pressed) {
            this.activeDirs.add(dir);
        } else {
            this.activeDirs.delete(dir);
        }
    }

    setAutoSteer(x: number, z: number, speedScale = 1, dashing = false) {
        if (x === 0 && z === 0) {
            this.autoSteer = null;
        } else {
            this.autoSteer = { x, z, speedScale, dashing };
        }
    }

    clearInputs() {
        this.activeDirs.clear();
        this.autoSteer = null;
    }

    jump(): boolean {
        if (this.won || this.posY > PLAYER_Y + 0.02) return false;
        this.velY = JUMP_VELOCITY;
        this.onMoveStart?.();
        return true;
    }

    dash(): boolean {
        if (this.won || this.dashCooldown > 0 || this.dashTime > 0) return false;
        this.dashTime = DASH_DURATION;
        this.dashCooldown = DASH_COOLDOWN * this.dashCooldownMultiplier;
        this.onMoveStart?.();
        return true;
    }

    reset(cell: Cell, position: Vec3, mazeSize: number, goalPos: Vec3) {
        this.activeDirs.clear();
        this.autoSteer = null;
        this.moveTime = 0;
        this.posY = PLAYER_Y;
        this.velY = 0;
        this.velX = 0;
        this.velZ = 0;
        this.turnVel = 0;
        this.dashTime = 0;
        this.dashCooldown = 0;
        this.won = false;
        this.lost = false;
        this.lookingCompass = false;
        this.rollingDice = false;
        this.mazeSize = mazeSize;
        this.goalPos.copy(goalPos);
        this.facingYaw = DIRECTION_YAW.south;
        this.character?.snapYaw(this.facingYaw);
        this.cell = { ...cell };
        this.entity.setPosition(position.x, PLAYER_Y, position.z);
    }

    private worldToCell(px: number, pz: number): Cell {
        const half = (this.mazeSize - 1) / 2;
        const cx = Math.max(0, Math.min(this.mazeSize - 1, Math.round(px / CELL + half)));
        const cy = Math.max(0, Math.min(this.mazeSize - 1, Math.round(pz / CELL + half)));
        return { x: cx, y: cy };
    }

    update(rawDt: number) {
        const dt = Math.min(rawDt, 0.05);
        if (this.dashCooldown > 0) this.dashCooldown = Math.max(0, this.dashCooldown - dt);
        if (this.dashTime > 0) this.dashTime = Math.max(0, this.dashTime - dt);

        let targetVelX = 0;
        let targetVelZ = 0;
        let hasInput = false;

        if (!this.won && !this.lost && this.autoSteer) {
            this.turnVel = 0;
            const len = Math.hypot(this.autoSteer.x, this.autoSteer.z);
            if (len > 1e-4) {
                hasInput = true;
                const ix = this.autoSteer.x / len;
                const iz = this.autoSteer.z / len;
                this.facingYaw = (Math.atan2(ix, iz) * 180) / Math.PI;
                this.moveTime += dt;
                this.onMoveStart?.();
                const speed = MOVE_SPEED * this.speedMultiplier * CELL * this.autoSteer.speedScale;
                targetVelX = ix * speed;
                targetVelZ = iz * speed;
            }
        } else if (!this.won && !this.lost && this.firstPerson) {
            const forward = (this.activeDirs.has('north') ? 1 : 0) - (this.activeDirs.has('south') ? 1 : 0);
            const turnInput = (this.activeDirs.has('west') ? 1 : 0) - (this.activeDirs.has('east') ? 1 : 0);
            const targetTurnVel = turnInput * FP_TURN_SPEED;
            this.turnVel += (targetTurnVel - this.turnVel) * (1 - Math.exp(-10 * dt));
            if (Math.abs(this.turnVel) > 0.1) {
                this.facingYaw += this.turnVel * dt;
                this.onMoveStart?.();
            }

            if (forward !== 0) {
                hasInput = true;
                this.moveTime += dt;
                this.onMoveStart?.();
                const rad = (this.facingYaw * Math.PI) / 180;
                const dirScale = forward > 0 ? 1 : -0.7;
                const speed = FP_MOVE_SPEED * this.speedMultiplier * CELL * dirScale;
                targetVelX = Math.sin(rad) * speed;
                targetVelZ = Math.cos(rad) * speed;
            } else {
                this.moveTime = Math.max(0, this.moveTime - dt * 4);
            }
        } else {
            this.turnVel = 0;
            let ix = 0;
            let iz = 0;
            if (!this.won && !this.lost) {
                for (const dir of this.activeDirs) {
                    const delta = DIRECTION_DELTAS[dir];
                    ix += delta.dx;
                    iz += delta.dy;
                }
            }

            const inputLen = Math.hypot(ix, iz);
            hasInput = inputLen > 0;
            if (hasInput) {
                ix /= inputLen;
                iz /= inputLen;
                this.facingYaw = (Math.atan2(ix, iz) * 180) / Math.PI;
                this.moveTime += dt;
                this.onMoveStart?.();
                const speed = MOVE_SPEED * this.speedMultiplier * CELL;
                targetVelX = ix * speed;
                targetVelZ = iz * speed;
            } else {
                this.moveTime = Math.max(0, this.moveTime - dt * 4);
            }
        }

        // Dash moves along current input direction, or facing direction if standing still.
        const isDashing = !this.won && (this.dashTime > 0 || Boolean(this.autoSteer?.dashing));
        if (!this.won && this.dashTime > 0) {
            const rad = (this.facingYaw * Math.PI) / 180;
            const dashSpeed =
                (this.firstPerson ? FP_MOVE_SPEED : MOVE_SPEED) * this.speedMultiplier * DASH_MULTIPLIER * CELL;
            if (!hasInput) {
                targetVelX = Math.sin(rad) * dashSpeed;
                targetVelZ = Math.cos(rad) * dashSpeed;
            } else {
                targetVelX *= DASH_MULTIPLIER;
                targetVelZ *= DASH_MULTIPLIER;
            }
        }

        const velSmooth = 1 - Math.exp(-(this.firstPerson ? 10 : 14) * dt);
        this.velX += (targetVelX - this.velX) * velSmooth;
        this.velZ += (targetVelZ - this.velZ) * velSmooth;

        const moving = !this.won && !this.lost && (hasInput || isDashing || Math.hypot(this.velX, this.velZ) > 0.35);

        // Vertical jump physics.
        if (this.posY > PLAYER_Y || this.velY > 0) {
            this.velY -= GRAVITY * dt;
            this.posY += this.velY * dt;
            if (this.posY <= PLAYER_Y) {
                this.posY = PLAYER_Y;
                this.velY = 0;
            }
        }

        const p = this.entity.getPosition();
        const moveX = this.velX * dt;
        const moveZ = this.velZ * dt;
        const moveDist = Math.hypot(moveX, moveZ);
        // Substep horizontal movement so fast dashes can never tunnel past a wall's centerline.
        const maxStep = Math.max(0.05, Math.min(this.collisionRadius, WALL_THICKNESS) * 0.5);
        const steps = Math.max(1, Math.ceil(moveDist / maxStep));
        const stepX = moveX / steps;
        const stepZ = moveZ / steps;
        let px = p.x;
        let pz = p.z;

        // Resolve circle-vs-AABB collisions (2 passes for corners).
        // Near jump peak, the player clears interior walls; outer walls always block.
        const clearsInterior = this.posY >= WALL_HEIGHT - 0.18;
        for (let step = 0; step < steps; step++) {
            px += stepX;
            pz += stepZ;
            for (let pass = 0; pass < 2; pass++) {
                for (const col of this.propColliders) {
                    if (this.posY >= col.height - 0.1) continue;
                    [px, pz] = resolveCircleCircle(px, pz, this.collisionRadius, col.x, col.z, col.radius);
                }
                for (const box of this.walls) {
                    if (clearsInterior && !box.isOuter) continue;
                    [px, pz] = resolveCircleAabb(px, pz, this.collisionRadius, box);
                }
            }
        }

        this.entity.setPosition(px, this.posY, pz);

        if (!this.won && !this.lost) {
            this.onMoveTick?.(px, pz, moving, this.posY <= PLAYER_Y + 0.05, isDashing);
            const nextCell = this.worldToCell(px, pz);
            if (nextCell.x !== this.cell.x || nextCell.y !== this.cell.y) {
                this.cell = nextCell;
                this.onStep?.(this.cell);
            }
            if (this.posY < 0.45 && Math.hypot(px - this.goalPos.x, pz - this.goalPos.z) < 0.78) {
                this.onReachGoal?.();
            }
        }

        if (this.won) this.facingYaw = 20;
        if (this.firstPerson) {
            this.character?.snapYaw(this.facingYaw);
        } else {
            this.character?.faceYaw(this.facingYaw, dt, 8.5);
        }
        this.character?.animate(dt, {
            moving,
            speedMultiplier: isDashing ? this.speedMultiplier * 1.4 : this.speedMultiplier,
            won: this.won,
            lost: this.lost,
            lookingCompass: this.lookingCompass,
            rollingDice: this.rollingDice,
            airborne: this.posY > PLAYER_Y + 0.05,
        });
        this.character?.clampFlashlightToWalls((ax, az, bx, bz, y) =>
            clampSegmentToWalls(ax, az, bx, bz, y, this.walls),
        );
    }
}

/** Overview/follow/first-person camera rig with damped motion. */
class CameraRig extends Script {
    static scriptName = 'cameraRig';

    follow = false;
    firstPerson = false;
    player: Entity | null = null;
    mover: PlayerMover | null = null;
    /** Camera pitch: elevation above the horizon in degrees, driven by middle-mouse drag. */
    elevation = 50;
    /** Subtle vertical pitch in first-person mode (degrees, positive = look up). */
    firstPersonPitch = 0;

    private overviewSpan = 26.64;
    private look = new Vec3(0, 0, 0);

    setOverview(cells: number) {
        this.overviewSpan = cells * CELL + WALL_THICKNESS * 2;
    }

    private computeOverviewFraming(): { dist: number; lookZ: number } {
        const rad = (this.elevation * Math.PI) / 180;
        const sinE = Math.sin(rad);
        const cosE = Math.cos(rad);
        const tanHalfFov = Math.tan((50 * Math.PI) / 360);
        const fillV = 0.85;
        const tanFov = tanHalfFov * fillV;
        const half = this.overviewSpan * 0.5;
        const aspect = window.innerWidth / Math.max(1, window.innerHeight);

        // Shift lookZ toward the near (+Z) edge as elevation lowers so perspective
        // keeps top and bottom edges balanced and prevents the lower half from clipping.
        const lookZ = Math.min(half * 0.45, (half * cosE * tanFov) / Math.max(0.05, sinE));

        const nearSpan = half - lookZ;
        const farSpan = half + lookZ;
        const distBottom = nearSpan * (sinE / tanFov + cosE);
        const distTop = (farSpan * sinE + WALL_HEIGHT * cosE) / tanFov - farSpan * cosE + WALL_HEIGHT * sinE;
        const distH = half / (tanHalfFov * aspect * 0.9) + nearSpan * cosE;

        return {
            dist: Math.max(distBottom, distTop, distH),
            lookZ,
        };
    }

    adjustElevation(deltaDeg: number) {
        this.elevation = Math.min(82, Math.max(6, this.elevation + deltaDeg));
    }

    adjustFirstPersonLook(deltaX: number, deltaY: number) {
        if (this.mover) {
            this.mover.facingYaw -= deltaX * 0.22;
        }
        this.firstPersonPitch = Math.min(14, Math.max(-14, this.firstPersonPitch - deltaY * 0.1));
    }

    snap() {
        this.entity.setPosition(this.desiredPosition());
        this.look.copy(this.desiredLook());
        this.entity.lookAt(this.look);
    }

    update(dt: number) {
        const dampRate = this.firstPerson ? 18 : this.follow ? 5 : 3.5;
        const k = 1 - Math.exp(-dt * dampRate);
        const current = this.entity.getPosition();
        current.lerp(current, this.desiredPosition(), k);
        this.entity.setPosition(current);
        this.look.lerp(this.look, this.desiredLook(), k);
        this.entity.lookAt(this.look);
    }

    private desiredPosition(): Vec3 {
        if (this.firstPerson && this.player) {
            const p = this.player.getPosition();
            return new Vec3(p.x, p.y + 1.05, p.z);
        }
        const rad = (this.elevation * Math.PI) / 180;
        if (this.follow && this.player) {
            const p = this.player.getPosition();
            const dist = 13.5;
            return new Vec3(p.x, p.y + PLAYER_FOCUS_Y + Math.sin(rad) * dist, p.z + Math.cos(rad) * dist);
        }
        const { dist, lookZ } = this.computeOverviewFraming();
        return new Vec3(0, Math.sin(rad) * dist, lookZ + Math.cos(rad) * dist);
    }

    private desiredLook(): Vec3 {
        if (this.firstPerson && this.player) {
            const p = this.player.getPosition();
            const yawRad = ((this.mover?.facingYaw ?? 0) * Math.PI) / 180;
            const pitchRad = (this.firstPersonPitch * Math.PI) / 180;
            const dist = 6;
            const horiz = Math.cos(pitchRad) * dist;
            return new Vec3(
                p.x + Math.sin(yawRad) * horiz,
                p.y + 1.05 + Math.sin(pitchRad) * dist,
                p.z + Math.cos(yawRad) * horiz,
            );
        }
        if (this.follow && this.player) {
            const p = this.player.getPosition();
            return new Vec3(p.x, p.y + PLAYER_FOCUS_Y, p.z + 1);
        }
        return new Vec3(0, 0, this.computeOverviewFraming().lookZ);
    }
}

/** Rotates the goal beacon, pulses the goal disc, and animates the planted red flag. */
class GoalPulse extends Script {
    static scriptName = 'goalPulse';

    plantedFlag: Entity | null = null;
    flagCloth: Entity | null = null;

    private beam: Entity | null = null;
    private disc: Entity | null = null;
    private time = 0;
    private plantPopTime = -1;

    init() {
        this.beam = this.entity.findByName('beam') as Entity | null;
        this.disc = this.entity.findByName('disc') as Entity | null;
    }

    triggerPlantPop() {
        this.plantPopTime = 0;
    }

    resetFlag() {
        this.plantPopTime = -1;
        if (this.plantedFlag) {
            this.plantedFlag.enabled = false;
            this.plantedFlag.setLocalScale(1, 1, 1);
        }
    }

    update(dt: number) {
        this.time += dt;
        this.beam?.rotateLocal(0, 120 * dt, 0);
        if (this.disc) {
            const s = 1 + Math.sin(this.time * 3) * 0.09;
            this.disc.setLocalScale(s, 0.1, s);
        }
        if (this.plantedFlag?.enabled) {
            if (this.plantPopTime >= 0) {
                this.plantPopTime += dt;
                const u = Math.min(1, this.plantPopTime / 0.22);
                const bounce = 1 + Math.sin(u * Math.PI) * 0.22;
                this.plantedFlag.setLocalScale(1 / Math.sqrt(bounce), bounce, 1 / Math.sqrt(bounce));
                if (u >= 1) {
                    this.plantPopTime = -1;
                    this.plantedFlag.setLocalScale(1, 1, 1);
                }
            }
            this.flagCloth?.setLocalEulerAngles(0, Math.sin(this.time * 7) * 12, 0);
        }
    }
}

// ---------------------------------------------------------------------------
// Scene wiring
// ---------------------------------------------------------------------------

const worldX = (cx: number, width: number) => (cx - (width - 1) / 2) * CELL;
const worldZ = (cy: number, height: number) => (cy - (height - 1) / 2) * CELL;

async function materialById(id: string) {
    // <pc-material> elements create their StandardMaterial once the app is ready.
    for (let attempt = 0; attempt < 120; attempt++) {
        const material = MaterialElement.get(id);
        if (material) return material;
        await new Promise((resolve) => setTimeout(resolve, 16));
    }
    throw new Error(`pc-material #${id} never became ready`);
}

const appElement = await whenReady('pc-app');
const maybeApp = appElement.app;
if (!maybeApp) throw new Error('pc-app has no engine app');
const app = maybeApp;
const graphicsDevice = app.graphicsDevice;

const entityOf = async (selector: string) => {
    const element = await whenReady<EntityElement>(selector);
    if (!element.entity) throw new Error(`${selector} has no entity`);
    return element.entity;
};

const mazeEntity = await entityOf('pc-entity[name="maze"]');
const floorEntity = await entityOf('pc-entity[name="floor"]');
const groundEntity = await entityOf('pc-entity[name="ground"]');
const startPadEntity = await entityOf('pc-entity[name="startpad"]');
const goalEntity = await entityOf('pc-entity[name="goal"]');
const playerEntity = await entityOf('pc-entity[name="player"]');
const cameraEntity = await entityOf('pc-entity[name="camera"]');
const sunEntity = await entityOf('pc-entity[name="sun"]');
const skyFillEntity = await entityOf('pc-entity[name="sky-fill"]');
const bounceFillEntity = await entityOf('pc-entity[name="bounce-fill"]');

const paintTrailsRoot = new Entity('paint-trails');
app.root.addChild(paintTrailsRoot);
const paintTrail = new PaintTrail(graphicsDevice);
paintTrailsRoot.addChild(paintTrail.root);

const wallMaterial = await materialById('wall');
const outerWallMaterial = new StandardMaterial();
const floorMaterial = await materialById('floor');
const groundMaterial = await materialById('ground');
const goalMaterial = await materialById('goal');
const goalBeamMaterial = await materialById('goal-beam');

// Scripts are imported through the bundler, so attach them via the entity (not <pc-script-instance>).
playerEntity.addComponent('script');
const mover = playerEntity.script!.create(PlayerMover)!;

cameraEntity.addComponent('script');
const cameraRig = cameraEntity.script!.create(CameraRig)!;
cameraRig.player = playerEntity;
cameraRig.mover = mover;

goalEntity.addComponent('script');
const goalPulse = goalEntity.script!.create(GoalPulse)!;

const goalFlag = buildFlagProp('goal_flag');
goalFlag.entity.setLocalPosition(0.32, 0.08, 0.28);
goalFlag.entity.setLocalEulerAngles(0, -18, 0);
goalFlag.entity.enabled = false;
goalEntity.addChild(goalFlag.entity);
goalPulse.plantedFlag = goalFlag.entity;
goalPulse.flagCloth = goalFlag.cloth;

// Visible Sun / Moon attached along +Y of sunEntity (the exact direction light shines from).
const celestialRoot = new Entity('celestial_body');
celestialRoot.setLocalPosition(0, 145, 0);
sunEntity.addChild(celestialRoot);

const sunTexture = createSunTexture(graphicsDevice);
const sunCoreMat = new StandardMaterial();
sunCoreMat.diffuse = new Color(0, 0, 0);
sunCoreMat.emissiveMap = sunTexture;
sunCoreMat.emissive = new Color().fromString('#ffd085');
sunCoreMat.emissiveIntensity = 2.0;
sunCoreMat.useFog = false;
sunCoreMat.update();

const sunInnerGlowMat = new StandardMaterial();
sunInnerGlowMat.diffuse = new Color(0, 0, 0);
sunInnerGlowMat.emissive = new Color().fromString('#ffba52');
sunInnerGlowMat.emissiveIntensity = 1.65;
sunInnerGlowMat.opacity = 0.34;
sunInnerGlowMat.blendType = BLEND_ADDITIVE;
sunInnerGlowMat.depthWrite = false;
sunInnerGlowMat.useFog = false;
sunInnerGlowMat.update();

const sunHaloMat = new StandardMaterial();
sunHaloMat.diffuse = new Color(0, 0, 0);
sunHaloMat.emissive = new Color().fromString('#ff984d');
sunHaloMat.emissiveIntensity = 1.35;
sunHaloMat.opacity = 0.2;
sunHaloMat.blendType = BLEND_ADDITIVE;
sunHaloMat.depthWrite = false;
sunHaloMat.useFog = false;
sunHaloMat.update();

const sunRayMat = new StandardMaterial();
sunRayMat.diffuse = new Color(0, 0, 0);
sunRayMat.emissive = new Color().fromString('#ffe08a');
sunRayMat.emissiveIntensity = 1.5;
sunRayMat.opacity = 0.42;
sunRayMat.blendType = BLEND_ADDITIVE;
sunRayMat.depthWrite = false;
sunRayMat.useFog = false;
sunRayMat.update();

const sunVisual = new Entity('sun_visual');
const sunCore = new Entity('sun_core');
sunCore.addComponent('render', { type: 'sphere', material: sunCoreMat, castShadows: false, receiveShadows: false });
sunCore.setLocalScale(11.5, 11.5, 11.5);
const sunInnerGlow = new Entity('sun_inner_glow');
sunInnerGlow.addComponent('render', {
    type: 'sphere',
    material: sunInnerGlowMat,
    castShadows: false,
    receiveShadows: false,
});
sunInnerGlow.setLocalScale(16.2, 16.2, 16.2);
const sunHalo = new Entity('sun_halo');
sunHalo.addComponent('render', { type: 'sphere', material: sunHaloMat, castShadows: false, receiveShadows: false });
sunHalo.setLocalScale(26, 26, 26);

const sunRaysInner = new Entity('sun_rays_inner');
for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    const isLong = i % 2 === 0;
    const dist = isLong ? 9.2 : 8.1;
    const ray = new Entity(`sun_ray_inner_${i}`);
    ray.addComponent('render', { type: 'cone', material: sunRayMat, castShadows: false, receiveShadows: false });
    ray.setLocalPosition(Math.cos(angle) * dist, 0, Math.sin(angle) * dist);
    ray.setLocalEulerAngles(0, (-angle * 180) / Math.PI, -90);
    ray.setLocalScale(isLong ? 1.85 : 1.25, isLong ? 5.6 : 3.6, isLong ? 1.85 : 1.25);
    sunRaysInner.addChild(ray);
}

const sunRaysOuter = new Entity('sun_rays_outer');
for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const ray = new Entity(`sun_ray_outer_${i}`);
    ray.addComponent('render', { type: 'cone', material: sunRayMat, castShadows: false, receiveShadows: false });
    ray.setLocalPosition(Math.cos(angle) * 10.6, 0, Math.sin(angle) * 10.6);
    ray.setLocalEulerAngles(0, (-angle * 180) / Math.PI, -90);
    ray.setLocalScale(1.15, 4.4, 1.15);
    sunRaysOuter.addChild(ray);
}
sunRaysOuter.setLocalEulerAngles(18, 0, -12);

sunVisual.addChild(sunCore);
sunVisual.addChild(sunInnerGlow);
sunVisual.addChild(sunHalo);
sunVisual.addChild(sunRaysInner);
sunVisual.addChild(sunRaysOuter);
celestialRoot.addChild(sunVisual);

const moonTexture = createMoonTexture(graphicsDevice);
const moonCoreMat = new StandardMaterial();
moonCoreMat.diffuse = new Color(0, 0, 0);
moonCoreMat.emissiveMap = moonTexture;
moonCoreMat.emissive = new Color().fromString('#dce8ff');
moonCoreMat.emissiveIntensity = 1.45;
moonCoreMat.useFog = false;
moonCoreMat.update();

const moonInnerGlowMat = new StandardMaterial();
moonInnerGlowMat.diffuse = new Color(0, 0, 0);
moonInnerGlowMat.emissive = new Color().fromString('#9ec0ff');
moonInnerGlowMat.emissiveIntensity = 1.25;
moonInnerGlowMat.opacity = 0.28;
moonInnerGlowMat.blendType = BLEND_ADDITIVE;
moonInnerGlowMat.depthWrite = false;
moonInnerGlowMat.useFog = false;
moonInnerGlowMat.update();

const moonHaloMat = new StandardMaterial();
moonHaloMat.diffuse = new Color(0, 0, 0);
moonHaloMat.emissive = new Color().fromString('#5b84cf');
moonHaloMat.emissiveIntensity = 1.15;
moonHaloMat.opacity = 0.2;
moonHaloMat.blendType = BLEND_ADDITIVE;
moonHaloMat.depthWrite = false;
moonHaloMat.useFog = false;
moonHaloMat.update();

const moonRingMat = new StandardMaterial();
moonRingMat.diffuse = new Color(0, 0, 0);
moonRingMat.emissive = new Color().fromString('#cfe0ff');
moonRingMat.emissiveIntensity = 1.4;
moonRingMat.opacity = 0.36;
moonRingMat.blendType = BLEND_ADDITIVE;
moonRingMat.depthWrite = false;
moonRingMat.useFog = false;
moonRingMat.update();

const moonVisual = new Entity('moon_visual');
const moonCore = new Entity('moon_core');
moonCore.addComponent('render', { type: 'sphere', material: moonCoreMat, castShadows: false, receiveShadows: false });
moonCore.setLocalScale(10.2, 10.2, 10.2);
const moonInnerGlow = new Entity('moon_inner_glow');
moonInnerGlow.addComponent('render', {
    type: 'sphere',
    material: moonInnerGlowMat,
    castShadows: false,
    receiveShadows: false,
});
moonInnerGlow.setLocalScale(13.2, 13.2, 13.2);
const moonHalo = new Entity('moon_halo');
moonHalo.addComponent('render', { type: 'sphere', material: moonHaloMat, castShadows: false, receiveShadows: false });
moonHalo.setLocalScale(22.5, 22.5, 22.5);

// Delicate tilted starlight rings around the moon (built from PlayCanvas box primitives)
const buildStarRing = (name: string, radius: number, thickness: number, segments: number) => {
    const ring = new Entity(name);
    const segLen = ((2 * Math.PI * radius) / segments) * 1.06;
    for (let i = 0; i < segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        const seg = new Entity(`${name}_seg_${i}`);
        seg.addComponent('render', { type: 'box', material: moonRingMat, castShadows: false, receiveShadows: false });
        seg.setLocalPosition(Math.cos(a) * radius, 0, Math.sin(a) * radius);
        seg.setLocalEulerAngles(0, (-a * 180) / Math.PI, 0);
        seg.setLocalScale(thickness, thickness * 0.7, segLen);
        ring.addChild(seg);
    }
    return ring;
};

const moonOrbitA = new Entity('moon_orbit_a');
moonOrbitA.setLocalEulerAngles(24, 0, 14);
const moonRingA = buildStarRing('moon_ring_a', 8.1, 0.14, 32);
moonOrbitA.addChild(moonRingA);
for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.3;
    const mote = new Entity(`moon_mote_a_${i}`);
    mote.addComponent('render', { type: 'sphere', material: moonCoreMat, castShadows: false, receiveShadows: false });
    const ms = i % 2 === 0 ? 0.72 : 0.48;
    mote.setLocalScale(ms, ms, ms);
    mote.setLocalPosition(Math.cos(a) * 8.1, 0, Math.sin(a) * 8.1);
    moonOrbitA.addChild(mote);
}

const moonOrbitB = new Entity('moon_orbit_b');
moonOrbitB.setLocalEulerAngles(-32, 22, -18);
const moonRingB = buildStarRing('moon_ring_b', 9.8, 0.1, 36);
moonOrbitB.addChild(moonRingB);
for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const mote = new Entity(`moon_mote_b_${i}`);
    mote.addComponent('render', { type: 'sphere', material: moonCoreMat, castShadows: false, receiveShadows: false });
    mote.setLocalScale(0.46, 0.46, 0.46);
    mote.setLocalPosition(Math.cos(a) * 9.8, 0, Math.sin(a) * 9.8);
    moonOrbitB.addChild(mote);
}

moonVisual.addChild(moonCore);
moonVisual.addChild(moonInnerGlow);
moonVisual.addChild(moonHalo);
moonVisual.addChild(moonOrbitA);
moonVisual.addChild(moonOrbitB);
celestialRoot.addChild(moonVisual);

const starsRoot = new Entity('night_stars');
const starPalette = ['#dce8ff', '#ffffff', '#b8d4ff', '#ffeec2'];
const starMats = starPalette.map((hex) => {
    const mat = new StandardMaterial();
    mat.diffuse = new Color(0, 0, 0);
    mat.emissive = new Color().fromString(hex);
    mat.emissiveIntensity = 1.65;
    mat.useFog = false;
    mat.update();
    return mat;
});
const starRng = createHexRng('57A2', 0x9911);
const twinkleStars: Array<{ entity: Entity; baseScale: number; phase: number; speed: number }> = [];
for (let i = 0; i < 64; i++) {
    const star = new Entity(`star_${i}`);
    const s = 0.26 + starRng() * 0.48;
    const mat = starMats[Math.floor(starRng() * starMats.length)];
    star.addComponent('render', {
        type: starRng() > 0.35 ? 'sphere' : 'box',
        material: mat,
        castShadows: false,
        receiveShadows: false,
    });
    star.setLocalPosition((starRng() - 0.5) * 280, 12 + starRng() * 94, -132 - starRng() * 52);
    star.setLocalScale(s, s, s);
    starsRoot.addChild(star);
    twinkleStars.push({ entity: star, baseScale: s, phase: starRng() * Math.PI * 2, speed: 1.5 + starRng() * 2.5 });
}
app.root.addChild(starsRoot);

// 天空程序化云朵层（低多边形圆润云团，随时间段自动切换色调并缓慢飘动）
const cloudsRoot = new Entity('sky_clouds');
const cloudMainMat = new StandardMaterial();
cloudMainMat.diffuse = new Color(0, 0, 0);
cloudMainMat.emissive = new Color().fromString('#f4f7fc');
cloudMainMat.emissiveIntensity = 1.05;
cloudMainMat.opacity = 0.88;
cloudMainMat.blendType = BLEND_NORMAL;
cloudMainMat.depthWrite = false;
cloudMainMat.useFog = false;
cloudMainMat.update();

const cloudShadeMat = new StandardMaterial();
cloudShadeMat.diffuse = new Color(0, 0, 0);
cloudShadeMat.emissive = new Color().fromString('#cfd9ea');
cloudShadeMat.emissiveIntensity = 0.9;
cloudShadeMat.opacity = 0.82;
cloudShadeMat.blendType = BLEND_NORMAL;
cloudShadeMat.depthWrite = false;
cloudShadeMat.useFog = false;
cloudShadeMat.update();

interface SkyCloud {
    entity: Entity;
    x: number;
    y: number;
    z: number;
    speed: number;
    baseY: number;
    bobPhase: number;
}

const CLOUD_MIN_X = -155;
const CLOUD_MAX_X = 155;
const cloudRng = createHexRng('C10D', 0x4b7e);
const skyClouds: SkyCloud[] = [];

for (let i = 0; i < 16; i++) {
    const cloud = new Entity(`cloud_${i}`);
    const puffs = 4 + Math.floor(cloudRng() * 4);
    const scale = 1.15 + cloudRng() * 1.45;
    for (let p = 0; p < puffs; p++) {
        const isBase = p === 0 || cloudRng() < 0.35;
        const puff = new Entity(`cloud_${i}_puff_${p}`);
        puff.addComponent('render', {
            type: 'sphere',
            material: isBase ? cloudShadeMat : cloudMainMat,
            castShadows: false,
            receiveShadows: false,
        });
        const spreadX = (p - (puffs - 1) * 0.5) * (3.6 + cloudRng() * 1.1);
        const offsetY = isBase ? -0.55 - cloudRng() * 0.35 : 0.4 + cloudRng() * 1.85;
        const offsetZ = (cloudRng() - 0.5) * 3.0;
        const rx = (4.8 + cloudRng() * 2.8) * scale * (isBase ? 1.18 : 0.92);
        const ry = (2.1 + cloudRng() * 1.3) * scale * (isBase ? 0.8 : 1.0);
        const rz = (3.5 + cloudRng() * 1.9) * scale;
        puff.setLocalPosition(spreadX * scale, offsetY * scale, offsetZ * scale);
        puff.setLocalScale(rx, ry, rz);
        cloud.addChild(puff);
    }

    const cx = CLOUD_MIN_X + cloudRng() * (CLOUD_MAX_X - CLOUD_MIN_X);
    const cy = 28 + cloudRng() * 34;
    const cz = -58 - cloudRng() * 105;
    cloud.setLocalPosition(cx, cy, cz);
    cloudsRoot.addChild(cloud);
    skyClouds.push({
        entity: cloud,
        x: cx,
        y: cy,
        z: cz,
        speed: 1.05 + cloudRng() * 1.65,
        baseY: cy,
        bobPhase: cloudRng() * Math.PI * 2,
    });
}
app.root.addChild(cloudsRoot);

function updateCloudAppearance(timeOfDay: 'morning' | 'noon' | 'night') {
    if (timeOfDay === 'morning') {
        cloudMainMat.emissive = new Color().fromString('#ffe8d1');
        cloudMainMat.emissiveIntensity = 1.0;
        cloudMainMat.opacity = 0.82;
        cloudShadeMat.emissive = new Color().fromString('#d6b8b0');
        cloudShadeMat.emissiveIntensity = 0.88;
        cloudShadeMat.opacity = 0.74;
    } else if (timeOfDay === 'noon') {
        cloudMainMat.emissive = new Color().fromString('#f8fbff');
        cloudMainMat.emissiveIntensity = 1.08;
        cloudMainMat.opacity = 0.9;
        cloudShadeMat.emissive = new Color().fromString('#cddbf0');
        cloudShadeMat.emissiveIntensity = 0.92;
        cloudShadeMat.opacity = 0.8;
    } else {
        cloudMainMat.emissive = new Color().fromString('#3d4e70');
        cloudMainMat.emissiveIntensity = 0.72;
        cloudMainMat.opacity = 0.56;
        cloudShadeMat.emissive = new Color().fromString('#24314c');
        cloudShadeMat.emissiveIntensity = 0.6;
        cloudShadeMat.opacity = 0.5;
    }
    cloudMainMat.update();
    cloudShadeMat.update();
}

let wallTexture: TextureSet | null = null;
let outerWallTexture: TextureSet | null = null;
let floorTexture: TextureSet | null = null;

function destroyTextureSet(set: TextureSet | null) {
    set?.diffuse.destroy();
    set?.normal.destroy();
}

// 迷宫中立装饰道具（垃圾桶 / 邮筒 / 扫把 / 花盆 / 路灯），不参与碰撞
const mazeProps = new MazeProps();
app.root.addChild(mazeProps.root);

// 终点柔和辉光：低强度、平方反比衰减的绿色 omni 光，照亮周围墙面与地面
const goalGlow = new Entity('goal_glow_light');
goalGlow.addComponent('light', {
    type: 'omni',
    color: new Color().fromString('#5cf2c0'),
    intensity: 1.4,
    range: 4.6,
    falloffMode: 1,
    castShadows: false,
});
goalGlow.setLocalPosition(0, 1.1, 0);
goalEntity.addChild(goalGlow);

function setGoalWonVisual(isWon: boolean) {
    if (isWon) {
        goalMaterial.diffuse = new Color().fromString('#ffd166');
        goalMaterial.emissive = new Color().fromString('#ff9f1c');
        goalMaterial.emissiveIntensity = 1.8;
        goalBeamMaterial.diffuse = new Color().fromString('#ffd166');
        goalBeamMaterial.emissive = new Color().fromString('#ffbe0b');
        goalBeamMaterial.emissiveIntensity = 2.2;
    } else {
        goalMaterial.diffuse = new Color().fromString('#2ee6a8');
        goalMaterial.emissive = new Color().fromString('#12b981');
        goalMaterial.emissiveIntensity = 1.4;
        goalBeamMaterial.diffuse = new Color().fromString('#2ee6a8');
        goalBeamMaterial.emissive = new Color().fromString('#2ee6a8');
        goalBeamMaterial.emissiveIntensity = 2.0;
    }
    goalMaterial.update();
    goalBeamMaterial.update();
}

function invertColorFromHex(hex: string): Color {
    const c = new Color().fromString(hex);
    return new Color(1 - c.r, 1 - c.g, 1 - c.b);
}

const hoverIndicatorRoot = new Entity('hover_indicator_root');
app.root.addChild(hoverIndicatorRoot);

const hoverArrowMat = new StandardMaterial();
hoverArrowMat.useLighting = false;
hoverArrowMat.diffuse = Color.BLACK;
hoverArrowMat.emissive = new Color(1, 0.88, 0.25);
hoverArrowMat.emissiveIntensity = 1.9;
hoverArrowMat.useFog = false;
hoverArrowMat.update();

const hoverEdgeMat = new StandardMaterial();
hoverEdgeMat.useLighting = false;
hoverEdgeMat.diffuse = Color.BLACK;
hoverEdgeMat.emissive = new Color(0.1, 0.1, 0.1);
hoverEdgeMat.emissiveIntensity = 1.75;
hoverEdgeMat.useFog = false;
hoverEdgeMat.cull = CULLFACE_NONE;
hoverEdgeMat.update();

const hoverPathCoreMat = new StandardMaterial();
hoverPathCoreMat.useLighting = false;
hoverPathCoreMat.diffuse = Color.BLACK;
hoverPathCoreMat.emissive = new Color(1, 1, 1);
hoverPathCoreMat.emissiveIntensity = 1.6;
hoverPathCoreMat.useFog = false;
hoverPathCoreMat.cull = CULLFACE_NONE;
hoverPathCoreMat.update();

const hoverArrowRoot = new Entity('hover_arrow');
hoverArrowRoot.enabled = false;
const arrowShaftOutline = new Entity('arrow_shaft_outline');
arrowShaftOutline.addComponent('render', {
    type: 'box',
    material: hoverEdgeMat,
    castShadows: false,
    receiveShadows: false,
});
arrowShaftOutline.setLocalScale(0.24, 0.56, 0.24);
arrowShaftOutline.setLocalPosition(0, 0.5, 0);
const arrowShaft = new Entity('arrow_shaft');
arrowShaft.addComponent('render', { type: 'box', material: hoverArrowMat, castShadows: false, receiveShadows: false });
arrowShaft.setLocalScale(0.16, 0.5, 0.16);
arrowShaft.setLocalPosition(0, 0.5, 0);
const arrowTipOutline = new Entity('arrow_tip_outline');
arrowTipOutline.addComponent('render', {
    type: 'cone',
    material: hoverEdgeMat,
    castShadows: false,
    receiveShadows: false,
});
arrowTipOutline.setLocalEulerAngles(180, 0, 0);
arrowTipOutline.setLocalScale(0.56, 0.44, 0.56);
arrowTipOutline.setLocalPosition(0, 0.16, 0);
const arrowTip = new Entity('arrow_tip');
arrowTip.addComponent('render', { type: 'cone', material: hoverArrowMat, castShadows: false, receiveShadows: false });
arrowTip.setLocalEulerAngles(180, 0, 0);
arrowTip.setLocalScale(0.46, 0.36, 0.46);
arrowTip.setLocalPosition(0, 0.16, 0);
hoverArrowRoot.addChild(arrowShaftOutline);
hoverArrowRoot.addChild(arrowShaft);
hoverArrowRoot.addChild(arrowTipOutline);
hoverArrowRoot.addChild(arrowTip);
hoverIndicatorRoot.addChild(hoverArrowRoot);

const hoverPathRoot = new Entity('hover_shortest_path');
hoverPathRoot.enabled = false;
hoverIndicatorRoot.addChild(hoverPathRoot);

const HOVER_PATH_DIRS: readonly Direction[] = ['north', 'east', 'south', 'west'];
const hoverOutlineMesh = new Mesh(graphicsDevice);
const hoverCoreMesh = new Mesh(graphicsDevice);
const hoverOutlineMeshInstance = new MeshInstance(hoverOutlineMesh, hoverEdgeMat);
const hoverCoreMeshInstance = new MeshInstance(hoverCoreMesh, hoverPathCoreMat);
let hoverPathRenderAttached = false;
let lastHoverMatKey = '';

function updateHoverIndicatorMaterials(shirtColorHex: string) {
    const matKey = `${styleParams.floorColor}|${shirtColorHex}`;
    if (matKey === lastHoverMatKey) return;
    lastHoverMatKey = matKey;

    const invBg = invertColorFromHex(styleParams.floorColor);
    hoverEdgeMat.emissive = invBg;
    hoverEdgeMat.update();

    const shirt = new Color().fromString(shirtColorHex);
    hoverArrowMat.emissive = new Color(
        Math.min(1, shirt.r * 0.72 + 0.28),
        Math.min(1, shirt.g * 0.72 + 0.28),
        Math.min(1, shirt.b * 0.72 + 0.28),
    );
    hoverArrowMat.update();

    hoverPathCoreMat.emissive = new Color(
        Math.min(1, shirt.r * 0.6 + 0.4),
        Math.min(1, shirt.g * 0.6 + 0.4),
        Math.min(1, shirt.b * 0.6 + 0.4),
    );
    hoverPathCoreMat.update();
}

function appendHorizontalQuad(
    positions: number[],
    normals: number[],
    indices: number[],
    cx: number,
    y: number,
    cz: number,
    fx: number,
    fz: number,
    rx: number,
    rz: number,
    halfWidth: number,
    halfLen: number,
) {
    const base = positions.length / 3;
    const wx = rx * halfWidth;
    const wz = rz * halfWidth;
    const lx = fx * halfLen;
    const lz = fz * halfLen;

    positions.push(
        cx - wx - lx,
        y,
        cz - wz - lz,
        cx + wx - lx,
        y,
        cz + wz - lz,
        cx + wx + lx,
        y,
        cz + wz + lz,
        cx - wx + lx,
        y,
        cz - wz + lz,
    );
    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
}

function rebuildHoverShortestPath(startX: number, startY: number, shirtColorHex: string) {
    updateHoverIndicatorMaterials(shirtColorHex);

    const goalX = size - 1;
    const goalY = size - 1;
    let cx = startX;
    let cy = startY;
    let dashCount = 0;
    const maxSteps = size * size;

    const outlinePos: number[] = [];
    const outlineNorm: number[] = [];
    const outlineIdx: number[] = [];
    const corePos: number[] = [];
    const coreNorm: number[] = [];
    const coreIdx: number[] = [];

    for (let s = 0; s < maxSteps; s++) {
        if (cx === goalX && cy === goalY) break;
        const curDist = goalDistMap[cy * size + cx] ?? Infinity;
        let nextX = -1;
        let nextY = -1;
        let bestDist = curDist;
        for (const dir of HOVER_PATH_DIRS) {
            if (!canMove(maze, cx, cy, dir)) continue;
            const d = DIRECTION_DELTAS[dir];
            const nx = cx + d.dx;
            const ny = cy + d.dy;
            const nd = goalDistMap[ny * size + nx] ?? Infinity;
            if (nd < bestDist) {
                bestDist = nd;
                nextX = nx;
                nextY = ny;
            }
        }
        if (nextX < 0) break;

        const ax = worldX(cx, size);
        const az = worldZ(cy, size);
        const bx = worldX(nextX, size);
        const bz = worldZ(nextY, size);
        const midX = (ax + bx) * 0.5;
        const midZ = (az + bz) * 0.5;
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz) || 1;
        const fx = dx / len;
        const fz = dz / len;
        const rx = -fz;
        const rz = fx;

        // Two crisp dashes per cell step batched into single outline/core dynamic meshes
        for (const t of [-0.22, 0.22]) {
            const qx = midX + dx * t;
            const qz = midZ + dz * t;
            appendHorizontalQuad(outlinePos, outlineNorm, outlineIdx, qx, 0.03, qz, fx, fz, rx, rz, 0.16, 0.31);
            appendHorizontalQuad(corePos, coreNorm, coreIdx, qx, 0.036, qz, fx, fz, rx, rz, 0.09, 0.24);
            dashCount++;
        }

        cx = nextX;
        cy = nextY;
    }

    if (dashCount === 0) {
        hoverPathRoot.enabled = false;
        return;
    }

    hoverOutlineMesh.setPositions(new Float32Array(outlinePos));
    hoverOutlineMesh.setNormals(new Float32Array(outlineNorm));
    hoverOutlineMesh.setIndices(new Uint16Array(outlineIdx));
    hoverOutlineMesh.update(PRIMITIVE_TRIANGLES);

    hoverCoreMesh.setPositions(new Float32Array(corePos));
    hoverCoreMesh.setNormals(new Float32Array(coreNorm));
    hoverCoreMesh.setIndices(new Uint16Array(coreIdx));
    hoverCoreMesh.update(PRIMITIVE_TRIANGLES);

    if (!hoverPathRenderAttached) {
        hoverPathRoot.addComponent('render', {
            meshInstances: [hoverOutlineMeshInstance, hoverCoreMeshInstance],
            castShadows: false,
            receiveShadows: false,
        });
        hoverPathRenderAttached = true;
    }
    hoverPathRoot.enabled = true;
}

function clearHoverIndicators() {
    hoverArrowRoot.enabled = false;
    hoverPathRoot.enabled = false;
    lastHoverPathKey = '';
}

type AppMode = 'menu' | 'lineup' | 'play' | 'spectate' | 'lab';

let appMode: AppMode = 'menu';
let labConfig: MazeLabConfig = { ...DEFAULT_LAB_CONFIG };
let labYaw = 32;
let labPitch = 42;
let labDistance = 28;
let labDragging = false;
let labTime = 0;
let celestialTime = 0;
const labWallMat = new StandardMaterial();
const labCapMat = new StandardMaterial();

const LAB_GRAFFITI_PHRASES = [
    '此路不通',
    '快回去',
    '向左走',
    '向右走',
    '墙后是终点',
    '无终点',
    '别信这句',
    '终点在背后',
    '你又转回来了',
    '这里什么都没有',
    '出口在上面?',
    '其实这里是起点',
] as const;

let labGraffitiStyleHex = '';
let labGraffitiMats: StandardMaterial[] = [];
let labGraffitiTextures: Texture[] = [];

function ensureLabGraffitiMaterials(opacity: number, isTransparent: boolean): StandardMaterial[] {
    if (labGraffitiStyleHex !== styleParams.hex || labGraffitiMats.length === 0) {
        for (const tex of labGraffitiTextures) tex.destroy();
        for (const mat of labGraffitiMats) mat.destroy();
        labGraffitiTextures = [];
        labGraffitiMats = [];
        labGraffitiStyleHex = styleParams.hex;

        for (let i = 0; i < LAB_GRAFFITI_PHRASES.length; i++) {
            const seed = ((parseInt(styleParams.hex, 16) + i * 977) & 0xffff).toString(16).padStart(4, '0');
            const tex = createGraffitiWallTexture(graphicsDevice, styleParams, LAB_GRAFFITI_PHRASES[i], seed);
            const mat = new StandardMaterial();
            mat.diffuse = Color.WHITE;
            mat.diffuseMap = tex;
            mat.glossInvert = true;
            mat.gloss = styleParams.wallRoughness;
            mat.opacity = opacity;
            mat.blendType = isTransparent ? BLEND_NORMAL : BLEND_NONE;
            mat.depthWrite = true;
            mat.update();
            labGraffitiTextures.push(tex);
            labGraffitiMats.push(mat);
        }
    } else {
        for (const mat of labGraffitiMats) {
            mat.gloss = styleParams.wallRoughness;
            mat.opacity = opacity;
            mat.blendType = isTransparent ? BLEND_NORMAL : BLEND_NONE;
            mat.depthWrite = true;
            mat.update();
        }
    }
    return labGraffitiMats;
}
let size = 13;
let layoutHex = randomHex();
let maze = generateMaze(size, size, createHexRng(layoutHex));
function randomDaytimeStyleHex(): string {
    for (let i = 0; i < 32; i++) {
        const hex = randomHex();
        if (mazeStyleFromHex(hex).timeOfDay !== 'night') return hex;
    }
    return '0000';
}

const enteredModes = new Set<AppMode>();

function ensureNonNightOnFirstEntry(mode: 'play' | 'spectate' | 'lab') {
    if (enteredModes.has(mode)) return;
    enteredModes.add(mode);
    if (styleParams.timeOfDay === 'night') {
        applyMazeStyleHex(randomDaytimeStyleHex());
    }
}

let styleParams: MazeStyleParams = mazeStyleFromHex(randomDaytimeStyleHex());
let steps = 0;
let elapsed = 0;
let started = false;
let won = false;
let lastShownTenth = -1;
let characterRig: CartoonCharacterRig | null = null;
let characterParams: CharacterParams = characterParamsFromHex(randomCharacterHex());

let spectateCleared = 0;
let spectateWinTimer = 0;
let activeSpectateCount = 3;
let spectatePaused = false;

const gameSettings: GameSettings = {
    shadows: true,
    showFps: true,
    spectateSpeed: 1.5,
    spectateAutoStyle: true,
    defaultSize: 13,
    elevation: 50,
    bodyType: 'auto',
};

// 右上角 FPS 计数器（默认开启，可在设置中关闭）
const fpsCounter = document.createElement('div');
fpsCounter.id = 'fps-counter';
fpsCounter.className = 'fps-counter is-good';
fpsCounter.textContent = '-- FPS';
fpsCounter.hidden = !gameSettings.showFps;
document.body.appendChild(fpsCounter);
let fpsFrames = 0;
let fpsElapsed = 0;

const wallBoxes: WallBox[] = [];

function addWallBox(
    parent: Entity,
    material: StandardMaterial,
    x: number,
    z: number,
    length: number,
    alongZ: boolean,
    isOuter: boolean,
) {
    const height = isOuter ? OUTER_WALL_HEIGHT : WALL_HEIGHT;
    const thickness = isOuter ? OUTER_WALL_THICKNESS : WALL_THICKNESS;
    const wall = new Entity(isOuter ? 'outer-wall' : 'wall');
    wall.addComponent('render', { type: 'box', material });
    const sx = alongZ ? thickness : length;
    const sz = alongZ ? length : thickness;
    wall.setLocalPosition(x, height / 2, z);
    wall.setLocalScale(sx, height, sz);
    if (wall.render) {
        wall.render.castShadows = true;
        wall.render.receiveShadows = true;
    }
    parent.addChild(wall);
    wallBoxes.push({
        minX: x - sx / 2,
        maxX: x + sx / 2,
        minZ: z - sz / 2,
        maxZ: z + sz / 2,
        isOuter,
    });
}

function buildWalls(targetMaze: MazeData = maze, excludedKeys?: Set<string>) {
    // Destroying a child mutates `children`, so drain it rather than iterating over it.
    while (mazeEntity.children.length > 0) {
        mazeEntity.children[0].destroy();
    }
    wallBoxes.length = 0;

    const hasH = (x: number, y: number) =>
        x >= 0 &&
        x < targetMaze.width &&
        y >= 0 &&
        y <= targetMaze.height &&
        targetMaze.horizontal.has(`${x},${y}`) &&
        !excludedKeys?.has(`h:${x},${y}`);
    const hasV = (x: number, y: number) =>
        x >= 0 &&
        x <= targetMaze.width &&
        y >= 0 &&
        y < targetMaze.height &&
        targetMaze.vertical.has(`${x},${y}`) &&
        !excludedKeys?.has(`v:${x},${y}`);

    const getRowZBand = (y: number): [number, number] => {
        const isOuter = y === 0 || y === targetMaze.height;
        const zShift = y === 0 ? -OUTER_WALL_OFFSET : y === targetMaze.height ? OUTER_WALL_OFFSET : 0;
        const thickness = isOuter ? OUTER_WALL_THICKNESS : WALL_THICKNESS;
        const centerZ = worldZ(y, targetMaze.height) - CELL / 2 + zShift;
        return [centerZ - thickness / 2, centerZ + thickness / 2];
    };

    const outerLeftInnerX = worldX(0, targetMaze.width) - CELL / 2 + WALL_THICKNESS / 2;
    const outerRightInnerX = worldX(targetMaze.width - 1, targetMaze.width) + CELL / 2 - WALL_THICKNESS / 2;

    // Merge contiguous segments into single long boxes without overlapping at junctions
    // to prevent coplanar z-fighting. Outer walls always stay solid; horizontal walls own
    // intersections with vertical walls of the same tier.
    for (let y = 0; y <= targetMaze.height; y++) {
        const isOuter = y === 0 || y === targetMaze.height;
        const zShift = y === 0 ? -OUTER_WALL_OFFSET : y === targetMaze.height ? OUTER_WALL_OFFSET : 0;
        const segThickness = isOuter ? OUTER_WALL_THICKNESS : WALL_THICKNESS;
        const segMat = isOuter ? outerWallMaterial : wallMaterial;
        let x = 0;
        while (x < targetMaze.width) {
            if (!hasH(x, y)) {
                x++;
                continue;
            }
            let end = x;
            while (end + 1 < targetMaze.width && hasH(end + 1, y)) {
                end++;
            }

            let minX = worldX(x, targetMaze.width) - CELL / 2 - segThickness / 2;
            let maxX = worldX(end, targetMaze.width) + CELL / 2 + segThickness / 2;
            if (isOuter) {
                const adjY = y === 0 ? 0 : targetMaze.height - 1;
                if (x === 0 && hasV(0, adjY)) minX -= OUTER_WALL_OFFSET;
                if (end + 1 === targetMaze.width && hasV(targetMaze.width, adjY)) maxX += OUTER_WALL_OFFSET;
            } else {
                if (x === 0 && (hasV(0, y - 1) || hasV(0, y))) minX = outerLeftInnerX;
                if (end + 1 === targetMaze.width && (hasV(targetMaze.width, y - 1) || hasV(targetMaze.width, y))) {
                    maxX = outerRightInnerX;
                }
            }

            if (maxX > minX) {
                addWallBox(
                    mazeEntity,
                    segMat,
                    (minX + maxX) / 2,
                    worldZ(y, targetMaze.height) - CELL / 2 + zShift,
                    maxX - minX,
                    false,
                    isOuter,
                );
            }
            x = end + 1;
        }
    }

    for (let x = 0; x <= targetMaze.width; x++) {
        const isOuter = x === 0 || x === targetMaze.width;
        const xShift = x === 0 ? -OUTER_WALL_OFFSET : x === targetMaze.width ? OUTER_WALL_OFFSET : 0;
        const segThickness = isOuter ? OUTER_WALL_THICKNESS : WALL_THICKNESS;
        const segMat = isOuter ? outerWallMaterial : wallMaterial;
        const blocksVerticalAt = (y: number) =>
            isOuter
                ? (y === 0 || y === targetMaze.height) && (hasH(x - 1, y) || hasH(x, y))
                : hasH(x - 1, y) || hasH(x, y);

        let y = 0;
        while (y < targetMaze.height) {
            if (!hasV(x, y)) {
                y++;
                continue;
            }
            let end = y;
            while (end + 1 < targetMaze.height && hasV(x, end + 1) && !blocksVerticalAt(end + 1)) {
                end++;
            }

            const minZ = blocksVerticalAt(y)
                ? getRowZBand(y)[1]
                : worldZ(y, targetMaze.height) - CELL / 2 - segThickness / 2;
            const maxZ = blocksVerticalAt(end + 1)
                ? getRowZBand(end + 1)[0]
                : worldZ(end, targetMaze.height) + CELL / 2 + segThickness / 2;

            if (maxZ > minZ) {
                addWallBox(
                    mazeEntity,
                    segMat,
                    worldX(x, targetMaze.width) - CELL / 2 + xShift,
                    (minZ + maxZ) / 2,
                    maxZ - minZ,
                    true,
                    isOuter,
                );
            }
            y = end + 1;
        }
    }
    for (const racer of spectateRacers) {
        racer.mover.walls = wallBoxes;
    }
}

/**
 * Renders the alternative showcase maze in Maze Lab mode with live corner rounding,
 * sculpted corner cylinders/caps, segmented wall gaps, and optional glass opacity.
 */
function buildLabWalls(targetMaze: MazeData, config: MazeLabConfig) {
    while (mazeEntity.children.length > 0) {
        mazeEntity.children[0].destroy();
    }
    wallBoxes.length = 0;

    const wallH = config.wallHeight;
    const baseThick = config.wallThickness;
    const isTransparent = config.wallOpacity < 0.99;

    // Sync lab materials from current style theme + opacity setting.
    // Use Color.WHITE for diffuse so diffuseMap (already tinted with wallColor) is never double-multiplied,
    // keeping plain walls and graffiti walls 100% identical in base tone and opacity.
    labWallMat.diffuse = Color.WHITE;
    labWallMat.diffuseMap = wallTexture?.diffuse ?? null;
    labWallMat.normalMap = wallTexture?.normal ?? null;
    labWallMat.bumpiness = 0.6;
    labWallMat.glossInvert = true;
    labWallMat.gloss = styleParams.wallRoughness;
    labWallMat.opacity = config.wallOpacity;
    labWallMat.blendType = isTransparent ? BLEND_NORMAL : BLEND_NONE;
    labWallMat.depthWrite = true;
    labWallMat.update();

    const capColor = new Color().fromString(styleParams.wallColor);
    labCapMat.diffuse = new Color(
        Math.min(1, capColor.r * 1.18 + 0.05),
        Math.min(1, capColor.g * 1.18 + 0.05),
        Math.min(1, capColor.b * 1.18 + 0.05),
    );
    labCapMat.gloss = 0.55;
    labCapMat.opacity = config.wallOpacity;
    labCapMat.blendType = isTransparent ? BLEND_NORMAL : BLEND_NONE;
    labCapMat.depthWrite = true;
    labCapMat.update();

    const hasH = (x: number, y: number) =>
        x >= 0 && x < targetMaze.width && y >= 0 && y <= targetMaze.height && targetMaze.horizontal.has(`${x},${y}`);
    const hasV = (x: number, y: number) =>
        x >= 0 && x <= targetMaze.width && y >= 0 && y < targetMaze.height && targetMaze.vertical.has(`${x},${y}`);

    const cornerX = (vx: number) => worldX(vx, targetMaze.width) - CELL / 2;
    const cornerZ = (vy: number) => worldZ(vy, targetMaze.height) - CELL / 2;
    const hasPillars = config.cornerRadius > 0.02 || config.pillarScale > 1.02;
    const graffitiRng = createHexRng(layoutHex, 0x6f2a);
    const graffitiPool =
        config.graffitiDensity > 0 ? ensureLabGraffitiMaterials(config.wallOpacity, isTransparent) : null;

    const getPillarSpec = (vx: number, vy: number): { dia: number; h: number } | null => {
        if (!hasPillars) return null;
        const n = hasV(vx, vy - 1) ? 1 : 0;
        const s = hasV(vx, vy) ? 1 : 0;
        const w = hasH(vx - 1, vy) ? 1 : 0;
        const e = hasH(vx, vy) ? 1 : 0;
        const degree = n + s + w + e;
        if (degree === 0) return null;

        const isOuter = vx === 0 || vx === targetMaze.width || vy === 0 || vy === targetMaze.height;
        const thick = isOuter ? Math.min(0.86, baseThick * 1.35) : baseThick;
        const h = isOuter ? wallH * 1.08 : wallH;

        const isCorner = (n || s) && (w || e);
        const radiusBoost = isCorner
            ? 1 + config.cornerRadius * 0.58
            : degree === 1
              ? 1 + config.cornerRadius * 0.16
              : 1 + config.cornerRadius * 0.28;
        const dia = thick * radiusBoost * config.pillarScale;
        return { dia, h };
    };

    const addSeg = (
        midX: number,
        midZ: number,
        alongZ: boolean,
        thick: number,
        height: number,
        trimStart: number,
        trimEnd: number,
        allowGraffiti: boolean,
    ) => {
        // Trim each segment to stop cleanly at adjacent pillar surfaces so ends never pierce through.
        const gapTrim = config.wallGap > 0 ? CELL * config.wallGap * 0.42 : 0;
        const tStart = Math.max(trimStart, gapTrim);
        const tEnd = Math.max(trimEnd, gapTrim);
        const segLen = CELL - tStart - tEnd;
        if (segLen <= 0.04) return;

        const shift = (tStart - tEnd) / 2;
        const cx = alongZ ? midX : midX + shift;
        const cz = alongZ ? midZ + shift : midZ;
        const sx = alongZ ? thick : segLen;
        const sz = alongZ ? segLen : thick;

        const bodyMat =
            allowGraffiti && graffitiPool && graffitiRng() < config.graffitiDensity
                ? graffitiPool[Math.floor(graffitiRng() * graffitiPool.length)]
                : labWallMat;

        const body = new Entity('lab_wall');
        body.addComponent('render', {
            type: 'box',
            material: bodyMat,
            castShadows: !isTransparent,
            receiveShadows: true,
        });
        body.setLocalPosition(cx, height / 2, cz);
        body.setLocalScale(sx, height, sz);
        mazeEntity.addChild(body);

        if (config.showCaps) {
            const cap = new Entity('lab_wall_cap');
            cap.addComponent('render', {
                type: config.cornerRadius > 0.25 ? 'cylinder' : 'box',
                material: labCapMat,
                castShadows: !isTransparent,
                receiveShadows: true,
            });
            if (config.cornerRadius > 0.25) {
                const capDia = thick * 0.94;
                cap.setLocalPosition(cx, height, cz);
                cap.setLocalEulerAngles(alongZ ? 90 : 0, 0, alongZ ? 0 : 90);
                cap.setLocalScale(capDia, segLen, capDia);
            } else {
                cap.setLocalPosition(cx, height + 0.04, cz);
                cap.setLocalScale(sx, 0.08, sz);
            }
            mazeEntity.addChild(cap);
        }
    };

    const trimFactor = config.wallGap > 0 ? 0.5 : 0.42;

    // Interior & outer segments
    for (let y = 0; y <= targetMaze.height; y++) {
        const isOuter = y === 0 || y === targetMaze.height;
        const thick = isOuter ? Math.min(0.86, baseThick * 1.35) : baseThick;
        const h = isOuter ? wallH * 1.08 : wallH;
        const cz = cornerZ(y);
        for (let x = 0; x < targetMaze.width; x++) {
            if (!hasH(x, y)) continue;
            const cx = worldX(x, targetMaze.width);
            const pL = getPillarSpec(x, y);
            const pR = getPillarSpec(x + 1, y);
            addSeg(cx, cz, false, thick, h, pL ? pL.dia * trimFactor : 0, pR ? pR.dia * trimFactor : 0, !isOuter);
        }
    }

    for (let x = 0; x <= targetMaze.width; x++) {
        const isOuter = x === 0 || x === targetMaze.width;
        const thick = isOuter ? Math.min(0.86, baseThick * 1.35) : baseThick;
        const h = isOuter ? wallH * 1.08 : wallH;
        const cx = cornerX(x);
        for (let y = 0; y < targetMaze.height; y++) {
            if (!hasV(x, y)) continue;
            const cz = worldZ(y, targetMaze.height);
            const pT = getPillarSpec(x, y);
            const pB = getPillarSpec(x, y + 1);
            addSeg(cx, cz, true, thick, h, pT ? pT.dia * trimFactor : 0, pB ? pB.dia * trimFactor : 0, !isOuter);
        }
    }

    // Sculpted rounded corner cylinders & optional dome caps at active grid vertices
    if (hasPillars) {
        for (let vy = 0; vy <= targetMaze.height; vy++) {
            for (let vx = 0; vx <= targetMaze.width; vx++) {
                const spec = getPillarSpec(vx, vy);
                if (!spec) continue;
                const { dia, h } = spec;

                const pillar = new Entity('lab_corner_pillar');
                pillar.addComponent('render', {
                    type: 'cylinder',
                    material: labWallMat,
                    castShadows: !isTransparent,
                    receiveShadows: true,
                });
                pillar.setLocalPosition(cornerX(vx), h / 2, cornerZ(vy));
                pillar.setLocalScale(dia, h, dia);
                mazeEntity.addChild(pillar);

                if (config.showCaps) {
                    const dome = new Entity('lab_corner_cap');
                    dome.addComponent('render', {
                        type: 'sphere',
                        material: labCapMat,
                        castShadows: !isTransparent,
                        receiveShadows: true,
                    });
                    const capDia = Math.max(dia, baseThick * 1.06);
                    dome.setLocalPosition(cornerX(vx), h, cornerZ(vy));
                    dome.setLocalScale(capDia, capDia * (0.62 + config.cornerRadius * 0.38), capDia);
                    mazeEntity.addChild(dome);
                }
            }
        }
    }
}

interface IntroDebrisPiece {
    entity: Entity;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    rx: number;
    ry: number;
    rz: number;
    vrx: number;
    vry: number;
    vrz: number;
    baseScale: number;
    age: number;
    life: number;
}

interface IntroAnimatedWall {
    step: MazeOptimizationStep;
    entity: Entity;
    startTime: number;
    duration: number;
    fromX: number;
    fromZ: number;
    toX: number;
    toZ: number;
    sx: number;
    sz: number;
    fromYaw: number;
    toYaw: number;
    isSwap: boolean;
    startedBurst: boolean;
    impactBurst: boolean;
    completed: boolean;
}

const INTRO_TOTAL_DURATION = 2.5;
const INTRO_HOLD_START = 0.35;
const INTRO_END_SETTLE = 0.25;

let introActive = false;
let introElapsed = 0;
let introRoot: Entity | null = null;
let introWalls: IntroAnimatedWall[] = [];
let introDebris: IntroDebrisPiece[] = [];
let introDisplayedSteps = 0;
let introPendingGoalPos: Vec3 | null = null;

function wallSegmentKey(seg: MazeWallSegment): string {
    return `${seg.isVertical ? 'v' : 'h'}:${seg.x},${seg.y}`;
}

function wallSegmentCenter(seg: MazeWallSegment, width: number, height: number): { x: number; z: number } {
    if (seg.isVertical) {
        return { x: worldX(seg.x, width) - CELL / 2, z: worldZ(seg.y, height) };
    }
    return { x: worldX(seg.x, width), z: worldZ(seg.y, height) - CELL / 2 };
}

function buildPreOptimizationMaze(finalMaze: MazeData, optSteps: readonly MazeOptimizationStep[]): MazeData {
    const horizontal = new Set(finalMaze.horizontal);
    const vertical = new Set(finalMaze.vertical);
    for (let i = optSteps.length - 1; i >= 0; i--) {
        const s = optSteps[i];
        const addSet = s.added.isVertical ? vertical : horizontal;
        addSet.delete(`${s.added.x},${s.added.y}`);
        if (s.removed) {
            const remSet = s.removed.isVertical ? vertical : horizontal;
            remSet.add(`${s.removed.x},${s.removed.y}`);
        }
    }
    return {
        width: finalMaze.width,
        height: finalMaze.height,
        horizontal,
        vertical,
        solutionSteps: optSteps[0]?.beforeSteps ?? finalMaze.solutionSteps,
    };
}

function easeInOutCubic(t: number): number {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeInCubic(t: number): number {
    return t * t * t;
}

function spawnIntroDebris(
    x: number,
    z: number,
    isVertical: boolean,
    count: number,
    upwardSpeed: number,
    spreadSpeed: number,
) {
    if (!introRoot) return;
    for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.7;
        const along = (Math.random() - 0.5) * (CELL * 0.85);
        const across = (Math.random() - 0.5) * WALL_THICKNESS * 1.1;
        const px = x + (isVertical ? across : along);
        const pz = z + (isVertical ? along : across);
        const py = 0.18 + Math.random() * 0.45;
        const speed = spreadSpeed * (0.55 + Math.random() * 0.75);
        const baseScale = 0.12 + Math.random() * 0.14;

        const piece = new Entity('wall-debris');
        piece.addComponent('render', { type: 'box', material: wallMaterial });
        if (piece.render) {
            piece.render.castShadows = false;
            piece.render.receiveShadows = true;
        }
        piece.setLocalScale(baseScale, baseScale * (0.7 + Math.random() * 0.6), baseScale);
        piece.setLocalPosition(px, py, pz);
        introRoot.addChild(piece);

        introDebris.push({
            entity: piece,
            x: px,
            y: py,
            z: pz,
            vx: Math.cos(angle) * speed,
            vy: upwardSpeed * (0.65 + Math.random() * 0.65),
            vz: Math.sin(angle) * speed,
            rx: Math.random() * 360,
            ry: Math.random() * 360,
            rz: Math.random() * 360,
            vrx: (Math.random() - 0.5) * 520,
            vry: (Math.random() - 0.5) * 520,
            vrz: (Math.random() - 0.5) * 520,
            baseScale,
            age: 0,
            life: 0.75 + Math.random() * 0.45,
        });
    }
}

function clearMazeIntroEntities() {
    if (introRoot) {
        introRoot.destroy();
        introRoot = null;
    }
    introWalls = [];
    introDebris = [];
}

function cancelMazeIntro() {
    introActive = false;
    introElapsed = 0;
    introPendingGoalPos = null;
    clearMazeIntroEntities();
}

function spawnCharactersAndStartMatch(goalPos: Vec3) {
    const startX = worldX(0, size);
    const startZ = worldZ(0, size);

    if (appMode === 'spectate') {
        const bots = listMazeAIs();
        const activeBot = getActiveMazeAI();
        const orderedBots = [activeBot, ...bots.filter((b) => b.id !== activeBot.id)];
        const personalities = ['compass', 'gambler', 'sprinter'] as const;
        const overlayMetas: Array<{
            name: string;
            personality: string;
            hex: string;
            bodyType: CharacterParams['bodyType'];
            shirtColor: string;
        }> = [];
        const perRacerMaxDrops = Math.max(80, Math.floor(480 / Math.max(1, activeSpectateCount)));

        for (const racer of spectateRacers) {
            if (racer.index >= activeSpectateCount) {
                racer.entity.enabled = false;
                racer.mover.enabled = false;
                racer.headCamera.enabled = false;
                continue;
            }
            racer.entity.enabled = true;
            racer.mover.enabled = !spectatePaused;
            racer.mover.collisionRadius = RACER_RADIUS;
            racer.mover.walls = wallBoxes;
            racer.character?.resetVictory();
            racer.character?.setFlashlight(
                styleParams.flashlightEnabled,
                styleParams.flashlightColor,
                styleParams.flashlightIntensity,
            );
            const racerStartX = startX + racer.laneOffset;
            racer.paintTrail.setMaxDrops(perRacerMaxDrops);
            racer.paintTrail.setPalette(racer.params.shirtColor, styleParams.wallColor);
            racer.paintTrail.resetPosition(racerStartX, startZ);
            racer.mover.reset({ x: 0, y: 0 }, new Vec3(racerStartX, PLAYER_Y, startZ), size, goalPos);
            const baseBot = racer.assignedBot ?? orderedBots[racer.index % orderedBots.length];
            const bot =
                !racer.assignedBot && baseBot.id === 'gemini-explorer-v1'
                    ? new ExplorerAI(personalities[racer.index % personalities.length])
                    : baseBot;
            racer.mover.dashCooldownMultiplier = getBodyTypeTraits(bot.bodyType).dashCooldownMultiplier;
            const personalityText = bot.personality || '标准探索';
            racer.label = racer.customName || generateRacerName(racer.params, racer.index);
            racer.botName = bot.name;
            racer.thought = '';
            racer.headCamera.enabled = true;
            overlayMetas.push({
                name: racer.label,
                personality: personalityText,
                hex: racer.params.hex,
                bodyType: racer.params.bodyType,
                shirtColor: racer.params.shirtColor,
            });
            racer.runner.start(bot);
        }
        diceOverlay.resetAll(overlayMetas);
        diceOverlay.setVisible(true);
        cameraRig.player = playerEntity;
        cameraRig.mover = mover;
        updateSpectateStatus(`${activeSpectateCount}小人并排出发…`);
    } else {
        diceOverlay.setVisible(false);
        for (const racer of spectateRacers) {
            racer.headCamera.enabled = false;
            if (racer.index > 0) {
                racer.entity.enabled = false;
                racer.mover.enabled = false;
            }
        }
        playerEntity.enabled = true;
        mover.enabled = true;
        mover.collisionRadius = PLAYER_RADIUS;
        characterRig?.resetVictory();
        paintTrail.setMaxDrops(450);
        paintTrail.setPalette(characterParams.shirtColor, styleParams.wallColor);
        paintTrail.resetPosition(startX, startZ);
        mover.reset({ x: 0, y: 0 }, new Vec3(startX, PLAYER_Y, startZ), size, goalPos);
        cameraRig.player = playerEntity;
        cameraRig.mover = mover;
        hud.setStatus('从起点出发，移动到绿色终点。');
    }

    hud.setStats({ timeSeconds: 0, steps: 0, solutionSteps: maze.solutionSteps, cleared: spectateCleared });
}

function startMazeIntro(optSteps: readonly MazeOptimizationStep[], goalPos: Vec3) {
    cancelMazeIntro();

    const excluded = new Set<string>();
    for (const s of optSteps) {
        excluded.add(wallSegmentKey(s.added));
        if (s.removed) excluded.add(wallSegmentKey(s.removed));
    }

    const baseMaze = buildPreOptimizationMaze(maze, optSteps);
    buildWalls(baseMaze, excluded);

    introRoot = new Entity('maze-intro-root');
    app.root.addChild(introRoot);

    const activeSpan = INTRO_TOTAL_DURATION - INTRO_HOLD_START - INTRO_END_SETTLE;
    const stepStride = activeSpan / Math.max(1, optSteps.length);
    const baseSteps = optSteps[0].beforeSteps;
    introDisplayedSteps = baseSteps;
    introPendingGoalPos = goalPos;
    introActive = true;
    introElapsed = 0;

    for (let i = 0; i < optSteps.length; i++) {
        const s = optSteps[i];
        const toPos = wallSegmentCenter(s.added, maze.width, maze.height);
        const fromPos = s.removed ? wallSegmentCenter(s.removed, maze.width, maze.height) : toPos;
        const isSwap = Boolean(s.removed);
        const startTime = INTRO_HOLD_START + i * stepStride;
        const duration = Math.min(0.62, Math.max(0.32, stepStride * 1.45));

        const wall = new Entity('intro-wall');
        wall.addComponent('render', { type: 'box', material: wallMaterial });
        if (wall.render) {
            wall.render.castShadows = true;
            wall.render.receiveShadows = true;
        }

        // Build wall geometry oriented along local X, then rotate yaw to match vertical/horizontal.
        const sx = CELL + WALL_THICKNESS;
        const sz = WALL_THICKNESS;
        const fromYaw = s.removed ? (s.removed.isVertical ? 90 : 0) : s.added.isVertical ? 90 : 0;
        const toYaw = s.added.isVertical ? 90 : 0;

        wall.setLocalScale(sx, WALL_HEIGHT, sz);
        wall.setLocalEulerAngles(0, fromYaw, 0);
        if (isSwap) {
            wall.setLocalPosition(fromPos.x, WALL_HEIGHT / 2, fromPos.z);
            wall.enabled = true;
        } else {
            wall.setLocalPosition(toPos.x, WALL_HEIGHT * 2.8, toPos.z);
            wall.enabled = false;
        }
        introRoot.addChild(wall);

        introWalls.push({
            step: s,
            entity: wall,
            startTime,
            duration,
            fromX: fromPos.x,
            fromZ: fromPos.z,
            toX: toPos.x,
            toZ: toPos.z,
            sx,
            sz,
            fromYaw,
            toYaw,
            isSwap,
            startedBurst: false,
            impactBurst: false,
            completed: false,
        });
    }

    // Hide characters & HUD racer cards until the maze finishes reconstructing.
    diceOverlay.setVisible(false);
    for (const racer of spectateRacers) {
        racer.entity.enabled = false;
        racer.mover.enabled = false;
        racer.headCamera.enabled = false;
    }
    playerEntity.enabled = false;
    mover.enabled = false;

    const gainPct = Math.round(((maze.solutionSteps - baseSteps) / Math.max(1, baseSteps)) * 100);
    hud.setStatus(`正在重构迷宫：最短路 ${baseSteps} → ${maze.solutionSteps} 步 (+${gainPct}%)…`);
    hud.setStats({ timeSeconds: 0, steps: 0, solutionSteps: baseSteps, cleared: spectateCleared });
}

function updateMazeIntro(dt: number) {
    if (!introActive) return;
    introElapsed += dt;

    for (const anim of introWalls) {
        const localT = introElapsed - anim.startTime;
        if (localT < 0) continue;

        const p = Math.min(1, localT / anim.duration);
        anim.entity.enabled = true;

        if (anim.isSwap) {
            if (!anim.startedBurst) {
                anim.startedBurst = true;
                spawnIntroDebris(anim.fromX, anim.fromZ, Boolean(anim.step.removed?.isVertical), 5, 3.2, 2.2);
            }
            const e = easeInOutCubic(p);
            const x = anim.fromX + (anim.toX - anim.fromX) * e;
            const z = anim.fromZ + (anim.toZ - anim.fromZ) * e;
            const lift = Math.sin(e * Math.PI) * (WALL_HEIGHT * 2.1);
            let dyaw = anim.toYaw - anim.fromYaw;
            if (dyaw > 180) dyaw -= 360;
            if (dyaw < -180) dyaw += 360;
            const yaw = anim.fromYaw + dyaw * e;
            const tilt = Math.sin(e * Math.PI) * 14;
            anim.entity.setLocalPosition(x, WALL_HEIGHT / 2 + lift, z);
            anim.entity.setLocalEulerAngles(tilt, yaw, 0);
            anim.entity.setLocalScale(anim.sx, WALL_HEIGHT, anim.sz);

            if (p >= 1 && !anim.impactBurst) {
                anim.impactBurst = true;
                spawnIntroDebris(anim.toX, anim.toZ, anim.step.added.isVertical, 7, 3.8, 2.8);
            }
        } else {
            // Standalone wall added: drop from above and shatter dust on impact.
            if (p < 0.72) {
                const fall = easeInCubic(p / 0.72);
                const y = WALL_HEIGHT * 2.8 + (WALL_HEIGHT / 2 - WALL_HEIGHT * 2.8) * fall;
                const tilt = (1 - fall) * 10;
                anim.entity.setLocalPosition(anim.toX, y, anim.toZ);
                anim.entity.setLocalEulerAngles(tilt, anim.toYaw, 0);
                anim.entity.setLocalScale(anim.sx, WALL_HEIGHT, anim.sz);
            } else {
                if (!anim.impactBurst) {
                    anim.impactBurst = true;
                    spawnIntroDebris(anim.toX, anim.toZ, anim.step.added.isVertical, 9, 4.2, 3.2);
                }
                const settle = (p - 0.72) / 0.28;
                const squash = 1 - Math.sin(settle * Math.PI) * 0.16;
                anim.entity.setLocalPosition(anim.toX, (WALL_HEIGHT * squash) / 2, anim.toZ);
                anim.entity.setLocalEulerAngles(0, anim.toYaw, 0);
                anim.entity.setLocalScale(anim.sx, WALL_HEIGHT * squash, anim.sz);
            }
        }

        if (p >= 1 && !anim.completed) {
            anim.completed = true;
            if (anim.step.afterSteps > introDisplayedSteps) {
                introDisplayedSteps = anim.step.afterSteps;
                hud.setStats({
                    timeSeconds: 0,
                    steps: 0,
                    solutionSteps: introDisplayedSteps,
                    cleared: spectateCleared,
                });
            }
        }
    }

    // Update falling/bouncing debris chips.
    for (let i = introDebris.length - 1; i >= 0; i--) {
        const d = introDebris[i];
        d.age += dt;
        if (d.age >= d.life) {
            d.entity.destroy();
            introDebris.splice(i, 1);
            continue;
        }
        d.vy -= 14 * dt;
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.z += d.vz * dt;
        const floorY = d.baseScale * 0.45;
        if (d.y < floorY) {
            d.y = floorY;
            d.vy = Math.abs(d.vy) * 0.34;
            d.vx *= 0.72;
            d.vz *= 0.72;
            d.vrx *= 0.7;
            d.vry *= 0.7;
            d.vrz *= 0.7;
        }
        d.rx += d.vrx * dt;
        d.ry += d.vry * dt;
        d.rz += d.vrz * dt;
        const fade = d.age > d.life * 0.55 ? 1 - (d.age - d.life * 0.55) / (d.life * 0.45) : 1;
        const s = Math.max(0.01, d.baseScale * fade);
        d.entity.setLocalPosition(d.x, d.y, d.z);
        d.entity.setLocalEulerAngles(d.rx, d.ry, d.rz);
        d.entity.setLocalScale(s, s, s);
    }

    if (introElapsed >= INTRO_TOTAL_DURATION) {
        const goalPos = introPendingGoalPos ?? new Vec3(worldX(size - 1, size), 0, worldZ(size - 1, size));
        cancelMazeIntro();
        buildWalls(maze);
        spawnCharactersAndStartMatch(goalPos);
    }
}

const benchmarkModal = new AIBenchmarkModal();

const hud = new Hud({
    onBackToMenu: () => enterMenu(),
    onOpenBenchmark: () => benchmarkModal.open(),
    onNewMaze: () => newGame(size),
    onSizeChange: (cells) => newGame(cells, layoutHex),
    onFollowChange: (follow) => {
        cameraRig.follow = follow;
        if (!follow && appMode === 'spectate') {
            selectedSpectateRacerIndex = null;
            diceOverlay.setSelectedIndex(null);
        }
        if (follow && cameraRig.firstPerson) {
            setFirstPerson(false);
        } else {
            syncFogDistance();
            if (!follow) cameraRig.snap();
        }
    },
    onFirstPersonChange: (enabled) => {
        setFirstPerson(enabled);
    },
    onDirectionChange: (dir, pressed) => {
        if (!won) mover.setDirection(dir, pressed);
    },
    onJump: () => {
        if (!won) mover.jump();
    },
    onRandomLayout: () => {
        newGame(size);
    },
    onLayoutHexChange: (hex) => {
        applyMazeLayoutHex(hex);
    },
    onRandomStyle: () => {
        applyMazeStyleHex(randomHex());
    },
    onStyleHexChange: (hex) => {
        applyMazeStyleHex(hex);
    },
    onRandomCharacter: () => {
        applyCharacterHex(randomCharacterHex());
    },
    onCharacterHexChange: (hex) => {
        applyCharacterHex(hex);
    },
    onBodyTypeChange: (bodyType) => {
        gameSettings.bodyType = bodyType;
        settingsModal.sync(gameSettings);
        applyCharacterHex(characterParams.hex);
    },
    onSpectateSpeedChange: (speed) => {
        gameSettings.spectateSpeed = speed;
        settingsModal.sync(gameSettings);
    },
    onSpectateAutoStyleChange: (enabled) => {
        gameSettings.spectateAutoStyle = enabled;
        settingsModal.sync(gameSettings);
    },
    onSpectatePauseChange: (paused) => {
        spectatePaused = paused;
        if (appMode === 'spectate') {
            for (const racer of spectateRacers) {
                if (racer.index < activeSpectateCount) {
                    racer.mover.enabled = !paused;
                }
            }
        }
    },
});

function syncFogDistance() {
    const scale = cameraRig.follow || cameraRig.firstPerson ? 1 : styleParams.overviewFogScale;
    app.scene.fog.start = styleParams.fogStart * scale;
    app.scene.fog.end = styleParams.fogEnd * scale;
}

function setFirstPerson(enabled: boolean) {
    cameraRig.firstPerson = enabled;
    cameraRig.firstPersonPitch = 0;
    hud.setFirstPerson(enabled);
    if (appMode === 'spectate') {
        const idx =
            selectedSpectateRacerIndex !== null && selectedSpectateRacerIndex < activeSpectateCount
                ? selectedSpectateRacerIndex
                : 0;
        const target = spectateRacers[idx];
        if (target) {
            if (enabled && selectedSpectateRacerIndex === null) {
                selectedSpectateRacerIndex = idx;
                diceOverlay.setSelectedIndex(idx);
            }
            cameraRig.player = target.entity;
            cameraRig.mover = target.mover;
            for (const r of spectateRacers) {
                r.mover.firstPerson = enabled && r.index === idx;
                r.character?.setFirstPerson(enabled && r.index === idx);
                r.character?.setFlashlightPitch(0);
            }
        }
    } else {
        mover.firstPerson = enabled;
        characterRig?.setFirstPerson(enabled);
        characterRig?.setFlashlightPitch(0);
    }
    syncFogDistance();
    cameraRig.snap();
}

/**
 * 根据当前风格同步两盏无阴影补光：
 * - 天空补光：与太阳偏航相反、仰角较高，取天空色提亮后的冷色调，柔化背光面的死黑；
 * - 地面反射光：自下而上、取地板色调，模拟漫反射并提亮角色下巴与墙脚。
 * 夜晚整体压低强度并偏向月光蓝，保留手电筒与路灯的氛围。
 */
function applySoftFillLights(params: MazeStyleParams) {
    const sky = new Color().fromString(params.skyColor);
    const fillColor = new Color(
        Math.min(1, sky.r * 0.55 + 0.45),
        Math.min(1, sky.g * 0.55 + 0.45),
        Math.min(1, sky.b * 0.55 + 0.5),
    );
    const fillIntensity = params.timeOfDay === 'night' ? 0.16 : params.timeOfDay === 'morning' ? 0.42 : 0.36;
    skyFillEntity.setLocalEulerAngles(-58, params.sunRotation[1] + 180, 0);
    if (skyFillEntity.light) {
        skyFillEntity.light.color = params.timeOfDay === 'night' ? new Color(0.45, 0.56, 0.85) : fillColor;
        skyFillEntity.light.intensity = fillIntensity;
    }

    const floor = new Color().fromString(params.floorColor);
    const bounceIntensity = params.timeOfDay === 'night' ? 0.06 : params.timeOfDay === 'noon' ? 0.2 : 0.16;
    bounceFillEntity.setLocalEulerAngles(165, params.sunRotation[1], 0);
    if (bounceFillEntity.light) {
        bounceFillEntity.light.color = new Color(
            Math.min(1, floor.r * 0.6 + 0.4),
            Math.min(1, floor.g * 0.6 + 0.35),
            Math.min(1, floor.b * 0.6 + 0.3),
        );
        bounceFillEntity.light.intensity = bounceIntensity;
    }
}

function applyMazeStyleHex(rawHex: string): boolean {
    const normalized = normalizeHex(rawHex);
    if (!normalized) return false;

    const params = mazeStyleFromHex(normalized);
    styleParams = params;

    destroyTextureSet(wallTexture);
    wallTexture = createWallTexture(graphicsDevice, params);
    wallMaterial.diffuse = Color.WHITE;
    wallMaterial.diffuseMap = wallTexture.diffuse;
    wallMaterial.normalMap = wallTexture.normal;
    wallMaterial.bumpiness = 0.65;
    wallMaterial.glossInvert = true;
    wallMaterial.gloss = params.wallRoughness;
    wallMaterial.update();

    destroyTextureSet(outerWallTexture);
    outerWallTexture = createOuterWallTexture(graphicsDevice, params);
    outerWallMaterial.diffuse = Color.WHITE;
    outerWallMaterial.diffuseMap = outerWallTexture.diffuse;
    outerWallMaterial.normalMap = outerWallTexture.normal;
    outerWallMaterial.bumpiness = 0.8;
    outerWallMaterial.glossInvert = true;
    outerWallMaterial.gloss = Math.min(0.96, params.wallRoughness + 0.04);
    outerWallMaterial.update();

    destroyTextureSet(floorTexture);
    floorTexture = createFloorTexture(graphicsDevice, params);
    floorMaterial.diffuse = Color.WHITE;
    floorMaterial.diffuseMap = floorTexture.diffuse;
    floorMaterial.normalMap = floorTexture.normal;
    floorMaterial.normalMapTiling = new Vec2(size, size);
    floorMaterial.bumpiness = 0.55;
    floorMaterial.diffuseMapTiling = new Vec2(size, size);
    floorMaterial.glossInvert = true;
    floorMaterial.gloss = params.floorRoughness;
    floorMaterial.update();

    groundMaterial.diffuse = new Color().fromString(params.groundColor);
    groundMaterial.update();

    app.scene.ambientLight = new Color().fromString(params.ambientColor);
    app.scene.fog.type = FOG_LINEAR;
    app.scene.fog.color = new Color().fromString(params.fogColor);
    syncFogDistance();

    const skyColor = new Color().fromString(params.skyColor);
    if (cameraEntity.camera) {
        cameraEntity.camera.clearColor = skyColor;
    }
    document.body.style.background = params.skyColor;

    sunEntity.setLocalEulerAngles(params.sunRotation[0], params.sunRotation[1], params.sunRotation[2]);
    if (sunEntity.light) {
        sunEntity.light.color = new Color().fromString(params.sunColor);
        sunEntity.light.intensity = params.sunIntensity;
    }

    const isNight = params.timeOfDay === 'night';
    sunVisual.enabled = !isNight;
    moonVisual.enabled = isNight;
    starsRoot.enabled = isNight;
    updateCloudAppearance(params.timeOfDay);
    applySoftFillLights(params);
    mazeProps.setTimeOfDay(params.timeOfDay);
    if (!isNight) {
        const isMorning = params.timeOfDay === 'morning';
        sunCoreMat.emissive = new Color().fromString(isMorning ? '#ffd085' : '#fffbe6');
        sunCoreMat.update();
        sunInnerGlowMat.emissive = new Color().fromString(isMorning ? '#ffba52' : '#ffefad');
        sunInnerGlowMat.update();
        sunHaloMat.emissive = new Color().fromString(isMorning ? '#ff984d' : '#ffe399');
        sunHaloMat.update();
        sunRayMat.emissive = new Color().fromString(isMorning ? '#ffd478' : '#fff2bd');
        sunRayMat.update();
    }

    paintTrail.setNightMode(isNight);
    for (const racer of spectateRacers) {
        racer.character?.setFlashlight(params.flashlightEnabled, params.flashlightColor, params.flashlightIntensity);
        racer.paintTrail.setNightMode(isNight);
        racer.paintTrail.setPalette(racer.params.shirtColor, params.wallColor);
    }
    if (appMode === 'lab') {
        buildLabWalls(maze, labConfig);
    }
    hud.setMazeStyle(params.hex, describeMazeStyle(params));
    return true;
}

function applyMazeLayoutHex(rawHex: string): boolean {
    const normalized = normalizeHex(rawHex);
    if (!normalized) return false;
    newGame(size, normalized);
    return true;
}

function applyCharacterHex(rawHex: string): boolean {
    const normalized = normalizeCharacterHex(rawHex);
    if (!normalized) return false;

    const params = characterParamsFromHex(normalized, gameSettings.bodyType);
    characterParams = params;

    characterRig?.destroy();
    characterRig = new CartoonCharacterRig(playerEntity, graphicsDevice, params);
    characterRig.snapYaw(mover.facingYaw);
    characterRig.setFirstPerson(cameraRig.firstPerson);
    characterRig.setFlashlightPitch(cameraRig.firstPerson ? cameraRig.firstPersonPitch : 0);
    characterRig.setFlashlight(
        styleParams.flashlightEnabled,
        styleParams.flashlightColor,
        styleParams.flashlightIntensity,
    );
    characterRig.onFlagPlant = () => {
        goalFlag.entity.enabled = true;
        goalPulse.triggerPlantPop();
    };
    mover.character = characterRig;
    mover.dashCooldownMultiplier = getBodyTypeTraits(params.bodyType).dashCooldownMultiplier;
    if (spectateRacers.length > 0) {
        spectateRacers[0].character = characterRig;
        spectateRacers[0].params = params;
        spectateRacers[0].headRig?.destroy();
        spectateRacers[0].headRig = new CartoonCharacterRig(spectateRacers[0].headAnchor, graphicsDevice, params, {
            headOnly: true,
            layerId: headPreviewLayer.id,
        });
    }
    paintTrail.setPalette(params.shirtColor, styleParams.wallColor);

    hud.setCharacter(params.hex, describeCharacter(params));
    return true;
}

interface SpectateRacer {
    index: number;
    label: string;
    laneOffset: number;
    speedFactor: number;
    entity: Entity;
    mover: PlayerMover;
    character: CartoonCharacterRig | null;
    runner: MazeAIRunner;
    botName: string;
    thought: string;
}

interface SpectateRacer {
    index: number;
    label: string;
    laneOffset: number;
    speedFactor: number;
    entity: Entity;
    mover: PlayerMover;
    params: CharacterParams;
    character: CartoonCharacterRig | null;
    headAnchor: Entity;
    headRig: CartoonCharacterRig | null;
    headCamera: Entity;
    headRectVec: Vec4;
    lastHeadRectKey: string;
    runner: MazeAIRunner;
    paintTrail: PaintTrail;
    assignedBot: MazeAIController | null;
    customName?: string;
    botName: string;
    thought: string;
    walkedSteps: number;
}

const spectateRacers: SpectateRacer[] = [];
const diceOverlay = new DiceOverlay();
const headPreviewLayer = new Layer({ name: 'HeadPreview' });
app.scene.layers.push(headPreviewLayer);

const headPreviewLight = new Entity('head_preview_light');
headPreviewLight.addComponent('light', {
    type: 'directional',
    color: new Color(1, 0.98, 0.94),
    intensity: 1.45,
    castShadows: false,
    layers: [headPreviewLayer.id],
});
headPreviewLight.setLocalEulerAngles(35, 25, 0);
app.root.addChild(headPreviewLight);

let spectateWinnerIndex = -1;
let spectateFinishOrder: number[] = [];
let selectedSpectateRacerIndex: number | null = null;
let hoveredSpectateRacerIndex: number | null = null;
let lastHoverPathKey = '';
let goalDistMap: ArrayLike<number> = [];

function stopAllRacers() {
    for (const racer of spectateRacers) {
        racer.runner.stop();
        racer.mover.setAutoSteer(0, 0, 1);
    }
}

function updateSpectateStatus(thought = '') {
    if (appMode !== 'spectate' || won) return;
    const primary = spectateRacers[0];
    const activeBotName = primary?.botName || getActiveMazeAI().name;
    const suffix = thought ? ` · ${thought}` : '';
    hud.setStatus(`观战 ${activeSpectateCount}小人竞速 [${activeBotName}] · 已通关 ${spectateCleared} 关${suffix}`);
}

function getDisplayedSteps(leadingIdx = -1): number {
    if (appMode !== 'spectate') return steps;
    const idx =
        selectedSpectateRacerIndex !== null && selectedSpectateRacerIndex < activeSpectateCount
            ? selectedSpectateRacerIndex
            : spectateWinnerIndex >= 0
              ? spectateWinnerIndex
              : leadingIdx >= 0
                ? leadingIdx
                : 0;
    return spectateRacers[idx]?.walkedSteps ?? steps;
}

function handleRacerReachGoal(racerIndex: number) {
    if (won) return;

    if (appMode === 'spectate') {
        if (spectateFinishOrder.includes(racerIndex)) return;
        const requiredWinners = activeSpectateCount > 3 ? 3 : 1;
        spectateFinishOrder.push(racerIndex);
        const finisher = spectateRacers[racerIndex];
        if (finisher) {
            finisher.runner.stop();
            finisher.mover.setAutoSteer(0, 0, 1);
            finisher.mover.lookingCompass = false;
            finisher.mover.rollingDice = false;
            finisher.mover.won = true;
            finisher.mover.lost = false;
            if (requiredWinners > 1) {
                finisher.character?.setMedalRank(spectateFinishOrder.length as 1 | 2 | 3);
            }
        }

        if (spectateFinishOrder.length < requiredWinners) {
            const left = requiredWinners - spectateFinishOrder.length;
            const rankLabels = ['🥇 金牌', '🥈 银牌', '🥉 铜牌'];
            hud.setStatus(
                `${rankLabels[spectateFinishOrder.length - 1] ?? ''} ${finisher?.label ?? ''} 冲线！还需 ${left} 名选手冲线…`,
            );
            hud.setStats({
                timeSeconds: elapsed,
                steps: getDisplayedSteps(),
                solutionSteps: maze.solutionSteps,
                cleared: spectateCleared,
            });
            return;
        }

        won = true;
        spectateWinnerIndex = spectateFinishOrder[0];
        stopAllRacers();
        setGoalWonVisual(true);
        spectateWinTimer = 0;

        for (const racer of spectateRacers) {
            if (racer.index >= activeSpectateCount) continue;
            const rankIdx = spectateFinishOrder.indexOf(racer.index);
            if (rankIdx >= 0) {
                racer.mover.won = true;
                racer.mover.lost = false;
                if (requiredWinners === 3) {
                    racer.character?.setMedalRank((rankIdx + 1) as 1 | 2 | 3);
                }
            } else {
                racer.mover.won = false;
                racer.mover.lost = true;
            }
            racer.mover.lookingCompass = false;
            racer.mover.rollingDice = false;
        }

        if (requiredWinners === 3) {
            // Stage the 3 winners side-by-side at the goal holding Gold, Silver, Bronze medals
            const goalX = worldX(size - 1, size);
            const goalZ = worldZ(size - 1, size);
            const podiumOffsets: Array<[number, number, number]> = [
                [0, 0.24, 0], // 1st (Gold) center & raised
                [-0.68, 0.12, 0.14], // 2nd (Silver) left
                [0.68, 0.04, 0.18], // 3rd (Bronze) right
            ];
            spectateFinishOrder.forEach((idx, rank) => {
                const racer = spectateRacers[idx];
                const [ox, oy, oz] = podiumOffsets[rank] ?? [0, 0, 0];
                if (!racer) return;
                racer.entity.setPosition(goalX + ox, PLAYER_Y + oy, goalZ + oz);
                racer.mover.facingYaw = 180;
                racer.character?.snapYaw(180);
            });
            const [w1, w2, w3] = spectateFinishOrder.map((idx) => spectateRacers[idx]);
            if (w1) {
                cameraRig.player = w1.entity;
                cameraRig.mover = w1.mover;
                cameraRig.follow = true;
                cameraRig.snap();
            }
            hud.setStatus(
                `🥇 ${w1?.label ?? ''}  🥈 ${w2?.label ?? ''}  🥉 ${w3?.label ?? ''}！第 ${spectateCleared + 1} 关 · 3秒后进入下一关…`,
            );
        } else {
            const winner = spectateRacers[spectateWinnerIndex];
            hud.setStatus(
                `${winner.label} (${winner.botName}) 率先通关！第 ${spectateCleared + 1} 关 · 用时 ${formatTime(elapsed)}，3秒后进入下一关…`,
            );
        }
    } else {
        won = true;
        spectateWinnerIndex = racerIndex;
        stopAllRacers();
        setGoalWonVisual(true);
        mover.won = true;
        hud.setStatus(
            `到达终点！用时 ${formatTime(elapsed)} · ${steps} 步（最短 ${maze.solutionSteps} 步）。按 R 再来一局。`,
        );
    }
    hud.setStats({
        timeSeconds: elapsed,
        steps: getDisplayedSteps(),
        solutionSteps: maze.solutionSteps,
        cleared: spectateCleared,
    });
}

function createRacerRunner(racer: SpectateRacer): MazeAIRunner {
    return new MazeAIRunner({
        getMaze: () => maze,
        getCell: () => racer.mover.cell,
        getWorldPosition: () => {
            const p = racer.entity.getPosition();
            return { x: p.x, z: p.z };
        },
        cellToWorld: (cx, cy) => {
            const baseX = worldX(cx, size);
            const baseZ = worldZ(cy, size);
            const offset = racer.laneOffset;
            if (offset === 0) return { x: baseX, z: baseZ };
            const pos = racer.entity.getPosition();
            const dx = baseX - pos.x;
            const dz = baseZ - pos.z;
            const len = Math.hypot(dx, dz);
            const perpX = len > 0.05 ? dz / len : 1;
            const perpZ = len > 0.05 ? -dx / len : 0;
            return { x: baseX + perpX * offset, z: baseZ + perpZ * offset };
        },
        getGameTime: () => elapsed,
        getSteps: () => steps,
        isWon: () => won,
        getSpeedScale: () => gameSettings.spectateSpeed * racer.speedFactor,
        setAutoSteer: (dx, dz, speedScale, dashing) => racer.mover.setAutoSteer(dx, dz, speedScale, Boolean(dashing)),
        setFacingWorldYaw: (worldYaw) => {
            racer.mover.facingYaw = worldYaw;
        },
        onActionStart: () => {
            if (!won) started = true;
        },
        onThoughtChange: (thought) => {
            racer.thought = thought;
            if (racer.index === 0) updateSpectateStatus(thought);
        },
        onDiceStart: (luckPercent) => {
            diceOverlay.startRoll(racer.index, luckPercent);
        },
        onDiceRoll: (result) => {
            diceOverlay.finishRoll(racer.index, result);
        },
    });
}

function makeHeadStage(index: number, params: CharacterParams) {
    const stageX = 1000 + index * 10;
    const headAnchor = new Entity(`head_preview_anchor_${index}`);
    headAnchor.setPosition(stageX, 1000, 1000);
    app.root.addChild(headAnchor);

    const headRig = new CartoonCharacterRig(headAnchor, graphicsDevice, params, {
        headOnly: true,
        layerId: headPreviewLayer.id,
    });

    const headCamera = new Entity(`head_preview_cam_${index}`);
    headCamera.setPosition(stageX, 1000.06, 1001.18);
    headCamera.lookAt(stageX, 1000.04, 1000);
    headCamera.addComponent('camera', {
        fov: 32,
        nearClip: 0.1,
        farClip: 10,
        clearColorBuffer: false,
        clearDepthBuffer: true,
        layers: [headPreviewLayer.id],
        priority: 10 + index,
    });
    headCamera.enabled = false;
    app.root.addChild(headCamera);

    return { headAnchor, headRig, headCamera };
}

function initSpectateRacers() {
    const parent = playerEntity.parent;

    const stage0 = makeHeadStage(0, characterParams);
    const racer0: SpectateRacer = {
        index: 0,
        label: generateRacerName(characterParams, 0),
        laneOffset: RACER_LANE_OFFSETS[0],
        speedFactor: RACER_SPEED_FACTORS[0],
        entity: playerEntity,
        mover,
        params: characterParams,
        character: characterRig,
        headAnchor: stage0.headAnchor,
        headRig: stage0.headRig,
        headCamera: stage0.headCamera,
        headRectVec: new Vec4(),
        lastHeadRectKey: '',
        runner: null as unknown as MazeAIRunner,
        paintTrail,
        assignedBot: null,
        botName: '',
        thought: '',
        walkedSteps: 0,
    };
    racer0.runner = createRacerRunner(racer0);
    spectateRacers.push(racer0);

    for (let i = 1; i < 6; i++) {
        const entity = new Entity(`ai_racer_${i}`);
        entity.enabled = false;
        parent?.addChild(entity);
        entity.addComponent('script');
        const extraMover = entity.script!.create(PlayerMover)!;
        extraMover.collisionRadius = RACER_RADIUS;

        const params = characterParamsFromHex(randomCharacterHex(), 'auto');
        const rig = new CartoonCharacterRig(entity, graphicsDevice, params);
        rig.onFlagPlant = () => {
            goalFlag.entity.enabled = true;
            goalPulse.triggerPlantPop();
        };
        extraMover.character = rig;

        const stage = makeHeadStage(i, params);
        const racerPaintTrail = new PaintTrail(graphicsDevice);
        paintTrailsRoot.addChild(racerPaintTrail.root);
        const racer: SpectateRacer = {
            index: i,
            label: generateRacerName(params, i),
            laneOffset: RACER_LANE_OFFSETS[i],
            speedFactor: RACER_SPEED_FACTORS[i],
            entity,
            mover: extraMover,
            params,
            character: rig,
            headAnchor: stage.headAnchor,
            headRig: stage.headRig,
            headCamera: stage.headCamera,
            headRectVec: new Vec4(),
            lastHeadRectKey: '',
            runner: null as unknown as MazeAIRunner,
            paintTrail: racerPaintTrail,
            assignedBot: null,
            botName: '',
            thought: '',
            walkedSteps: 0,
        };
        racer.runner = createRacerRunner(racer);
        extraMover.onMoveTick = (x, z, moving, onGround, dashing) => {
            racer.paintTrail.recordStep(x, z, moving, onGround, dashing);
        };
        extraMover.onStep = () => {
            racer.walkedSteps++;
        };
        extraMover.onReachGoal = () => handleRacerReachGoal(racer.index);
        spectateRacers.push(racer);
    }
}

initSpectateRacers();

function applyRacerParams(racer: SpectateRacer, nextParams: CharacterParams) {
    racer.params = nextParams;
    if (racer.index === 0) {
        characterParams = nextParams;
        characterRig?.destroy();
        characterRig = new CartoonCharacterRig(playerEntity, graphicsDevice, nextParams);
        characterRig.snapYaw(mover.facingYaw);
        characterRig.setFirstPerson(cameraRig.firstPerson);
        characterRig.setFlashlightPitch(cameraRig.firstPerson ? cameraRig.firstPersonPitch : 0);
        characterRig.setFlashlight(
            styleParams.flashlightEnabled,
            styleParams.flashlightColor,
            styleParams.flashlightIntensity,
        );
        characterRig.onFlagPlant = () => {
            goalFlag.entity.enabled = true;
            goalPulse.triggerPlantPop();
        };
        mover.character = characterRig;
        racer.character = characterRig;
        paintTrail.setPalette(nextParams.shirtColor, styleParams.wallColor);
        hud.setCharacter(nextParams.hex, describeCharacter(nextParams));
    } else {
        racer.character?.destroy();
        const nextRig = new CartoonCharacterRig(racer.entity, graphicsDevice, nextParams);
        nextRig.onFlagPlant = () => {
            goalFlag.entity.enabled = true;
            goalPulse.triggerPlantPop();
        };
        racer.character = nextRig;
        racer.mover.character = nextRig;
        racer.paintTrail.setPalette(nextParams.shirtColor, styleParams.wallColor);
    }
    racer.headRig?.destroy();
    racer.headRig = new CartoonCharacterRig(racer.headAnchor, graphicsDevice, nextParams, {
        headOnly: true,
        layerId: headPreviewLayer.id,
    });
    diceOverlay.syncRacerAppearance(racer.index, nextParams.hex, nextParams.bodyType, nextParams.shirtColor);
}

diceOverlay.setHandlers(
    () => listMazeAIs(),
    (index, selection) => {
        const racer = spectateRacers[index];
        if (!racer) return;
        racer.assignedBot = selection.bot;
        racer.customName = selection.customName ?? selection.bot.name;
        const nextParams =
            selection.params ??
            characterParamsFromHex(hashKeyToHex(selection.bot.id), selection.bot.bodyType ?? 'normal');
        applyRacerParams(racer, nextParams);
        racer.mover.dashCooldownMultiplier = getBodyTypeTraits(selection.bot.bodyType).dashCooldownMultiplier;
        if (appMode === 'spectate' && !won && !introActive && index < activeSpectateCount) {
            racer.runner.stop();
            racer.label = racer.customName;
            racer.botName = selection.bot.name;
            racer.thought = '';
            diceOverlay.updateRacerMeta(index, {
                name: racer.label,
                personality: selection.bot.personality || '标准探索',
            });
            if (!spectateFinishOrder.includes(index)) {
                racer.runner.start(selection.bot);
            }
            if (hoveredSpectateRacerIndex === index) {
                lastHoverPathKey = '';
            }
            updateSpectateStatus(`${racer.label} 已由 ${racer.botName} 接管`);
        }
    },
    (index) => {
        selectedSpectateRacerIndex = index;
        if (appMode !== 'spectate') return;
        if (index !== null && spectateRacers[index]) {
            const target = spectateRacers[index];
            cameraRig.player = target.entity;
            cameraRig.mover = target.mover;
            cameraRig.follow = true;
            hud.setFollow(true);
            if (cameraRig.firstPerson) {
                setFirstPerson(true);
            } else {
                syncFogDistance();
                cameraRig.snap();
            }
        } else {
            if (cameraRig.firstPerson) {
                setFirstPerson(false);
            }
            cameraRig.follow = false;
            hud.setFollow(false);
            cameraRig.setOverview(size);
            syncFogDistance();
            cameraRig.snap();
        }
    },
    (index, hex, bodyType) => {
        const racer = spectateRacers[index];
        if (!racer) return;
        const nextParams = characterParamsFromHex(hex, bodyType);
        applyRacerParams(racer, nextParams);
        racer.mover.dashCooldownMultiplier = getBodyTypeTraits(bodyType).dashCooldownMultiplier;
        if (hoveredSpectateRacerIndex === index) {
            lastHoverPathKey = '';
        }
    },
    (index) => {
        hoveredSpectateRacerIndex = index;
        if (index === null || appMode !== 'spectate') {
            clearHoverIndicators();
        } else {
            lastHoverPathKey = '';
        }
    },
);

mover.onMoveStart = () => {
    if (!won) started = true;
};
mover.onMoveTick = (x, z, moving, onGround, dashing) => {
    paintTrail.recordStep(x, z, moving, onGround, dashing);
};
mover.onStep = () => {
    steps++;
    if (spectateRacers[0]) {
        spectateRacers[0].walkedSteps++;
    }
    hud.setStats({
        timeSeconds: elapsed,
        steps: getDisplayedSteps(),
        solutionSteps: maze.solutionSteps,
        cleared: spectateCleared,
    });
};
mover.onReachGoal = () => handleRacerReachGoal(0);

exposeMazeAIRegistry();
onActiveMazeAIChange(() => {
    if (appMode === 'spectate') {
        newGame(size, layoutHex);
    }
});

function newGame(cells: number, nextLayoutHex = randomHex()) {
    cancelMazeIntro();
    stopAllRacers();
    size = cells;
    layoutHex = nextLayoutHex;
    maze = generateMaze(size, size, createHexRng(layoutHex));
    goalDistMap = computeGoalDistanceMap(maze);

    const goalPos = new Vec3(worldX(size - 1, size), 0, worldZ(size - 1, size));
    floorEntity.setLocalScale(size * CELL + OUTER_WALL_THICKNESS * 2, 0.4, size * CELL + OUTER_WALL_THICKNESS * 2);
    floorMaterial.diffuseMapTiling = new Vec2(size, size);
    floorMaterial.normalMapTiling = new Vec2(size, size);
    floorMaterial.update();
    startPadEntity.setPosition(worldX(0, size), 0.02, worldZ(0, size));
    goalEntity.setPosition(goalPos);
    mazeProps.build(maze, layoutHex, {
        cellSize: CELL,
        wallThickness: WALL_THICKNESS,
        cellToWorld: (cx, cy) => ({ x: worldX(cx, size), z: worldZ(cy, size) }),
    });
    mover.propColliders = mazeProps.colliders;
    for (const racer of spectateRacers) {
        racer.mover.propColliders = mazeProps.colliders;
    }
    goalPulse.resetFlag();
    setGoalWonVisual(false);
    for (const racer of spectateRacers) {
        racer.paintTrail.clear();
        racer.walkedSteps = 0;
    }
    clearHoverIndicators();

    steps = 0;
    elapsed = 0;
    started = false;
    won = false;
    spectatePaused = false;
    hud.setSpectatePaused(false);
    lastShownTenth = -1;
    spectateWinTimer = 0;
    spectateWinnerIndex = -1;
    spectateFinishOrder = [];

    const optSteps = maze.optimizationSteps ?? [];
    if ((appMode === 'play' || appMode === 'spectate') && optSteps.length > 0) {
        cameraRig.follow = false;
        hud.setFollow(false);
        if (cameraRig.firstPerson) setFirstPerson(false);
        cameraRig.setOverview(size);
        cameraRig.snap();
        startMazeIntro(optSteps, goalPos);
    } else {
        buildWalls(maze);
        spawnCharactersAndStartMatch(goalPos);
        cameraRig.setOverview(size);
        cameraRig.snap();
    }

    hud.setSize(size);
    hud.setLayoutHex(layoutHex);
}

function setGameEntitiesVisible(visible: boolean) {
    mazeEntity.enabled = visible;
    floorEntity.enabled = visible;
    groundEntity.enabled = visible;
    startPadEntity.enabled = visible;
    goalEntity.enabled = visible;
    paintTrailsRoot.enabled = visible;
    hoverIndicatorRoot.enabled = visible;
    mazeProps.root.enabled = visible;
    if (!visible) {
        hoveredSpectateRacerIndex = null;
        clearHoverIndicators();
    }
}

const spectateLineup = new SpectateLineup(app, graphicsDevice, cameraEntity, {
    getRegisteredBots: () => listMazeAIs(),
    onLaunch: (approved) => startSpectateWithLineup(approved),
    onBack: () => enterMenu(),
});

const mazeLabPanel = new MazeLabPanel(labConfig, {
    onChange: (next, needsRegenerate) => {
        labConfig = next;
        if (needsRegenerate) {
            size = labConfig.size;
            maze = generateMaze(size, size, createHexRng(layoutHex), labConfig.braidRatio, 0);
            floorEntity.setLocalScale(size * CELL + 1.4, 0.4, size * CELL + 1.4);
            floorMaterial.diffuseMapTiling = new Vec2(size, size);
            floorMaterial.update();
            labDistance = Math.max(labDistance, size * 1.45);
        }
        buildLabWalls(maze, labConfig);
    },
    onRandomLayout: () => {
        layoutHex = randomHex();
        size = labConfig.size;
        maze = generateMaze(size, size, createHexRng(layoutHex), labConfig.braidRatio, 0);
        mazeLabPanel.setSeeds(layoutHex, styleParams.hex);
        buildLabWalls(maze, labConfig);
    },
    onLayoutHexChange: (hex: string) => {
        layoutHex = hex;
        size = labConfig.size;
        maze = generateMaze(size, size, createHexRng(layoutHex), labConfig.braidRatio, 0);
        mazeLabPanel.setSeeds(layoutHex, styleParams.hex);
        buildLabWalls(maze, labConfig);
    },
    onRandomStyle: () => {
        applyMazeStyleHex(randomHex());
        mazeLabPanel.setSeeds(layoutHex, styleParams.hex);
    },
    onStyleHexChange: (hex: string) => {
        applyMazeStyleHex(hex);
        mazeLabPanel.setSeeds(layoutHex, styleParams.hex);
    },
    onViewAngle: (angle: LabViewAngle) => {
        if (angle === 'overview') {
            labPitch = 78;
            labDistance = size * 2.25;
        } else if (angle === 'isometric') {
            labPitch = 40;
            labDistance = size * 2.15;
        } else {
            labPitch = 16;
            labDistance = size * 1.45;
        }
    },
    onBackToMenu: () => enterMenu(),
});

const startScene = new StartScene(app, cameraEntity, {
    onSelectPlay: () => startGameMode('play'),
    onSelectSpectate: () => openSpectateLineup(),
    onSelectLab: () => enterLabMode(),
    onOpenSettings: () => {
        startScene.setSettingsOpen(true);
        settingsModal.open();
    },
});

const settingsModal = new SettingsModal(gameSettings, {
    onChange: (next) => {
        const bodyTypeChanged = next.bodyType !== gameSettings.bodyType;
        Object.assign(gameSettings, next);
        if (sunEntity.light) {
            sunEntity.light.castShadows = gameSettings.shadows;
        }
        fpsCounter.hidden = !gameSettings.showFps;
        cameraRig.elevation = gameSettings.elevation;
        hud.setSpectateSpeed(gameSettings.spectateSpeed);
        hud.setSpectateAutoStyle(gameSettings.spectateAutoStyle);
        if (bodyTypeChanged) {
            hud.setBodyType(gameSettings.bodyType);
            applyCharacterHex(characterParams.hex);
        }
    },
    onClose: () => {
        startScene.setSettingsOpen(false);
    },
});

function enterMenu() {
    cancelMazeIntro();
    appMode = 'menu';
    benchmarkModal.close();
    spectateLineup.close();
    mazeLabPanel.setVisible(false);
    diceOverlay.setVisible(false);
    stopAllRacers();
    for (const racer of spectateRacers) {
        racer.headCamera.enabled = false;
        if (racer.index > 0) {
            racer.entity.enabled = false;
            racer.mover.enabled = false;
        }
    }
    cameraRig.player = playerEntity;
    cameraRig.mover = mover;
    for (const racer of spectateRacers) {
        racer.paintTrail.clear();
    }
    hoveredSpectateRacerIndex = null;
    clearHoverIndicators();
    mover.clearInputs();
    mover.enabled = false;
    if (cameraRig.firstPerson) setFirstPerson(false);
    cameraRig.enabled = false;
    setGameEntitiesVisible(false);
    hud.setVisible(false);

    // Stage the character in the start courtyard (with flashlight on in night mode)
    playerEntity.enabled = true;
    playerEntity.setPosition(-0.85, 0.03, 2.2);
    characterRig?.resetVictory();
    characterRig?.setFirstPerson(false);
    characterRig?.setFlashlightPitch(0);
    characterRig?.setFlashlight(
        styleParams.flashlightEnabled,
        styleParams.flashlightColor,
        styleParams.flashlightIntensity,
    );
    characterRig?.snapYaw(180);

    startScene.setNightMode(styleParams.timeOfDay === 'night');
    startScene.setActive(true);
    app.scene.fog.start = 45;
    app.scene.fog.end = 160;
}

function openSpectateLineup() {
    cancelMazeIntro();
    appMode = 'lineup';
    startScene.setActive(false);
    mazeLabPanel.setVisible(false);
    setGameEntitiesVisible(false);
    playerEntity.enabled = false;
    mover.enabled = false;
    cameraRig.enabled = false;
    hud.setVisible(false);
    diceOverlay.setVisible(false);
    spectateLineup.open();
}

function enterLabMode() {
    cancelMazeIntro();
    stopAllRacers();
    appMode = 'lab';
    ensureNonNightOnFirstEntry('lab');
    spectateLineup.close();
    startScene.setActive(false);
    diceOverlay.setVisible(false);
    hud.setVisible(false);
    if (cameraRig.firstPerson) setFirstPerson(false);
    cameraRig.enabled = false;
    mover.clearInputs();
    mover.enabled = false;
    playerEntity.enabled = false;

    mazeEntity.enabled = true;
    floorEntity.enabled = true;
    groundEntity.enabled = true;
    startPadEntity.enabled = false;
    goalEntity.enabled = false;
    paintTrailsRoot.enabled = false;
    hoverIndicatorRoot.enabled = false;
    mazeProps.root.enabled = false;

    labConfig = mazeLabPanel.getConfig();
    size = labConfig.size;
    maze = generateMaze(size, size, createHexRng(layoutHex), labConfig.braidRatio, 0);
    floorEntity.setLocalScale(size * CELL + 1.4, 0.4, size * CELL + 1.4);
    floorMaterial.diffuseMapTiling = new Vec2(size, size);
    floorMaterial.update();
    buildLabWalls(maze, labConfig);

    labYaw = 34;
    labPitch = 40;
    labDistance = size * 2.15;
    app.scene.fog.start = 85;
    app.scene.fog.end = 260;
    mazeLabPanel.setSeeds(layoutHex, styleParams.hex);
    mazeLabPanel.setVisible(true);
}

function startSpectateWithLineup(approved: ApprovedRacerEntry[]) {
    activeSpectateCount = Math.max(1, Math.min(6, approved.length));
    for (let i = 0; i < spectateRacers.length; i++) {
        const racer = spectateRacers[i];
        const entry = approved[i];
        if (!entry) {
            racer.assignedBot = null;
            racer.customName = undefined;
            continue;
        }
        racer.assignedBot = entry.bot;
        racer.customName = entry.displayName;
        applyRacerParams(racer, entry.params);
    }
    startGameMode('spectate');
}

function startGameMode(nextMode: 'play' | 'spectate') {
    appMode = nextMode;
    ensureNonNightOnFirstEntry(nextMode);
    spectateCleared = 0;
    hoveredSpectateRacerIndex = null;
    clearHoverIndicators();
    spectateLineup.close();
    startScene.setActive(false);
    setGameEntitiesVisible(true);
    playerEntity.enabled = true;
    mover.enabled = true;
    cameraRig.enabled = true;
    cameraRig.elevation = gameSettings.elevation;
    hud.setSpectateMode(nextMode === 'spectate');
    hud.setSpectateSpeed(gameSettings.spectateSpeed);
    hud.setSpectateAutoStyle(gameSettings.spectateAutoStyle);
    hud.setSpectatePaused(false);
    hud.setVisible(true);
    syncFogDistance();
    newGame(gameSettings.defaultSize);
}

const KEY_DIRECTIONS: Record<string, Direction> = {
    KeyW: 'north',
    ArrowUp: 'north',
    KeyS: 'south',
    ArrowDown: 'south',
    KeyA: 'west',
    ArrowLeft: 'west',
    KeyD: 'east',
    ArrowRight: 'east',
};

const isEditableTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
};

window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableTarget(event.target)) return;

    if (event.code === 'Escape') {
        if (appMode === 'menu') {
            if (settingsModal.isOpen) settingsModal.close();
        } else if (benchmarkModal.isOpen) {
            benchmarkModal.close();
        } else if (!event.repeat) {
            enterMenu();
        }
        return;
    }

    if (appMode === 'menu' || appMode === 'lab') return;

    if (event.code === 'KeyR') {
        if (!event.repeat) newGame(size);
        return;
    }
    if (event.code === 'KeyE') {
        if (!event.repeat) setFirstPerson(!cameraRig.firstPerson);
        return;
    }
    if (appMode === 'spectate') return;

    if (event.code === 'Space') {
        event.preventDefault();
        if (!event.repeat) mover.jump();
        return;
    }
    if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
        if (!event.repeat) mover.dash();
        return;
    }
    const dir = KEY_DIRECTIONS[event.code];
    if (!dir) return;
    event.preventDefault();
    mover.setDirection(dir, true);
});

window.addEventListener('keyup', (event) => {
    const dir = KEY_DIRECTIONS[event.code];
    if (!dir) return;
    mover.setDirection(dir, false);
});

window.addEventListener('blur', () => {
    mover.clearInputs();
});

// Middle-mouse drag adjusts the camera pitch (elevation), in overview and follow modes alike.
let middleDragging = false;
window.addEventListener('mousedown', (event) => {
    if (event.button === 1) event.preventDefault(); // stop browser autoscroll
});
window.addEventListener('pointerdown', (event) => {
    if (event.button !== 1) return;
    if ((event.target as Element | null)?.closest?.('#hud')) return;
    event.preventDefault();
    middleDragging = true;
    document.body.style.cursor = 'grabbing';
});
window.addEventListener('pointermove', (event) => {
    if (!middleDragging) return;
    if (cameraRig.firstPerson) {
        cameraRig.adjustFirstPersonLook(event.movementX, event.movementY);
        characterRig?.setFlashlightPitch(cameraRig.firstPersonPitch);
    } else {
        cameraRig.adjustElevation(event.movementY * 0.12);
    }
});
const endMiddleDrag = () => {
    middleDragging = false;
    document.body.style.cursor = '';
};
window.addEventListener('pointerup', endMiddleDrag);
window.addEventListener('pointercancel', endMiddleDrag);

// Free left-drag orbit & wheel zoom in Maze Lab showcase mode
const gameCanvas = app.graphicsDevice.canvas;
gameCanvas.addEventListener('pointerdown', (event) => {
    if (appMode !== 'lab' || event.button !== 0) return;
    labDragging = true;
    gameCanvas.style.cursor = 'grabbing';
});
window.addEventListener('pointermove', (event) => {
    if (!labDragging || appMode !== 'lab') return;
    labYaw -= event.movementX * 0.35;
    labPitch = Math.min(82, Math.max(10, labPitch + event.movementY * 0.28));
});
const endLabDrag = () => {
    if (!labDragging) return;
    labDragging = false;
    gameCanvas.style.cursor = '';
};
window.addEventListener('pointerup', endLabDrag);
window.addEventListener('pointercancel', endLabDrag);
gameCanvas.addEventListener(
    'wheel',
    (event) => {
        if (appMode !== 'lab') return;
        event.preventDefault();
        labDistance = Math.min(68, Math.max(8, labDistance + event.deltaY * 0.025));
    },
    { passive: false },
);

app.on('update', (dt: number) => {
    // 统计并刷新右上角 FPS 显示（约每 0.35 秒更新一次以防数字闪烁）
    if (gameSettings.showFps) {
        fpsFrames++;
        fpsElapsed += dt;
        if (fpsElapsed >= 0.35) {
            const fps = Math.round(fpsFrames / fpsElapsed);
            fpsCounter.textContent = `${fps} FPS`;
            fpsCounter.classList.toggle('is-good', fps >= 50);
            fpsCounter.classList.toggle('is-warn', fps >= 30 && fps < 50);
            fpsCounter.classList.toggle('is-low', fps < 30);
            fpsFrames = 0;
            fpsElapsed = 0;
        }
    }

    // Animate beautified Sun / Moon & twinkling night stars in all scenes
    celestialTime += dt;
    if (sunVisual.enabled) {
        sunRaysInner.rotateLocal(0, 6 * dt, 0);
        sunRaysOuter.rotateLocal(0, -4 * dt, 0);
        const pulse = 1 + Math.sin(celestialTime * 1.4) * 0.035;
        sunInnerGlow.setLocalScale(16.2 * pulse, 16.2 * pulse, 16.2 * pulse);
    }
    if (moonVisual.enabled) {
        moonCore.rotateLocal(0, 3 * dt, 0);
        moonOrbitA.rotateLocal(0, 9 * dt, 0);
        moonOrbitB.rotateLocal(0, -6.5 * dt, 0);
    }
    if (starsRoot.enabled) {
        for (const star of twinkleStars) {
            const tw = 0.72 + Math.sin(celestialTime * star.speed + star.phase) * 0.32;
            const s = star.baseScale * tw;
            star.entity.setLocalScale(s, s, s);
        }
    }
    // 驱动天空云朵缓慢水平飘动与轻微起伏
    mazeProps.update(dt);
    for (const cloud of skyClouds) {
        cloud.x += cloud.speed * dt;
        if (cloud.x > CLOUD_MAX_X) {
            cloud.x = CLOUD_MIN_X;
        }
        cloud.y = cloud.baseY + Math.sin(celestialTime * 0.25 + cloud.bobPhase) * 0.45;
        cloud.entity.setLocalPosition(cloud.x, cloud.y, cloud.z);
    }

    if (appMode === 'menu') {
        startScene.update(dt);
        if (characterRig) {
            const target = startScene.hoveredAction;
            const targetYaw =
                target === 'play'
                    ? -142
                    : target === 'spectate'
                      ? 180
                      : target === 'lab'
                        ? 142
                        : target === 'settings'
                          ? 102
                          : 180;
            characterRig.faceYaw(targetYaw, dt, 7.5);
            characterRig.animate(dt, { moving: false, speedMultiplier: 1, won: false });
        }
        return;
    }

    if (appMode === 'lab') {
        labTime += dt;
        if (labConfig.autoOrbit && !labDragging) {
            labYaw = (labYaw + dt * 11) % 360;
        }
        const yawRad = (labYaw * Math.PI) / 180;
        const pitchRad = (labPitch * Math.PI) / 180;
        const horiz = Math.cos(pitchRad) * labDistance;
        cameraEntity.setPosition(
            Math.sin(yawRad) * horiz,
            Math.max(1.2, Math.sin(pitchRad) * labDistance + 0.6),
            Math.cos(yawRad) * horiz,
        );
        cameraEntity.lookAt(0, labConfig.wallHeight * 0.35 + Math.sin(labTime * 0.6) * 0.04, 0);
        return;
    }

    if (appMode === 'lineup') {
        spectateLineup.update(dt);
        return;
    }

    if (introActive) {
        updateMazeIntro(dt);
        return;
    }

    let spectateLeadingIndex = -1;
    if (appMode === 'spectate') {
        const vw = Math.max(1, window.innerWidth);
        const vh = Math.max(1, window.innerHeight);
        const nowSec = performance.now() * 0.001;
        const nowMs = nowSec * 1000;

        // Read all card/head layout rects in one batch before any DOM writes to prevent layout thrashing
        diceOverlay.refreshHeadRectsIfNeeded(nowMs);

        let leadingDist = Infinity;
        let leadingEuclid = Infinity;
        if (!won) {
            const gx = mover.goalPos.x;
            const gz = mover.goalPos.z;
            for (const racer of spectateRacers) {
                if (racer.index >= activeSpectateCount || racer.mover.won || racer.mover.lost) continue;
                const cell = racer.mover.cell;
                const dist = goalDistMap[cell.y * size + cell.x] ?? Infinity;
                const pos = racer.entity.getPosition();
                const euclid = Math.hypot(pos.x - gx, pos.z - gz);
                if (dist < leadingDist || (dist === leadingDist && euclid < leadingEuclid)) {
                    leadingDist = dist;
                    leadingEuclid = euclid;
                    spectateLeadingIndex = racer.index;
                }
            }
        }

        for (const racer of spectateRacers) {
            if (racer.index >= activeSpectateCount) {
                racer.headCamera.enabled = false;
                continue;
            }
            racer.mover.lookingCompass = !won && racer.runner.isUsingCompass;
            racer.mover.rollingDice = !won && racer.runner.isRollingDice;

            // Sync 3D head portrait viewport rect & live expression
            const rect = diceOverlay.getHeadRect(racer.index);
            if (rect && rect.width > 4 && rect.height > 4 && racer.headCamera.camera) {
                racer.headCamera.enabled = true;
                const rx = rect.left / vw;
                const ry = (vh - rect.bottom) / vh;
                const rw = rect.width / vw;
                const rh = rect.height / vh;
                const rectKey = `${rx.toFixed(4)}|${ry.toFixed(4)}|${rw.toFixed(4)}|${rh.toFixed(4)}`;
                if (rectKey !== racer.lastHeadRectKey) {
                    racer.lastHeadRectKey = rectKey;
                    racer.headRectVec.set(rx, ry, rw, rh);
                    racer.headCamera.camera.rect = racer.headRectVec;
                }
            } else {
                racer.headCamera.enabled = false;
            }

            if (racer.mover.won) {
                racer.headRig?.setPortraitHeadPose(-8 + Math.sin(nowSec * 7) * 6, Math.sin(nowSec * 4) * 14);
            } else if (racer.mover.lost) {
                racer.headRig?.setPortraitHeadPose(18 + Math.sin(nowSec * 2) * 3, Math.sin(nowSec * 1.2) * 6);
            } else if (racer.mover.rollingDice) {
                racer.headRig?.setPortraitHeadPose(-12 + Math.sin(nowSec * 6) * 4, Math.sin(nowSec * 5) * 12);
            } else if (racer.mover.lookingCompass) {
                racer.headRig?.setPortraitHeadPose(14, Math.sin(nowSec * 4.2) * 10);
            } else {
                racer.headRig?.setPortraitHeadPose(
                    Math.sin(nowSec * 2.6 + racer.index) * 3,
                    Math.sin(nowSec * 1.8 + racer.index * 1.7) * 16,
                );
            }

            const rankIdx = spectateFinishOrder.indexOf(racer.index);
            const medalLabels = ['🥇 荣获金牌！', '🥈 荣获银牌！', '🥉 荣获铜牌！'];
            const cell = racer.mover.cell;
            const remaining = goalDistMap[cell.y * size + cell.x] ?? 0;
            const outcome = racer.mover.won ? 'won' : racer.mover.lost ? 'lost' : 'playing';
            const actionText = racer.mover.won
                ? rankIdx >= 0 && activeSpectateCount > 3
                    ? (medalLabels[rankIdx] ?? '🏆 胜利庆祝！')
                    : '🏆 胜利插旗庆祝！'
                : racer.mover.lost
                  ? '😔 输了，坐在地上'
                  : racer.mover.rollingDice
                    ? '🎲 正在掷幸运骰子…'
                    : racer.mover.lookingCompass
                      ? '🧭 查看指南针辨向…'
                      : racer.thought || '探索迷宫中…';
            diceOverlay.updateRacerLive(
                racer.index,
                actionText,
                racer.walkedSteps,
                remaining,
                maze.solutionSteps,
                outcome,
                !won && racer.index === spectateLeadingIndex,
                nowMs,
            );
        }

        // Update 3D hover arrow & real-time shortest-path dashed line
        if (hoveredSpectateRacerIndex !== null && hoveredSpectateRacerIndex < activeSpectateCount) {
            const hovered = spectateRacers[hoveredSpectateRacerIndex];
            if (hovered && hovered.entity.enabled) {
                const pos = hovered.entity.getPosition();
                const headTopY = 1.48 * hovered.params.heightScale;
                hoverArrowRoot.enabled = true;
                if (!spectatePaused) {
                    hoverArrowRoot.setPosition(pos.x, pos.y + headTopY + 0.3 + Math.sin(nowSec * 6) * 0.1, pos.z);
                    hoverArrowRoot.setLocalEulerAngles(0, (nowSec * 90) % 360, 0);
                } else {
                    hoverArrowRoot.setPosition(pos.x, pos.y + headTopY + 0.3, pos.z);
                }

                const cell = hovered.mover.cell;
                const key = `${hovered.index}|${cell.x},${cell.y}|${layoutHex}|${styleParams.floorColor}|${hovered.params.shirtColor}`;
                if (key !== lastHoverPathKey) {
                    lastHoverPathKey = key;
                    rebuildHoverShortestPath(cell.x, cell.y, hovered.params.shirtColor);
                }
            } else {
                clearHoverIndicators();
            }
        } else {
            clearHoverIndicators();
        }
        if (cameraRig.follow) {
            const targetRacer =
                selectedSpectateRacerIndex !== null && selectedSpectateRacerIndex < activeSpectateCount
                    ? spectateRacers[selectedSpectateRacerIndex]
                    : spectateWinnerIndex >= 0
                      ? spectateRacers[spectateWinnerIndex]
                      : spectateLeadingIndex >= 0
                        ? spectateRacers[spectateLeadingIndex]
                        : spectateRacers[0];
            if (targetRacer) {
                cameraRig.player = targetRacer.entity;
                cameraRig.mover = targetRacer.mover;
                if (cameraRig.firstPerson) {
                    targetRacer.character?.setFlashlightPitch(cameraRig.firstPersonPitch);
                }
            }
        }
        if (won) {
            spectateWinTimer += dt;
            if (spectateWinTimer >= 3.0) {
                spectateCleared++;
                if (gameSettings.spectateAutoStyle) {
                    applyCharacterHex(randomCharacterHex());
                    applyMazeStyleHex(randomHex());
                    for (const racer of spectateRacers) {
                        if (racer.index === 0 || racer.index >= activeSpectateCount) continue;
                        applyRacerParams(racer, characterParamsFromHex(randomCharacterHex(), 'auto'));
                    }
                }
                newGame(size);
            }
        } else if (!spectatePaused) {
            for (const racer of spectateRacers) {
                if (racer.index >= activeSpectateCount) continue;
                racer.runner.update(dt);
            }
        }
    }

    if (!started || won || (appMode === 'spectate' && spectatePaused)) return;
    elapsed += dt;
    const tenth = Math.floor(elapsed * 10);
    if (tenth !== lastShownTenth) {
        lastShownTenth = tenth;
        hud.setStats({
            timeSeconds: elapsed,
            steps: getDisplayedSteps(spectateLeadingIndex),
            solutionSteps: maze.solutionSteps,
            cleared: spectateCleared,
        });
    }
});

// Small deterministic hook for manual/automated checks in the devtools console.
interface MazeGameDebug {
    state: () => {
        cellX: number;
        cellY: number;
        steps: number;
        elapsed: number;
        won: boolean;
        size: number;
        solutionSteps: number;
        cameraElevation: number;
        speedMultiplier: number;
        characterHex: string;
        characterParams: CharacterParams;
        mazeLayoutHex: string;
        mazeStyleHex: string;
        mazeStyleParams: MazeStyleParams;
        mazeWalls: { horizontal: string[]; vertical: string[] };
    };
    newMaze: (cells?: number) => void;
    move: (dir: Direction) => void;
    randomCharacter: () => string;
    setCharacterHex: (hex: string) => boolean;
    randomMazeLayout: () => string;
    setMazeLayoutHex: (hex: string) => boolean;
    randomMazeStyle: () => string;
    setMazeStyleHex: (hex: string) => boolean;
}

const debug: MazeGameDebug = {
    state: () => ({
        cellX: mover.cell.x,
        cellY: mover.cell.y,
        steps,
        elapsed,
        won,
        size,
        solutionSteps: maze.solutionSteps,
        cameraElevation: cameraRig.elevation,
        speedMultiplier: mover.speedMultiplier,
        characterHex: characterParams.hex,
        characterParams,
        mazeLayoutHex: layoutHex,
        mazeStyleHex: styleParams.hex,
        mazeStyleParams: styleParams,
        mazeWalls: { horizontal: [...maze.horizontal], vertical: [...maze.vertical] },
    }),
    newMaze: (cells?: number) => newGame(cells ?? size),
    move: (dir) => {
        mover.setDirection(dir, true);
        setTimeout(() => mover.setDirection(dir, false), 220);
    },
    randomCharacter: () => {
        const hex = randomCharacterHex();
        applyCharacterHex(hex);
        return hex;
    },
    setCharacterHex: (hex: string) => applyCharacterHex(hex),
    randomMazeLayout: () => {
        const hex = randomHex();
        newGame(size, hex);
        return hex;
    },
    setMazeLayoutHex: (hex: string) => applyMazeLayoutHex(hex),
    randomMazeStyle: () => {
        const hex = randomHex();
        applyMazeStyleHex(hex);
        return hex;
    },
    setMazeStyleHex: (hex: string) => applyMazeStyleHex(hex),
};
(window as unknown as { mazeGame: MazeGameDebug }).mazeGame = debug;

// Start each game session with a freshly randomized 4-digit HEX character, maze layout, and maze style,
// then present the 3D start screen.
applyCharacterHex(characterParams.hex);
applyMazeStyleHex(styleParams.hex);
newGame(size, layoutHex);
enterMenu();
