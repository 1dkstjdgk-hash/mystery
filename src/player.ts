import * as THREE from 'three';
import { AABB, LockerSpot } from './types';
import { AssetLibrary } from './assets';
import { GameStateManager } from './state';
import { buildSmoothFirstPersonHand } from './entityMesh';

export type HeldItem = '' | 'flash' | 'knife' | 'open' | 'open_blood';

export class PlayerController {
  public pos = new THREE.Vector3(28.6, 0, 95.6);
  public yaw = 0;
  public pitch = 0;
  public roll = 0;
  public eyeHeight = 1.62;
  public targetEyeHeight = 1.62;
  public radius = 0.34;

  private _control = false;
  public crouching = false;
  public sprinting = false;
  public syncing = false; // True while holding Q ("빼앗긴 감각 동조"): slows movement & blocks sprinting!
  public stamina = 1.0;
  public sensitivity = 0.0021;
  public motionIntensity = 1.0; // Adjustable in Pause Menu (0.0 .. 1.5) for motion-sickness comfort!
  public fearLevel = 0; // Fed from game loop for subtle adrenaline breathing & micro-tremor
  public heartbeatPulse = 0;
  public shake = 0;
  public bob = 0;
  public speedNow = 0;

  private bobBlend = 0; // Smooth 0..1 ramp so camera settles cleanly when stopping
  private strafeRoll = 0;
  private currentFov = 68;
  private currentStrafeInput = 0;

  public camera: THREE.PerspectiveCamera;
  public flashlight: THREE.SpotLight;
  public flashlightTarget: THREE.Object3D;
  public fillLight: THREE.PointLight;
  public handGroup = new THREE.Group();
  public flashOn = true;
  public flashFlicker = 1.0;
  public held: HeldItem = '';

  // Hiding in locker
  public hiddenLocker: LockerSpot | null = null;
  private preHidePos = new THREE.Vector3();

  // Noise emission (0..1) — critical when Entity steals Ear!
  public noiseLevel = 0;
  public lastNoisePos = new THREE.Vector3();

  private keys = new Set<string>();
  private velocity = new THREE.Vector3();
  private lookLag = new THREE.Vector2();
  private pointerLocked = false;
  private ignoreLockFrames = 0; // Drops bogus Chromium cursor-recenter spikes right after pointer lock!
  private dragging = false;
  private lastDrag = new THREE.Vector2();
  private stepCallback: ((loud: boolean) => void) | null = null;
  private assets: AssetLibrary;
  private state: GameStateManager;
  private heldVersion = 0;

  constructor(
    camera: THREE.PerspectiveCamera,
    assets: AssetLibrary,
    state: GameStateManager
  ) {
    this.camera = camera;
    this.assets = assets;
    this.state = state;

    // Main horror flashlight spotlight attached IN FRONT of the hand lens — crisp, wide, legible beam!
    this.flashlight = new THREE.SpotLight(0xfff2dc, 58.0, 38, Math.PI / 4.2, 0.68, 1.3);
    this.flashlight.position.set(0.22, -0.18, -0.62);
    this.flashlight.castShadow = true;
    this.flashlight.shadow.mapSize.set(1024, 1024);
    this.flashlight.shadow.bias = -0.0008;
    this.flashlight.shadow.camera.near = 0.12;
    this.flashlight.shadow.camera.far = 38;

    this.flashlightTarget = new THREE.Object3D();
    this.flashlightTarget.position.set(0, -0.05, -6);
    this.camera.add(this.flashlight);
    this.camera.add(this.flashlightTarget);
    this.flashlight.target = this.flashlightTarget;

    // Soft ambient bounce light around player so walls, doors, and signs stay clearly readable
    this.fillLight = new THREE.PointLight(0xdce6f5, 2.6, 11.0, 1.35);
    this.fillLight.position.set(-0.08, 0.14, -0.15);
    this.camera.add(this.fillLight);

    // First-person hand model holder
    this.handGroup.position.set(0.28, -0.22, -0.48);
    this.camera.add(this.handGroup);

    this.bindInput();
  }

  public get control(): boolean {
    return this._control;
  }

  public set control(value: boolean) {
    this._control = value;
    if (!value) {
      this.keys.clear();
      this.dragging = false;
      this.sprinting = false;
      this.crouching = false;
    }
  }

  public resetCrouch(): void {
    this.crouching = false;
  }

  private isModalOpen(): boolean {
    return document.body.dataset.modalOpen === 'true';
  }

  public onStep(cb: (loud: boolean) => void): void {
    this.stepCallback = cb;
  }

  private bindInput(): void {
    window.addEventListener('keydown', (e) => {
      if (this.isModalOpen()) return;
      this.keys.add(e.code);
      if (
        e.code === 'KeyC' &&
        !e.repeat &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        this._control &&
        !this.hiddenLocker
      ) {
        this.crouching = !this.crouching;
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.dragging = false;
    });
    window.addEventListener('lnb:modalchange', (ev) => {
      const open = (ev as CustomEvent<{ open: boolean }>).detail?.open;
      if (open) {
        this.keys.clear();
        this.dragging = false;
        this.sprinting = false;
        this.crouching = false;
      }
    });

    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement !== null;
      this.pointerLocked = locked;
      this.dragging = false;
      if (locked) {
        // Ignore the first 2 mousemove frames after locking to eliminate Chromium center-warp spikes
        this.ignoreLockFrames = 2;
      }
    });

    document.addEventListener('mousemove', (e) => {
      if (!this._control || this.isModalOpen()) return;
      if (this.pointerLocked) {
        if (this.ignoreLockFrames > 0) {
          this.ignoreLockFrames--;
          return;
        }
        const dx = e.movementX;
        const dy = e.movementY;
        // Filter out notorious Windows/Chromium pointer-lock recenter spikes (e.g. ±800~1920px in 1 frame!)
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
        if (Math.abs(dx) > 240 || Math.abs(dy) > 240) return;
        this.applyMouseDelta(
          THREE.MathUtils.clamp(dx, -110, 110),
          THREE.MathUtils.clamp(dy, -110, 110)
        );
      } else if (this.dragging) {
        const dx = e.clientX - this.lastDrag.x;
        const dy = e.clientY - this.lastDrag.y;
        this.lastDrag.set(e.clientX, e.clientY);
        if (Math.abs(dx) > 240 || Math.abs(dy) > 240) return;
        this.applyMouseDelta(
          THREE.MathUtils.clamp(dx, -110, 110),
          THREE.MathUtils.clamp(dy, -110, 110)
        );
      }
    });

    window.addEventListener('contextmenu', (e) => {
      if (this._control && !this.isModalOpen()) e.preventDefault();
    });

    window.addEventListener('mousedown', (e) => {
      if (!this._control || this.isModalOpen()) return;
      if (e.button === 2 && !this.pointerLocked) {
        this.dragging = true;
        this.lastDrag.set(e.clientX, e.clientY);
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) this.dragging = false;
    });
  }

  private applyMouseDelta(dx: number, dy: number): void {
    if (this.hiddenLocker) {
      // Restricted peeking angle inside locker
      const minYaw = this.hiddenLocker.lookYaw - 0.45;
      const maxYaw = this.hiddenLocker.lookYaw + 0.45;
      this.yaw = THREE.MathUtils.clamp(this.yaw - dx * this.sensitivity, minYaw, maxYaw);
      this.pitch = THREE.MathUtils.clamp(this.pitch - dy * this.sensitivity, -0.45, 0.45);
      return;
    }
    this.yaw -= dx * this.sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * this.sensitivity, -1.42, 1.42);
    this.lookLag.x += dx * 0.00035;
    this.lookLag.y += dy * 0.00035;
  }

  public isKeyDown(code: string): boolean {
    return this.keys.has(code);
  }

  public clearKeys(): void {
    this.keys.clear();
  }

  public async setHeld(item: HeldItem): Promise<void> {
    this.held = item;
    const version = ++this.heldVersion;
    if (!item) {
      this.handGroup.clear();
      return;
    }
    const m = await buildSmoothFirstPersonHand(item);
    // Something else was picked up while the model was loading.
    if (version !== this.heldVersion) return;
    this.handGroup.clear();
    this.handGroup.add(m);
  }

  public place(pos: THREE.Vector3, yaw: number, pitch = 0): void {
    this.pos.copy(pos);
    this.yaw = yaw;
    this.pitch = pitch;
    this.roll = 0;
    this.eyeHeight = 1.62;
    this.targetEyeHeight = 1.62;
    this.velocity.set(0, 0, 0);
    this.hiddenLocker = null;
    this.crouching = false;
    this.sprinting = false;
    this.syncCamera(0);
  }

  public lookAtPoint(target: THREE.Vector3): void {
    const origin = new THREE.Vector3(this.pos.x, this.pos.y + this.eyeHeight, this.pos.z);
    const d = target.clone().sub(origin);
    this.yaw = Math.atan2(-d.x, -d.z);
    this.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
    this.syncCamera(0);
  }

  public forward(): THREE.Vector3 {
    const dir = new THREE.Vector3(0, 0, -1);
    dir.applyQuaternion(this.camera.quaternion);
    return dir.normalize();
  }

  public enterLocker(locker: LockerSpot): void {
    this.preHidePos.copy(this.pos);
    this.hiddenLocker = locker;
    this.pos.copy(locker.pos);
    this.yaw = locker.lookYaw;
    this.pitch = 0;
    this.velocity.set(0, 0, 0);
    this.crouching = false;
    this.sprinting = false;
    this.flashOn = false;
    this.noiseLevel = 0.35; // closing locker makes slight sound
    this.lastNoisePos.copy(locker.pos);
  }

  public exitLocker(): void {
    if (!this.hiddenLocker) return;
    this.pos.copy(this.hiddenLocker.exitPos);
    this.hiddenLocker = null;
    this.crouching = false;
    this.sprinting = false;
    this.noiseLevel = 0.3;
    this.lastNoisePos.copy(this.pos);
  }

  public emitNoise(amount: number, where?: THREE.Vector3): void {
    if (amount > this.noiseLevel) {
      this.noiseLevel = Math.min(1, amount);
      this.lastNoisePos.copy(where || this.pos);
    }
  }

  public update(dt: number, colliders: AABB[], time: number): void {
    this.noiseLevel = Math.max(0, this.noiseLevel - dt * 0.65);

    const lostLeg = this.state.hasLost('leg');
    const lostArm = this.state.hasLost('arm');
    const lostFlash = this.state.hasLost('flashlight');

    const activeControl = this._control && !this.isModalOpen();

    if (activeControl && !this.hiddenLocker) {
      this.targetEyeHeight = this.crouching ? 1.04 : 1.62;

      let ix = 0;
      let iz = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iz -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iz += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;
      this.currentStrafeInput = ix;

      const moving = ix !== 0 || iz !== 0;
      const wantsRun =
        (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) &&
        !this.crouching &&
        !this.syncing &&
        moving;
      if (wantsRun && this.stamina > 0.1) {
        this.sprinting = true;
        this.stamina = Math.max(0, this.stamina - dt * (lostLeg ? 0.44 : 0.3));
      } else {
        this.sprinting = false;
        this.stamina = Math.min(1, this.stamina + dt * (moving ? 0.12 : 0.25));
      }

      const legMult = lostLeg ? 0.72 : 1.0;
      const syncMult = this.syncing ? 0.38 : 1.0;
      const baseSpeed = this.crouching ? 1.48 : this.sprinting ? 4.35 : 2.55;
      // Limp rhythmic slow-down every second step if leg is lost
      const limpCadence = lostLeg ? 0.82 + 0.24 * Math.max(0, Math.sin(this.bob)) : 1.0;
      const moveSpeed = baseSpeed * legMult * limpCadence * syncMult;

      const forwardX = -Math.sin(this.yaw);
      const forwardZ = -Math.cos(this.yaw);
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);

      let dx = forwardX * -iz + rightX * ix;
      let dz = forwardZ * -iz + rightZ * ix;
      const len = Math.hypot(dx, dz);
      if (len > 0.001) {
        dx /= len;
        dz /= len;
      }

      const accel = Math.min(1, dt * 11);
      this.velocity.x += (dx * moveSpeed - this.velocity.x) * accel;
      this.velocity.z += (dz * moveSpeed - this.velocity.z) * accel;

      this.moveWithCollision(this.velocity.x * dt, this.velocity.z * dt, colliders);
      this.speedNow = Math.hypot(this.velocity.x, this.velocity.z);

      if (this.speedNow > 0.35) {
        const prevBob = this.bob;
        this.bob += this.speedNow * dt * (lostLeg ? 2.15 : 1.85);
        if (Math.floor(this.bob / Math.PI) !== Math.floor(prevBob / Math.PI)) {
          const loud = this.sprinting || (lostLeg && !this.crouching);
          this.stepCallback?.(loud);
          // Crouching is nearly silent (0.06), sprinting screams loud (1.0)!
          const stepNoise = this.crouching ? 0.06 : this.sprinting ? 1.0 : lostLeg ? 0.56 : 0.42;
          this.emitNoise(stepNoise, this.pos);
        }
      }
    } else {
      this.speedNow = 0;
      this.sprinting = false;
      this.currentStrafeInput = 0;
      this.targetEyeHeight = this.hiddenLocker ? 1.48 : this.eyeHeight;
    }

    // Smoothly blend bob & strafe lean & dynamic FOV (sprint widens FOV, Q-sync tightens focus!)
    const movingActive = activeControl && !this.hiddenLocker && this.speedNow > 0.25;
    this.bobBlend += ((movingActive ? 1 : 0) - this.bobBlend) * Math.min(1, dt * 7.5);

    const targetStrafeRoll = movingActive ? -this.currentStrafeInput * 0.018 * this.motionIntensity : 0;
    this.strafeRoll += (targetStrafeRoll - this.strafeRoll) * Math.min(1, dt * 8.5);

    const targetFov = this.syncing
      ? 64.5
      : this.sprinting
      ? 68 + 6.2 * Math.min(1, this.motionIntensity)
      : this.crouching
      ? 66.5
      : 68;
    if (Math.abs(this.currentFov - targetFov) > 0.02) {
      this.currentFov += (targetFov - this.currentFov) * Math.min(1, dt * 6.5);
      // Only touch FOV during normal play (don't override catch close-up FOV!)
      if (this.control) {
        this.camera.fov = this.currentFov;
        this.camera.updateProjectionMatrix();
      }
    }

    this.eyeHeight += (this.targetEyeHeight - this.eyeHeight) * Math.min(1, dt * 8);

    // Update flashlight optics (if flashlight is stolen -> broken dim sputtering penlight!)
    const wantsFlash = this.flashOn && !this.hiddenLocker && (this.held === 'flash' || lostFlash);
    if (wantsFlash) {
      if (lostFlash) {
        // Weak dim emergency penlight — eerie & narrow, but still clearly navigable!
        const sway = 0.88 + Math.sin(time * 5.2) * 0.1;
        this.flashlight.intensity = 18.0 * this.flashFlicker * sway;
        this.flashlight.distance = 17.0;
        this.flashlight.angle = Math.PI / 5.4;
        this.flashlight.color.setHex(0xdcb498);
        this.fillLight.intensity = 1.25 * this.flashFlicker;
      } else {
        this.flashlight.intensity = 58.0 * this.flashFlicker;
        this.flashlight.distance = 38;
        this.flashlight.angle = Math.PI / 4.2;
        this.flashlight.color.setHex(0xfff2dc);
        this.fillLight.intensity = 2.6 * this.flashFlicker;
      }
    } else {
      this.flashlight.intensity = 0;
      this.fillLight.intensity = 0.95;
    }

    // Smooth hand sway + sprint stride swing + tremor when Arm is lost!
    this.lookLag.lerp(new THREE.Vector2(0, 0), Math.min(1, dt * 8));
    this.lookLag.clampLength(0, 0.055);
    const tremorX = lostArm ? Math.sin(time * 34) * 0.008 + Math.cos(time * 51) * 0.005 : 0;
    const tremorY = lostArm ? Math.cos(time * 29) * 0.008 + Math.sin(time * 43) * 0.005 : 0;
    const handAmp = (this.sprinting ? 2.1 : this.crouching ? 0.55 : 1.0) * this.bobBlend * this.motionIntensity;
    const idleBreathY = Math.sin(time * (1.8 + this.fearLevel * 2.4)) * (0.004 + this.fearLevel * 0.005);
    this.handGroup.position.set(
      0.27 - this.lookLag.x + Math.cos(this.bob) * 0.013 * handAmp + tremorX,
      -0.21 + this.lookLag.y - Math.abs(Math.sin(this.bob)) * 0.016 * handAmp + idleBreathY + tremorY,
      -0.48 - (this.sprinting ? 0.03 * this.bobBlend : 0)
    );

    this.syncCamera(time);
  }

  public syncCamera(time: number): void {
    const lostLeg = this.state.hasLost('leg');
    const mi = this.motionIntensity;

    // Event screen shake + subtle adrenaline micro-tremor when Entity is chasing close!
    const fearTremor = this.control && this.fearLevel > 0.25 ? (this.fearLevel - 0.25) * 0.011 * mi : 0;
    const totalShake = this.shake + fearTremor;
    const sx = (Math.random() - 0.5) * totalShake;
    const sy = (Math.random() - 0.5) * totalShake;

    // Distinct Crouch / Walk / Sprint / Limp camera dynamics (in CAMERA-LOCAL right/up space!)
    const bobScaleX = this.crouching ? 0.012 : this.sprinting ? 0.044 : 0.024;
    const bobScaleY = this.crouching ? 0.022 : this.sprinting ? 0.072 : 0.044;
    const bobRollAmp = this.crouching ? 0.004 : this.sprinting ? 0.021 : 0.009;

    const legX = lostLeg ? 1.55 : 1.0;
    const legY = lostLeg ? 1.35 : 1.0;

    const b = this.bobBlend * mi;
    const limpDip = lostLeg ? Math.max(0, Math.sin(this.bob)) * -0.082 * b : 0;
    const limpRoll = lostLeg ? (Math.sin(this.bob) * 0.046 + 0.018) * b : 0;

    // Subtle chest-heave breathing that quickens under fear or low stamina
    const breathRate = 1.6 + this.fearLevel * 2.6 + (1 - this.stamina) * 2.2;
    const breathAmp = (0.005 + this.fearLevel * 0.009 + (1 - this.stamina) * 0.008) * mi;
    const breathY = Math.sin(time * breathRate) * breathAmp;
    const heartKick = this.heartbeatPulse * this.fearLevel * 0.006 * mi;

    // Project horizontal bob strictly onto camera-local RIGHT vector (fixes world-X skew!)
    const sideOffset = Math.cos(this.bob) * bobScaleX * legX * b;
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    const bobY = Math.abs(Math.sin(this.bob)) * bobScaleY * legY * b + limpDip + breathY;

    this.camera.position.set(
      this.pos.x + rightX * sideOffset + sx,
      this.pos.y + this.eyeHeight + bobY + sy,
      this.pos.z + rightZ * sideOffset
    );

    const walkRoll = Math.cos(this.bob) * bobRollAmp * b;
    const idleSway = Math.sin(time * 1.15) * 0.0025 * mi;
    const euler = new THREE.Euler(
      this.pitch + heartKick,
      this.yaw,
      this.roll + walkRoll + limpRoll + this.strafeRoll + idleSway,
      'YXZ'
    );
    this.camera.quaternion.setFromEuler(euler);
  }

  private moveWithCollision(dx: number, dz: number, colliders: AABB[]): void {
    // Separate X then Z for silky wall sliding
    this.pos.x += dx;
    this.resolveCollisions(colliders);
    this.pos.z += dz;
    this.resolveCollisions(colliders);
  }

  private resolveCollisions(colliders: AABB[]): void {
    const r = this.radius;
    for (const box of colliders) {
      if (!box.enabled) continue;
      const cx = Math.max(box.minX, Math.min(this.pos.x, box.maxX));
      const cz = Math.max(box.minZ, Math.min(this.pos.z, box.maxZ));
      const vx = this.pos.x - cx;
      const vz = this.pos.z - cz;
      const distSq = vx * vx + vz * vz;
      if (distSq < r * r) {
        const dist = Math.sqrt(distSq);
        if (dist > 0.0001) {
          const push = r - dist;
          this.pos.x += (vx / dist) * push;
          this.pos.z += (vz / dist) * push;
        } else {
          // Inside box: push out along nearest edge
          const penLeft = Math.abs(this.pos.x - box.minX);
          const penRight = Math.abs(box.maxX - this.pos.x);
          const penTop = Math.abs(this.pos.z - box.minZ);
          const penBot = Math.abs(box.maxZ - this.pos.z);
          const m = Math.min(penLeft, penRight, penTop, penBot);
          if (m === penLeft) this.pos.x = box.minX - r;
          else if (m === penRight) this.pos.x = box.maxX + r;
          else if (m === penTop) this.pos.z = box.minZ - r;
          else this.pos.z = box.maxZ + r;
        }
      }
    }
  }
}
