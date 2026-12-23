import * as THREE from 'three';
import { AssetLibrary } from './assets';
import { GameStateManager } from './state';
import { PlayerController } from './player';
import { HorrorAudio } from './audio';
import {
  buildFacelessShadowEntity,
  buildSmoothPlayerShell,
  FacelessEntityRig,
} from './entityMesh';

export type EntityMode = 'stand' | 'chase' | 'stalk' | 'patrol' | 'investigate';

export interface GridNav {
  cellSize: number;
  findPath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[];
  isLineOfSightClear(from: THREE.Vector3, to: THREE.Vector3): boolean;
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
  private playerShellMats: THREE.MeshStandardMaterial[] = [];
  private shellHeartCore: THREE.Mesh | null = null;
  private shellHeartLight: THREE.PointLight | null = null;
  private sightjackAura: THREE.Group | null = null;
  private sightjackRing: THREE.Mesh | null = null;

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
  private alertTimer = 0;
  private pathTimer = 0;
  private cachedPath: THREE.Vector3[] = [];

  private state: GameStateManager;
  private audio: HorrorAudio;
  private onCatchCb: (() => void) | null = null;
  private onAlertCb: ((reason: 'sound' | 'sight') => void) | null = null;

  constructor(
    scene: THREE.Scene,
    _assets: AssetLibrary,
    state: GameStateManager,
    audio: HorrorAudio
  ) {
    this.state = state;
    this.audio = audio;
    this.group.visible = false;

    // Real-time 3D camera mounted at Entity's looming 2.02m height, angled slightly downward over corridors!
    this.entityCamera = new THREE.PerspectiveCamera(
      76,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.08,
      95
    );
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

    // Build haunting shadowed player silhouette + through-wall crimson heartbeat aura for Sightjack
    const shell = buildSmoothPlayerShell();
    this.playerShell.add(shell.group);
    this.playerShellMats = shell.materials;
    this.shellHeartCore = shell.heartCore;
    this.shellHeartLight = shell.heartLight;
    this.sightjackAura = shell.sightjackAura;
    this.sightjackRing = shell.sightjackRing;
    this.playerShell.visible = false;
    scene.add(this.playerShell);
  }

  public setAspect(aspect: number): void {
    this.entityCamera.aspect = aspect;
    this.entityCamera.updateProjectionMatrix();
  }

  public syncPlayerShell(player: PlayerController, heartPulse = 0): void {
    this.playerShell.position.copy(player.pos);
    this.playerShell.rotation.y = player.yaw + Math.PI;
    const scaleY = player.crouching ? 0.72 : 1.0;
    this.playerShell.scale.set(1, scaleY, 1);

    // Pulse the living crimson heartbeat inside your shadowed silhouette + Sightjack X-ray ring!
    if (this.shellHeartCore && this.shellHeartLight) {
      const s = 0.85 + heartPulse * 0.55;
      this.shellHeartCore.scale.setScalar(s);
      (this.shellHeartCore.material as THREE.MeshBasicMaterial).opacity = 0.65 + heartPulse * 0.35;
      this.shellHeartLight.intensity = 1.6 + heartPulse * 3.2;
    }
    if (this.sightjackRing) {
      const ringScale = 0.95 + heartPulse * 0.65;
      this.sightjackRing.scale.setScalar(ringScale);
      (this.sightjackRing.material as THREE.MeshBasicMaterial).opacity = 0.35 + heartPulse * 0.45;
    }

    // Identity Erosion visual effect on YOUR OWN reflection: grows more translucent as senses transfer!
    const erosion = this.state.erosionStage() / 5.0;
    for (const mat of this.playerShellMats) {
      mat.transparent = erosion > 0.05;
      mat.opacity = Math.max(0.28, 1.0 - erosion * 0.65);
    }
  }

  public onCatch(cb: () => void): void {
    this.onCatchCb = cb;
  }

  public onAlert(cb: (reason: 'sound' | 'sight') => void): void {
    this.onAlertCb = cb;
  }

  public async setup(_forceKind?: 'ghost' | 'man'): Promise<void> {
    if (!this.rig) {
      this.rig = buildFacelessShadowEntity();
      this.group.add(this.rig.root);
    }
    await this.refreshStolenTrophies();
  }

  /** Updates the grafted living human parts on the Faceless Shadow Entity! */
  public async refreshStolenTrophies(): Promise<void> {
    if (!this.rig) return;
    this.rig.eyeGroup.visible = this.state.hasLost('eye');
    this.rig.earGroup.visible = this.state.hasLost('ear');
    this.rig.flashlightGroup.visible = this.state.hasLost('flashlight');

    // As it steals more senses (0..5), its pale blank face warms subtly from corpse-ash toward eerie living skin tone!
    const e = this.state.erosionStage() / 5.0;
    this.rig.faceMat.color.setRGB(0.82 + e * 0.14, 0.78 + e * 0.09, 0.74 + e * 0.03);
    // Elongate left arm slightly when Arm is stolen
    if (this.rig.parts.ForeL) {
      this.rig.parts.ForeL.scale.y = this.state.hasLost('arm') ? 1.18 : 1.0;
    }
  }

  public getStolenBeamWorldRay(): { origin: THREE.Vector3; dir: THREE.Vector3 } | null {
    if (!this.group.visible || !this.rig || !this.rig.flashlightGroup.visible) return null;
    const origin = new THREE.Vector3();
    const target = new THREE.Vector3();
    this.rig.stolenSpot.getWorldPosition(origin);
    this.rig.stolenSpotTarget.getWorldPosition(target);
    return { origin, dir: target.sub(origin).normalize() };
  }

  public setEyeRenderGlow(on: boolean): void {
    this.entityEyeGlowLight.visible = on;
    // Hide the Entity's own head/hair/mist during offscreen Sightjack pass so the lens is 100% unobstructed!
    if (this.rig) {
      this.rig.root.visible = !on;
    }
    // Show through-wall pulsing crimson player silhouette ONLY during Sightjack (never in Room 308 Mirror!)
    if (this.sightjackAura) {
      this.sightjackAura.visible = on;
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

  public showAt(pos: THREE.Vector3, mode: EntityMode = 'stand', lookAt?: THREE.Vector3): void {
    this.group.position.copy(pos);
    this.mode = mode;
    this.group.visible = true;
    this.active = true;
    this.alertTimer = 0;
    this.investigateTarget = null;
    this.cachedPath = [];
    this.velX = 0;
    this.velZ = 0;
    this.currentSpeed = 0;
    this.strideBlend = 0;
    this.freezeStareTimer = 0;
    if (lookAt) this.face(lookAt);
  }

  public hide(): void {
    this.group.visible = false;
    this.active = false;
    this.mode = 'stand';
    this.investigateTarget = null;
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

  public update(
    dt: number,
    player: PlayerController,
    nav: GridNav,
    time: number
  ): void {
    if (!this.group.visible || !this.rig) return;

    const hasEar = this.state.hasLost('ear');
    const hasEye = this.state.hasLost('eye');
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
      if (this.mode === 'patrol' || this.mode === 'investigate') {
        const flashFactor = player.flashOn ? 1.4 : 0.45;
        const crouchFactor = player.crouching ? 0.68 : 1.0;
        const sightRange = (hasEye ? 15.5 : 9.0) * flashFactor * crouchFactor;
        const canSeePlayer =
          !player.hiddenLocker &&
          dist < sightRange &&
          nav.isLineOfSightClear(
            new THREE.Vector3(this.group.position.x, 1.7, this.group.position.z),
            new THREE.Vector3(player.pos.x, player.eyeHeight, player.pos.z)
          );

        if (canSeePlayer) {
          this.mode = 'chase';
          this.alertTimer = 8.5;
          // ZERO jumpscare sting! Instead: a quiet, chilling low hum & silent uncanny pause as it locks onto you!
          this.audio.play('riser', 0.32, 0.74, true);
          this.audio.play3D('ghost_breath', this.group.position, player.pos, 18, 0.42);
          if (dist > 5.2) {
            this.freezeStareTimer = 0.72;
          }
          this.onAlertCb?.('sight');
        } else {
          const hearRange = hasEar ? 28.0 : 12.5;
          const noiseDist = Math.hypot(
            this.group.position.x - player.lastNoisePos.x,
            this.group.position.z - player.lastNoisePos.z
          );
          const threshold = hasEar ? 0.2 : 0.52;
          if (player.noiseLevel > threshold && noiseDist < hearRange * player.noiseLevel) {
            this.investigateTarget = player.lastNoisePos.clone();
            if (this.mode !== 'investigate') {
              this.onAlertCb?.('sound');
              this.audio.play3D('whisper', this.group.position, player.pos, 26, 0.78);
            }
            this.mode = 'investigate';
            this.alertTimer = 6.5;
          }
        }
      }

      if (this.mode === 'chase') {
        const lostSight =
          player.hiddenLocker ||
          dist > 18 ||
          !nav.isLineOfSightClear(
            new THREE.Vector3(this.group.position.x, 1.7, this.group.position.z),
            new THREE.Vector3(player.pos.x, player.eyeHeight, player.pos.z)
          );
        if (lostSight) {
          this.alertTimer -= dt;
          if (this.alertTimer <= 0 && this.waypoints.length > 0) {
            this.mode = 'patrol';
          }
        } else {
          this.alertTimer = 6.0;
        }
      }

      let target: THREE.Vector3 | null = null;
      const legBonus = hasLeg ? 1.13 : 1.0;
      let moveSpeed = this.baseSpeed * legBonus;

      if (this.mode === 'chase') {
        target = player.hiddenLocker ? player.lastNoisePos : player.pos;
        moveSpeed = this.baseSpeed * legBonus;
      } else if (this.mode === 'stalk') {
        const seen = this.isSeenByPlayer(player, nav);
        if (!seen) {
          target = player.pos;
          moveSpeed = this.baseSpeed * legBonus;
        }
      } else if (this.mode === 'investigate') {
        target = this.investigateTarget;
        moveSpeed = (hasEar ? 3.55 : 2.95) * legBonus;
        if (target && this.distTo(target) < 1.2) {
          this.alertTimer -= dt;
          if (this.alertTimer <= 0) {
            this.mode = this.waypoints.length > 0 ? 'patrol' : 'stand';
            this.investigateTarget = null;
          }
        }
      } else if (this.mode === 'patrol' && this.waypoints.length > 0) {
        const wp = this.waypoints[this.waypointIdx % this.waypoints.length];
        if (this.distTo(wp) < 1.1) {
          this.waypointIdx = (this.waypointIdx + 1) % this.waypoints.length;
        }
        target = this.waypoints[this.waypointIdx % this.waypoints.length];
        moveSpeed = 2.35 * legBonus;
      }

      let desiredVx = 0;
      let desiredVz = 0;

      // Uncanny silent stare: pauses motionless for ~0.7s while smoothly turning & tilting its pale blank head at you!
      if (this.freezeStareTimer > 0) {
        this.freezeStareTimer -= dt;
        const desiredYaw = Math.atan2(
          player.pos.x - this.group.position.x,
          player.pos.z - this.group.position.z
        );
        let diff = desiredYaw - this.group.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.group.rotation.y += diff * Math.min(1, dt * 6.5);
        target = null;
      }

      if (target) {
        // Direct smooth steering when line-of-sight is clear (eliminates robotic grid zigzagging!)
        const directLOS =
          dist < 16 &&
          nav.isLineOfSightClear(
            new THREE.Vector3(this.group.position.x, 1.4, this.group.position.z),
            new THREE.Vector3(target.x, 1.4, target.z)
          );

        let nextPt = target;
        if (!directLOS) {
          this.pathTimer -= dt;
          if (this.pathTimer <= 0 || this.cachedPath.length === 0) {
            this.cachedPath = nav.findPath(this.group.position, target);
            this.pathTimer = 0.22;
          }
          if (this.cachedPath.length > 1) {
            nextPt = this.cachedPath[1];
          }
        }

        const dx = nextPt.x - this.group.position.x;
        const dz = nextPt.z - this.group.position.z;
        const dLen = Math.hypot(dx, dz);
        if (dLen > 0.1) {
          // Ease slightly when arriving at patrol/investigate target so it never snaps abruptly
          const arriveFactor =
            this.mode === 'chase' ? 1.0 : Math.min(1.0, dLen / 0.85);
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

        // Smooth natural turning toward velocity direction (or face player closely when lunging)
        const faceX = this.mode === 'chase' && dist < 3.5 ? player.pos.x - this.group.position.x : this.velX;
        const faceZ = this.mode === 'chase' && dist < 3.5 ? player.pos.z - this.group.position.z : this.velZ;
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
        dist < catchRadius &&
        (this.mode === 'chase' || this.mode === 'stalk' || this.mode === 'investigate')
      ) {
        this.mode = 'stand';
        this.velX = 0;
        this.velZ = 0;
        this.currentSpeed = 0;
        this.onCatchCb?.();
        return;
      }
    } else {
      // Smoothly bleed speed down when standing/frozen
      this.velX *= Math.max(0, 1 - dt * 10);
      this.velZ *= Math.max(0, 1 - dt * 10);
      this.currentSpeed = Math.hypot(this.velX, this.velZ);
    }

    // Advance stride phase strictly proportional to ACTUAL ground speed (eliminates foot-sliding!)
    if (this.currentSpeed > 0.12) {
      const prevPhase = this.walkPhase;
      const strideRate = this.mode === 'chase' ? 2.35 : 2.05;
      this.walkPhase += this.currentSpeed * dt * strideRate;
      // Trigger footstep SFX on the EXACT frame each foot plants on the ground!
      if (Math.floor(this.walkPhase / Math.PI) !== Math.floor(prevPhase / Math.PI)) {
        const snd = humanized
          ? 'step'
          : this.mode === 'stalk'
          ? 'scrape'
          : this.mode === 'chase'
          ? 'ghost_run'
          : 'ghost_step';
        this.audio.play3D(snd, this.group.position, player.pos, 22, 0.7, 0.92 + Math.random() * 0.16);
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
      parts.Body.position.y = lerp(parts.Body.position.y, 1.02 + bounce + breath * 0.008);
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
      parts.ArmR.rotation.x = lerp(parts.ArmR.rotation.x, armR);
      parts.ArmR.rotation.z = lerp(parts.ArmR.rotation.z, hasFlash ? -0.14 : -0.06 - ch * 0.06 * b);
    }
    if (parts.ForeL) parts.ForeL.rotation.x = lerp(parts.ForeL.rotation.x, foreL);
    if (parts.ForeR) parts.ForeR.rotation.x = lerp(parts.ForeR.rotation.x, foreR);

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
  }
}
