import * as THREE from 'three';
import { AssetLibrary } from './assets';
import { GameStateManager } from './state';
import { PlayerController } from './player';
import { HorrorAudio } from './audio';
import { LockerSpot } from './types';
import {
  buildFacelessShadowEntity,
  buildPatientDouble,
  placeInHand,
  buildSmoothPlayerShell,
  FacelessEntityRig,
  PlayerShell,
} from './entityMesh';

export type EntityMode = 'stand' | 'chase' | 'stalk' | 'patrol' | 'investigate';
export type LockerCheckKind = 'rattle' | 'open';

export interface GridNav {
  cellSize: number;
  findPath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[];
  isLineOfSightClear(from: THREE.Vector3, to: THREE.Vector3): boolean;
  isWalkLineClear?(from: THREE.Vector3, to: THREE.Vector3): boolean;
  kindAt?(pos: THREE.Vector3): string;
}

const VISION_COS_HALF_ANGLE = Math.cos(Math.PI / 3); // ±60° forward cone
const PROXIMITY_DETECT_STAND = 2.4;
const PROXIMITY_DETECT_CROUCH = 1.5;
const SEARCH_DURATION = 3.0;
const LOCKER_WITNESS_RANGE = 14.0;
const LOCKER_HABIT_RANGE = 14.0;
const LOCKER_INSPECT_DELAY = 1.0;
const LOCKER_FRONT_ARRIVAL = 0.85;
const TARGET_ARRIVAL_DIST = 1.2;
const FIRST_STARE = 2.0;
const GRACE_RADIUS = 10.0; // the start room and the first step out of its door
const GRACE_KEEP_AWAY = 17.0; // patrol points this close to the start are skipped meanwhile

interface LockerMemoryEntry {
  locker: LockerSpot;
  count: number;
}

interface ActiveLockerCheck {
  locker: LockerSpot;
  kind: LockerCheckKind;
  witnessed: boolean;
  phase: 'approach' | 'inspect';
  timer: number;
}

export class UnknownEntity {
  public group = new THREE.Group();
  public entityCamera: THREE.PerspectiveCamera;
  public mode: EntityMode = 'stand';
  public baseSpeed = 2.4;
  public waypoints: THREE.Vector3[] = [];
  public investigateTarget: THREE.Vector3 | null = null;
  public active = false;

  // Smooth HD 3D silhouette of the player (visible ONLY to Entity's Sightjack eye & Room 308 Mirror!)
  public playerShell = new THREE.Group();
  private shell: PlayerShell | null = null;
  private shellPhase = 0;
  private shellStride = 0;
  private shellCrouch = 0;
  private shellLastPos = new THREE.Vector3();
  private rigs: Partial<Record<'ghost' | 'man', FacelessEntityRig>> = {};
  private assets: AssetLibrary;
  private shellReady: Promise<void>;

  private rig: FacelessEntityRig | null = null;
  private entityEyeGlowLight: THREE.PointLight;
  private rimAuraLight: THREE.PointLight;

  private walkPhase = 0;
  private currentSpeed = 0;
  private velX = 0;
  private velZ = 0;
  private strideBlend = 0; // Smooth 0..1 animation blend for natural start/stop
  private chaseBlend = 0;  // Smooth 0..1 transition between calm patrol & predatory sprint
  private breathTimer = 0;
  private freezeStareTimer = 0; // Uncanny silent pause & head-tilt when spotting you (no jumpscare!)
  private waypointIdx = 0;
  private pathTimer = 0;
  private cachedPath: THREE.Vector3[] = [];
  private cachedPathGoal: THREE.Vector3 | null = null;

  // Perception, search & locker memory state
  private lastSeenPos: THREE.Vector3 | null = null;
  private searching = false;
  private searchTimer = 0;
  private searchLookBaseYaw = 0;
  private lockerMemory = new Map<string, LockerMemoryEntry>();
  private checkedLockerIds = new Set<string>();
  private lockerCheck: ActiveLockerCheck | null = null;
  private trackedInvestigateTarget: THREE.Vector3 | null = null;
  private trackedMode: EntityMode = 'stand';
  private firstMeeting = false; // it stares longer the first time it finds you after you wake
  private grace: { origin: THREE.Vector3; left: number } | null = null;

  private state: GameStateManager;
  private audio: HorrorAudio;
  private onCatchCb: (() => void) | null = null;
  private onAlertCb: ((reason: 'sound' | 'sight') => void) | null = null;
  private onLockerCheckCb: ((kind: LockerCheckKind, locker: LockerSpot) => void) | null = null;

  constructor(
    scene: THREE.Scene,
    assets: AssetLibrary,
    state: GameStateManager,
    audio: HorrorAudio
  ) {
    this.assets = assets;
    this.state = state;
    this.audio = audio;
    this.group.visible = false;

    const aspect =
      typeof window !== 'undefined'
        ? window.innerWidth / Math.max(1, window.innerHeight)
        : 16 / 9;

    // Real-time 3D camera mounted at Entity's looming 2.02m height, angled slightly downward over corridors!
    this.entityCamera = new THREE.PerspectiveCamera(76, aspect, 0.08, 95);
    this.entityCamera.position.set(0, 2.02, 0.30);
    this.entityCamera.rotation.order = 'YXZ';
    this.entityCamera.rotation.set(-0.09, Math.PI, 0);
    this.group.add(this.entityCamera);

    // Crisp cold nocturnal night-vision illumination ONLY enabled during offscreen Entity Sightjack pass
    this.entityEyeGlowLight = new THREE.PointLight(0xb2d4f0, 16.0, 34, 1.1);
    this.entityEyeGlowLight.position.set(0, 2.0, 0.55);
    this.entityEyeGlowLight.visible = false;
    this.group.add(this.entityEyeGlowLight);

    // Soft cold uncanny rim light placed slightly farther so the pale face never blows out white!
    this.rimAuraLight = new THREE.PointLight(0x88a2bd, 1.1, 4.5, 1.6);
    this.rimAuraLight.position.set(0, 1.92, 0.95);
    this.group.add(this.rimAuraLight);

    scene.add(this.group);

    // The patient's own body: room 308 mirror and the sightjack view only
    this.shellReady = this.loadShell();
    this.playerShell.visible = false;
    scene.add(this.playerShell);
  }

  public setAspect(aspect: number): void {
    this.entityCamera.aspect = aspect;
    this.entityCamera.updateProjectionMatrix();
  }

  private async loadShell(): Promise<void> {
    this.shell = await buildSmoothPlayerShell();
    this.playerShell.add(this.shell.group);
  }

  public syncPlayerShell(player: PlayerController, heartPulse = 0): void {
    this.playerShell.position.copy(player.pos);
    this.playerShell.rotation.y = player.yaw + Math.PI;
    const shell = this.shell;
    if (!shell) return;
    this.poseShell(shell, player);

    // Pulse the living crimson heartbeat inside your silhouette + Sightjack X-ray ring!
    shell.heartCore.scale.setScalar(0.85 + heartPulse * 0.55);
    shell.heartCore.material.opacity = 0.65 + heartPulse * 0.35;
    shell.heartLight.intensity = 1.6 + heartPulse * 3.2;
    shell.sightjackRing.scale.setScalar(0.95 + heartPulse * 0.65);
    (shell.sightjackRing.material as THREE.MeshBasicMaterial).opacity = 0.35 + heartPulse * 0.45;

    // Identity Erosion visual effect on YOUR OWN reflection: grows more translucent as senses transfer!
    const erosion = this.state.erosionStage() / 5.0;
    const fading = erosion > 0.05;
    for (const mat of shell.materials) {
      mat.transparent = fading;
      mat.opacity = Math.max(0.28, 1.0 - erosion * 0.65);
    }
  }

  /** Walks, crouches and carries the flashlight the way the player really does. */
  private poseShell(shell: PlayerShell, player: PlayerController): void {
    const { parts } = shell;
    const moved = Math.hypot(player.pos.x - this.shellLastPos.x, player.pos.z - this.shellLastPos.z);
    this.shellLastPos.copy(player.pos);
    // Doors, scene changes and lockers move the player without a single step.
    const walked = moved < 0.4 ? moved : 0;
    this.shellPhase += walked * 3.4;
    this.shellStride += (Math.min(1, walked * 40) - this.shellStride) * 0.16;
    this.shellCrouch += ((player.crouching ? 1 : 0) - this.shellCrouch) * 0.2;

    const s = Math.sin(this.shellPhase) * this.shellStride;
    const cr = this.shellCrouch;
    const hold = player.held === 'flash' ? 1 : 0;
    const kneeL = Math.max(0, Math.sin(this.shellPhase - 0.7)) * this.shellStride * 0.7;
    const kneeR = Math.max(0, -Math.sin(this.shellPhase - 0.7)) * this.shellStride * 0.7;
    const swing = 0.5 - cr * 0.22;
    parts.LegL.rotation.x = -s * swing - cr * 1.25;
    parts.LegR.rotation.x = s * swing - cr * 1.25;
    parts.ShinL.rotation.x = kneeL + cr * 2.05;
    parts.ShinR.rotation.x = kneeR + cr * 2.05;
    parts.FootL.rotation.x = -cr * 0.8;
    parts.FootR.rotation.x = -cr * 0.8;
    shell.group.position.y = -0.4 * cr;
    parts.Body.rotation.x = 0.05 * this.shellStride + cr * 0.38;
    parts.Body.rotation.y = s * 0.09;
    parts.Head.rotation.x = -cr * 0.3 - player.pitch * 0.6;
    parts.ArmL.rotation.x = s * 0.42 - cr * 0.45;
    parts.ForeL.rotation.x = -0.12 - cr * 0.7;
    parts.ArmR.rotation.x = hold ? -0.42 - cr * 0.3 : -s * 0.42 - cr * 0.45;
    parts.ForeR.rotation.x = hold ? -1.05 : -0.12 - cr * 0.7;

    shell.torch.visible = hold === 1;
    if (hold) placeInHand(shell.grip, shell.torch);
  }

  public onCatch(cb: () => void): void {
    this.onCatchCb = cb;
  }

  public onAlert(cb: (reason: 'sound' | 'sight') => void): void {
    this.onAlertCb = cb;
  }

  public onLockerCheck(cb: (kind: LockerCheckKind, locker: LockerSpot) => void): void {
    this.onLockerCheckCb = cb;
  }

  public resetMemory(): void {
    this.lockerMemory.clear();
    this.checkedLockerIds.clear();
    this.lockerCheck = null;
  }

  public noteLockerEntered(
    locker: LockerSpot,
    _player: PlayerController,
    nav: GridNav
  ): void {
    const prev = this.lockerMemory.get(locker.id);
    const count = (prev?.count ?? 0) + 1;
    this.lockerMemory.set(locker.id, { locker, count });

    if (!this.group.visible || this.mode !== 'chase') return;

    const dx = locker.exitPos.x - this.group.position.x;
    const dz = locker.exitPos.z - this.group.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > LOCKER_WITNESS_RANGE) return;

    if (dist > PROXIMITY_DETECT_STAND && dist > 0.001) {
      const yaw = this.group.rotation.y;
      const dot = (Math.sin(yaw) * dx + Math.cos(yaw) * dz) / dist;
      if (dot < VISION_COS_HALF_ANGLE) return;
    }

    const eyeFrom = new THREE.Vector3(this.group.position.x, 1.7, this.group.position.z);
    const lockerView = new THREE.Vector3(locker.exitPos.x, 1.5, locker.exitPos.z);
    if (!nav.isLineOfSightClear(eyeFrom, lockerView)) return;

    this.lockerCheck = {
      locker,
      kind: 'open',
      witnessed: true,
      phase: 'approach',
      timer: 0,
    };
    this.searching = false;
    this.searchTimer = 0;
    this.freezeStareTimer = 0;
    this.lastSeenPos = locker.exitPos.clone();
    this.cachedPath = [];
    this.cachedPathGoal = null;
  }

  public async setup(kind: 'ghost' | 'man' = 'ghost'): Promise<void> {
    await this.shellReady;
    let rig = this.rigs[kind];
    if (!rig) {
      rig =
        kind === 'man'
          ? await buildPatientDouble(await this.assets.instantiateModel('lantern'))
          : await buildFacelessShadowEntity();
      // Two callers may have waited for the same model; keep the first one that finished.
      rig = this.rigs[kind] ??= rig;
    }
    if (this.rig !== rig) {
      this.rig?.root.removeFromParent();
      this.rig = rig;
      this.group.add(rig.root);
    }
    await this.refreshStolenTrophies();
  }

  /** Updates the grafted living human parts on the Faceless Shadow Entity! */
  public async refreshStolenTrophies(): Promise<void> {
    // The double on the bridge is you, whole: none of your stolen parts belong on it.
    if (!this.rig || this.rig.carried) return;
    this.rig.eyeGroup.visible = this.state.hasLost('eye');
    this.rig.earGroup.visible = this.state.hasLost('ear');
    this.rig.flashlightGroup.visible = this.state.hasLost('flashlight');

    // As it steals more senses (0..5), its pale blank face warms subtly from corpse-ash toward eerie living skin tone!
    const e = this.state.erosionStage() / 5.0;
    // Dark on purpose: the flashlight would burn a normal skin tone out to plain white.
    this.rig.faceMat.color.setRGB(0.32 + e * 0.05, 0.31 + e * 0.02, 0.3);
    this.rig.setLiving('arm', this.state.hasLost('arm'));
    this.rig.setLiving('leg', this.state.hasLost('leg'));
  }

  public getStolenBeamWorldRay(): { origin: THREE.Vector3; dir: THREE.Vector3 } | null {
    if (!this.group.visible || !this.rig || !this.rig.flashlightGroup.visible) return null;
    const origin = new THREE.Vector3();
    const target = new THREE.Vector3();
    this.rig.stolenSpot.getWorldPosition(origin);
    this.rig.stolenSpotTarget.getWorldPosition(target);
    return { origin, dir: target.sub(origin).normalize() };
  }

  public setMirrorGlow(on: boolean): void {
    if (this.shell) this.shell.mirrorLight.intensity = on ? 9 : 0;
  }

  public setEyeRenderGlow(on: boolean): void {
    this.entityEyeGlowLight.visible = on;
    // Hide the Entity's own head/hair/mist during offscreen Sightjack pass so the lens is 100% unobstructed!
    if (this.rig) {
      this.rig.root.visible = !on;
    }
    // Show through-wall pulsing crimson player silhouette ONLY during Sightjack (never in Room 308 Mirror!)
    if (this.shell) {
      this.shell.sightjackAura.visible = on;
    }
  }

  /** Computes player's relative direction inside the Entity's field of view for crisp Sightjack spatial orientation */
  public getPlayerRelativeInfo(playerPos: THREE.Vector3): {
    dist: number;
    rel: 'front' | 'left' | 'right' | 'back';
  } {
    const dx = playerPos.x - this.group.position.x;
    const dz = playerPos.z - this.group.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.01) return { dist: 0, rel: 'front' };
    // Entity faces +Z in local space => world forward is (sin(yaw), cos(yaw))
    const yaw = this.group.rotation.y;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const nx = dx / dist;
    const nz = dz / dist;
    const dot = fx * nx + fz * nz;
    // Camera right vector when looking along (fx, fz) is (-fz, fx)
    const rightDot = -fz * nx + fx * nz;
    if (dot > 0.52) return { dist, rel: 'front' };
    if (dot < -0.52) return { dist, rel: 'back' };
    return { dist, rel: rightDot >= 0 ? 'right' : 'left' };
  }

  /**
   * Fair start: until you have left the place you woke up in, and for `seconds` after that,
   * it neither notices nor catches you and its patrol stays away from there.
   */
  public startGrace(origin: THREE.Vector3, seconds: number): void {
    this.grace = { origin: origin.clone(), left: seconds };
    this.firstMeeting = true;
  }

  public get inGrace(): boolean {
    return this.grace !== null;
  }

  /** Stands and stares before it starts moving, so its arrival can be seen and answered. */
  public holdStare(seconds: number): void {
    this.freezeStareTimer = seconds;
  }

  private tickGrace(dt: number, player: PlayerController): void {
    if (!this.grace) return;
    const { origin } = this.grace;
    if (Math.hypot(player.pos.x - origin.x, player.pos.z - origin.z) > GRACE_RADIUS) this.grace.left -= dt;
    if (this.grace.left <= 0) this.grace = null;
  }

  private patrolPointAllowed(point: THREE.Vector3): boolean {
    if (!this.grace) return true;
    const { origin } = this.grace;
    return Math.hypot(point.x - origin.x, point.z - origin.z) > GRACE_KEEP_AWAY;
  }

  public showAt(pos: THREE.Vector3, mode: EntityMode = 'stand', lookAt?: THREE.Vector3): void {
    this.grace = null;
    this.firstMeeting = false;
    this.group.position.copy(pos);
    this.mode = mode;
    this.group.visible = true;
    this.active = true;
    this.waypointIdx = 0;
    this.investigateTarget = null;
    this.trackedInvestigateTarget = null;
    this.trackedMode = mode;
    this.lastSeenPos = mode === 'chase' && lookAt ? lookAt.clone() : null;
    this.searching = false;
    this.searchTimer = mode === 'chase' || mode === 'investigate' ? SEARCH_DURATION : 0;
    this.lockerCheck = null;
    this.checkedLockerIds.clear();
    this.cachedPath = [];
    this.cachedPathGoal = null;
    this.velX = 0;
    this.velZ = 0;
    this.currentSpeed = 0;
    this.strideBlend = 0;
    this.freezeStareTimer = 0;
    if (lookAt) this.face(lookAt);
  }

  public hide(): void {
    this.grace = null;
    this.group.visible = false;
    this.active = false;
    this.mode = 'stand';
    this.investigateTarget = null;
    this.trackedInvestigateTarget = null;
    this.trackedMode = 'stand';
    this.lastSeenPos = null;
    this.searching = false;
    this.searchTimer = 0;
    this.lockerCheck = null;
    this.checkedLockerIds.clear();
    this.cachedPath = [];
    this.cachedPathGoal = null;
  }

  public face(target: THREE.Vector3): void {
    const dx = target.x - this.group.position.x;
    const dz = target.z - this.group.position.z;
    this.group.rotation.y = Math.atan2(dx, dz);
  }

  public distTo(pos: THREE.Vector3): number {
    return Math.hypot(this.group.position.x - pos.x, this.group.position.z - pos.z);
  }

  public setJawOpen(_amount: number): void {
    // Faceless entity has no mouth — eerie silent stare instead!
  }

  private isSeenByPlayer(player: PlayerController, nav: GridNav): boolean {
    if (player.hiddenLocker) return false;
    const eyePos = player.camera.position;
    const myChest = new THREE.Vector3(
      this.group.position.x,
      this.group.position.y + 1.55,
      this.group.position.z
    );
    const toMe = myChest.clone().sub(eyePos);
    const dist = toMe.length();
    if (dist > 22) return false;
    const dot = player.forward().dot(toMe.normalize());
    if (dot < 0.68) return false;
    return nav.isLineOfSightClear(eyePos, myChest);
  }

  private canSeePlayer(
    player: PlayerController,
    nav: GridNav
  ): boolean {
    if (player.hiddenLocker || this.grace) return false;
    const hasEye = this.state.hasLost('eye');
    const flashFactor = player.flashOn ? 1.4 : 0.45;
    const crouchFactor = player.crouching ? 0.68 : 1.0;
    const sightRange = (hasEye ? 15.5 : 9.0) * flashFactor * crouchFactor;
    const proximityRange = player.crouching ? PROXIMITY_DETECT_CROUCH : PROXIMITY_DETECT_STAND;

    const dx = player.pos.x - this.group.position.x;
    const dz = player.pos.z - this.group.position.z;
    const dist = Math.hypot(dx, dz);

    const withinProximity = dist <= proximityRange;
    if (!withinProximity) {
      if (dist >= sightRange) return false;
      if (dist > 0.001) {
        const yaw = this.group.rotation.y;
        const dot = (Math.sin(yaw) * dx + Math.cos(yaw) * dz) / dist;
        if (dot < VISION_COS_HALF_ANGLE) return false;
      }
    }

    return nav.isLineOfSightClear(
      new THREE.Vector3(this.group.position.x, 1.7, this.group.position.z),
      new THREE.Vector3(player.pos.x, player.eyeHeight, player.pos.z)
    );
  }

  private canHearPlayer(player: PlayerController, hasEar: boolean): boolean {
    if (this.grace) return false;
    const hearRange = hasEar ? 28.0 : 12.5;
    const noiseDist = Math.hypot(
      this.group.position.x - player.lastNoisePos.x,
      this.group.position.z - player.lastNoisePos.z
    );
    const threshold = hasEar ? 0.2 : 0.52;
    return player.noiseLevel > threshold && noiseDist < hearRange * player.noiseLevel;
  }

  private pickNextHabitLocker(origin: THREE.Vector3): { locker: LockerSpot; kind: LockerCheckKind } | null {
    if (this.grace) return null;
    let best: LockerMemoryEntry | null = null;
    let bestDist = Infinity;

    for (const entry of this.lockerMemory.values()) {
      if (entry.count < 2) continue;
      if (this.checkedLockerIds.has(entry.locker.id)) continue;
      const d = Math.hypot(
        entry.locker.exitPos.x - origin.x,
        entry.locker.exitPos.z - origin.z
      );
      if (d > LOCKER_HABIT_RANGE) continue;
      if (!best || entry.count > best.count || (entry.count === best.count && d < bestDist)) {
        best = entry;
        bestDist = d;
      }
    }

    if (!best) return null;
    return {
      locker: best.locker,
      kind: best.count === 2 ? 'rattle' : 'open',
    };
  }

  private beginHabitLockerCheck(locker: LockerSpot, kind: LockerCheckKind): void {
    this.mode = 'investigate';
    this.searching = false;
    this.searchTimer = 0;
    this.checkedLockerIds.add(locker.id);
    this.lockerCheck = {
      locker,
      kind,
      witnessed: false,
      phase: 'approach',
      timer: 0,
    };
    this.investigateTarget = locker.exitPos.clone();
    this.cachedPath = [];
    this.cachedPathGoal = null;
  }

  private returnToPatrol(): void {
    this.mode = this.waypoints.length > 0 ? 'patrol' : 'stand';
    this.investigateTarget = null;
    this.lastSeenPos = null;
    this.searching = false;
    this.searchTimer = 0;
    this.lockerCheck = null;
    this.checkedLockerIds.clear();
    this.cachedPath = [];
    this.cachedPathGoal = null;
  }

  private startChaseOnSight(player: PlayerController, dist: number, triggerAlert: boolean): void {
    this.mode = 'chase';
    this.lastSeenPos = player.pos.clone();
    this.searching = false;
    this.searchTimer = SEARCH_DURATION;
    this.lockerCheck = null;
    this.checkedLockerIds.clear();
    if (this.firstMeeting) {
      this.firstMeeting = false;
      this.freezeStareTimer = FIRST_STARE;
    }
    if (triggerAlert) {
      // ZERO jumpscare sting! Instead: a quiet, chilling low hum & silent uncanny pause as it locks onto you!
      this.audio.play('riser', 0.32, 0.74, true);
      this.audio.play3D('ghost_breath', this.group.position, player.pos, 18, 0.42);
      if (dist > 5.2) {
        this.freezeStareTimer = Math.max(this.freezeStareTimer, 0.72);
      }
      this.onAlertCb?.('sight');
    }
  }

  private triggerCatchNow(): void {
    this.mode = 'stand';
    this.velX = 0;
    this.velZ = 0;
    this.currentSpeed = 0;
    this.searching = false;
    this.searchTimer = 0;
    this.lockerCheck = null;
    this.checkedLockerIds.clear();
    this.trackedMode = 'stand';
    this.trackedInvestigateTarget = this.investigateTarget;
    this.onCatchCb?.();
  }

  public update(
    dt: number,
    player: PlayerController,
    nav: GridNav,
    time: number
  ): void {
    if (!this.group.visible || !this.rig) return;

    const hasEar = this.state.hasLost('ear');
    const hasLeg = this.state.hasLost('leg');
    const hasArm = this.state.hasLost('arm');
    const humanized = this.state.erosionStage() >= 3;

    // Animate curling black shadow-mist aura continuously rising off its body!
    const mistAttr = this.rig.mistPoints.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < mistAttr.count; i++) {
      let y = mistAttr.getY(i) + dt * (0.28 + (i % 5) * 0.05);
      if (y > 2.18) y = 0.08;
      const swirl = Math.sin(time * 1.4 + i) * 0.0025;
      mistAttr.setX(i, mistAttr.getX(i) + swirl);
      mistAttr.setY(i, y);
    }
    mistAttr.needsUpdate = true;

    // Sweep stolen flashlight beam calmly down dark corridors
    if (this.rig.flashlightGroup.visible) {
      const sweep = this.mode === 'chase' ? Math.sin(time * 4.2) * 0.22 : Math.sin(time * 1.15) * 0.48;
      this.rig.flashlightGroup.rotation.y = sweep;
      this.rig.stolenSpotTarget.position.set(0, -0.5, 7.5);
    }

    let moving = false;
    const dist = this.distTo(player.pos);

    if (this.mode !== 'stand' && player.control) {
      this.tickGrace(dt, player);
      // Detect external overrides from game.ts (e.g., Q-sync overload or loud breaker/drawer events)
      const externalTargetChanged = this.investigateTarget !== this.trackedInvestigateTarget;
      const externalModeChanged = this.mode !== this.trackedMode;
      if (externalTargetChanged || externalModeChanged) {
        if (this.mode === 'chase') {
          if (externalTargetChanged && this.investigateTarget) {
            this.lastSeenPos = this.investigateTarget.clone();
            this.searching = false;
            this.searchTimer = SEARCH_DURATION;
            this.lockerCheck = null;
            this.checkedLockerIds.clear();
            this.cachedPath = [];
            this.cachedPathGoal = null;
          } else if (!this.lastSeenPos) {
            this.lastSeenPos = (this.investigateTarget ?? player.pos).clone();
            this.searching = false;
            this.searchTimer = SEARCH_DURATION;
          }
        } else if (this.mode === 'investigate') {
          if (externalTargetChanged && this.investigateTarget) {
            this.searching = false;
            this.searchTimer = SEARCH_DURATION;
            this.lockerCheck = null;
            this.checkedLockerIds.clear();
            this.cachedPath = [];
            this.cachedPathGoal = null;
          }
        } else {
          this.searching = false;
          this.searchTimer = 0;
          this.lastSeenPos = null;
          this.lockerCheck = null;
          this.checkedLockerIds.clear();
        }
      }

      let target: THREE.Vector3 | null = null;
      const legBonus = hasLeg ? 1.13 : 1.0;
      let moveSpeed = this.baseSpeed * legBonus;
      let facingLookPoint: THREE.Vector3 | null = null;

      if (this.lockerCheck) {
        const lc = this.lockerCheck;
        if (lc.witnessed) {
          // Player escaped the witnessed locker before it was opened -> resume normal chase
          if (player.hiddenLocker?.id !== lc.locker.id) {
            this.lockerCheck = null;
            this.mode = 'chase';
            this.lastSeenPos = this.canSeePlayer(player, nav)
              ? player.pos.clone()
              : lc.locker.exitPos.clone();
            this.searching = false;
            this.searchTimer = SEARCH_DURATION;
            target = this.lastSeenPos;
            moveSpeed = this.baseSpeed * legBonus;
          } else if (lc.phase === 'approach') {
            target = lc.locker.exitPos;
            moveSpeed = this.baseSpeed * legBonus;
            if (this.distTo(lc.locker.exitPos) <= LOCKER_FRONT_ARRIVAL) {
              lc.phase = 'inspect';
              lc.timer = LOCKER_INSPECT_DELAY;
              target = null;
              facingLookPoint = lc.locker.pos;
            }
          } else {
            target = null;
            facingLookPoint = lc.locker.pos;
            lc.timer -= dt;
            if (lc.timer <= 0) {
              const checkedLocker = lc.locker;
              this.lockerCheck = null;
              this.onLockerCheckCb?.('open', checkedLocker);
              if (player.hiddenLocker?.id === checkedLocker.id) {
                this.triggerCatchNow();
                return;
              }
              this.returnToPatrol();
            }
          }
        } else {
          // Habit-driven locker check (unwitnessed 2nd warning or 3rd+ open)
          if (this.canSeePlayer(player, nav)) {
            this.startChaseOnSight(player, dist, true);
            target = this.lastSeenPos;
            moveSpeed = this.baseSpeed * legBonus;
          } else if (lc.phase === 'approach') {
            if (this.canHearPlayer(player, hasEar)) {
              this.lockerCheck = null;
              this.investigateTarget = player.lastNoisePos.clone();
              this.searching = false;
              this.searchTimer = SEARCH_DURATION;
              this.checkedLockerIds.clear();
              this.audio.play3D('whisper', this.group.position, player.pos, 26, 0.78);
              this.onAlertCb?.('sound');
              target = this.investigateTarget;
              moveSpeed = (hasEar ? 3.55 : 2.95) * legBonus;
            } else {
              target = lc.locker.exitPos;
              moveSpeed = (hasEar ? 3.55 : 2.95) * legBonus;
              if (this.distTo(lc.locker.exitPos) <= LOCKER_FRONT_ARRIVAL) {
                lc.phase = 'inspect';
                lc.timer = LOCKER_INSPECT_DELAY;
                target = null;
                facingLookPoint = lc.locker.pos;
              }
            }
          } else {
            target = null;
            facingLookPoint = lc.locker.pos;
            lc.timer -= dt;
            if (lc.timer <= 0) {
              const checkedLocker = lc.locker;
              const liveCount = this.lockerMemory.get(checkedLocker.id)?.count ?? (lc.kind === 'open' ? 3 : 2);
              const kind: LockerCheckKind = liveCount >= 3 ? 'open' : 'rattle';
              this.lockerCheck = null;
              this.onLockerCheckCb?.(kind, checkedLocker);
              if (kind === 'open' && player.hiddenLocker?.id === checkedLocker.id) {
                this.triggerCatchNow();
                return;
              }
              if (kind === 'rattle') {
                this.returnToPatrol();
              } else {
                const nextHabit = this.pickNextHabitLocker(this.group.position);
                if (nextHabit) {
                  this.beginHabitLockerCheck(nextHabit.locker, nextHabit.kind);
                  target = nextHabit.locker.exitPos;
                  moveSpeed = (hasEar ? 3.55 : 2.95) * legBonus;
                } else {
                  this.returnToPatrol();
                }
              }
            }
          }
        }
      } else if (this.mode === 'patrol' || this.mode === 'investigate') {
        if (this.canSeePlayer(player, nav)) {
          this.startChaseOnSight(player, dist, true);
          target = this.lastSeenPos;
          moveSpeed = this.baseSpeed * legBonus;
        } else if (this.canHearPlayer(player, hasEar)) {
          const wasInvestigating = this.mode === 'investigate' && !this.searching;
          this.investigateTarget = player.lastNoisePos.clone();
          this.mode = 'investigate';
          this.searching = false;
          this.searchTimer = SEARCH_DURATION;
          this.checkedLockerIds.clear();
          if (!wasInvestigating) {
            this.onAlertCb?.('sound');
            this.audio.play3D('whisper', this.group.position, player.pos, 26, 0.78);
          }
          target = this.investigateTarget;
          moveSpeed = (hasEar ? 3.55 : 2.95) * legBonus;
        } else if (this.mode === 'investigate') {
          moveSpeed = (hasEar ? 3.55 : 2.95) * legBonus;
          if (!this.searching) {
            target = this.investigateTarget;
            if (!target || this.distTo(target) < TARGET_ARRIVAL_DIST) {
              this.searching = true;
              this.searchTimer = SEARCH_DURATION;
              this.searchLookBaseYaw = this.group.rotation.y;
              target = null;
            }
          } else {
            target = null;
            this.searchTimer -= dt;
            if (this.searchTimer <= 0) {
              const habit = this.pickNextHabitLocker(this.group.position);
              if (habit) {
                this.beginHabitLockerCheck(habit.locker, habit.kind);
                target = habit.locker.exitPos;
              } else {
                this.returnToPatrol();
              }
            }
          }
        } else if (this.mode === 'patrol' && this.waypoints.length > 0) {
          const wp = this.waypoints[this.waypointIdx % this.waypoints.length];
          if (this.distTo(wp) < 1.1) {
            this.waypointIdx = (this.waypointIdx + 1) % this.waypoints.length;
          }
          for (let i = 0; i < this.waypoints.length; i++) {
            if (this.patrolPointAllowed(this.waypoints[this.waypointIdx % this.waypoints.length])) break;
            this.waypointIdx = (this.waypointIdx + 1) % this.waypoints.length;
          }
          const next = this.waypoints[this.waypointIdx % this.waypoints.length];
          target = this.patrolPointAllowed(next) ? next : null;
          moveSpeed = 2.35 * legBonus;
        }
      } else if (this.mode === 'chase') {
        const seesNow = this.canSeePlayer(player, nav);
        if (seesNow) {
          this.lastSeenPos = player.pos.clone();
          this.searching = false;
          this.searchTimer = SEARCH_DURATION;
          target = this.lastSeenPos;
          moveSpeed = this.baseSpeed * legBonus;
        } else if (this.searching) {
          // Searching at lastSeenPos for ~3s: sound can still redirect us
          if (this.canHearPlayer(player, hasEar)) {
            this.investigateTarget = player.lastNoisePos.clone();
            this.mode = 'investigate';
            this.searching = false;
            this.searchTimer = SEARCH_DURATION;
            this.checkedLockerIds.clear();
            this.onAlertCb?.('sound');
            this.audio.play3D('whisper', this.group.position, player.pos, 26, 0.78);
            target = this.investigateTarget;
            moveSpeed = (hasEar ? 3.55 : 2.95) * legBonus;
          } else {
            target = null;
            this.searchTimer -= dt;
            if (this.searchTimer <= 0) {
              const habit = this.pickNextHabitLocker(this.group.position);
              if (habit) {
                this.beginHabitLockerCheck(habit.locker, habit.kind);
                target = habit.locker.exitPos;
                moveSpeed = (hasEar ? 3.55 : 2.95) * legBonus;
              } else {
                this.returnToPatrol();
              }
            }
          }
        } else {
          // Lost sight during chase: go only to lastSeenPos, never cheat to live player.pos
          if (this.canHearPlayer(player, hasEar) && !player.hiddenLocker) {
            this.lastSeenPos = player.lastNoisePos.clone();
          }
          target = this.lastSeenPos;
          moveSpeed = this.baseSpeed * legBonus;
          if (
            this.freezeStareTimer <= 0 &&
            (!target || this.distTo(target) < TARGET_ARRIVAL_DIST)
          ) {
            this.searching = true;
            this.searchTimer = SEARCH_DURATION;
            this.searchLookBaseYaw = this.group.rotation.y;
            target = null;
          }
        }
      } else if (this.mode === 'stalk') {
        const seen = this.isSeenByPlayer(player, nav);
        if (!seen) {
          target = player.pos;
          moveSpeed = this.baseSpeed * legBonus;
        }
      }

      let desiredVx = 0;
      let desiredVz = 0;

      // Uncanny silent stare: pauses motionless for ~0.7s while smoothly turning & tilting its pale blank head at you!
      if (this.freezeStareTimer > 0) {
        this.freezeStareTimer -= dt;
        const lookAt = this.lastSeenPos ?? player.pos;
        const desiredYaw = Math.atan2(
          lookAt.x - this.group.position.x,
          lookAt.z - this.group.position.z
        );
        let diff = desiredYaw - this.group.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.group.rotation.y += diff * Math.min(1, dt * 6.5);
        target = null;
      } else if (facingLookPoint) {
        const desiredYaw = Math.atan2(
          facingLookPoint.x - this.group.position.x,
          facingLookPoint.z - this.group.position.z
        );
        let diff = desiredYaw - this.group.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.group.rotation.y += diff * Math.min(1, dt * 7.0);
      } else if (this.searching && !target) {
        const elapsedSearch = SEARCH_DURATION - this.searchTimer;
        const desiredYaw = this.searchLookBaseYaw + Math.sin(elapsedSearch * 2.1) * 0.95;
        let diff = desiredYaw - this.group.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.group.rotation.y += diff * Math.min(1, dt * 5.0);
      }

      if (target) {
        const fromPt = new THREE.Vector3(this.group.position.x, 1.4, this.group.position.z);
        const toPt = new THREE.Vector3(target.x, 1.4, target.z);
        const directClear =
          this.distTo(target) < 16 &&
          (nav.isWalkLineClear
            ? nav.isWalkLineClear(fromPt, toPt)
            : nav.isLineOfSightClear(fromPt, toPt));

        let nextPt = target;
        if (!directClear) {
          this.pathTimer -= dt;
          const goalMoved =
            !this.cachedPathGoal || this.cachedPathGoal.distanceTo(target) > 0.8;
          if (this.pathTimer <= 0 || this.cachedPath.length === 0 || goalMoved) {
            this.cachedPath = nav.findPath(this.group.position, target);
            this.cachedPathGoal = target.clone();
            this.pathTimer = 0.22;
          }
          if (this.cachedPath.length > 1) {
            nextPt = this.cachedPath[1];
          }
        } else {
          this.cachedPath = [];
          this.cachedPathGoal = null;
        }

        const dx = nextPt.x - this.group.position.x;
        const dz = nextPt.z - this.group.position.z;
        const dLen = Math.hypot(dx, dz);
        if (dLen > 0.1) {
          const arriveFactor =
            this.mode === 'chase' && !this.lockerCheck ? 1.0 : Math.min(1.0, dLen / 0.85);
          desiredVx = (dx / dLen) * moveSpeed * arriveFactor;
          desiredVz = (dz / dLen) * moveSpeed * arriveFactor;
        }
      }

      // Smooth inertial acceleration & deceleration (zero robotic instant snaps!)
      const accelRate = this.mode === 'chase' ? 7.5 : 5.5;
      const kVel = Math.min(1, dt * accelRate);
      this.velX += (desiredVx - this.velX) * kVel;
      this.velZ += (desiredVz - this.velZ) * kVel;
      this.currentSpeed = Math.hypot(this.velX, this.velZ);

      if (this.currentSpeed > 0.06) {
        this.group.position.x += this.velX * dt;
        this.group.position.z += this.velZ * dt;

        const faceX =
          this.mode === 'chase' && !this.searching && !this.lockerCheck && dist < 3.5 && this.canSeePlayer(player, nav)
            ? player.pos.x - this.group.position.x
            : this.velX;
        const faceZ =
          this.mode === 'chase' && !this.searching && !this.lockerCheck && dist < 3.5 && this.canSeePlayer(player, nav)
            ? player.pos.z - this.group.position.z
            : this.velZ;
        const desiredYaw = Math.atan2(faceX, faceZ);
        let diff = desiredYaw - this.group.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.group.rotation.y += diff * Math.min(1, dt * (this.mode === 'chase' ? 9.5 : 6.0));
        moving = true;
      }

      this.breathTimer -= dt;
      if (this.breathTimer <= 0 && dist < 14) {
        this.breathTimer = 2.8 + Math.random() * 1.8;
        this.audio.play3D('ghost_breath', this.group.position, player.pos, 14, 0.48);
      }

      const catchRadius = hasArm ? 1.5 : 1.05;
      if (
        !player.hiddenLocker &&
        !this.grace &&
        this.freezeStareTimer <= 0 &&
        dist < catchRadius &&
        (this.mode === 'chase' || this.mode === 'stalk' || this.mode === 'investigate') &&
        nav.isLineOfSightClear(
          new THREE.Vector3(this.group.position.x, 1.5, this.group.position.z),
          new THREE.Vector3(player.pos.x, player.eyeHeight, player.pos.z)
        )
      ) {
        this.triggerCatchNow();
        return;
      }

      this.trackedInvestigateTarget = this.investigateTarget;
      this.trackedMode = this.mode;
    } else {
      // Smoothly bleed speed down when standing/frozen
      this.velX *= Math.max(0, 1 - dt * 10);
      this.velZ *= Math.max(0, 1 - dt * 10);
      this.currentSpeed = Math.hypot(this.velX, this.velZ);
      this.trackedInvestigateTarget = this.investigateTarget;
      this.trackedMode = this.mode;
    }

    // Advance stride phase strictly proportional to ACTUAL ground speed (eliminates foot-sliding!)
    if (this.currentSpeed > 0.12) {
      const prevPhase = this.walkPhase;
      const strideRate = this.mode === 'chase' ? 2.35 : 2.05;
      this.walkPhase += this.currentSpeed * dt * strideRate;
      // Trigger footstep SFX on the EXACT frame each foot plants on the ground!
      if (Math.floor(this.walkPhase / Math.PI) !== Math.floor(prevPhase / Math.PI)) {
        const chasing = this.mode === 'chase';
        const snd =
          this.mode === 'stalk'
            ? 'ghost_drag'
            : humanized // it walks with your own feet now
            ? chasing ? 'step_run' : 'step'
            : chasing ? 'ghost_run' : 'ghost_step';
        const at = this.group.position;
        const pitch = 0.92 + Math.random() * 0.16;
        this.audio.play3D(snd, at, player.pos, 24, chasing ? 1.15 : 1.05, pitch);
        const floor = nav.kindAt?.(at);
        if (floor === 's' || floor === 'w') this.audio.play3D('step_wet', at, player.pos, 20, 0.45, pitch);
        else if (floor === 'b') this.audio.play3D('plank_creak', at, player.pos, 24, 0.5, pitch);
      }
    }

    // Smooth camera bob for the Entity's live Sightjack view synced to real stride!
    const bobWeight = Math.min(1, this.currentSpeed / 2.2);
    this.entityCamera.position.y =
      1.98 +
      (Math.abs(Math.sin(this.walkPhase)) * 0.052 - 0.025) * bobWeight +
      Math.sin(time * 1.6) * 0.01 * (1 - bobWeight);
    this.entityCamera.rotation.z = Math.cos(this.walkPhase) * 0.022 * bobWeight;

    this.animatePose(dt, moving, time, humanized, dist);
  }

  private animatePose(
    dt: number,
    moving: boolean,
    time: number,
    humanized: boolean,
    distToPlayer: number
  ): void {
    if (!this.rig) return;
    if (this.mode === 'stalk' && !moving) return;

    const parts = this.rig.parts;
    const k = Math.min(1, dt * 10);

    // Smooth locomotion & sprint blends (zero abrupt posture pops!)
    const targetStride = Math.min(1, this.currentSpeed / 1.8);
    const targetChase = this.mode === 'chase' && this.currentSpeed > 1.8 ? 1 : 0;
    this.strideBlend += (targetStride - this.strideBlend) * Math.min(1, dt * 8);
    this.chaseBlend += (targetChase - this.chaseBlend) * Math.min(1, dt * 6);

    const w = this.walkPhase;
    const s = Math.sin(w);
    const c = Math.cos(w);
    const b = this.strideBlend;
    const ch = this.chaseBlend;
    const hasFlash = this.rig.flashlightGroup.visible;
    const carried = this.rig.carried;
    const breath = Math.sin(time * 1.75);

    const lerp = (cur: number, tgt: number, rate = k) => cur + (tgt - cur) * rate;

    // 1. BIOMECHANICAL LEGS & PHASE-OFFSET KNEES (knee bends backwards during recovery swing!)
    const legAmp = (0.44 + ch * 0.34) * b;
    const legL = -s * legAmp - ch * 0.08 * b;
    const legR = s * legAmp - ch * 0.08 * b;
    // Knee flexion peaks cleanly behind hip swing (phase -0.7 rad) for realistic sprinting stride!
    const kneeFlexBase = (0.55 + ch * 0.72) * b;
    const shinL = Math.max(0, Math.sin(w - 0.7)) * kneeFlexBase + ch * 0.14 * b;
    const shinR = Math.max(0, Math.sin(w + Math.PI - 0.7)) * kneeFlexBase + ch * 0.14 * b;

    if (parts.LegL) parts.LegL.rotation.x = lerp(parts.LegL.rotation.x, legL);
    if (parts.LegR) parts.LegR.rotation.x = lerp(parts.LegR.rotation.x, legR);
    if (parts.ShinL) parts.ShinL.rotation.x = lerp(parts.ShinL.rotation.x, shinL);
    if (parts.ShinR) parts.ShinR.rotation.x = lerp(parts.ShinR.rotation.x, shinR);

    // 2. PELVIS VERTICAL WEIGHT BOUNCE, PREDATORY FORWARD LEAN & HIP/SHOULDER COUNTER-TWIST!
    if (parts.Body) {
      const bounce = (Math.abs(s) * (0.045 + ch * 0.045) - (0.025 + ch * 0.04)) * b;
      parts.Body.position.y = lerp(parts.Body.position.y, this.rig.bodyY + bounce + breath * 0.008);
      // Forward predatory sprint lean (+0.26 rad) during chase
      const forwardLean = (0.04 + ch * 0.24) * b + breath * 0.015;
      // Natural torso counter-rotation opposite swinging legs
      const torsoTwist = s * (0.1 + ch * 0.11) * b;
      // Subtle lateral weight shift onto planted foot
      const hipSway = c * (0.032 + ch * 0.026) * b;
      parts.Body.rotation.x = lerp(parts.Body.rotation.x, forwardLean);
      parts.Body.rotation.y = lerp(parts.Body.rotation.y, torsoTwist);
      parts.Body.rotation.z = lerp(parts.Body.rotation.z, hipSway);
    }

    // 3. NATURAL PUMPING ARMS + REACHING OUT ONLY WHEN CLOSING IN (< 3.8m)!
    const reachFactor =
      ch * Math.max(0, Math.min(1, (4.0 - distToPlayer) / 2.2));
    const armPumpAmp = (0.38 + ch * 0.56) * b;

    // Left arm pumps dynamically with stride, then extends predatorily when about to grab you!
    const armL =
      (s * armPumpAmp - ch * 0.12 * b) * (1 - reachFactor) +
      (-1.28 + s * 0.16) * reachFactor +
      breath * 0.025;
    const foreL =
      (-0.16 - ch * 0.88 * b - Math.max(0, s) * 0.35 * b) * (1 - reachFactor) +
      -0.28 * reachFactor;

    // Right arm pumps naturally unless steadying your stolen flashlight!
    const armR = hasFlash
      ? -0.82 - ch * 0.12 + c * 0.04 * b + breath * 0.015
      : (-s * armPumpAmp - ch * 0.12 * b) * (1 - reachFactor * 0.65) +
        (-1.12 - s * 0.15) * (reachFactor * 0.65) -
        breath * 0.025;
    const foreR = hasFlash
      ? -0.56 + Math.abs(s) * 0.04 * b
      : (-0.16 - ch * 0.85 * b - Math.max(0, -s) * 0.35 * b) * (1 - reachFactor * 0.65) +
        -0.32 * (reachFactor * 0.65);

    if (parts.ArmL) {
      parts.ArmL.rotation.x = lerp(parts.ArmL.rotation.x, armL);
      parts.ArmL.rotation.z = lerp(parts.ArmL.rotation.z, 0.06 + ch * 0.06 * b);
    }
    if (parts.ArmR) {
      parts.ArmR.rotation.x = lerp(parts.ArmR.rotation.x, carried ? -0.3 + breath * 0.015 : armR);
      parts.ArmR.rotation.z = lerp(parts.ArmR.rotation.z, hasFlash ? -0.14 : -0.06 - ch * 0.06 * b);
    }
    if (parts.ForeL) parts.ForeL.rotation.x = lerp(parts.ForeL.rotation.x, foreL);
    if (parts.ForeR) parts.ForeR.rotation.x = lerp(parts.ForeR.rotation.x, carried ? -1.0 : foreR);

    // 4. HEAD STABILIZATION & UNCANNY PREDATOR LOCK (Body leans forward, Head stays eerily locked straight on YOU!)
    if (parts.Head) {
      // Counter-pitch against forward body lean so its gaze stays fixed dead-level on the player!
      const headPitch = -(0.03 + ch * 0.22) * b + Math.sin(w * 2) * 0.025 * b;
      // Counter-yaw against torso twist so the face never wobbles away from you!
      const headYaw = -s * (0.07 + ch * 0.09) * b;
      const headTilt =
        this.freezeStareTimer > 0
          ? 0.54 // Deep eerie silent head-tilt when it first spots you!
          : humanized
          ? 0.05 + breath * 0.02
          : this.mode === 'stalk'
          ? 0.42 + breath * 0.035
          : ch > 0.3
          ? 0.14 + Math.sin(time * 6.5) * 0.045
          : 0.26 + Math.sin(time * 0.9) * 0.05;

      parts.Head.rotation.x = lerp(parts.Head.rotation.x, headPitch);
      parts.Head.rotation.y = lerp(parts.Head.rotation.y, headYaw);
      parts.Head.rotation.z = lerp(parts.Head.rotation.z, headTilt);
    }

    if (hasFlash) placeInHand(this.rig.grip, this.rig.flashlightGroup);
    if (carried) placeInHand(this.rig.grip, carried);
  }
}
