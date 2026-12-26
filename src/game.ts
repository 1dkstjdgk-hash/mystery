import * as THREE from 'three';
import {
  BodyPartId,
  ChapterId,
  ChapterRuntimeFlags,
  Interactable,
  Layer,
  RealityPatchId,
} from './types';
import { BODY_PARTS, GameStateManager, REALITY_PATCHES } from './state';
import { Emitter, HorrorAudio } from './audio';
import { Soundscape } from './soundscape';
import { AssetLibrary } from './assets';
import { HorrorPostProcess } from './postprocess';
import { PlayerController } from './player';
import { preloadCharacters } from './entityMesh';
import { UnknownEntity } from './entity';
import { WorldBuilder } from './worldBuilder';
import {
  buildChapter1,
  buildChapter2,
  buildChapter3,
  buildChapter4,
  buildChapter5,
  ChapterSceneHooks,
} from './chapters';
import { HorrorUI } from './ui';
import { endingFor, initialLayer, objectiveFor } from './progress';

const IRON_DOORS = new Set(['service', 'morgue', 'ch2_exit', 'ch3_vault', 'ch3_exit', 'ch4_tower', 'ch4_bridge_gate']);

export class LastNightBridgeGame {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private post: HorrorPostProcess;
  private ambientLight: THREE.AmbientLight;
  private hemiLight: THREE.HemisphereLight;
  private moonDirLight: THREE.DirectionalLight;
  private fog: THREE.FogExp2;

  private state = new GameStateManager();
  private audio = new HorrorAudio();
  private soundscape = new Soundscape(this.audio);
  private assets = new AssetLibrary();
  private world: WorldBuilder;
  private player: PlayerController;
  private entity: UnknownEntity;
  private ui: HorrorUI;

  private chapterHooks: ChapterSceneHooks | null = null;
  private interactables: Interactable[] = [];
  private flags: ChapterRuntimeFlags = {};
  private phase: 'title' | 'dream' | 'reality' | 'cutscene' | 'ending' = 'title';
  private paused = false;
  private runToken = 0;
  /** Scene delays run on game time, so pausing freezes them and a new scene drops them. */
  private waiters: Array<{ left: number; run: () => void }> = [];
  private fadeTween: { from: number; to: number; t: number; dur: number } | null = null;
  private controlBeforePause = false;
  private crouchBeforeModal = false;
  private lockPausedAt = -Infinity;
  private unlockedFor = 0;
  private captureHint = false;
  private objective = '';
  private dreamWatcherShown = false;
  private holdItemId = '';
  private holdNeedsRelease = false;
  private keptProgress = new Map<string, number>();
  /** Lights and markers that exist only while the current scene plays */
  private sceneProps = new THREE.Group();
  private loading = false;
  private valveSoundTimer = 0;
  private stepCount = 0;
  private sparkTimer = 0;
  private releasedAt = -Infinity;
  private quickCatches = 0;

  // Dynamic shader/visual state
  private clock = new THREE.Clock();
  private elapsed = 0;
  private fear = 0;
  private bloodFlash = 0;
  private lightning = 0;
  private lightningTimer = 6;
  private rewindEffect = 0;
  private blinkEffect = 0;
  private syncBlink = 0; // Crisp eyelid blink animation when entering/exiting Q Sightjack!
  private syncFocus = 0; // 0..1 smooth ramp when holding unified [Q] Sense-Sync key!
  private syncOverload = 0; // 0..1 two-way psychic feedback! Exceeding 1.0 alerts the Entity to your exact spot!
  private syncCooldown = 0;
  private syncActiveUI = false;
  private interactCooldown = 0;
  private lockerPantTimer = 0;
  private heartbeatTimer = 0;

  // Organic story-discovery flags (teaches Echo, Q-Sync, Overload, Flashlight Paradox purely in-story!)
  private storyDiscovered = {
    earEcho: false,
    earSync: false,
    eyeSync: false,
    overloadWarn: false,
    flashlightParadox: false,
  };
  private heartbeatPulse = 0;
  private focusItem: Interactable | null = null;
  private holdProgress = 0;
  private dreadBlackoutTimer = 22;
  private flashBuzzCooldown = 0;

  // Camera tween state for smooth wake-up body-part inspections
  private camTween: {
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startYaw: number;
    endYaw: number;
    startPitch: number;
    endPitch: number;
    startRoll: number;
    endRoll: number;
    startEye: number;
    endEye: number;
    t: number;
    dur: number;
    resolve?: () => void;
  } | null = null;

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x04060a);
    this.fog = new THREE.FogExp2(0x04060a, 0.052);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(
      68,
      window.innerWidth / window.innerHeight,
      0.05,
      140
    );
    this.scene.add(this.camera);

    this.ambientLight = new THREE.AmbientLight(0x161c28, 0.55);
    this.scene.add(this.ambientLight);
    this.hemiLight = new THREE.HemisphereLight(0x28364d, 0x0a0908, 0.35);
    this.scene.add(this.hemiLight);
    this.moonDirLight = new THREE.DirectionalLight(0x88a4d4, 0.4);
    this.moonDirLight.position.set(16, 30, -20);
    this.scene.add(this.moonDirLight);

    this.assets.init(this.renderer);
    this.post = new HorrorPostProcess(this.renderer, this.scene, this.camera);
    this.world = new WorldBuilder(this.scene, this.assets);
    this.player = new PlayerController(this.camera, this.assets, this.state);
    this.entity = new UnknownEntity(this.scene, this.assets, this.state, this.audio);
    this.audio.setOcclusion((from, to) => this.world.soundBlocked(from, to));

    this.ui = new HorrorUI(this.container, this.state, {
      onNewGame: () => {
        this.audio.unlock();
        this.state.resetNew(1);
        this.syncCooldown = 0;
        for (const key of Object.keys(this.storyDiscovered) as Array<keyof typeof this.storyDiscovered>) {
          this.storyDiscovered[key] = false;
        }
        this.audio.setEarStolen(false);
        this.ui.refreshBodyHUD();
        void this.startChapter(1, false);
      },
      onContinue: () => {
        this.audio.unlock();
        if (this.state.load()) {
          this.audio.setEarStolen(this.state.hasLost('ear'));
          this.ui.refreshBodyHUD();
          void this.startChapter(this.state.data.chapter, true);
        } else {
          void this.enterTitleScreen(true);
        }
      },
      onResume: () => {
        if (this.paused) this.setPaused(false);
        else this.returnFromNotebook();
      },
      onReturnTitle: () => void this.enterTitleScreen(),
      onSensitivityChange: (v) => {
        this.player.sensitivity = v;
      },
      onVolumeChange: (v) => {
        this.audio.setMasterVolume(v);
      },
      onMotionIntensityChange: (v) => {
        this.player.motionIntensity = v;
      },
    });

    this.bindEvents();
    this.player.onStep((loud) => this.handlePlayerStep(loud));
    this.entity.onCatch(() => void this.handleEntityCatch());
    this.entity.onAlert((reason) => {
      if (reason === 'sound' && this.state.hasLost('ear')) {
        this.ui.say('……방금 내가 낸 소리가 저쪽 귀에 닿았다. 메아리가 가까워진다.', 2.8, true);
      } else if (reason === 'sight' && this.state.hasLost('eye')) {
        this.ui.say('오른쪽 시야 끝에… 지금 숨어 있는 내 모습이 들어왔다.', 2.8, true);
      }
    });

    this.entity.onLockerCheck((kind, locker) => {
      const inside = this.player.hiddenLocker?.id === locker.id;
      this.audio.play3D(kind === 'open' ? 'locker' : 'locker_rattle', locker.exitPos, this.player.pos, 22, 0.95);
      if (inside && kind === 'rattle') {
        this.ui.say('……문고리가 흔들렸다. 전에 여기 숨었던 걸 기억하고 있다.', 4.2, true);
      }
    });

    void this.boot();
  }

  private async boot(): Promise<void> {
    const characters = preloadCharacters();
    await this.assets.preloadModels([
      'bed',
      'door',
      'steel_door',
      'locker',
      'lantern',
    ]);
    await characters;
    await this.enterTitleScreen();
    this.animate();
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.entity.setAspect(w / Math.max(1, h));
      this.renderer.setSize(w, h);
      this.post.setSize(w, h);
    });

    this.renderer.domElement.addEventListener('click', () => {
      this.audio.unlock();
      if (this.player.control && !this.ui.modalOpen && !this.paused) {
        this.requestPointerLock();
      }
    });

    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.renderer.domElement;
      // Browsers swallow the Esc that releases the pointer, so treat losing the lock mid-play as a pause.
      if (!locked && this.player.control && !this.ui.modalOpen && !this.paused) {
        this.lockPausedAt = performance.now();
        this.setPaused(true);
      }
    });

    window.addEventListener('keydown', (e) => {
      // Note close
      if (!document.getElementById('note-screen')!.classList.contains('hidden')) {
        if (e.code === 'KeyE' || e.code === 'Escape' || e.code === 'Space') {
          e.preventDefault();
          this.ui.closeNote();
        }
        return;
      }

      // Keypad typing
      if (!document.getElementById('keypad-screen')!.classList.contains('hidden')) {
        if (e.key >= '0' && e.key <= '9') {
          this.audio.play('key', 0.65, 1.0, true);
          this.ui.pressKeypad(e.key);
        } else if (e.code === 'Backspace') {
          this.audio.play('key', 0.5, 0.85, true);
          this.ui.pressKeypad('지움');
        } else if (e.code === 'Escape') {
          this.ui.pressKeypad('닫기');
        }
        return;
      }

      // Notebook toggle
      if (
        (e.code === 'Tab' || e.code === 'KeyJ') &&
        this.phase !== 'title' &&
        this.phase !== 'ending' &&
        !this.paused
      ) {
        e.preventDefault();
        const notebookOpen = !document.getElementById('notebook-screen')!.classList.contains('hidden');
        if (e.repeat || (!notebookOpen && (!this.player.control || this.ui.modalOpen))) return;
        if (!notebookOpen) this.crouchBeforeModal = this.player.crouching;
        const opened = this.ui.toggleNotebook();
        this.audio.play('notebook', 0.7, 1, true);
        if (opened) {
          this.player.control = false;
          this.releasePointerLock();
        } else if (this.phase === 'dream' || this.phase === 'reality') {
          this.returnFromNotebook();
        }
        return;
      }

      // Pause toggle
      if (e.code === 'Escape' && this.phase !== 'title' && this.phase !== 'ending') {
        if (!document.getElementById('notebook-screen')!.classList.contains('hidden')) {
          this.ui.toggleNotebook(true);
          this.returnFromNotebook();
          return;
        }
        // The next area is still being built behind the black screen: nothing to pause yet.
        if (e.repeat || this.loading || performance.now() - this.lockPausedAt < 250) return;
        this.setPaused(!this.paused);
        return;
      }

      if (e.repeat) return;
      if (!this.player.control || this.paused || this.ui.modalOpen) return;

      // Flashlight toggle
      if (e.code === 'KeyF' && !this.player.hiddenLocker) {
        this.player.flashOn = !this.player.flashOn;
        this.audio.play('click', 0.7, 1, true);
      }

      // Exit locker with E
      if (e.code === 'KeyE' && this.player.hiddenLocker) {
        this.player.exitLocker();
        this.ui.setLockerView(false);
        this.audio.play('locker', 0.65);
        this.audio.play('cloth', 0.5);
        return;
      }

      // Instant interaction if not heavy (or Arm intact)
      if (e.code === 'KeyE' && this.focusItem && !this.needsHold(this.focusItem)) {
        this.triggerInteract(this.focusItem);
      }
    });
  }

  private requestPointerLock(): void {
    try {
      const el = this.renderer.domElement as HTMLElement & {
        requestPointerLock?: (opts?: { unadjustedMovement?: boolean }) => Promise<void> | void;
      };
      // Prefer raw unadjusted mouse input (bypasses Windows/Chromium pointer-lock acceleration & jump bugs!)
      const res = el.requestPointerLock?.({ unadjustedMovement: true });
      if (res && typeof (res as Promise<void>).catch === 'function') {
        (res as Promise<void>).catch(() => {
          try {
            const fallback = el.requestPointerLock?.();
            if (fallback && typeof (fallback as Promise<void>).catch === 'function') {
              (fallback as Promise<void>).catch(() => {});
            }
          } catch {
            // fallback drag look works automatically
          }
        });
      }
    } catch {
      // fallback drag look works automatically
    }
  }

  private releasePointerLock(): void {
    try {
      if (document.pointerLockElement) document.exitPointerLock?.();
    } catch {
      // ignore
    }
  }

  private returnFromNotebook(): void {
    if (this.phase !== 'dream' && this.phase !== 'reality') return;
    this.player.control = true;
    this.player.crouching = this.crouchBeforeModal;
    this.requestPointerLock();
  }

  private setPaused(p: boolean): void {
    if (p === this.paused) return;
    this.paused = p;
    this.audio.setPaused(p);
    if (p) {
      this.controlBeforePause = this.player.control;
      this.crouchBeforeModal = this.player.crouching;
      this.player.control = false;
      this.player.clearKeys();
      this.releasePointerLock();
      this.ui.showPause(
        this.player.sensitivity,
        this.audio.getMasterVolume(),
        this.player.motionIntensity
      );
    } else {
      this.ui.hideAllModals();
      if (this.controlBeforePause) {
        this.player.control = true;
        this.player.crouching = this.crouchBeforeModal;
        this.requestPointerLock();
      }
    }
  }

  private wait(sec: number): Promise<void> {
    return new Promise((run) => this.waiters.push({ left: sec, run }));
  }

  private later(sec: number, run: () => void): void {
    this.waiters.push({ left: sec, run });
  }

  private tickWaiters(dt: number): void {
    const due: Array<() => void> = [];
    this.waiters = this.waiters.filter((w) => {
      w.left -= dt;
      if (w.left <= 0) due.push(w.run);
      return w.left > 0;
    });
    for (const run of due) run();
  }

  private fade(alpha: number, sec: number): Promise<void> {
    this.fadeTween = { from: this.ui.fadeAlpha(), to: alpha, t: 0, dur: sec };
    return this.wait(sec);
  }

  private tickFade(dt: number): void {
    const f = this.fadeTween;
    if (!f) return;
    f.t += dt;
    const u = Math.min(1, f.t / f.dur);
    this.ui.setFade(f.from + (f.to - f.from) * u);
    if (u >= 1) this.fadeTween = null;
  }

  /** Starts a scene that owns the game: anything an earlier scene was waiting for never resumes. */
  private beginScene(): number {
    this.waiters = [];
    this.camTween = null;
    this.fadeTween = null;
    // A scene cut short, such as by leaving to the title, must not leave its effects behind.
    this.player.shake = 0;
    this.blinkEffect = 0;
    this.rewindEffect = 0;
    this.world.blackout = false;
    this.entity.playerShell.visible = false;
    this.sceneProps.removeFromParent();
    this.sceneProps.clear();
    return ++this.runToken;
  }

  private layer(): Layer {
    return this.state.data.layer;
  }

  private refreshObjective(): void {
    const text =
      this.phase === 'title' || this.phase === 'ending'
        ? ''
        : objectiveFor(this.state.data.chapter, this.layer(), {
            ...this.flags,
            officeOpen: !!this.world.doors.get('office')?.open,
            vaultOpen: !!this.world.doors.get('ch3_vault')?.open,
          });
    if (text === this.objective) return;
    this.objective = text;
    this.ui.setObjective(text);
  }

  private refreshCaptureHint(dt: number): void {
    const loose =
      this.player.control &&
      !this.ui.modalOpen &&
      !this.paused &&
      document.pointerLockElement !== this.renderer.domElement;
    this.unlockedFor = loose ? this.unlockedFor + dt : 0;
    const show = this.unlockedFor > 0.35;
    if (show === this.captureHint) return;
    this.captureHint = show;
    this.ui.setClickCaptureHint(show);
  }

  /** Leaves the current area. Input and the entity stop at once, so nothing can interrupt the save. */
  private async leaveTo(ch: ChapterId, fadeSec: number): Promise<void> {
    if (this.phase !== 'reality' || !this.player.control) return;
    this.autoSaveCheckpoint(false);
    const token = this.beginScene();
    this.phase = 'cutscene';
    this.player.control = false;
    this.entity.hide();
    await this.fade(1, fadeSec);
    if (token !== this.runToken) return;
    await this.startChapter(ch, false);
  }

  private tweenCam(
    opts: {
      pos?: THREE.Vector3;
      yaw?: number;
      pitch?: number;
      roll?: number;
      eye?: number;
    },
    dur: number
  ): Promise<void> {
    // Looking around adds up full turns: start from the same angle closest to the goal, or the view spins.
    const endYaw = opts.yaw ?? this.player.yaw;
    const startYaw = endYaw + Math.atan2(Math.sin(this.player.yaw - endYaw), Math.cos(this.player.yaw - endYaw));
    return new Promise((resolve) => {
      this.camTween = {
        startPos: this.player.pos.clone(),
        endPos: opts.pos ? opts.pos.clone() : this.player.pos.clone(),
        startYaw,
        endYaw,
        startPitch: this.player.pitch,
        endPitch: opts.pitch ?? this.player.pitch,
        startRoll: this.player.roll,
        endRoll: opts.roll ?? this.player.roll,
        startEye: this.player.eyeHeight,
        endEye: opts.eye ?? this.player.eyeHeight,
        t: 0,
        dur: Math.max(0.05, dur),
        resolve,
      };
    });
  }

  // =========================================================================
  // TITLE SCREEN
  // =========================================================================
  private async enterTitleScreen(saveUnreadable = false): Promise<void> {
    const token = this.beginScene();
    this.loading = false;
    this.phase = 'title';
    this.paused = false;
    this.player.control = false;
    this.releasePointerLock();
    this.ui.hideAllModals();
    this.ui.setFade(1);
    this.world.clear();
    this.interactables = [];
    this.audio.setPaused(false);
    this.soundscape.leave();
    this.audio.stopAllLoops();
    this.audio.setLoop('title_music', 0.24);

    this.chapterHooks = await buildChapter1(this.world, this.assets, this.state.data.code, 1);
    if (token !== this.runToken) return;
    this.chapterHooks.setRealityMode(false, false);

    await this.entity.setup('ghost');
    // Stand tall and motionless just outside the Room 308 doorway catching the flashlight beam!
    this.entity.showAt(new THREE.Vector3(29.2, 0, 91.2), 'stand', new THREE.Vector3(29.7, 0, 96.2));
    this.player.place(new THREE.Vector3(29.7, 0, 96.2), 0.1, 0.04);
    await this.player.setHeld('flash');
    this.player.flashOn = true;

    this.ui.setFade(0);
    this.ui.showTitle(this.state.hasSave() && !saveUnreadable, saveUnreadable);
  }

  // =========================================================================
  // START CHAPTER (1..5)
  // =========================================================================
  private async startChapter(ch: ChapterId, resume: boolean): Promise<void> {
    try {
      await this.runChapter(ch, resume);
    } catch (error) {
      if (!this.loading) throw error;
      // The area could not be built: go back to the title instead of leaving a black screen.
      console.error('Chapter failed to load', error);
      await this.enterTitleScreen();
    }
  }

  private async runChapter(ch: ChapterId, resume: boolean): Promise<void> {
    const token = this.beginScene();
    this.loading = true;
    this.phase = 'cutscene';
    this.paused = false;
    this.player.control = false;
    this.player.shake = 0;
    this.player.roll = 0;
    this.player.syncing = false;
    this.syncFocus = 0;
    this.syncOverload = 0;
    this.dreadBlackoutTimer = 22;
    this.world.blackout = false;
    this.player.clearKeys();
    this.ui.hideAllModals();
    this.ui.setHudVisible(true);
    this.ui.setLockerView(false);
    this.ui.setChapterHeader(ch, ch === 5 ? 'reality' : 'dream');
    this.ui.setFade(1);
    this.audio.setPaused(false);
    this.soundscape.leave();
    this.audio.stopAllLoops();
    this.audio.setEarStolen(this.state.hasLost('ear'));

    this.state.data.chapter = ch;
    if (ch > this.state.data.maxChapterUnlocked) {
      this.state.data.maxChapterUnlocked = ch;
    }
    if (!resume) {
      this.state.data.zoneFlags = {};
      this.state.data.openDoors = [];
      this.state.data.layer = initialLayer(ch);
    }
    this.state.save();

    this.world.clear();
    this.interactables = [];
    this.keptProgress.clear();
    this.quickCatches = 0;
    this.releasedAt = -Infinity;
    this.entity.resetMemory();
    this.flags = resume ? { ...(this.state.data.zoneFlags || {}) } : {};
    this.entity.hide();

    // Build chapter 3D world
    if (ch === 1) {
      this.chapterHooks = await buildChapter1(this.world, this.assets, this.state.data.code, this.state.data.wakes);
    } else if (ch === 2) {
      this.chapterHooks = await buildChapter2(this.world, this.assets, this.state.data.wakes);
    } else if (ch === 3) {
      this.chapterHooks = await buildChapter3(this.world, this.assets, this.state.data.wakes);
    } else if (ch === 4) {
      this.chapterHooks = await buildChapter4(this.world, this.assets, this.state.data.wakes);
    } else {
      this.chapterHooks = await buildChapter5(this.world, this.assets, this.state.data.wakes);
    }
    if (token !== this.runToken) return;

    // If jumping directly into Ch.3/4/5 from Chapter Select without prior thefts,
    // seed the story-paced senses (Ear/Eye/Flashlight) so Sensory Hijacking & Identity Erosion shine immediately!
    if (!resume) {
      const due: BodyPartId[] =
        ch === 3 ? ['eye'] : ch === 4 ? ['eye', 'flashlight'] : ch === 5 ? ['eye', 'flashlight', 'ear'] : [];
      for (const part of due) {
        // What the shrine gave back stays yours until you are caught again.
        if (this.state.hasLost(part) || this.state.data.reclaimedParts.includes(part)) continue;
        this.state.stealSpecificOrNext(part);
      }
      this.audio.setEarStolen(this.state.hasLost('ear'));
    }

    if (ch === 5) await this.warmUpDouble(token);
    if (token !== this.runToken) return;
    await this.entity.setup();
    await this.warmUpViews(token);
    if (token !== this.runToken) return;
    this.loading = false;
    this.registerChapterInteractables(ch);
    this.soundscape.enter(this.chapterEmitters(ch));

    // Restore unlocked doors & mid-zone progress cleanly on seamless Continue!
    if (resume && Array.isArray(this.state.data.openDoors)) {
      for (const doorId of this.state.data.openDoors) {
        this.world.setDoorOpen(doorId, true, true);
      }
      this.restoreWorldFromFlags(ch);
    }

    // Room 308 Haunted Mirror inspection in every chapter!
    this.interactables.push({
      id: 'room308_mirror',
      pos: this.chapterHooks.mirrorPos.clone(),
      radius: 2.6,
      label: '308호 거울 들여다보기',
      when: () => this.phase === 'dream' || this.phase === 'reality',
      act: () => {
        const stage = this.state.erosionStage();
        this.audio.play('whisper', 0.65, 0.92, true);
        if (stage === 0) {
          this.ui.say('거울 속 내 얼굴이… 어딘가 낯설다. 내가 원래 이렇게 창백했나.', 3.8, true);
        } else if (stage === 1) {
          this.ui.say('거울에 비친 내 옆얼굴이 흐릿하게 뭉개져 있다. ……누가 지우개로 문지른 것처럼.', 4.2, true);
        } else if (stage === 2) {
          this.ui.say('이상하다. 거울 속 내 눈과 귀가 비어가고 있는데… 어둠 너머 저쪽은 점점 또렷해진다.', 4.6, true);
        } else if (stage === 3) {
          this.ui.say('거울 속 내가 반쯤 투명하다. 환자복만 텅 비어 서 있다… 저쪽이 진짜 내 몸인가?', 4.8, true);
        } else {
          this.ui.say('거울에 얼굴이 없다. 텅 빈 껍질만 서 있다. ……나는 어젯밤 다리에 버려진 쪽이다.', 5.0, true);
        }
      },
    });

    // Add locker hiding interactables automatically
    for (const lk of this.world.lockers) {
      this.interactables.push({
        id: `hide_${lk.id}`,
        pos: lk.exitPos.clone().setY(1.2),
        radius: 2.3,
        label: '사물함에 숨기',
        when: () => !this.player.hiddenLocker && (this.phase === 'dream' || this.phase === 'reality'),
        act: () => {
          this.player.enterLocker(lk);
          this.entity.noteLockerEntered(lk, this.player, this.world);
          this.ui.setLockerView(true);
          this.audio.play('locker_shut', 0.7);
          this.ui.say('숨을 죽이자… (E 키로 나오기)', 2.4, true);
        },
      });
    }

    this.ui.refreshBodyHUD();

    // Start either Dream intro (first time in chapter) or Reality wake-up
    const patchOfChapter: Record<ChapterId, RealityPatchId> = {
      1: 'ch1_bridge_cut',
      2: 'ch2_hall_flooded',
      3: 'ch3_elevator_wrecked',
      4: 'ch4_gate_sealed',
      5: 'ch5_bridge_fractured',
    };

    if (ch === 5) {
      this.state.applyRealityPatch('ch5_bridge_fractured');
      await this.startChapter5Climax(token);
    } else if (this.layer() === 'reality') {
      this.state.applyRealityPatch(patchOfChapter[ch]);
      await this.wakeUpInBed({
        reason: resume ? 'resume' : 'arrive',
        token,
      });
    } else if (ch === 2) {
      await this.openEyesInDream(token);
    } else {
      await this.startChapterNightmare(ch, token);
    }
    // Left for the title or another area meanwhile: this world is no longer the one to save.
    if (token !== this.runToken) return;
    // Auto-save cleanly on entering a new connected area!
    this.autoSaveCheckpoint(ch > 1);
  }

  /** Puts collected items, power and lanterns back the way the saved flags say they were. */
  private restoreWorldFromFlags(ch: ChapterId): void {
    const refs = this.chapterHooks!.refs;
    if (ch === 1) {
      refs.fuseA.visible = !this.flags.fuse_a;
      refs.fuseB.visible = !this.flags.fuse_b;
      refs.setPowered(!!this.flags.power);
      for (let i = 0; i < 3; i++) {
        if (this.flags[`dr_${i}`] && refs.drawers[i]) refs.drawers[i].position.z += 0.65;
      }
      if (this.layer() === 'dream') this.flags.ch1Chase = this.flags.ch1Voice = false;
    } else if (ch === 2) {
      if (this.flags.valveShut) {
        refs.drainFlood();
        refs.setValveTurn(1);
      }
    } else if (ch === 3) {
      for (let i = 0; i < 3; i++) {
        if (this.flags[`sp_${i}`] && refs.specimenDrawers[i]) refs.specimenDrawers[i].position.z += 0.7;
      }
      if (this.flags.gotCourtyardKey) refs.keyProp.visible = false;
    } else if (ch === 4) {
      for (let i = 1; i <= 3; i++) {
        if (this.flags[`rel_${i}`]) refs[`relic${i}`].visible = false;
      }
    } else if (ch === 5) {
      for (let i = 0; i < 3; i++) {
        if (this.flags[`lan_${i}`]) refs.lightLantern(i);
      }
    }
  }

  /** Persists mid-area progress silently and flashes the subtle bottom-right auto-save whisper */
  private autoSaveCheckpoint(showToast = true): void {
    this.state.data.zoneFlags = { ...this.flags };
    const openDoors: string[] = [];
    for (const [id, d] of this.world.doors.entries()) {
      if (d.open) openDoors.push(id);
    }
    this.state.data.openDoors = openDoors;
    const saved = this.state.save();
    if (saved && showToast && this.phase !== 'title') {
      this.ui.flashAutoSave();
    }
  }
  private async startChapterNightmare(ch: ChapterId, token: number): Promise<void> {
    if (!this.chapterHooks) return;
    this.phase = 'cutscene';
    this.camTween = null;
    this.chapterHooks.setRealityMode(false, false);
    this.ui.setChapterHeader(ch, 'dream');

    await this.player.setHeld(this.state.hasLost('flashlight') ? 'open' : 'flash');
    this.player.flashOn = true;

    // Start each chapter directly in its distinct iconic atmosphere! (Bed 308 stays the wake-up anchor when reality patches!)
    if (ch === 1) {
      this.player.place(this.chapterHooks.standPos, this.chapterHooks.bedLookYaw, 0.25);
      this.player.eyeHeight = 1.15;
    } else if (ch === 3) {
      // Directly in the freezing Sub-Basement Morgue Archive facing the Service Elevator & Morgue wing!
      this.world.setDoorOpen('ch3_308', true, true);
      this.player.place(new THREE.Vector3(26.0, 0, 46.8), 0, 0);
    } else if (ch === 4) {
      // Directly outdoors in the Rainy Moonlit Sanatorium Courtyard facing the Main Iron Gate!
      this.world.setDoorOpen('ch4_308', true, true);
      this.player.place(new THREE.Vector3(30.0, 0, 47.5), 0, 0);
    }

    this.blinkEffect = 0.7;
    await this.fade(0, 1.0);
    if (token !== this.runToken) return;

    this.blinkEffect = 0;
    if (ch === 1) {
      await this.tweenCam({ eye: 1.62, pitch: -0.02 }, 0.9);
      if (token !== this.runToken) return;
    }

    this.phase = 'dream';
    this.player.control = true;
    this.requestPointerLock();

    if (ch === 1) {
      this.ui.say('……몇 시지? 병동이 이상할 정도로 조용하다.', 4.0);
    } else if (ch === 3) {
      this.ui.say('차가운 지하 영안실 복도… 저 앞 화물 승강기에 불이 켜져 있다.', 4.0);
    } else if (ch === 4) {
      this.ui.say('비가 쏟아지는 정원이다. 안개 너머로 요양병원 정문이 보인다.', 4.2);
    }
  }

  // =========================================================================
  // CROSSING BETWEEN REALITY AND DREAM THROUGH BED 308 (CHAPTER 2)
  // =========================================================================
  private async fallAsleep(): Promise<void> {
    if (this.phase !== 'reality' || !this.player.control) return;
    const token = this.beginScene();
    this.phase = 'cutscene';
    this.player.control = false;
    this.entity.hide();
    this.audio.play('bed', 0.8);
    this.state.data.layer = 'dream';
    this.autoSaveCheckpoint(false);
    await this.tweenCam(
      { pos: this.chapterHooks!.bedPos, eye: 0.92, yaw: this.chapterHooks!.bedLookYaw, pitch: 1.0 },
      0.9
    );
    await this.fade(1, 0.8);
    if (token !== this.runToken) return;
    await this.openEyesInDream(token);
  }

  private async openEyesInDream(token: number): Promise<void> {
    this.phase = 'cutscene';
    this.entity.hide();
    this.dreamWatcherShown = false;
    this.chapterHooks!.setRealityMode(false, false);
    this.world.setDoorOpen('ch2_308', true, true);
    await this.player.setHeld(this.state.hasLost('flashlight') ? 'open' : 'flash');
    this.player.flashOn = true;
    this.player.place(this.chapterHooks!.standPos, this.chapterHooks!.bedLookYaw, 0);
    await this.fade(0, 1.2);
    if (token !== this.runToken) return;
    this.phase = 'dream';
    this.player.control = true;
    this.requestPointerLock();
    this.ui.say('……같은 병실인데, 복도에서 물소리가 이제 막 시작됐다.', 4.0);
  }

  private async wakeFromDream(): Promise<void> {
    if (this.phase !== 'dream' || !this.player.control) return;
    const token = this.beginScene();
    this.phase = 'cutscene';
    this.player.control = false;
    this.entity.hide();
    await this.fade(1, 0.9);
    if (token !== this.runToken) return;
    await this.wakeUpInBed({ reason: 'left', token });
  }

  private shutValveInDream(): void {
    void this.triggerRealityPatchHazard(
      'ch2_hall_flooded',
      async () => {
        this.entity.hide();
        this.audio.play('water_stop', 0.9);
        this.audio.play('spark', 0.8);
        this.audio.play('light_buzz', 0.48, 0.9, true);
        this.audio.play('whisper', 0.42, 0.84, true);
        this.lightning = 0.55;
        this.player.shake = 0.025;
        this.ui.say('밸브가 잠겼다. 젖은 손에 전기가 흐르고…… 누군가의 차가운 손끝이 내 오른쪽 눈을 덮는다.', 4.2);
        await this.wait(3.4);
        this.player.shake = 0;
      },
      'eye',
      () => {
        this.flags.valveShut = true;
        this.chapterHooks!.refs.drainFlood();
      }
    );
  }

  // =========================================================================
  // CHILLING TIME-REWIND & BED WAKE-UP REALIZATION (BODY PART + REALITY PATCH!)
  // =========================================================================
  private async triggerRealityPatchHazard(
    patchId: RealityPatchId,
    dreamDeathSeq: () => Promise<void>,
    guaranteedStoryTheft?: BodyPartId,
    commit?: () => void
  ): Promise<void> {
    const token = this.beginScene();
    this.phase = 'cutscene';
    this.player.control = false;

    await dreamDeathSeq();
    if (token !== this.runToken) return;

    // Hybrid Story-Paced Theft: guarantees players experience Ear Echo (Ch.2) & Right-Eye Vision (Ch.3)!
    let stolenPart: BodyPartId | undefined;
    if (guaranteedStoryTheft && !this.state.hasLost(guaranteedStoryTheft)) {
      const s = this.state.stealSpecificOrNext(guaranteedStoryTheft);
      if (s) {
        stolenPart = s;
        this.audio.play(BODY_PARTS[s].cryAudio, 0.85, 1.0, true);
      }
    }

    // One save holds the theft, the changed reality and where you wake up.
    this.state.data.layer = 'reality';
    this.state.applyRealityPatch(patchId);
    commit?.();
    this.autoSaveCheckpoint(false);

    // Eerie time-rewind pull (no harsh bang jumpscare!)
    this.rewindEffect = 0.85;
    this.audio.play('riser', 0.42, 0.85, true);
    await this.wait(0.55);
    this.ui.setFade(1);
    this.rewindEffect = 0;
    this.audio.setEarStolen(this.state.hasLost('ear'));
    await this.entity.refreshStolenTrophies();
    this.ui.refreshBodyHUD();
    await this.wait(1.2);
    if (token !== this.runToken) return;

    await this.wakeUpInBed({
      reason: 'patch',
      patchId,
      stolenPart,
      token,
    });
  }

  private async handleEntityCatch(): Promise<void> {
    if (this.phase === 'cutscene' || this.phase === 'title' || this.phase === 'ending') return;
    const token = this.beginScene();
    const soon = this.phase === 'reality' && this.elapsed - this.releasedAt < 75;
    this.quickCatches = soon ? this.quickCatches + 1 : 0;
    this.phase = 'cutscene';
    this.player.control = false;
    // Sudden vacuum of silence — infinitely creepier than a loud jumpscare scream!
    this.soundscape.hush(4.5);

    if (this.player.hiddenLocker) {
      this.player.exitLocker();
      this.ui.setLockerView(false);
    }

    // Uncanny silent encounter: Entity stops 1.35m in front of you and gazes calmly without screaming
    this.entity.group.visible = true;
    this.entity.mode = 'stand';
    const toPlayer = this.player.pos.clone().sub(this.entity.group.position);
    toPlayer.y = 0;
    if (toPlayer.length() > 0.01) toPlayer.normalize();
    this.entity.group.position.copy(this.player.pos).addScaledVector(toPlayer, -1.35);
    this.entity.face(this.player.pos);

    // Smoothly turn your gaze to meet its pale faceless stare (zero violent camera snap!)
    const dx = this.entity.group.position.x - this.player.pos.x;
    const dz = this.entity.group.position.z - this.player.pos.z;
    const targetYaw = Math.atan2(-dx, -dz);
    let yawDiff = targetYaw - this.player.yaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;

    this.state.data.layer = 'reality';
    const stolenPart = this.state.stealNextBodyPart();
    this.bloodFlash = 0.24;
    this.audio.play('whisper', 0.44, 0.82, true);
    if (stolenPart) {
      this.audio.play(BODY_PARTS[stolenPart].cryAudio, 0.48, 0.92, true);
    }

    await this.tweenCam({ yaw: this.player.yaw + yawDiff, pitch: 0.06, roll: 0.03 }, 0.65);
    if (token !== this.runToken) return;

    // Cold heavy eyelids close slowly as it takes your sense
    for (let i = 0; i < 14; i++) {
      this.blinkEffect = (i / 13) * 0.92;
      await this.wait(0.04);
      if (token !== this.runToken) return;
    }

    // Quiet eerie time-rewind dissolve back to Bed 308 (no loud bang!)
    this.rewindEffect = 0.75;
    this.audio.play('riser', 0.36, 0.78, true);
    await this.wait(0.45);
    this.ui.setFade(1);
    this.blinkEffect = 0;
    this.rewindEffect = 0;
    this.entity.hide();
    await this.entity.refreshStolenTrophies();
    this.audio.setEarStolen(this.state.hasLost('ear'));
    this.ui.refreshBodyHUD();

    // Ensure current chapter's reality patch is active on wake if caught during dream
    const ch = this.state.data.chapter;
    const chPatchMap: Record<ChapterId, RealityPatchId> = {
      1: 'ch1_bridge_cut',
      2: 'ch2_hall_flooded',
      3: 'ch3_elevator_wrecked',
      4: 'ch4_gate_sealed',
      5: 'ch5_bridge_fractured',
    };
    this.state.applyRealityPatch(chPatchMap[ch]);

    await this.wait(1.3);
    if (token !== this.runToken) return;

    await this.wakeUpInBed({
      reason: 'caught',
      stolenPart: stolenPart ?? undefined,
      token,
    });
  }

  /**
   * CORE SIGNATURE SCENE:
   * Waking up in Bed 308 thinking it was just a dream —
   * with dedicated, spine-chilling camera choreography that LOOKS DIRECTLY at the stolen body part!
   */
  private async wakeUpInBed(opts: {
    reason: 'patch' | 'caught' | 'resume' | 'arrive' | 'left';
    patchId?: RealityPatchId;
    stolenPart?: BodyPartId;
    token: number;
  }): Promise<void> {
    if (!this.chapterHooks) return;
    const { token } = opts;
    const ch = this.state.data.chapter;

    this.state.data.layer = 'reality';
    if (opts.reason !== 'resume') this.state.data.wakes += 1;
    this.flags.inDrain = this.flags.inMorgue = this.flags.atOffice = false;
    this.autoSaveCheckpoint(true);

    const chPatchMap: Record<ChapterId, RealityPatchId> = {
      1: 'ch1_bridge_cut',
      2: 'ch2_hall_flooded',
      3: 'ch3_elevator_wrecked',
      4: 'ch4_gate_sealed',
      5: 'ch5_bridge_fractured',
    };
    const isPatched = this.state.hasPatch(chPatchMap[ch]);
    this.chapterHooks.setRealityMode(true, isPatched);
    this.ui.setChapterHeader(ch, 'reality');

    this.entity.hide();

    // Cleanly reset any residual trauma/shake/sync state before waking up in Bed 308!
    this.world.blackout = false;
    this.dreadBlackoutTimer = 22;
    this.player.shake = 0;
    this.player.roll = 0;
    this.player.syncing = false;
    this.syncFocus = 0;
    this.syncOverload = 0;
    this.syncActiveUI = false;
    this.ui.setSyncActive(false);

    // Lay player down on Bed 308 staring up at ceiling
    this.player.place(this.chapterHooks.bedPos, this.chapterHooks.bedLookYaw, 1.08);
    this.player.eyeHeight = 0.92;
    await this.player.setHeld('');
    this.blinkEffect = 0.95;

    this.audio.play('gasp', 1.0, 1.0, true);
    this.ui.setFade(0);

    // Slow heavy eyelid opening
    for (let i = 0; i < 16; i++) {
      this.blinkEffect = 0.95 * (1 - i / 15);
      await this.wait(0.035);
      if (token !== this.runToken) return;
    }
    this.blinkEffect = 0;
    this.audio.play('bed', 0.6);

    if (ch === 2) {
      this.ui.say(this.shortWakeLine(opts.reason, opts.stolenPart), 4.2);
    } else if (opts.stolenPart) {
      // ---------- DEDICATED SPINE-CHILLING BODY-PART REALIZATION SEQUENCE ----------
      await this.playStolenBodyPartWakeSequence(opts.stolenPart, token);
      if (token !== this.runToken) return;
    } else if (opts.reason === 'patch' && opts.patchId) {
      // ---------- REALITY PATCH WAKE-UP REALIZATION ----------
      this.ui.say('헉……!', 1.4);
      await this.wait(1.3);
      if (token !== this.runToken) return;

      await this.tweenCam({ eye: 1.28, pitch: -0.08 }, 0.9);
      this.ui.say('아…… 꿈이었나.', 2.2);
      await this.wait(2.2);
      if (token !== this.runToken) return;

      // Look down at own feet / hands for uncanny reality bleed detail!
      await this.tweenCam({ pitch: -0.98 }, 0.85);
      const bleedLine: Record<RealityPatchId, string> = {
        ch1_bridge_cut: '……그런데 왜 발바닥이 차가운 진흙투성이지.',
        ch2_hall_flooded: '……이불이 젖어 있다. 손끝에서 전기가 타는 냄새가 난다.',
        ch3_elevator_wrecked: '……손톱 밑에 녹슨 철가루가 끼어 있다. 꿈이 아니었다.',
        ch4_gate_sealed: '……환자복이 빗물에 젖어 있다. 창밖 쇠사슬 소리가 아직도 들린다.',
        ch5_bridge_fractured: '……손바닥에 밧줄에 쓸린 붉은 자국이 선명하다.',
      };
      this.ui.say(bleedLine[opts.patchId], 3.4);
      await this.wait(3.2);
      if (token !== this.runToken) return;

      const pMeta = REALITY_PATCHES[opts.patchId];
      this.ui.showBanner('현실이 변형되었다 · REALITY PATCHED', pMeta.titleKo, pMeta.realityEffectKo, 5.6);
    } else {
      this.ui.say('……또 308호 침대다. 창밖이 희뿌옇다.', 2.6);
      await this.wait(1.8);
      if (token !== this.runToken) return;
    }

    // Subtle eerie glance toward Room 308's Mirror as you get up once erosion begins (>= 2 senses lost)!
    if (ch !== 2 && this.state.erosionStage() >= 2 && opts.reason !== 'resume') {
      const mPos = this.chapterHooks.mirrorPos;
      const toM = mPos.clone().sub(this.chapterHooks.standPos);
      const mirrorYaw = Math.atan2(-toM.x, -toM.z);
      await this.tweenCam(
        {
          pos: this.chapterHooks.standPos,
          eye: 1.62,
          yaw: mirrorYaw,
          pitch: -0.02,
          roll: 0,
        },
        1.15
      );
      if (token !== this.runToken) return;
      this.ui.say(
        this.state.erosionStage() >= 3
          ? '……거울을 봐. 내 윤곽이 전보다 훨씬 희미해져 있다.'
          : '……잠깐, 벽 거울에 비친 내 얼굴이 왜 저렇게 흐릿하지.',
        3.4,
        true
      );
      await this.wait(1.8);
      if (token !== this.runToken) return;
      await this.tweenCam({ yaw: this.chapterHooks.bedLookYaw, pitch: 0 }, 0.75);
    } else {
      // Stand up beside Bed 308
      await this.tweenCam(
        {
          pos: this.chapterHooks.standPos,
          eye: 1.62,
          yaw: this.chapterHooks.bedLookYaw,
          pitch: 0,
          roll: 0,
        },
        1.15
      );
    }
    if (token !== this.runToken) return;

    await this.player.setHeld(this.state.hasLost('flashlight') ? 'open' : 'flash');
    this.player.flashOn = true;
    this.phase = 'reality';
    this.player.control = true;
    this.requestPointerLock();

    this.configureRealityChapterState(ch);
    if (opts.reason === 'caught' && !opts.stolenPart) {
      // Nothing left to take: progress stays, but the link to its senses is numb for a while.
      this.syncCooldown = 10;
      this.ui.say('더 빼앗길 것도 없다. ……저쪽의 감각이 한동안 잡히지 않는다.', 4.2);
    }
  }

  /** Says only what the body feels. The player finds out the rest by moving, looking and pressing Q. */
  private shortWakeLine(reason: string, part?: BodyPartId): string {
    const felt: Record<BodyPartId, string> = {
      eye: '오른쪽 눈이 안 떠진다. ……그런데 집중하면, 여기가 아닌 어딘가가 보인다.',
      flashlight: '손에 부서진 손잡이만 남았다. 복도 쪽에서 내 손전등 불빛이 흔들린다.',
      leg: '오른쪽 다리에 힘이 안 들어간다.',
      ear: '내 심장 소리밖에 안 들린다.',
      arm: '왼쪽 소매가 비어 있다. 한 손으로 버텨야 한다.',
    };
    if (part) return `……${felt[part]}`;
    if (reason === 'arrive') return '……308호다. 문밖 복도에서 물 흐르는 소리가 난다.';
    if (reason === 'left') return '……깼다. 물소리는 그대로다.';
    return '……또 308호 침대다.';
  }

  /**
   * The exact sequence requested by the user:
   * Looking directly at the stolen body part with skin-crawling realization dialogue!
   */
  private async playStolenBodyPartWakeSequence(
    part: BodyPartId,
    token: number
  ): Promise<void> {
    const meta = BODY_PARTS[part];
    const baseYaw = this.chapterHooks!.bedLookYaw;

    if (part === 'ear') {
      // Muffled silence + loud heartbeat + camera turns left to inspect bloodstained pillow / ear side!
      this.audio.play('heart', 1.0, 0.9, true);
      this.ui.say('헉……! ……어? 왜 아무 소리도 안 들리지?', 2.8);
      await this.wait(2.5);
      if (token !== this.runToken) return;

      await this.tweenCam({ eye: 1.15, yaw: baseYaw + 0.95, pitch: -0.45, roll: 0.14 }, 1.1);
      this.audio.play('heart', 1.0, 0.85, true);
      this.ui.say('베개 옆이 검붉게 젖어 있다. ……귀가 있어야 할 자리가, 매끈하다.', 3.8);
      await this.wait(3.8);
      if (token !== this.runToken) return;

      await this.tweenCam({ yaw: baseYaw, pitch: -0.05, roll: 0 }, 0.9);
      this.ui.say('내 심장 소리밖에 안 들려. ……그런데 숨을 죽이고 가만히 집중하면, 복도 저편의 소리가 희미하게 겹쳐 들릴 것 같다.', 4.6, true);
      await this.wait(4.2);
    } else if (part === 'eye') {
      // Right side stays dark red-occluded -> pan right trying to see -> raise bloody hand in front of face!
      this.ui.say('……눈이, 오른쪽 눈이 안 떠진다.', 2.6);
      await this.wait(2.3);
      if (token !== this.runToken) return;

      await this.tweenCam({ eye: 1.24, yaw: baseYaw - 0.65, pitch: -0.05 }, 0.75);
      await this.player.setHeld('open_blood');
      this.ui.say('아니… 눈이 감긴 게 아니다. 오른쪽 시야 너머로, 어딘가 어두운 복도가 겹쳐 보이고 있다.', 4.3);
      await this.wait(4.1);
      if (token !== this.runToken) return;

      await this.tweenCam({ yaw: baseYaw, pitch: -0.02 }, 0.8);
      this.audio.play('whisper', 0.9, 0.9, true);
      this.ui.say('저것이 지금 내 오른쪽 눈으로 어둠 속을 걸어 다니고 있다… 숨을 멈추고 집중하면 그 시야가 더 또렷해질 것 같다.', 4.6, true);
      await this.wait(4.0);
    } else if (part === 'flashlight') {
      // Look down at right hand -> broken faint penlight -> stolen flashlight sweeps the corridor wall outside!
      await this.tweenCam({ eye: 1.22, yaw: baseYaw - 0.35, pitch: -0.62 }, 0.9);
      await this.player.setHeld('open');
      this.ui.say('손전등이…… 부서진 손잡이만 남아 있다. 희미하게 깜빡일 뿐이다.', 3.4);
      await this.wait(3.3);
      if (token !== this.runToken) return;

      // Turn toward the doorway: spawn temporary sweeping beam outside!
      await this.tweenCam({ yaw: baseYaw, pitch: -0.04 }, 0.85);
      const sweepLight = new THREE.SpotLight(0xdceeff, 16, 18, Math.PI / 5, 0.5);
      sweepLight.position.set(this.chapterHooks!.standPos.x, 1.5, this.chapterHooks!.standPos.z - 8.5);
      const sweepTgt = new THREE.Object3D();
      sweepTgt.position.set(this.chapterHooks!.standPos.x - 2, 1.2, this.chapterHooks!.standPos.z - 2);
      this.sceneProps.add(sweepLight, sweepTgt);
      this.scene.add(this.sceneProps);
      sweepLight.target = sweepTgt;
      this.playStepsOutside('ghost_step', 5, 0.62);
      this.ui.say('……누군가 내 손전등을 켜고 복도를 비추고 있다. 내 방 쪽으로.', 3.8, true);
      for (let i = 0; i < 24; i++) {
        sweepTgt.position.x = this.chapterHooks!.standPos.x - 2 + (i / 23) * 4;
        await this.wait(0.11);
        if (token !== this.runToken) return;
      }
      this.sceneProps.removeFromParent();
      this.sceneProps.clear();
    } else if (part === 'leg') {
      // Tilt camera ALL THE WAY DOWN toward the foot of Bed 308 -> limping stagger!
      await this.tweenCam({ eye: 1.22, yaw: baseYaw, pitch: -1.16, roll: 0.08 }, 1.1);
      this.ui.say('일어나려고 했는데…… 오른쪽 다리에 감각이 없다.', 3.0);
      await this.wait(2.9);
      if (token !== this.runToken) return;

      this.ui.say('이불 끝이 이상하게 얇다. ……발이 있어야 할 자리가, 비어 있다.', 3.6);
      await this.wait(3.5);
      if (token !== this.runToken) return;

      // Sudden heavy stagger downward as you try to put weight on it
      await this.tweenCam({ eye: 1.05, pitch: -0.35, roll: 0.18 }, 0.45);
      this.playStepsOutside('ghost_run', 9, 0.27);
      this.ui.say('복도 저편에서 뛰어오는 발소리가… 아까보다 훨씬 빠르다.', 3.4, true);
      await this.wait(3.1);
    } else if (part === 'arm') {
      // Pan down-left toward empty hanging left sleeve -> right hand trembles violently
      await this.tweenCam({ eye: 1.22, yaw: baseYaw + 0.62, pitch: -0.84, roll: -0.1 }, 1.05);
      this.ui.say('……왼팔이 저린 줄 알았다.', 2.4);
      await this.wait(2.3);
      if (token !== this.runToken) return;

      this.ui.say('환자복 왼쪽 소매가 텅 빈 채 바닥으로 축 늘어져 있다. 피도 나지 않는다. 처음부터 없었던 것처럼.', 4.2);
      await this.wait(4.1);
      if (token !== this.runToken) return;

      await this.tweenCam({ yaw: baseYaw, pitch: -0.1, roll: 0 }, 0.8);
      this.audio.play('knob_slow', 0.9);
      this.ui.say('손이 떨려서 문조차 제대로 못 잡겠다. ……문 너머에서 누군가 문고리를 천천히 돌리고 있다.', 3.8, true);
      await this.wait(3.4);
    }

    this.ui.showBanner(
      `신체 강탈 · ${meta.nameKo}`,
      '꿈에서 빼앗긴 감각이 현실에서도 사라졌다',
      `${meta.playerPenaltyKo}\n${meta.entityGainKo}`,
      6.4
    );
  }

  /** Sends the entity out from its patrol point farthest from you, and gives you a fair start. */
  private releaseEntity(): void {
    const from = this.player.pos;
    let start = this.entity.waypoints[0];
    let longest = -1;
    for (const point of this.entity.waypoints) {
      const walk = this.world.findPath(from, point).length;
      if (walk > longest) {
        longest = walk;
        start = point;
      }
    }
    this.entity.showAt(start, 'patrol');
    // Caught again soon after waking: a longer head start each time.
    this.entity.startGrace(from, 6 + 4 * Math.min(2, this.quickCatches));
    this.releasedAt = this.elapsed;
  }

  private configureRealityChapterState(ch: ChapterId): void {
    if (ch === 1) {
      if (this.flags.ch1HallStalker) {
        this.entity.waypoints = [
          new THREE.Vector3(29, 0, 62),
          new THREE.Vector3(29, 0, 82),
          new THREE.Vector3(22, 0, 74),
          new THREE.Vector3(36, 0, 72),
        ];
        this.entity.baseSpeed = 3.85;
        this.releaseEntity();
      }
    } else if (ch === 2) {
      // Draining the hall opens a shortcut for both of you: its beat grows into a loop through the hall.
      this.entity.waypoints = (
        this.flags.valveShut
          ? [[12, 18], [12, 47], [26, 44], [36, 41], [39.5, 33], [36, 25], [26, 22]]
          : [[12, 18], [12, 47], [28, 48], [12, 47], [12, 18], [28, 18]]
      ).map(([x, z]) => new THREE.Vector3(x, 0, z));
      this.entity.baseSpeed = 3.95;
      this.releaseEntity();
    } else if (ch === 3) {
      this.entity.waypoints = [
        new THREE.Vector3(14, 0, 24),
        new THREE.Vector3(14, 0, 42),
        new THREE.Vector3(26, 0, 17),
        new THREE.Vector3(10, 0, 17),
      ];
      this.entity.baseSpeed = 4.0;
      this.releaseEntity();
    } else if (ch === 4) {
      this.entity.waypoints = [
        new THREE.Vector3(16, 0, 38),
        new THREE.Vector3(18, 0, 20),
        new THREE.Vector3(44, 0, 22),
        new THREE.Vector3(42, 0, 42),
      ];
      this.entity.baseSpeed = 4.1;
      this.releaseEntity();
    } else if (ch === 5) {
      if (this.chapterHooks?.refs?.allLit?.()) {
        void this.setupBridgeEncounter();
      } else {
        this.entity.waypoints = [
          new THREE.Vector3(18, 0, 50),
          new THREE.Vector3(40, 0, 50),
          new THREE.Vector3(40, 0, 42),
          new THREE.Vector3(18, 0, 42),
        ];
        this.entity.baseSpeed = 4.1;
        this.releaseEntity();
      }
    }
  }

  // =========================================================================
  // CHAPTER 5 CLIMAX: THE LAST NIGHT'S BRIDGE
  // =========================================================================
  private async startChapter5Climax(token: number): Promise<void> {
    if (!this.chapterHooks) return;
    this.ui.setChapterHeader(5, 'reality');

    // Start Chapter 5 dramatically outdoors on the stormy gorge rim looking straight at the Suspension Bridge!
    this.player.place(new THREE.Vector3(29.0, 0, 56.5), 0, -0.02);
    this.world.setDoorOpen('ch5_308', true, true);
    await this.player.setHeld(this.state.hasLost('flashlight') ? 'open' : 'flash');
    this.player.flashOn = true;
    await this.fade(0, 1.8);
    if (token !== this.runToken) return;

    this.phase = 'reality';
    this.player.control = true;
    this.requestPointerLock();

    const lostCount = this.state.data.stolenParts.length;
    this.ui.say(
      lostCount > 0
        ? `꿈과 현실이 하나로 겹쳐졌다. 빼앗긴 ${lostCount}개의 감각을 품은 채, 저것이 다리 앞에서 기다리고 있다.`
        : '폭풍우 너머 어젯밤의 다리가 되살아났다. 이제 모든 진실을 끝낼 시간이다.',
      5.0
    );

    if (this.chapterHooks.refs.allLit()) {
      await this.setupBridgeEncounter();
      return;
    }

    // Fully Evolved Entity patrols the misty gorge rim (humanized if 3+ senses taken!)
    await this.entity.setup();
    this.entity.waypoints = [
      new THREE.Vector3(18, 0, 50),
      new THREE.Vector3(40, 0, 50),
      new THREE.Vector3(40, 0, 42),
      new THREE.Vector3(18, 0, 42),
    ];
    this.entity.baseSpeed = 4.1;
    this.releaseEntity();
  }

  /** All three lanterns lit: the other self waits mid-bridge and the knife is in your hand. */
  private async setupBridgeEncounter(): Promise<void> {
    this.entity.hide();
    await this.entity.setup('man');
    this.entity.showAt(new THREE.Vector3(29, 0, 29.5), 'stand', this.player.pos);
    await this.player.setHeld('knife');
    this.audio.play('knife', 0.8);
  }

  // =========================================================================
  // INTERACTABLES PER CHAPTER
  // =========================================================================
  private registerChapterInteractables(ch: ChapterId): void {
    const add = (it: Interactable) => this.interactables.push(it);
    const hooks = this.chapterHooks!;

    if (ch === 1) {
      // Room 308 Locker (bedsheet rope + empty knife sheath)
      add({
        id: 'ch1_locker',
        pos: new THREE.Vector3(33.3, 1.3, 89.8),
        radius: 2.6,
        label: () => (this.phase === 'dream' ? '사물함' : '308호 사물함 열기'),
        when: () => !this.flags.rope,
        heavy: true,
        act: async () => {
          if (this.phase === 'dream') {
            this.audio.play('locker_rattle', 0.6);
            this.ui.say('잠겨 있다.');
            return;
          }
          this.flags.rope = true;
          this.audio.play('locker', 0.8);
          this.later(0.6, () => this.audio.play('cloth', 0.8));
          this.ui.say('내 사물함이다. 침대 시트를 찢어 엮은 밧줄과… 빈 칼집. 칼은 어디 갔지?', 4.8);
          this.autoSaveCheckpoint(false);
        },
      });

      // Nurse Log (Identity Erosion mystery!)
      add({
        id: 'ch1_nurse_log',
        pos: new THREE.Vector3(19.6, 1.0, 71.6),
        radius: 2.6,
        label: '간호 일지 읽기',
        when: () => true,
        act: async () => {
          this.state.addClue('nurse_log');
          this.player.control = false;
          this.releasePointerLock();
          this.audio.play('paper', 0.8, 1, true);
          await this.ui.showNote(
            '간호 일지 — 308호 단독 입원',
            '308호 병실에는 침대가 두 개 놓여 있지만, 실제 입원 환자는 308호 한 명뿐이다.\n\n환자는 밤마다 옆 빈 침대를 바라보며 “그 사람이 다리를 건너지 말라고 했다”고 중얼거린다.\n\n하지만 307호 환자의 차트는 처음부터 존재하지 않았다.'
          );
          this.player.control = true;
          this.requestPointerLock();
        },
      });

      // Blood code on record room wall
      add({
        id: 'ch1_blood_code',
        pos: new THREE.Vector3(41.6, 1.4, 71.0),
        radius: 2.8,
        label: () => (this.phase === 'dream' ? '벽의 핏빛 숫자 확인' : '벽의 긁힌 자국 조사'),
        when: () => true,
        act: () => {
          if (this.phase === 'dream') {
            this.flags.sawCode = true;
            this.state.addClue('blood_code');
            this.ui.say(`피로 쓴 숫자다. ${this.state.data.code}.`, 4.2);
          } else {
            this.ui.say(
              this.state.hasClue('blood_code')
                ? `꿈에서는 여기에 ${this.state.data.code}가 적혀 있었다. 현실에선 누군가 손톱으로 긁어냈다.`
                : '누군가 벽의 숫자를 손톱으로 긁어 지워놓았다. 꿈에서 봤을지도 모른다.',
              4.4
            );
          }
        },
      });

      // Front Hospital Door
      add({
        id: 'ch1_front',
        pos: this.world.at(14, 28, 1.2),
        radius: 2.6,
        label: '현관문 열기',
        when: () => !this.world.doors.get('front')?.open,
        heavy: true,
        loud: true,
        act: () => {
          this.openDoor('front', 0.95);
        },
      });

      // Electronic Keypad to Underground Morgue
      add({
        id: 'ch1_keypad',
        pos: new THREE.Vector3(31.8, 1.3, 81.6),
        radius: 2.6,
        label: '지하 연결통로 전자자물쇠',
        when: () => !this.world.doors.get('service')?.open,
        act: async () => {
          if (this.phase === 'dream') {
            this.audio.play('bad', 0.7);
            this.ui.say('전원이 꺼져 있다.');
            return;
          }
          this.player.control = false;
          this.releasePointerLock();
          const val = await this.ui.showKeypad('지하 연결통로 · 네 자리 숫자');
          this.player.control = true;
          this.requestPointerLock();
          if (val === this.state.data.code) {
            this.audio.play('good', 0.85, 1, true);
            this.openDoor('service');
            this.autoSaveCheckpoint(false);
            this.ui.say('열렸다. 꿈속 벽에 피로 적혀 있던 숫자가 진짜였다.', 4.0);
          } else if (val) {
            this.audio.play('bad', 0.8, 1, true);
            this.ui.say(
              this.state.hasClue('blood_code')
                ? '암호가 틀렸다. 꿈속 기록실 벽에서 본 숫자를 떠올리자.'
                : '맞는 숫자를 모르겠다. ……308호 내 사물함에 있던 밧줄이라면 다리 쪽으로 내려갈 수 있을지도.',
              4.2
            );
          }
        },
      });

      // Descend to Morgue
      add({
        id: 'ch1_go_morgue',
        pos: new THREE.Vector3(41.2, 1.2, 81.0),
        radius: 2.5,
        label: '지하 영안실로 내려가기',
        when: () => this.phase === 'reality',
        act: async () => {
          this.entity.hide();
          this.audio.play('stairs', 0.8);
          await this.travelTo(this.world.at(63, 30), 0, 'inMorgue');
        },
      });

      // Broken Bridge Inspection / Rope Descent
      add({
        id: 'ch1_bridge',
        pos: new THREE.Vector3(29.0, 1.0, 39.6),
        radius: 2.8,
        label: () =>
          !this.flags.checkedBridge
            ? '끊어진 다리 살펴보기'
            : this.flags.rope
            ? '시트 밧줄을 묶고 배수로로 내려가기'
            : '내려갈 밧줄이 필요하다',
        when: () => this.phase === 'reality',
        act: async () => {
          if (!this.flags.checkedBridge) {
            this.flags.checkedBridge = true;
            this.ui.say('다리가 정말 끊어져 있다. 낡아서가 아니다… 밧줄이 칼로 깨끗하게 잘려 있다.', 4.6);
            // HIGH TENSION (ZERO JUMPSCARE): Awaken an active patrolling Stalker inside the hospital hallway!
            if (!this.flags.ch1HallStalker) {
              this.flags.ch1HallStalker = true;
              this.autoSaveCheckpoint(false);
              this.audio.play3D('door_shut', new THREE.Vector3(29, 0, 58), this.player.pos, 45, 1, 0.9);
              this.entity.waypoints = [
                new THREE.Vector3(29, 0, 62),
                new THREE.Vector3(29, 0, 82),
                new THREE.Vector3(22, 0, 74),
                new THREE.Vector3(36, 0, 72),
              ];
              this.entity.baseSpeed = 3.85;
              this.entity.showAt(new THREE.Vector3(29, 0, 75), 'patrol');
              this.later(2.6, () => {
                this.ui.say('……병원 안에서 문이 닫히는 소리가 났다. 누군가 복도를 돌아다니고 있다.', 4.0, true);
              });
            }
            return;
          }
          if (!this.flags.rope) {
            this.ui.say('내려가려면 밧줄이 필요하다. 308호 사물함을 뒤져보자.', 3.6);
            return;
          }
          hooks.refs.tiedRope.visible = true;
          this.entity.hide();
          this.audio.play('cloth', 0.9);
          this.later(0.4, () => this.audio.play('rope_creak', 0.9));
          await this.travelTo(this.world.at(42, 30), 0, 'inDrain');
          this.ui.say('떨어질 때 봤던 그 불빛… 꿈이 아니었으면 절대 몰랐을 길이다.', 4.0);
        },
      });

      // Drainage Tunnel: empty uniform & note in YOUR OWN handwriting!
      add({
        id: 'ch1_corpse',
        pos: new THREE.Vector3(92.0, 0.45, 34.4),
        radius: 2.8,
        label: '웅크린 환자복 조사',
        when: () => this.phase === 'reality',
        act: async () => {
          this.state.addClue('corpse_note');
          this.player.control = false;
          this.releasePointerLock();
          this.audio.play('cloth', 0.8, 1, true);
          this.audio.play('paper_crumple', 0.7, 1, true);
          await this.ui.showNote(
            '빈 환자복 속 내 필체의 쪽지',
            '나와 같은 노란 환자복. 그런데 가까이서 보니 안이 텅 비어 있다.\n\n주머니에 구겨져 있던 젖은 쪽지에는 틀림없는 내 글씨체로 적혀 있다.\n\n“거울을 보지 마. 저건 괴물이 아니야. 네가 돌아가기 싫어서 버려둔 쪽이야.”'
          );
          this.player.control = true;
          this.requestPointerLock();
        },
      });

      // Drainage Tunnel exit ladder
      add({
        id: 'ch1_tunnel_up',
        pos: this.world.at(48, 8, 1.2),
        radius: 2.6,
        label: '사다리를 올라 건너편으로',
        when: () => this.phase === 'reality',
        act: async () => {
          this.state.data.chapter1Route = '배수로';
          this.audio.play('ladder', 0.8);
          await this.travelTo(this.world.at(10, 9), -0.75, 'atOffice');
          this.ui.say('다리를 건너지 않고도 건너왔다.', 3.5);
        },
      });

      // Underground Morgue Drawers & Door & Ladder
      for (let i = 0; i < 3; i++) {
        add({
          id: `ch1_drawer_${i}`,
          pos: new THREE.Vector3(121.6, 1.2, 43 + i * 4.4),
          radius: 2.4,
          label: '시신 보관함 열기',
          when: () => this.phase === 'reality' && !this.flags[`dr_${i}`],
          heavy: true,
          loud: true,
          act: () => {
            this.flags[`dr_${i}`] = true;
            this.flags.drCount = (this.flags.drCount || 0) + 1;
            this.audio.play('drawer_steel', 0.9);
            const dr = hooks.refs.drawers[i];
            if (dr) dr.position.z += 0.65;
            if (this.flags.drCount === 1) {
              this.ui.say('비어 있다. 차가운 물기만 남아 있다.');
            } else if (this.flags.drCount === 2) {
              this.ui.say(`이름표만 놓여 있다. ‘307호. ${this.state.dateString()} 추락. 시신 미발견.’`, 4.6);
            } else {
              this.flags.morgueKey = true;
              this.later(1.6, () => this.audio.play('pick_key', 0.9));
              this.entity.baseSpeed = 3.75;
              this.entity.showAt(this.world.at(63, 30), 'chase', this.player.pos);
              this.entity.holdStare(1.8);
              this.audio.play3D('ghost_drag', this.entity.group.position, this.player.pos, 45, 1);
              this.ui.say('녹슨 철문 열쇠를 찾았다. ……저쪽 복도 끝에서 무언가 천천히 걸어오고 있다.', 4.2, true);
            }
            this.autoSaveCheckpoint(false);
          },
        });
      }

      add({
        id: 'ch1_morgue_door',
        pos: this.world.at(63, 19, 1.2),
        radius: 2.5,
        label: '영안실 철문',
        when: () => this.phase === 'reality' && !this.world.doors.get('morgue')?.open,
        heavy: true,
        act: () => {
          if (this.flags.morgueKey) {
            this.audio.play('unlock', 0.8);
            this.openDoor('morgue');
          } else {
            this.audio.play('locked', 0.75);
            this.ui.say('잠겨 있다. 시신 보관함 어딘가에 열쇠가 있을 것이다.');
          }
        },
      });

      add({
        id: 'ch1_morgue_up',
        pos: this.world.at(63, 10, 1.2),
        radius: 2.6,
        label: '사다리를 올라 건너편으로',
        when: () => this.phase === 'reality',
        act: async () => {
          this.entity.hide();
          this.state.data.chapter1Route = '지하 영안실';
          this.audio.play('ladder', 0.8);
          await this.travelTo(this.world.at(18, 9), 0.75, 'atOffice');
          this.ui.say('겨우 빠져나왔다. 저 건물이 관리동이다.', 3.5);
        },
      });

      // Outpost Office Door, 2 Fuses, Fusebox, Newspaper, Sleep -> Ch2!
      add({
        id: 'ch1_office_door',
        pos: this.world.at(13, 6, 1.2),
        radius: 2.6,
        label: '관리동 문 열기',
        when: () => this.phase === 'reality' && !this.world.doors.get('office')?.open,
        act: () => {
          this.openDoor('office');
        },
      });

      add({
        id: 'ch1_fuse_a',
        pos: new THREE.Vector3(28.95, 0.9, 4.65),
        radius: 2.4,
        label: '퓨즈 줍기',
        when: () => this.phase === 'reality' && hooks.refs.fuseA.visible,
        act: () => {
          hooks.refs.fuseA.visible = false;
          this.flags.fuse_a = true;
          this.flags.fuses = Number(!!this.flags.fuse_a) + Number(!!this.flags.fuse_b);
          this.audio.play('pick_glass', 0.9);
          this.ui.say(`퓨즈를 주웠다. (${this.flags.fuses}/2)`);
          this.autoSaveCheckpoint(false);
        },
      });

      add({
        id: 'ch1_fuse_b',
        pos: new THREE.Vector3(39.3, 0.9, 8.8),
        radius: 2.4,
        label: '퓨즈 줍기',
        when: () => this.phase === 'reality' && hooks.refs.fuseB.visible,
        act: () => {
          hooks.refs.fuseB.visible = false;
          this.flags.fuse_b = true;
          this.flags.fuses = Number(!!this.flags.fuse_a) + Number(!!this.flags.fuse_b);
          this.audio.play('pick_glass', 0.9);
          this.ui.say(`퓨즈를 주웠다. (${this.flags.fuses}/2)`);
          this.autoSaveCheckpoint(false);
        },
      });

      add({
        id: 'ch1_power',
        pos: new THREE.Vector3(33.6, 1.5, 4.3),
        radius: 2.5,
        label: '배전함 레버 올리기',
        when: () => this.phase === 'reality' && !hooks.refs.isPowered(),
        heavy: true,
        act: () => {
          if ((this.flags.fuses || 0) < 2) {
            this.audio.play('lever', 0.6);
            this.ui.say(`퓨즈가 두 개 비어 있다. (${this.flags.fuses || 0}/2)`);
            return;
          }
          this.flags.power = true;
          hooks.refs.setPowered(true);
          this.audio.play('lever', 0.8);
          this.audio.play('spark', 0.6);
          this.audio.play('power', 0.85);
          this.ui.say('불이 들어왔다. ……벽에 붙은 신문 기사가 보인다.', 4.0);
          this.autoSaveCheckpoint(false);
        },
      });

      add({
        id: 'ch1_news',
        pos: new THREE.Vector3(24.8, 1.5, 4.3),
        radius: 2.5,
        label: '신문 기사 읽기',
        when: () => this.phase === 'reality',
        act: async () => {
          if (!hooks.refs.isPowered()) {
            this.ui.say('어두워서 읽을 수 없다. 먼저 전력을 켜자.');
            return;
          }
          this.state.addClue('newspaper');
          const firstRead = !this.flags.readNews;
          this.flags.readNews = true;
          this.autoSaveCheckpoint(firstRead);
          this.player.control = false;
          this.releasePointerLock();
          this.audio.play('paper', 0.8, 1, true);
          await this.ui.showNote(
            '찢겨진 신문 조각 — 다리 추락 사고',
            `${this.state.dateString()} 새벽 03시 07분, 병원 뒤편 흔들다리에서 308호 환자가 추락해 중태에 빠졌다.\n\n밧줄은 안쪽에서 칼로 잘려 있었으며, 구조 당시 의식 불명 상태였던 환자는 이렇게 중얼거렸다.\n\n“아직 깨어나기 싫어요… 꿈에서 다리가 끊어졌어요.”`
          );
          this.player.control = true;
          this.requestPointerLock();
          if (firstRead) {
            this.ui.say('308호…… 내 방이다. 다리를 자른 건… 설마…', 4.4);
            // Chilling silent apparition in the doorway!
            this.world.blackout = true;
            this.audio.play('whisper', 0.9);
            await this.wait(0.4);
            this.entity.showAt(new THREE.Vector3(27, 0, 10.5), 'stand', this.player.pos);
            this.world.blackout = false;
            await this.wait(1.0);
            this.world.blackout = true;
            await this.wait(0.25);
            this.entity.hide();
            this.world.blackout = false;
          }
        },
      });

      add({
        id: 'ch1_sleep_next',
        pos: new THREE.Vector3(23.2, 0.9, 5.4),
        radius: 2.5,
        label: '침대에 누워 눈을 감기',
        when: () => this.phase === 'reality' && !!this.flags.readNews,
        act: async () => {
          this.audio.play('bed', 0.8);
          this.ui.say('눈꺼풀이 무겁다. ……동관 복도 너머에서 물소리가 들려온다.', 3.2);
          await this.leaveTo(2, 1.6);
        },
      });
    }

    // ---------- CHAPTER 2 INTERACTABLES ----------
    if (ch === 2) {
      for (const [id, cx, cz, lbl] of [
        ['ch2_308', 12, 25, '308호 문 열기'],
        ['ch2_304', 4, 19, '304호 격리실 문 열기'],
        ['ch2_301', 4, 12, '301호 수치료 제어실 문 열기'],
        ['ch2_exam', 21, 15, '의무 기록실 문 열기'],
      ] as Array<[string, number, number, string]>) {
        add({
          id: `open_${id}`,
          pos: this.world.at(cx, cz, 1.5),
          radius: 3.2,
          label: lbl,
          when: () => !this.world.doors.get(id)?.open,
          heavy: true,
          loud: true,
          act: () => {
            this.openDoor(id);
          },
        });
      }

      add({
        id: 'ch2_look_flood',
        pos: new THREE.Vector3(26.0, 0.7, 45.0),
        radius: 2.8,
        label: '물에 잠긴 복도 살펴보기',
        when: () => this.phase === 'reality' && !this.flags.valveShut,
        act: () => {
          this.audio.play('spark', 0.8);
          this.ui.say('물에 전기가 흐른다. 붉은 불 아래 벽에 밸브가 있다. ……꿈에서 다리를 건넜을 때처럼, 꿈에서라면.', 5.2);
        },
      });

      add({
        id: 'ch2_bed',
        pos: new THREE.Vector3(25.35, 0.7, 59.4),
        radius: 2.4,
        label: () => (this.phase === 'dream' ? '침대에 누워 깨어나기' : '침대에 누워 눈 감기'),
        when: () => this.phase === 'dream' || (this.phase === 'reality' && !this.flags.valveShut),
        hold: true,
        holdSec: 2.2,
        act: () => {
          if (this.phase === 'dream') {
            void this.wakeFromDream();
          } else if (this.entity.group.visible && this.entity.mode === 'chase') {
            this.ui.say('지금 누우면 잡힌다.', 2.4);
          } else {
            void this.fallAsleep();
          }
        },
      });

      add({
        id: 'ch2_valve',
        pos: new THREE.Vector3(22.42, 1.35, 31.5),
        radius: 2.4,
        label: '밸브 돌리기',
        when: () => this.phase === 'dream' && !this.flags.valveShut,
        hold: true,
        holdSec: 6,
        keepProgress: true,
        act: () => this.shutValveInDream(),
      });

      // 3 Circuit Breakers
      const breakerPos = [
        new THREE.Vector3(2.5, 1.45, 39.0),
        new THREE.Vector3(2.5, 1.45, 24.5),
        new THREE.Vector3(51.4, 1.45, 31.0),
      ];
      breakerPos.forEach((bp, idx) => {
        add({
          id: `ch2_breaker_${idx}`,
          pos: bp,
          radius: 2.6,
          label: `고압 차단기 #${idx + 1} 내리기`,
          when: () => this.phase === 'reality' && !this.flags[`br_${idx}`],
          heavy: true,
          loud: true,
          act: () => {
            this.flags[`br_${idx}`] = true;
            this.flags.brCount = (this.flags.brCount || 0) + 1;
            this.audio.play('breaker', 0.95);
            this.player.emitNoise(0.95, bp);
            if (this.flags.brCount >= 3) {
              this.openDoor('ch2_exit', 1, 90, 1.6);
              this.ui.say('마지막 차단기다. 북쪽 끝에서 무거운 철문이 열리는 소리가 났다.', 4.4);
            } else {
              this.ui.say(`차단기를 내렸다. (${this.flags.brCount}/3) 큰 소리가 울려 퍼졌다… 발소리가 이쪽으로 온다!`, 3.8);
            }
            // Loud enough to pull it here from anywhere, so a breaker is also bait.
            if (this.entity.group.visible && this.entity.mode !== 'chase') {
              this.entity.investigateTarget = bp.clone();
              this.entity.mode = 'investigate';
            }
            this.autoSaveCheckpoint(true);
          },
        });
      });

      // Room 304 Echo Memo
      add({
        id: 'ch2_304_memo',
        pos: new THREE.Vector3(4.5, 1.0, 41.0),
        radius: 2.6,
        label: '304호 거울 앞 메모 읽기',
        when: () => true,
        act: async () => {
          this.state.addClue('echo_memo');
          this.player.control = false;
          this.releasePointerLock();
          this.audio.play('paper', 0.8, 1, true);
          await this.ui.showNote(
            '304호 거울 앞 메모',
            '“큰 소리가 나면 그쪽으로 간다. 그래서 나는 스위치를 내리고, 곧장 반대편으로 뛰었다.\n\n같은 사물함에 두 번 숨었더니 문고리를 흔들고 갔다. 세 번째는 하지 마라.\n\n어떻게 내가 숨을 곳을 아는 걸까. 꼭 내 버릇을 아는 사람 같다.”'
          );
          this.player.control = true;
          this.requestPointerLock();
        },
      });

      // Coma Dissociation Chart (Replaces Evil Doctor cliché!)
      add({
        id: 'ch2_morpheus',
        pos: new THREE.Vector3(47.8, 1.0, 33.8),
        radius: 2.6,
        label: '의무 기록실 차트 읽기',
        when: () => true,
        act: async () => {
          this.state.addClue('mirror_chart');
          this.player.control = false;
          this.releasePointerLock();
          this.audio.play('paper', 0.8, 1, true);
          await this.ui.showNote(
            '의무 기록 — 308호',
            '308호 환자. 다리에서 추락한 뒤 의식 없음.\n\n오른쪽 눈의 빛 반응이 돌아왔다. 감각이 하나씩 되살아나고 있다.\n\n밤마다 침대에서 손을 움직인다. 무언가를 돌려 잠그는 동작이다.',
            true
          );
          this.player.control = true;
          this.requestPointerLock();
          this.ui.say('……되살아나고 있다고? 나는 하나씩 잃고 있는데.', 4.2, true);
        },
      });

      // Seamless descent to Sub-Basement Morgue
      add({
        id: 'ch2_to_ch3',
        pos: new THREE.Vector3(25.0, 1.1, 10.2),
        radius: 2.7,
        label: '지하 영안실 계단으로 내려가기',
        when: () => this.phase === 'reality' && (this.flags.brCount || 0) >= 3,
        act: async () => {
          this.audio.play('stairs', 0.9);
          await this.leaveTo(3, 1.3);
        },
      });
    }

    // ---------- CHAPTER 3 INTERACTABLES ----------
    if (ch === 3) {
      add({
        id: 'open_ch3_308',
        pos: this.world.at(12, 25, 1.2),
        radius: 2.5,
        label: '지하 통로 문 열기',
        when: () => !this.world.doors.get('ch3_308')?.open,
        heavy: true,
        act: () => {
          this.openDoor('ch3_308');
        },
      });

      // 3 Steel Morgue Specimen Drawers (loud metallic clang!)
      for (let i = 0; i < 3; i++) {
        add({
          id: `ch3_spec_${i}`,
          pos: new THREE.Vector3(7.6, 1.2, 24 + i * 6.0),
          radius: 2.6,
          label: `냉동 시신 보관함 #${i + 1} 열기`,
          when: () => this.phase === 'reality' && !this.flags[`sp_${i}`],
          heavy: true,
          loud: true,
          act: async () => {
            this.flags[`sp_${i}`] = true;
            this.flags.spCount = (this.flags.spCount || 0) + 1;
            this.audio.play('drawer_steel', 0.95);
            const drawerPos = new THREE.Vector3(7.6, 0, 24 + i * 6.0);
            this.player.emitNoise(1.0, drawerPos);
            if (this.entity.group.visible) {
              this.entity.investigateTarget = drawerPos;
              this.entity.mode = 'investigate';
            }
            const dr = hooks.refs.specimenDrawers[i];
            if (dr) dr.position.z += 0.7;

            if (this.flags.spCount === 1) {
              this.ui.say('금속 문이 크게 울렸다! 안에는 얼어붙은 인식표 조각. [ 0 3 _ _ ]', 4.4);
            } else if (this.flags.spCount === 2) {
              this.state.addClue('morgue_evidence');
              this.ui.say('피 묻은 수술용 메스와 감식 보고서. 시신은 없다… 인식표 조각. [ _ _ 0 _ ]', 4.8);
            } else {
              this.ui.say('마지막 인식표 조각이다. [ _ _ _ 7 ] ……이제 네 자리를 맞출 수 있다.', 4.6);
            }
            this.autoSaveCheckpoint(false);
          },
        });
      }

      // Cold Vault Keypad (0307)
      add({
        id: 'ch3_vault_kp',
        pos: new THREE.Vector3(34.6, 1.3, 20.5),
        radius: 2.6,
        label: '냉동 증거보관실 전자자물쇠',
        when: () => this.phase === 'reality' && !this.world.doors.get('ch3_vault')?.open,
        act: async () => {
          this.player.control = false;
          this.releasePointerLock();
          const val = await this.ui.showKeypad(
            ['냉동 증거보관실', '[03__]', '[__0_]', '[___7]'].slice(0, 1 + (this.flags.spCount || 0)).join(' ')
          );
          this.player.control = true;
          this.requestPointerLock();
          if (val === '0307') {
            this.audio.play('good', 0.85, 1, true);
            this.openDoor('ch3_vault');
            this.ui.say('철문이 열렸다. 차가운 냉기가 쏟아진다.', 3.6);
            this.autoSaveCheckpoint(false);
          } else if (val) {
            this.audio.play('bad', 0.8, 1, true);
            this.ui.say('틀렸다. 보관함마다 숫자 조각이 하나씩 있었다.');
          }
        },
      });

      // Evidence Desk + Courtyard Key inside Vault
      add({
        id: 'ch3_vault_desk',
        pos: new THREE.Vector3(38.0, 1.0, 29.0),
        radius: 2.7,
        label: '봉인된 기록과 정원 열쇠 확인',
        when: () => this.phase === 'reality' && !this.flags.gotCourtyardKey,
        act: async () => {
          this.flags.gotCourtyardKey = true;
          hooks.refs.keyProp.visible = false;
          this.openDoor('ch3_exit', 1, 60);
          this.state.addClue('vault_truth');
          this.state.addClue('morgue_evidence');
          this.autoSaveCheckpoint(true);
          this.audio.play('pick_key', 0.9, 1, true);
          this.player.control = false;
          this.releasePointerLock();
          await this.ui.showNote(
            '증거보관실 거울 뒤 메모 — 0307',
            '03:07은 308호 환자가 다리에서 떨어진 시각이다.\n\n시신 보관함이 모두 비어 있는 이유는, 아무도 죽지 않았기 때문이다. 침대에서 몇 번이고 깨어났지만, 그 침대는 한 번도 깨어난 적 없는 혼수 병상이다.\n\n저쪽이 내 감각을 빼앗는 게 아니라… 되찾아가고 있다.\n\n[요양병원 정원 열쇠를 획득했다]',
            true
          );
          this.player.control = true;
          this.requestPointerLock();
        },
      });

      // Seamless ascent to Fog Courtyard
      add({
        id: 'ch3_to_ch4',
        pos: new THREE.Vector3(41.0, 1.1, 10.2),
        radius: 2.7,
        label: '비상구 계단을 올라 정원으로 나가기',
        when: () => this.phase === 'reality' && !!this.flags.gotCourtyardKey,
        act: async () => {
          this.audio.play('stairs', 0.9);
          this.audio.play('thunder', 0.6);
          await this.leaveTo(4, 1.3);
        },
      });
    }

    // ---------- CHAPTER 4 INTERACTABLES ----------
    if (ch === 4) {
      for (const [id, cx, cz, lbl] of [
        ['ch4_308', 14, 26, '정원 출입문 열기'],
        ['ch4_guard', 5, 19, '경비초소 문 열기'],
        ['ch4_green', 25, 17, '온실 문 열기'],
        ['ch4_tower', 7, 7, '종탑 철문 열기'],
      ] as Array<[string, number, number, string]>) {
        add({
          id: `open_${id}`,
          pos: this.world.at(cx, cz, 1.2),
          radius: 2.6,
          label: lbl,
          when: () => !this.world.doors.get(id)?.open,
          heavy: true,
          loud: true,
          act: () => {
            this.openDoor(id);
          },
        });
      }

      const collectRelic = async (
        idx: number,
        clueId: string,
        mesh: THREE.Object3D,
        title: string,
        body: string
      ) => {
        this.flags[`rel_${idx}`] = true;
        this.flags.relCount = (this.flags.relCount || 0) + 1;
        mesh.visible = false;
        this.state.addClue(clueId);
        const complete = this.flags.relCount >= 3;
        if (complete) this.openDoor('ch4_bridge_gate', 1, 90);
        this.autoSaveCheckpoint(true);
        this.audio.play(idx === 2 ? 'paper' : idx === 3 ? 'pick_glass' : 'cloth', 0.8, 1, true);
        this.audio.play('memory', 0.85, 1, true);
        this.player.control = false;
        this.releasePointerLock();
        await this.ui.showNote(title, body, idx === 2);
        this.player.control = true;
        this.requestPointerLock();

        if (complete) {
          this.ui.say('모든 기억의 파편이 모였다. 북동쪽, 어젯밤의 다리로 가는 문이 열렸다!', 4.8);
        }
      };

      add({
        id: 'ch4_rel1',
        pos: new THREE.Vector3(6.8, 1.0, 36.2),
        radius: 2.6,
        label: '정체성 파편 I — 308호 환자 팔찌',
        when: () => this.phase === 'reality' && !this.flags.rel_1,
        act: () =>
          collectRelic(
            1,
            'relic_tag',
            hooks.refs.relic1,
            '308호의 젖은 환자 팔찌',
            '경비초소 책상 위에서 발견한 환자 팔찌.\n\n이름은 지워졌지만, 손목 둘레와 긁힌 자국이 내 손목과 완벽히 일치한다.\n\n307호는 처음부터 없었다. 여기 있던 건 줄곧 나 혼자였다.'
          ),
      });

      add({
        id: 'ch4_rel2',
        pos: new THREE.Vector3(56.0, 1.0, 34.0),
        radius: 2.6,
        label: '정체성 파편 II — 내 필체로 적힌 유서',
        when: () => this.phase === 'reality' && !this.flags.rel_2,
        act: () =>
          collectRelic(
            2,
            'relic_confession',
            hooks.refs.relic2,
            '내 필체로 적힌 유서',
            '온실 상자 안에 접혀 있던 종이. 틀림없는 내 필체다.\n\n“현실로 돌아가면 혼자 남겨진다. 차라리 어젯밤 다리 위에 영원히 남아 있고 싶다.\n나를 깨우러 오는 ‘진짜 나’를 막아야 한다.”'
          ),
      });

      add({
        id: 'ch4_rel3',
        pos: new THREE.Vector3(15.0, 1.0, 8.2),
        radius: 2.6,
        label: '정체성 파편 III — 부서진 거울 조각',
        when: () => this.phase === 'reality' && !this.flags.rel_3,
        act: () =>
          collectRelic(
            3,
            'relic_map',
            hooks.refs.relic3,
            '부서진 거울 조각',
            '종탑 꼭대기에서 찾은 거울 조각.\n\n안쪽을 들여다보자 내 얼굴 대신, 내 손전등을 들고 차분히 다리 쪽으로 걸어가는 ‘완전한 나’의 뒷모습이 비친다.'
          ),
      });

      // OPTIONAL SURGICAL RELIQUARY SHRINE: Reclaim 1 Stolen Body Part!
      add({
        id: 'ch4_reclaim_shrine',
        pos: new THREE.Vector3(53.4, 1.1, 39.5),
        radius: 2.6,
        label: '처치실 제단 — 빼앗긴 감각 되찾기',
        when: () =>
          this.phase === 'reality' &&
          !this.flags.usedShrine &&
          this.state.data.stolenParts.length > 0,
        heavy: true,
        act: async () => {
          this.flags.usedShrine = true;
          const reclaimed = this.state.reclaimOneBodyPart();
          this.autoSaveCheckpoint(false);
          if (reclaimed) {
            this.audio.play('memory', 0.95, 0.9, true);
            this.audio.setEarStolen(this.state.hasLost('ear'));
            await this.entity.refreshStolenTrophies();
            if (reclaimed === 'flashlight') {
              await this.player.setHeld('flash');
            }
            this.ui.refreshBodyHUD();
            this.ui.showBanner(
              '감각 회복 · PART RECLAIMED',
              `${BODY_PARTS[reclaimed].nameKo}을(를) 되찾았다`,
              '억눌린 기억의 일부가 돌아오며 존재의 힘이 약화되었다.',
              5.0
            );
          }
        },
      });

      // Seamless exit onto Last Night's Bridge
      add({
        id: 'ch4_to_ch5',
        pos: new THREE.Vector3(45.0, 1.1, 10.5),
        radius: 2.8,
        label: '안개 너머 다리 진입로로 나아가기',
        when: () => this.phase === 'reality' && (this.flags.relCount || 0) >= 3,
        act: async () => {
          this.audio.play('thunder', 0.9);
          await this.leaveTo(5, 1.5);
        },
      });
    }

    // ---------- CHAPTER 5 INTERACTABLES ----------
    if (ch === 5) {
      for (const [id, cx, cz, lbl] of [
        ['ch5_308', 14, 31, '폭풍 속으로 나가기'],
        ['ch5_west', 6, 24, '서쪽 폐예배당 문 열기'],
        ['ch5_east', 22, 24, '동쪽 정자 문 열기'],
      ] as Array<[string, number, number, string]>) {
        add({
          id: `open_${id}`,
          pos: this.world.at(cx, cz, 1.2),
          radius: 2.6,
          label: lbl,
          when: () => !this.world.doors.get(id)?.open,
          act: () => {
            this.openDoor(id);
          },
        });
      }

      const lanternCoords = [
        new THREE.Vector3(8.5, 1.0, 49.0),
        new THREE.Vector3(48.5, 1.0, 49.0),
        new THREE.Vector3(29.0, 1.0, 41.2),
      ];
      lanternCoords.forEach((lp, idx) => {
        add({
          id: `ch5_lan_${idx}`,
          pos: lp,
          radius: 2.8,
          label: `기억의 등불 #${idx + 1} 밝히기`,
          when: () => this.phase === 'reality' && !hooks.refs.lit[idx],
          heavy: true,
          loud: true,
          act: async () => {
            this.flags[`lan_${idx}`] = true;
            hooks.refs.lightLantern(idx);
            const litCount = hooks.refs.lit.filter(Boolean).length;
            this.audio.play('ignite', 0.95);
            this.audio.play('memory', 0.7, 1.05, true);
            this.player.emitNoise(0.95, lp);
            if (hooks.refs.allLit()) {
              await this.setupBridgeEncounter();
              this.ui.say('봉인이 풀렸다. 다리 한가운데, 등불을 든 ‘진짜 나’가 서 있다… 내 손엔 칼이 들려 있다.', 5.4);
            } else {
              this.ui.say(`기억의 등불이 켜졌다. (${litCount}/3) 어둠이 요동친다…`, 3.6);
            }
            this.autoSaveCheckpoint(true);
          },
        });
      });

      // The last choice is something you do on the bridge, not a menu.
      add({
        id: 'ch5_drop_knife',
        pos: new THREE.Vector3(29.0, 1.2, 30.6),
        radius: 3.0,
        label: '칼을 내려놓는다',
        when: () => this.phase === 'reality' && hooks.refs.allLit(),
        hold: true,
        act: () => void this.runEnding('drop'),
      });
      add({
        id: 'ch5_cut_rope',
        pos: new THREE.Vector3(28.02, 1.05, 32.6),
        radius: 2.8,
        label: '다리 밧줄을 자른다',
        when: () => this.phase === 'reality' && hooks.refs.allLit(),
        hold: true,
        act: () => void this.runEnding('cut'),
      });
    }
  }

  private async runEnding(action: 'cut' | 'drop'): Promise<void> {
    const token = this.beginScene();
    this.phase = 'cutscene';
    this.player.control = false;
    this.releasePointerLock();

    const stolenCount = this.state.data.stolenParts.length;
    const ending = endingFor(action, this.state.data.clues, stolenCount);
    if (!this.state.data.endingReached.includes(ending)) this.state.data.endingReached.push(ending);
    this.autoSaveCheckpoint(false);

    const stolenNames =
      stolenCount > 0
        ? this.state.data.stolenParts.map((p) => BODY_PARTS[p].nameKo).join(', ')
        : '없음 (모든 감각 유지)';

    const statsText = `깨어난 횟수: ${this.state.data.wakes}회\n현실 패치 수: ${this.state.data.realityPatches.length}개\n수집한 수사 단서: ${this.state.data.clues.length}개\n빼앗긴 신체 부위: ${stolenNames}`;

    if (ending === 'loop') {
      // Dark Loop Ending!
      this.audio.play('knife', 0.9, 1, true);
      this.audio.play('rope_snap', 0.95, 1, true);
      this.audio.play('crack', 0.9, 0.9, true);
      this.chapterHooks?.collapseBridge?.();
      this.audio.play('fall', 0.85, 1, true);
      this.entity.group.position.y = -32;
      this.ui.say('“……하지 마. 그러지 마.”', 2.4, true);
      await this.wait(2.2);
      this.ui.setFade(1);
      this.audio.play('riser', 0.38, 0.75, true);
      await this.wait(1.6);
      this.phase = 'ending';
      this.ui.showEnding(
        'BAD ENDING · LOOP',
        '끝나지 않는 어젯밤 03:07',
        '밧줄은 다시 끊어졌고, 안개 아래로 등불이 사라졌다.\n\n잠시 뒤 당신은 308호 침대에서 가쁜 숨을 몰아쉬며 눈을 뜬다.\n발바닥은 차가운 진흙투성이이고, 벽면 시계는 여전히 새벽 3시 7분에 멈춰 있다.\n\n공포를 외면하는 한, 어젯밤의 다리는 영원히 끝나지 않는다.',
        statsText
      );
      return;
    }

    // Truth / Identity Surrender Choice — Includes Live Camera-Swap Climax when 4+ parts eroded!
    this.audio.play('knife_drop', 0.95, 1, true);
    this.audio.play('memory', 0.9, 0.95, true);
    await this.player.setHeld('open');

    if (ending === 'swap') {
      // COMPLETE EROSION LIVE CAMERA-SWAP CINEMATIC!!
      // Leave your empty hollow shell standing on the bridge and glide INTO the Entity's eyes walking away!
      this.ui.say('칼을 떨어뜨렸다. 순간, 시야가 내 텅 빈 껍질에서 스르르 빠져나와 저쪽의 눈으로 옮겨간다…', 4.5, true);
      this.entity.playerShell.visible = true;
      this.entity.syncPlayerShell(this.player);
      const entityEyePos = new THREE.Vector3(this.entity.group.position.x, 0, this.entity.group.position.z);
      await this.tweenCam({ pos: entityEyePos, yaw: Math.PI, pitch: -0.04, eye: 1.66 }, 2.4);
      if (token !== this.runToken) return;
      this.entity.hide();
      this.ui.say('안개 속 다리 위에, 텅 빈 내 옛 환자복이 홀로 서 있는 게 보인다.', 3.8, true);
      await this.wait(2.4);
      // Walk calmly away toward the dawn north side!
      await this.tweenCam({ pos: new THREE.Vector3(29, 0, 14), yaw: 0, pitch: 0.04, eye: 1.66 }, 2.6);
      this.entity.playerShell.visible = false;
      await this.fade(1, 1.8);
      this.phase = 'ending';
      this.ui.showEnding(
        'HIDDEN ENDING · PERSPECTIVE SWAP',
        '비워진 자리 — 돌아온 주인',
        '당신이 빼앗겼다고 믿었던 귀, 눈, 빛, 발걸음은 마침내 모두 원래의 주인에게 돌아갔다.\n\n시점이 껍질에서 빠져나오는 순간, 당신은 안개 속 다리에 홀로 남겨진 텅 빈 노란 환자복을 뒤로한 채 차분히 걸어 나왔다.\n\n병실 모니터의 심박음이 규칙적으로 울린다. ……이제 진짜로 깨어날 시간이다.',
        statsText
      );
      return;
    }

    this.ui.say('칼을 협곡 아래로 떨어뜨렸다. 안개 속에서 ‘진짜 나’가 조용히 손을 내민다.', 4.0);
    await this.wait(3.8);
    await this.fade(1, 2.2);
    this.phase = 'ending';

    if (ending === 'true') {
      this.ui.showEnding(
        'TRUE ENDING · ONE DAWN',
        '하나의 새벽',
        '“이제 도망치지 않아도 돼.”\n\n분열되어 있던 두 시야가 마침내 하나로 겹쳐지며, 어젯밤 03시 07분에 멈춰 있던 혼수의 다리가 산산이 흩어졌다.\n\n차가운 소독약 냄새와 창밖 아침 햇살 사이로 규칙적인 심박 모니터 소리가 들려온다.\n\n당신은 천천히 눈을 떴다. 이번에는, 진짜 현실이다.',
        statsText
      );
    } else {
      this.ui.showEnding(
        'NORMAL ENDING · AWAKENING',
        '안개 너머의 귀환',
        '모든 기억을 되찾진 못했지만, 당신은 다시 밧줄을 자르지 않았다.\n\n다리 끝에서 불어온 새벽바람에 안개가 걷히고, 당신은 마침내 끝나지 않던 308호의 꿈에서 벗어난다.\n\n(지나친 기록이 남아 있습니다. 병동의 일지, 배수로의 쪽지, 동관의 차트를 다시 찾아보세요.)',
        statsText
      );
    }
  }

  private async travelTo(
    pos: THREE.Vector3,
    yaw: number,
    area: 'inMorgue' | 'inDrain' | 'atOffice'
  ): Promise<void> {
    this.player.control = false;
    await this.fade(1, 0.7);
    this.player.place(pos, yaw, 0);
    this.flags.inMorgue = this.flags.inDrain = this.flags.atOffice = false;
    this.flags[area] = true;
    await this.wait(0.25);
    await this.fade(0, 0.7);
    this.player.control = true;
  }

  // =========================================================================
  // PER-FRAME CHAPTER TRIGGERS & AMBIENT HORROR
  // =========================================================================
  private tickChapterTriggers(dt: number): void {
    const ch = this.state.data.chapter;
    const [cx, cz] = this.world.cellOf(this.player.pos);

    if (ch === 1) {
      if (this.phase === 'dream') {
        if (!this.flags.ch1Chase && cz <= 38) {
          this.flags.ch1Chase = true;
          this.entity.baseSpeed = 1.6;
          this.entity.showAt(new THREE.Vector3(29, 0, 91), 'chase', this.player.pos);
          this.audio.play3D('door', this.world.at(14, 43), this.player.pos, 45, 1, 0.7);
          this.ui.say('……뒤에서, 308호 문이 천천히 열렸다.', 3.4);
        }
        if (this.flags.ch1Chase) {
          this.entity.baseSpeed = cz <= 27 ? 4.2 : cz <= 32 ? 3.2 : 2.1;
          if (cz <= 19 && !this.flags.ch1Voice) {
            this.flags.ch1Voice = true;
            this.entity.showAt(new THREE.Vector3(29, 0, 41.2), 'stand', this.player.pos);
            this.audio.play('whisper', 1.0);
            this.ui.say('“……건너지 마.”', 3.0, true);
            this.player.shake = 0.018;
          }
          if (cz <= 15) {
            void this.triggerRealityPatchHazard('ch1_bridge_cut', async () => {
              this.audio.play('plank_creak', 1, 0.8, true);
              this.audio.play('crack', 0.95, 1, true);
              this.player.shake = 0.06;
              await this.wait(0.5);
              this.audio.play('rope_snap', 0.95, 0.9, true);
              this.chapterHooks?.collapseBridge?.();
              this.audio.play('fall', 0.9, 1, true);
              this.ui.say('저 아래… 불빛?', 1.8);
              const startY = this.player.pos.y;
              for (let i = 0; i < 36; i++) {
                const t = i / 35;
                this.player.pos.y = startY - t * t * 18;
                this.player.roll = t * 0.45;
                this.player.pitch = -0.35 - t * 0.4;
                await this.wait(0.04);
              }
            });
          }
        }
      } else if (this.phase === 'reality') {
        // Drainage tunnel blackout apparition
        if (cx === 42 && cz <= 24 && !this.flags.tunnelScare) {
          this.flags.tunnelScare = true;
          void this.runTunnelBlackoutScare();
        }
        // Underground morgue weeping-angel stalker!
        if (cx >= 60 && cz <= 25 && !this.flags.morgueStalk) {
          this.flags.morgueStalk = true;
          this.entity.baseSpeed = 2.45;
          this.entity.showAt(this.world.at(63, 29), 'stalk', this.player.pos);
          this.audio.play3D('ghost_drag', this.entity.group.position, this.player.pos, 40, 1);
          this.ui.say('뒤에 누가 있다. ……쳐다보고 있으면, 움직이지 않는다.', 4.6, true);
        }
        if (this.flags.morgueStalk && cx === 63 && cz <= 13 && this.entity.group.visible) {
          this.entity.hide();
          this.audio.play('whisper', 0.8);
        }
      }
    }

    if (ch === 2) {
      if (this.phase === 'dream') {
        this.chapterHooks!.refs.setValveTurn(this.keptProgress.get('ch2_valve') ?? 0);
        if (!this.dreamWatcherShown && cx >= 11 && cx <= 14 && cz <= 20) {
          this.dreamWatcherShown = true;
          this.entity.baseSpeed = 2.0;
          this.entity.showAt(new THREE.Vector3(26, 0, 21.5), 'stalk', this.player.pos);
          this.audio.play3D('ghost_drag', this.entity.group.position, this.player.pos, 60, 1, 0.9);
          this.ui.say('복도 끝에 누가 서 있다. ……쳐다보고 있으면, 움직이지 않는다.', 4.4, true);
        }
      }
      this.openDoorsForEntity();
    }

    if (ch === 3 && this.phase === 'dream') {
      // Stepping into the Service Elevator triggers cable snap crash -> Reality Patch + Flashlight hijack!
      if (cx >= 11 && cx <= 14 && cz <= 20) {
        void this.triggerRealityPatchHazard(
          'ch3_elevator_wrecked',
          async () => {
            this.audio.play('metal_groan', 0.9, 1, true);
            this.audio.play('cable_snap', 0.9, 1, true);
            this.player.shake = 0.028;
            this.ui.say('승강기 케이블이 뚝 끊어졌다…… 어둠 속에서 손전등이 스르르 빠져나갔다.', 4.0);
            await this.wait(2.6);
            for (let i = 0; i < 22; i++) {
              this.player.pos.y -= 0.45;
              await this.wait(0.04);
            }
            this.player.shake = 0;
          },
          'flashlight'
        );
      }
    }

    if (ch === 4 && this.phase === 'dream') {
      // Approaching the Main Iron Gate triggers the gate collapse crush trap -> Reality Patch + Late-game Ear hijack!
      if (cx >= 13 && cx <= 17 && cz <= 10) {
        void this.triggerRealityPatchHazard(
          'ch4_gate_sealed',
          async () => {
            this.audio.play('gate_fall', 0.95, 1, true);
            this.audio.play('thunder', 0.4, 0.85, true);
            this.lightning = 0.5;
            this.player.shake = 0.026;
            this.ui.say('철문이 천천히 닫히며 무너진다…… 순간, 세상의 모든 빗소리가 뚝 끊겼다.', 4.0);
            await this.wait(3.4);
            this.player.shake = 0;
          },
          'ear'
        );
      }
    }

    if (ch === 5 && !this.flags.bridgeNear && this.player.pos.z < 36.5 && this.chapterHooks?.refs.allLit()) {
      this.flags.bridgeNear = true;
      this.ui.say('내 걸음걸이로 서 있다. 칼은 아직 내 손에 있다. ……내려놓을 수도, 옆의 밧줄을 자를 수도 있다.', 5.6);
    }

    // Water in the hall is live: it spits somewhere along its length.
    if (ch === 2 && this.chapterHooks?.refs.isFloodActive()) {
      this.sparkTimer -= dt;
      if (this.sparkTimer <= 0) {
        this.sparkTimer = 0.9 + Math.random() * 3.2;
        const at = new THREE.Vector3(24 + Math.random() * 4, 0, 24 + Math.random() * 18);
        this.audio.play3D('spark', at, this.player.pos, 26, 0.8, 0.85 + Math.random() * 0.3);
      }
    }
  }

  /** Swings a door open where it stands, iron or wood. A far one can be heard a moment later. */
  private openDoor(id: string, volume = 0.85, range = 26, delay = 0): void {
    const door = this.world.doors.get(id);
    if (!door) return;
    const [x, z] = door.cell;
    this.world.setDoorOpen(id, true);
    const sound = IRON_DOORS.has(id) ? 'door_iron' : 'door';
    this.later(delay, () => this.audio.play3D(sound, this.world.at(x, z), this.player.pos, range, volume));
  }

  /** Someone coming down the corridor toward your room, heard from the bed. */
  private playStepsOutside(step: string, count: number, gap: number): void {
    const { standPos } = this.chapterHooks!;
    for (let i = 0; i < count; i++) {
      this.later(i * gap, () => {
        const z = standPos.z - 14 + (i / count) * 7;
        this.audio.play3D(step, new THREE.Vector3(standPos.x, 0, z), this.player.pos, 24, 1);
      });
    }
  }

  /** What makes a steady sound in this area, and where it stands. */
  private chapterEmitters(ch: ChapterId): Emitter[] {
    const at = (x: number, z: number) => new THREE.Vector3(x, 0, z);
    const { refs } = this.chapterHooks!;
    const dream = () => this.layer() === 'dream';
    const list: Emitter[] = [
      {
        loop: 'ghost_breathing',
        pos: this.entity.group.position,
        volume: 1,
        range: 9,
        when: () => this.entity.group.visible && this.entity.mode !== 'stand',
      },
    ];
    // Every tube lamp hums, and the ones about to fail hum louder.
    for (const l of this.world.lights) {
      if (!l.glowMesh) continue;
      list.push({
        loop: 'lamp_hum',
        pos: l.light.position,
        volume: 0.2 + l.flicker * 0.35,
        range: 7,
        when: () => l.when() && !this.world.blackout,
      });
    }
    if (ch === 1) {
      list.push(
        { loop: 'drip', pos: at(85, 52), volume: 1, range: 18 },
        { loop: 'drip', pos: at(97, 26), volume: 1, range: 18 },
        { loop: 'compressor', pos: at(121.6, 48), volume: 0.7, range: 18 },
        { loop: 'compressor', pos: at(33.6, 4.3), volume: 0.45, range: 12, when: () => refs.isPowered() },
        { loop: 'fire', pos: at(28, 40.9), volume: 0.8, range: 9, when: dream },
        { loop: 'fire', pos: at(30.1, 23.1), volume: 0.8, range: 9, when: dream }
      );
    } else if (ch === 2) {
      const running = () => dream() && !this.flags.valveShut;
      list.push(
        { loop: 'water_rush', pos: at(23, 31.5), volume: 0.4, range: 34, when: running },
        { loop: 'water_lap', pos: at(26, 40), volume: 0.8, range: 18, when: () => refs.isFloodActive() },
        { loop: 'water_lap', pos: at(26, 25), volume: 0.8, range: 18, when: () => refs.isFloodActive() },
        { loop: 'drip', pos: at(4, 24), volume: 1, range: 13 },
        { loop: 'drip', pos: at(26, 33), volume: 1, range: 15, when: () => !!this.flags.valveShut }
      );
    } else if (ch === 3) {
      list.push(
        { loop: 'compressor', pos: at(7, 30), volume: 0.8, range: 18 },
        { loop: 'compressor', pos: at(41, 28), volume: 0.7, range: 16 },
        { loop: 'compressor', pos: at(25, 38), volume: 0.5, range: 12, when: dream },
        { loop: 'drip', pos: at(24, 17), volume: 1, range: 14 }
      );
    } else if (ch === 4) {
      list.push(
        { loop: 'drip', pos: at(56, 37), volume: 1, range: 12 },
        { loop: 'drip', pos: at(14, 9), volume: 1, range: 12 }
      );
    } else {
      for (const [i, [x, z]] of [[8.5, 49], [48.5, 49], [29, 41.2]].entries()) {
        list.push({ loop: 'fire', pos: at(x, z), volume: 0.9, range: 12, when: () => refs.lit[i] });
      }
    }
    return list;
  }

  /** Tells the soundscape where you are and what is after you. */
  private updateSoundscape(dt: number): void {
    if (this.loading || this.phase === 'title') return;
    if (this.phase === 'ending') {
      // The story is over: the place fades out behind the last words.
      this.soundscape.leave();
      this.soundscape.hush(1);
    }
    const present = this.entity.group.visible && this.entity.mode !== 'stand';
    this.soundscape.update(dt, {
      chapter: this.state.data.chapter,
      dream: this.layer() === 'dream',
      kind: this.world.kindAt(this.player.pos),
      pos: this.player.pos,
      raining: this.world.rainEnabled,
      hidden: !!this.player.hiddenLocker,
      active: this.phase !== 'cutscene',
      entity: present ? { mode: this.entity.mode, dist: this.entity.distTo(this.player.pos) } : null,
      stamina: this.player.stamina,
      sprinting: this.player.sprinting,
    });
  }

  /** The entity opens unlocked doors in its way instead of walking through them. */
  private openDoorsForEntity(): void {
    if (!this.entity.group.visible || this.entity.mode === 'stand') return;
    for (const [id, door] of this.world.doors) {
      if (door.open || door.locked) continue;
      const [x, z] = door.cell;
      if (this.entity.distTo(this.world.at(x, z)) > 1.5) continue;
      this.openDoor(id, 0.9);
    }
  }

  private async runTunnelBlackoutScare(): Promise<void> {
    const token = this.runToken;
    // Uncanny distant silent apparition — NO blackout, NO close pop-in, NO red flash!
    this.player.flashFlicker = 0.68;
    const farZ = Math.max(41.4, this.player.pos.z - 8);
    this.entity.showAt(new THREE.Vector3(85, 0, farZ), 'stand', this.player.pos);
    this.audio.play('whisper', 0.34, 0.85);
    this.ui.say('……저 멀리 배수로 끝에 누군가 가만히 서서 나를 보고 있다.', 3.2);
    await this.wait(2.2);
    if (token !== this.runToken) return;
    this.entity.hide();
    this.player.flashFlicker = 1.0;
    this.ui.say('눈을 깜빡인 사이 사라졌다. ……잡으려는 게 아니라, 그쪽을 막아선 것처럼 보였다.', 4.4, true);
  }

  private handlePlayerStep(loud: boolean): void {
    const k = this.world.kindAt(this.player.pos);
    const floor = k === ',' ? 'step_out' : k === 's' || k === 'w' ? 'step_wet' : k === 'b' ? 'step_wood' : 'step';
    const running = this.player.sprinting;
    const snd = running ? `${floor}_run` : floor;
    const pitch = 0.92 + Math.random() * 0.16;
    this.audio.play(snd, this.player.crouching ? 0.28 : running ? 1.05 : loud ? 0.9 : 0.75, pitch);
    this.stepCount++;
    // The bridge gives under you, and a missing leg drags.
    if (k === 'b' && this.stepCount % 3 === 0) this.audio.play('plank_creak', 0.5, pitch);
    if (this.state.hasLost('leg') && this.stepCount % 2 === 0) this.audio.play('ghost_drag', 0.4, 1.2);

    // HIJACKED EAR ACOUSTIC ECHO: Your exact step echoes back through the Entity's stolen ear!
    if (this.state.hasLost('ear') && this.entity.group.visible) {
      const d = this.entity.distTo(this.player.pos);
      this.audio.playHijackedEcho(
        snd,
        d,
        loud ? 0.9 : 0.55,
        pitch,
        this.entity.group.position
      );
      // Organic Story Discovery Beat #1: player hears their own delayed echo for the very first time!
      if (!this.storyDiscovered.earEcho && this.phase === 'reality' && d < 24) {
        this.storyDiscovered.earEcho = true;
        this.later(0.55, () => {
          this.ui.say('……방금 내 발소리가, 복도 저편에서 한 박자 늦게 메아리쳐 돌아왔다. 저쪽 귀를 통해서.', 4.4, true);
        });
      }
    }
  }

  private needsHold(it: Interactable): boolean {
    return !!it.hold || (!!it.heavy && this.state.hasLost('arm'));
  }

  private triggerInteract(it: Interactable): void {
    if (this.interactCooldown > 0) return;
    this.interactCooldown = 0.28;
    if (it.loud) {
      this.player.emitNoise(0.85, it.pos);
      if (this.state.hasLost('ear') && this.entity.group.visible) {
        this.audio.playHijackedEcho(
          'metal',
          this.entity.distTo(this.player.pos),
          0.8,
          0.9,
          this.entity.group.position
        );
      }
    }
    void it.act();
  }

  // =========================================================================
  // MAIN RENDER & UPDATE LOOP
  // =========================================================================
  /** Runs `draw` with your body in the scene instead of the first-person hand. */
  private withBody(draw: () => void): void {
    const shell = this.entity.playerShell.visible;
    const hand = this.player.handGroup.visible;
    this.entity.playerShell.visible = true;
    this.player.handGroup.visible = false;
    draw();
    this.player.handGroup.visible = hand;
    this.entity.playerShell.visible = shell;
  }

  private asMirror(mirror: WorldBuilder['mirrors'][number], draw: () => void): void {
    this.withBody(() => {
      mirror.mesh.visible = false;
      this.entity.setMirrorGlow(true);
      this.renderer.setRenderTarget(mirror.target);
      draw();
      this.entity.setMirrorGlow(false);
      mirror.mesh.visible = true;
    });
  }

  private asEntityEye(draw: () => void): void {
    this.withBody(() => {
      this.entity.setEyeRenderGlow(true);
      this.renderer.setRenderTarget(this.post.entityRenderTarget);
      draw();
      this.entity.setEyeRenderGlow(false);
    });
  }

  /**
   * Each view lights the scene differently and needs its own shaders. Building them behind the black
   * screen keeps the first press of Q, or the first look in the mirror, from freezing the game.
   */
  private async warmUpViews(token: number): Promise<void> {
    const shown = this.entity.group.visible;
    const jobs: Promise<unknown>[] = [];
    const build = (camera: THREE.Camera) => () => {
      jobs.push(this.renderer.compileAsync(this.scene, camera));
    };
    for (const visible of [true, false]) {
      this.entity.group.visible = visible;
      for (const mirror of this.world.mirrors) this.asMirror(mirror, build(mirror.camera));
    }
    this.entity.group.visible = true;
    this.asEntityEye(build(this.entity.entityCamera));
    this.entity.group.visible = shown;
    this.renderer.setRenderTarget(null);
    await Promise.all(jobs);
    if (token !== this.runToken) return;

    // One real frame of each uploads the textures and geometry as well
    this.entity.group.visible = true;
    for (const mirror of this.world.mirrors) {
      this.asMirror(mirror, () => this.renderer.render(this.scene, mirror.camera));
    }
    this.asEntityEye(() => this.renderer.render(this.scene, this.entity.entityCamera));
    this.renderer.setRenderTarget(null);
    this.post.render();
    this.entity.group.visible = shown;
  }

  /** The double's lantern changes the light setup, so its first frame is drawn behind the black screen too. */
  private async warmUpDouble(token: number): Promise<void> {
    await this.entity.setup('man');
    if (token !== this.runToken) return;
    const shown = this.entity.group.visible;
    this.entity.group.visible = true;
    this.renderer.setRenderTarget(null);
    this.post.render();
    this.entity.group.visible = shown;
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);
    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed += dt;

    this.refreshCaptureHint(dt);

    if (!this.paused) {
      this.tickFade(dt);
      this.tickWaiters(dt);
      this.refreshObjective();
      // Handle cinematic camera tween
      if (this.camTween) {
        this.camTween.t += dt;
        const u = Math.min(1, this.camTween.t / this.camTween.dur);
        const s = u * u * (3 - 2 * u);
        this.player.pos.lerpVectors(this.camTween.startPos, this.camTween.endPos, s);
        this.player.yaw = THREE.MathUtils.lerp(this.camTween.startYaw, this.camTween.endYaw, s);
        this.player.pitch = THREE.MathUtils.lerp(this.camTween.startPitch, this.camTween.endPitch, s);
        this.player.roll = THREE.MathUtils.lerp(this.camTween.startRoll, this.camTween.endRoll, s);
        this.player.eyeHeight = THREE.MathUtils.lerp(this.camTween.startEye, this.camTween.endEye, s);
        if (u >= 1) {
          const done = this.camTween.resolve;
          this.camTween = null;
          done?.();
        }
      }

      this.player.fearLevel = this.fear;
      this.player.heartbeatPulse = this.heartbeatPulse;
      this.player.update(dt, this.world.colliders, this.elapsed);
      this.entity.update(dt, this.player, this.world, this.elapsed);
      this.world.update(
        dt,
        this.elapsed,
        this.player.pos,
        this.entity.group.visible ? this.entity.group.position : null
      );
      this.chapterHooks?.tick?.(dt, this.elapsed);
      this.updateSoundscape(dt);
      this.audio.update(dt);
      this.ui.update(dt);

      if (this.player.control) {
        this.tickChapterTriggers(dt);
        this.updateInteractionFocus(dt);
      } else {
        this.ui.setInteractPrompt(null);
      }

      // Unified [Q] Sense-Sync key with TWO-WAY PSYCHIC OVERLOAD RISK!
      // Brief 1-2.5s peeks give vital intel; holding >3.4s spikes back to the Entity and reveals your position!
      const hasSyncSense =
        this.state.hasLost('eye') ||
        this.state.hasLost('ear') ||
        this.state.hasLost('flashlight');
      this.syncCooldown = Math.max(0, this.syncCooldown - dt);
      this.interactCooldown = Math.max(0, this.interactCooldown - dt);
      const wantsSync =
        this.player.control &&
        !this.ui.modalOpen &&
        hasSyncSense &&
        this.syncCooldown <= 0 &&
        this.player.isKeyDown('KeyQ');

      this.player.syncing = wantsSync;
      this.syncFocus += ((wantsSync ? 1 : 0) - this.syncFocus) * Math.min(1, dt * 14.0);
      this.audio.setListenerTransform(this.player.pos, this.player.yaw);
      this.audio.setAtmosphericState(this.fear, this.syncFocus, this.syncOverload);

      if (wantsSync) {
        // Organic Story Discovery Beat #2 & #3: player feels Sense-Sync for the first time with Ear or Eye!
        if (this.syncFocus > 0.55) {
          if (this.state.hasLost('eye') && !this.storyDiscovered.eyeSync && this.entity.group.visible) {
            this.storyDiscovered.eyeSync = true;
            this.ui.say('……보인다. 저것이 지금 내 오른쪽 눈으로 복도를 훑고 있어.', 3.4, true);
          } else if (this.state.hasLost('ear') && !this.storyDiscovered.earSync && this.entity.group.visible) {
            this.storyDiscovered.earSync = true;
            this.ui.say('……들린다. 저쪽이 걷는 발소리가 내 귀를 타고 그대로 전해진다.', 3.4, true);
          }
        }

        this.syncOverload = Math.min(1, this.syncOverload + dt / 3.4);

        // Organic Story Discovery Beat #4: Mid-overload warning BEFORE first snap so player intuitively learns Two-Way Reverse Detection!
        if (this.syncOverload > 0.55 && !this.storyDiscovered.overloadWarn) {
          this.storyDiscovered.overloadWarn = true;
          this.audio.play('whisper', 0.72, 1.08, true);
          this.ui.say('……잠깐, 저쪽이 멈칫했다. 너무 오래 들여다보면 내가 보고 있다는 걸 눈치챈다!', 3.6, true);
        }

        if (this.syncOverload >= 1.0) {
          // MUTUAL RESONANCE BACKFIRE (Chilling quiet realization — zero jumpscare flash!)
          this.syncOverload = 0;
          this.syncCooldown = 2.6;
          this.bloodFlash = 0.26;
          this.audio.play('whisper', 0.48, 0.84, true);
          this.ui.say('“……거기서 내 감각으로 훔쳐보고 있었구나.”', 3.6, true);
          // The dream watcher keeps its own rule: it only ever moves while unseen.
          if (
            this.entity.group.visible &&
            !this.entity.inGrace &&
            this.entity.mode !== 'stand' &&
            this.entity.mode !== 'stalk'
          ) {
            this.entity.investigateTarget = this.player.pos.clone();
            this.entity.mode = this.player.hiddenLocker ? 'investigate' : 'chase';
          }
        }
      } else {
        this.syncOverload = Math.max(0, this.syncOverload - dt / 2.2);
      }

      if (wantsSync !== this.syncActiveUI) {
        this.syncActiveUI = wantsSync;
        this.ui.setSyncActive(wantsSync);
        // Trigger crisp Siren-style eyelid blink when entering or exiting Sightjack!
        this.syncBlink = 1.0;
        this.audio.play('eyes_open', 0.45, wantsSync ? 0.9 : 1.15, true);
      }
      this.syncBlink = Math.max(0, this.syncBlink - dt * 5.8);
      let liveSyncLabel: string | undefined;
      if (wantsSync) {
        if (!this.entity.group.visible) {
          liveSyncLabel = '저쪽의 시선이 아직 닿지 않는다';
        } else if (this.state.hasLost('eye')) {
          const info = this.entity.getPlayerRelativeInfo(this.player.pos);
          const m = Math.max(1, Math.round(info.dist));
          const dirText =
            info.rel === 'front'
              ? '당신 방향을 보고 있다'
              : info.rel === 'left'
              ? '내 위치: 왼쪽 ◀'
              : info.rel === 'right'
              ? '내 위치: 오른쪽 ▶'
              : '내 위치: 뒤쪽 ▼';
          liveSyncLabel = `존재의 시야 · ${m}m · ${dirText}`;
        }
      }
      this.ui.setSyncOverload(this.syncOverload, this.syncCooldown > 0.2, liveSyncLabel);

      // Organic Story Discovery Beat #5: Flashlight Paradox (first time a hidden truth inscription glows!)
      if (!this.storyDiscovered.flashlightParadox && this.state.hasLost('flashlight')) {
        for (const ht of this.world.hiddenTruths) {
          if (ht.mat.opacity > 0.35 && ht.pos.distanceTo(this.player.pos) < 16) {
            this.storyDiscovered.flashlightParadox = true;
            this.ui.say('……내 부서진 불빛엔 안 보이던 글씨가, 저쪽 손전등 빛이 닿자 벽에 떠올랐다.', 4.4, true);
            break;
          }
        }
      }

      // Locker close-call tension breath when the Entity stalks right past your hiding spot!
      if (this.player.hiddenLocker && this.entity.group.visible) {
        const d = this.entity.distTo(this.player.pos);
        if (d < 4.2) {
          this.lockerPantTimer -= dt;
          if (this.lockerPantTimer <= 0) {
            this.lockerPantTimer = 2.2;
            this.audio.play('breath', 0.4 + (1 - d / 4.2) * 0.4, 0.95, true);
          }
        }
      }

      // Update Flashlight-Paradox hidden truth texts!
      this.world.updateHiddenTruths(
        dt,
        this.entity.getStolenBeamWorldRay(),
        this.syncFocus,
        this.state.hasLost('flashlight')
      );

      this.updateAtmosphereAndFear(dt);
      this.ui.updateMeters(this.player.stamina, this.player.noiseLevel);
    }

    // ---------- MULTI-CAMERA SENSORY HIJACKING & REAL-TIME ROOM 308 MIRROR PASSES ----------
    this.entity.syncPlayerShell(this.player, this.heartbeatPulse);

    // 1) Room 308 Haunted Mirror real-time reflection (shows your hollowing reflection!)
    for (const mirror of this.world.mirrors) {
      if (!this.paused && mirror.pos.distanceTo(this.player.pos) < 11.5) {
        this.asMirror(mirror, () => this.renderer.render(this.scene, mirror.camera));
      }
    }

    // 2) Right-Eye Entity Vision real-time camera render (you literally see YOUR crimson heartbeat silhouette even through walls!)
    const renderEntityEye =
      this.state.hasLost('eye') &&
      this.syncFocus > 0.01 &&
      this.entity.group.visible &&
      this.phase !== 'title' &&
      this.phase !== 'ending';
    if (renderEntityEye) {
      this.asEntityEye(() => this.renderer.render(this.scene, this.entity.entityCamera));
    }

    this.renderer.setRenderTarget(null);

    this.post.update({
      time: this.elapsed,
      fear: this.fear,
      bloodFlash: this.bloodFlash,
      lightning: this.lightning,
      eyeLost: this.state.hasLost('eye') ? 1.0 : 0.0,
      earLost: this.state.hasLost('ear') ? 1.0 : 0.0,
      hasEntityView: renderEntityEye ? 1.0 : 0.0,
      syncFocus: this.syncFocus,
      syncOverload: this.syncOverload,
      erosion: this.state.erosionStage() / 5.0,
      rewind: this.rewindEffect,
      blink: Math.max(this.blinkEffect, this.syncBlink),
      desat: this.phase === 'reality' ? 0.2 : 0.1,
      heartbeat: this.heartbeatPulse,
    });

    this.post.render();
  };

  private updateInteractionFocus(dt: number): void {
    if (this.player.hiddenLocker) {
      this.focusItem = null;
      this.ui.setInteractPrompt('사물함에서 나오기', 0);
      return;
    }

    const eye = this.camera.position;
    const fwd = this.player.forward();
    // Generous dot threshold (0.52) so doors & drawers never lose their [E] prompt when standing close!
    let bestDot = 0.52;
    let best: Interactable | null = null;

    for (const it of this.interactables) {
      if (!it.when()) continue;
      const toIt = it.pos.clone().sub(eye);
      const horiz = Math.hypot(toIt.x, toIt.z);
      if (horiz > Math.max(it.radius, 2.8) || Math.abs(toIt.y) > 2.4) continue;
      const dot = horiz < 0.75 ? 0.95 : fwd.dot(toIt.normalize());
      if (dot > bestDot) {
        bestDot = dot;
        best = it;
      }
    }

    this.focusItem = best;
    if (!best) {
      this.holdProgress = 0;
      this.holdItemId = '';
      this.ui.setInteractPrompt(null);
      return;
    }

    const label = typeof best.label === 'function' ? best.label() : best.label;
    const needsHold = this.needsHold(best);

    const pressing = this.player.isKeyDown('KeyE');
    if (!pressing) this.holdNeedsRelease = false;
    if (best.id !== this.holdItemId) {
      this.holdNeedsRelease = pressing && this.holdItemId !== '';
      this.holdItemId = best.id;
      this.holdProgress = this.keptProgress.get(best.id) ?? 0;
    }

    if (needsHold) {
      if (pressing && !this.holdNeedsRelease) {
        this.holdProgress += dt / (best.holdSec ?? 1.45);
        if (best.id === 'ch2_valve') {
          this.valveSoundTimer -= dt;
          if (this.valveSoundTimer <= 0) {
            this.valveSoundTimer = 0.85;
            this.audio.play3D('valve_turn', best.pos, this.player.pos, 12, 0.9);
          }
        }
        if (this.holdProgress >= 1) {
          this.holdProgress = 0;
          this.keptProgress.delete(best.id);
          this.triggerInteract(best);
          return;
        }
      } else if (!best.keepProgress) {
        this.holdProgress = Math.max(0, this.holdProgress - dt * 2.5);
      }
      if (best.keepProgress) this.keptProgress.set(best.id, this.holdProgress);
      this.ui.setInteractPrompt(
        `${label} (${best.hold ? '' : '한 손으로 '}길게 누르기)`,
        this.holdProgress
      );
    } else {
      this.holdProgress = 0;
      this.ui.setInteractPrompt(label, 0);
    }
  }

  private updateAtmosphereAndFear(dt: number): void {
    const k = this.world.kindAt(this.player.pos);
    const outdoor = k === ',' || k === 'b' || k === 'g';
    const ch = this.state.data.chapter;

    // Legible, cold misty horror atmosphere — you can ALWAYS see rooms, doors & silhouettes clearly!
    let fogHex = 0x0a1019;
    let fogDensity = 0.036;
    let ambHex = 0x263245;
    let ambInt = 0.66;

    if (this.phase === 'dream') {
      fogHex = outdoor ? 0x0d1526 : 0x090e18;
      fogDensity = outdoor ? 0.028 : 0.038;
      ambHex = outdoor ? 0x2f405c : 0x222c3e;
      ambInt = outdoor ? 0.78 : 0.6;
      if (ch === 2) {
        fogHex = 0x1a1230;
        ambHex = 0x4a3a6e;
      }
    } else if (ch >= 4) {
      fogHex = 0x0e1624;
      fogDensity = outdoor ? 0.028 : 0.036;
      ambHex = 0x31425b;
      ambInt = outdoor ? 0.82 : 0.66;
    } else if (k === 'm' || k === 'c') {
      fogHex = 0x0b171f;
      fogDensity = 0.04;
      ambHex = 0x243b49;
      ambInt = 0.64;
    } else if (outdoor) {
      fogHex = 0x1a222c;
      fogDensity = 0.03;
      ambHex = 0x425062;
      ambInt = 0.85;
    } else {
      fogHex = 0x0c1118;
      fogDensity = 0.035;
      ambHex = 0x2a3342;
      ambInt = 0.68;
    }

    this.fog.color.lerp(new THREE.Color(fogHex), Math.min(1, dt * 3));
    this.fog.density += (fogDensity - this.fog.density) * Math.min(1, dt * 3);
    (this.scene.background as THREE.Color).copy(this.fog.color);
    this.ambientLight.color.lerp(new THREE.Color(ambHex), Math.min(1, dt * 3));
    this.ambientLight.intensity += (ambInt - this.ambientLight.intensity) * Math.min(1, dt * 3);
    this.moonDirLight.intensity = outdoor ? (ch >= 4 ? 0.92 : 0.72) : 0.14;

    // Storm lightning flashes in Chapter 4 & 5 (soft distant rumble, never harsh flashbang)
    if (this.world.rainEnabled && outdoor) {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningTimer = 11 + Math.random() * 15;
        this.lightning = 0.45;
        this.audio.play('thunder', 0.48, 0.82 + Math.random() * 0.18);
      }
    }
    this.lightning = Math.max(0, this.lightning - dt * 2.2);
    this.bloodFlash = Math.max(0, this.bloodFlash - dt * 1.1);

    // Proximity fear, smooth cold flashlight dim (no sharp glitch flash!) & Heartbeat!
    let targetFear = 0;
    this.flashBuzzCooldown = Math.max(0, this.flashBuzzCooldown - dt);
    if (this.entity.group.visible && this.entity.mode !== 'stand') {
      const dist = this.entity.distTo(this.player.pos);
      targetFear = THREE.MathUtils.clamp(1 - dist / 16.5, 0, 1);
      // Smooth cold presence gently dims the flashlight without flashing blind
      if (!this.world.blackout && dist < 10.0) {
        const proximity = 1 - dist / 10.0;
        const smoothDim = 1.0 - proximity * 0.24 + Math.sin(this.elapsed * 7.5) * 0.04 * proximity;
        this.player.flashFlicker = Math.max(0.68, smoothDim);
      } else if (!this.world.blackout) {
        this.player.flashFlicker = 1.0;
      }
    } else {
      if (!this.world.blackout) this.player.flashFlicker = 1.0;
    }
    this.fear += (targetFear - this.fear) * Math.min(1, dt * 4);

    // Heartbeat cadence (plays constantly at low steady rhythm when Ear is stolen, or speeds up with fear!)
    const earLost = this.state.hasLost('ear');
    if (targetFear > 0.12 || earLost) {
      this.heartbeatTimer -= dt;
      if (this.heartbeatTimer <= 0) {
        this.heartbeatTimer = THREE.MathUtils.lerp(1.15, 0.42, targetFear);
        this.heartbeatPulse = 1.0;
        const vol = earLost ? 0.55 + targetFear * 0.45 : 0.25 + targetFear * 0.65;
        this.audio.play('heart', vol, 0.95 + targetFear * 0.15, true);
      }
    }
    this.heartbeatPulse = Math.max(0, this.heartbeatPulse - dt * 3.4);
  }
}
