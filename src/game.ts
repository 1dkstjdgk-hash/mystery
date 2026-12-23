import * as THREE from 'three';
import {
  BodyPartId,
  ChapterId,
  ChapterRuntimeFlags,
  Interactable,
  RealityPatchId,
} from './types';
import { BODY_PARTS, GameStateManager, REALITY_PATCHES } from './state';
import { HorrorAudio } from './audio';
import { AssetLibrary } from './assets';
import { HorrorPostProcess } from './postprocess';
import { PlayerController } from './player';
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
  private ambientScareTimer = 11;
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

    this.ui = new HorrorUI(this.container, this.state, {
      onNewGame: () => {
        this.audio.unlock();
        this.state.resetNew(1);
        this.audio.setEarStolen(false);
        this.ui.refreshBodyHUD();
        void this.startChapter(1, false);
      },
      onContinue: () => {
        this.audio.unlock();
        this.setPaused(false);
        if (this.state.load()) {
          this.audio.setEarStolen(this.state.hasLost('ear'));
          this.ui.refreshBodyHUD();
          void this.startChapter(this.state.data.chapter, true);
        } else {
          this.state.resetNew(1);
          void this.startChapter(1, false);
        }
      },
      onResume: () => this.setPaused(false),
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

    void this.boot();
  }

  private async boot(): Promise<void> {
    await this.assets.preloadModels([
      'ghost',
      'man',
      'bed',
      'door',
      'steel_door',
      'locker',
      'hand_flash',
      'hand_knife',
      'hand_open',
      'hand_open_blood',
      'ear',
      'eyeball',
      'arm',
      'foot',
      'lantern',
    ]);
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
      this.ui.setClickCaptureHint(!locked && this.player.control && !this.ui.modalOpen && !this.paused);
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
        const opened = this.ui.toggleNotebook();
        if (opened) {
          this.player.control = false;
          this.releasePointerLock();
        } else if (this.phase === 'dream' || this.phase === 'reality') {
          this.player.control = true;
          this.requestPointerLock();
        }
        return;
      }

      // Pause toggle
      if (e.code === 'Escape' && this.phase !== 'title' && this.phase !== 'ending') {
        if (!document.getElementById('notebook-screen')!.classList.contains('hidden')) {
          this.ui.toggleNotebook(true);
          this.player.control = true;
          this.requestPointerLock();
          return;
        }
        this.setPaused(!this.paused);
        return;
      }

      if (!this.player.control || this.paused || this.ui.modalOpen) return;

      // Flashlight toggle
      if (e.code === 'KeyF') {
        this.player.flashOn = !this.player.flashOn;
        this.audio.play('key', 0.45, 1.15, true);
      }

      // Exit locker with E
      if (e.code === 'KeyE' && this.player.hiddenLocker) {
        this.player.exitLocker();
        this.ui.setLockerView(false);
        this.audio.play('locker', 0.65);
        return;
      }

      // Instant interaction if not heavy (or Arm intact)
      if (e.code === 'KeyE' && this.focusItem && !(this.focusItem.heavy && this.state.hasLost('arm'))) {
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

  private setPaused(p: boolean): void {
    this.paused = p;
    if (p) {
      this.releasePointerLock();
      this.ui.showPause(
        this.player.sensitivity,
        this.audio.getMasterVolume(),
        this.player.motionIntensity
      );
    } else {
      this.ui.hideAllModals();
      if (this.phase === 'dream' || this.phase === 'reality') {
        this.player.control = true;
        this.requestPointerLock();
      }
    }
  }

  private wait(sec: number): Promise<void> {
    return new Promise((r) => setTimeout(r, sec * 1000));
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
    return new Promise((resolve) => {
      this.camTween = {
        startPos: this.player.pos.clone(),
        endPos: opts.pos ? opts.pos.clone() : this.player.pos.clone(),
        startYaw: this.player.yaw,
        endYaw: opts.yaw ?? this.player.yaw,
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
  private async enterTitleScreen(): Promise<void> {
    const token = ++this.runToken;
    this.phase = 'title';
    this.paused = false;
    this.player.control = false;
    this.releasePointerLock();
    this.world.clear();
    this.interactables = [];
    this.audio.stopAllLoops();
    this.audio.setLoop('title_music', 0.35);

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
    this.ui.showTitle(this.state.hasSave());
  }

  // =========================================================================
  // START CHAPTER (1..5)
  // =========================================================================
  private async startChapter(ch: ChapterId, resumeReality: boolean): Promise<void> {
    const token = ++this.runToken;
    this.phase = 'cutscene';
    this.paused = false;
    this.camTween = null;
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
    this.ui.setObjective('');
    this.ui.setChapterHeader(ch, ch === 5 ? 'reality' : 'dream');
    this.ui.setFade(1);
    this.audio.stopAllLoops();
    this.audio.setEarStolen(this.state.hasLost('ear'));

    this.state.data.chapter = ch;
    if (ch > this.state.data.maxChapterUnlocked) {
      this.state.data.maxChapterUnlocked = ch;
    }
    if (!resumeReality) {
      this.state.data.zoneFlags = {};
      this.state.data.openDoors = [];
    }
    this.state.save();

    this.world.clear();
    this.interactables = [];
    this.flags = resumeReality ? { ...(this.state.data.zoneFlags || {}) } : {};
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
    if (!resumeReality) {
      if (ch === 3 && !this.state.hasLost('eye')) {
        this.state.stealSpecificOrNext('eye');
      } else if (ch === 4) {
        if (!this.state.hasLost('eye')) this.state.stealSpecificOrNext('eye');
        if (!this.state.hasLost('flashlight')) this.state.stealSpecificOrNext('flashlight');
      } else if (ch === 5) {
        if (!this.state.hasLost('eye')) this.state.stealSpecificOrNext('eye');
        if (!this.state.hasLost('flashlight')) this.state.stealSpecificOrNext('flashlight');
        if (!this.state.hasLost('ear')) this.state.stealSpecificOrNext('ear');
      }
      this.audio.setEarStolen(this.state.hasLost('ear'));
    }

    await this.entity.setup();
    this.registerChapterInteractables(ch);

    // Restore unlocked doors & mid-zone progress cleanly on seamless Continue!
    if (resumeReality && Array.isArray(this.state.data.openDoors)) {
      for (const doorId of this.state.data.openDoors) {
        this.world.setDoorOpen(doorId, true, true);
      }
      if (ch === 2 && (this.flags.brCount || 0) >= 3) {
        this.chapterHooks.refs.drainFlood?.();
      }
      if (ch === 4) {
        if (this.flags.rel_1 && this.chapterHooks.refs.relic1) this.chapterHooks.refs.relic1.visible = false;
        if (this.flags.rel_2 && this.chapterHooks.refs.relic2) this.chapterHooks.refs.relic2.visible = false;
        if (this.flags.rel_3 && this.chapterHooks.refs.relic3) this.chapterHooks.refs.relic3.visible = false;
      }
      if (ch === 5) {
        for (let i = 0; i < 3; i++) {
          if (this.flags[`lan_${i}`]) this.chapterHooks.refs.lightLantern?.(i);
        }
      }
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
          this.ui.setLockerView(true);
          this.audio.play('locker', 0.7);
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
    } else if (resumeReality && this.state.hasPatch(patchOfChapter[ch])) {
      await this.wakeUpInBed({
        reason: 'resume',
        token,
      });
    } else {
      await this.startChapterNightmare(ch, token);
    }
    // Auto-save cleanly on entering a new connected area!
    this.autoSaveCheckpoint(ch > 1);
  }

  /** Persists mid-area progress silently and flashes the subtle bottom-right auto-save whisper */
  private autoSaveCheckpoint(showToast = true): void {
    this.state.data.zoneFlags = { ...this.flags };
    const openDoors: string[] = [];
    for (const [id, d] of this.world.doors.entries()) {
      if (d.open) openDoors.push(id);
    }
    this.state.data.openDoors = openDoors;
    this.state.save();
    if (showToast && this.phase !== 'title') {
      this.ui.flashAutoSave();
    }
  }
  private async startChapterNightmare(ch: ChapterId, token: number): Promise<void> {
    if (!this.chapterHooks) return;
    this.phase = 'cutscene';
    this.camTween = null;
    this.chapterHooks.setRealityMode(false, false);
    this.ui.setChapterHeader(ch, 'dream');
    this.audio.setLoop('drone', 0.42);
    this.audio.setLoop('wind', ch === 4 ? 0.52 : 0.22);
    this.audio.setLoop('rain', ch === 4 ? 0.48 : 0);

    // Set chapter objective IMMEDIATELY so there is never a stale objective from a previous chapter!
    const nightmareObjs: Record<number, string> = {
      1: '308호 밖으로 나가 흔들다리 쪽으로 가자',
      2: '동관 중앙 수치료실 복도를 지나 북쪽으로 탈출하자',
      3: '앞쪽 화물 승강기를 타고 지상으로 올라가자',
      4: '안개 낀 정원을 가로질러 북쪽 정문으로 뛰쳐나가자',
    };
    this.ui.setObjective(nightmareObjs[ch] ?? '');

    await this.player.setHeld(this.state.hasLost('flashlight') ? 'open' : 'flash');
    this.player.flashOn = true;

    // Start each chapter directly in its distinct iconic atmosphere! (Bed 308 stays the wake-up anchor when reality patches!)
    if (ch === 1) {
      this.player.place(this.chapterHooks.standPos, this.chapterHooks.bedLookYaw, 0.25);
      this.player.eyeHeight = 1.15;
    } else if (ch === 2) {
      // Directly in the flickering East Wing South Corridor facing the central Hydrotherapy Hall!
      this.world.setDoorOpen('ch2_308', true, true);
      this.player.place(new THREE.Vector3(26.0, 0, 47.6), 0, 0);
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
    await this.ui.fadeTo(0, 1.0);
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
    } else if (ch === 2) {
      this.ui.say('동관 복도다. 앞쪽 수치료실 바닥에서 물이 넘치는 소리가 들린다.', 4.2);
    } else if (ch === 3) {
      this.ui.say('차가운 지하 영안실 복도… 저 앞 화물 승강기에 불이 켜져 있다.', 4.0);
    } else if (ch === 4) {
      this.ui.say('비가 쏟아지는 정원이다. 안개 너머로 요양병원 정문이 보인다.', 4.2);
    }
  }

  // =========================================================================
  // CHILLING TIME-REWIND & BED WAKE-UP REALIZATION (BODY PART + REALITY PATCH!)
  // =========================================================================
  private async triggerRealityPatchHazard(
    patchId: RealityPatchId,
    dreamDeathSeq: () => Promise<void>,
    guaranteedStoryTheft?: BodyPartId
  ): Promise<void> {
    const token = ++this.runToken;
    this.phase = 'cutscene';
    this.player.control = false;
    this.audio.setLoop('chase', 0);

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

    // Dramatic time-rewind flash!
    this.rewindEffect = 1.0;
    this.audio.play('riser', 0.9, 1.35, true);
    this.audio.play('bang', 0.95, 0.85, true);
    await this.wait(0.45);
    this.ui.setFade(1);
    this.rewindEffect = 0;
    this.state.applyRealityPatch(patchId);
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
    const token = ++this.runToken;
    this.phase = 'cutscene';
    this.player.control = false;
    this.audio.setLoop('chase', 0);

    // Close-up terrifying wraith grab & jaw unhinge!
    this.entity.group.visible = true;
    this.entity.mode = 'stand';
    this.entity.setJawOpen(1.0);
    const toPlayer = this.player.pos.clone().sub(this.entity.group.position);
    toPlayer.y = 0;
    if (toPlayer.length() > 0.01) toPlayer.normalize();
    this.entity.group.position.copy(this.player.pos).addScaledVector(toPlayer, -0.82);
    this.entity.face(this.player.pos);
    this.player.lookAtPoint(
      new THREE.Vector3(
        this.entity.group.position.x,
        1.68,
        this.entity.group.position.z
      )
    );

    // Steal next body part!
    const stolenPart = this.state.stealNextBodyPart();
    this.bloodFlash = 1.0;
    this.player.shake = 0.09;
    this.audio.play('scream', 0.9, 1.0, true);
    this.audio.play('tear', 0.85, 0.95, true);
    if (stolenPart) {
      this.audio.play(BODY_PARTS[stolenPart].cryAudio, 0.95, 1.0, true);
    }

    // Zoom camera in abruptly
    const origFov = this.camera.fov;
    this.camera.fov = 44;
    this.camera.updateProjectionMatrix();
    await this.wait(0.85);
    this.camera.fov = origFov;
    this.camera.updateProjectionMatrix();
    this.player.shake = 0;
    if (token !== this.runToken) return;

    // Time rewind tear back to bed!
    this.rewindEffect = 1.0;
    this.audio.play('bang', 0.95, 0.9, true);
    await this.wait(0.4);
    this.ui.setFade(1);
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
    reason: 'patch' | 'caught' | 'resume';
    patchId?: RealityPatchId;
    stolenPart?: BodyPartId;
    token: number;
  }): Promise<void> {
    if (!this.chapterHooks) return;
    const { token } = opts;
    const ch = this.state.data.chapter;

    this.state.data.wakes += 1;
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
    this.audio.setLoop('chase', 0);
    this.audio.setLoop('drone', 0.25);
    this.audio.setLoop('wind', ch >= 4 ? 0.45 : 0.14);
    this.audio.setLoop('rain', ch >= 4 ? 0.55 : 0);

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

    if (opts.stolenPart) {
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
    if (this.state.erosionStage() >= 2 && opts.reason !== 'resume') {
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
      this.scene.add(sweepLight, sweepTgt);
      sweepLight.target = sweepTgt;
      this.audio.play('ghost_step', 0.75);
      this.ui.say('……누군가 내 손전등을 켜고 복도를 비추고 있다. 내 방 쪽으로.', 3.8, true);
      for (let i = 0; i < 24; i++) {
        sweepTgt.position.x = this.chapterHooks!.standPos.x - 2 + (i / 23) * 4;
        await this.wait(0.11);
        if (token !== this.runToken) {
          this.scene.remove(sweepLight, sweepTgt);
          return;
        }
      }
      this.scene.remove(sweepLight, sweepTgt);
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
      this.audio.play('ghost_run', 0.8);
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
      this.audio.play('door', 0.65, 0.72);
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

  private configureRealityChapterState(ch: ChapterId): void {
    if (ch === 1) {
      this.ui.setObjective(
        this.flags.checkedBridge
          ? '308호 사물함의 밧줄로 내려가거나 지하 연결통로로 우회하자'
          : '끊어진 다리를 확인하고 건너편 관리동으로 갈 우회로를 찾자'
      );
      if (this.flags.ch1HallStalker) {
        this.entity.waypoints = [
          new THREE.Vector3(29, 0, 62),
          new THREE.Vector3(29, 0, 82),
          new THREE.Vector3(22, 0, 74),
          new THREE.Vector3(36, 0, 72),
        ];
        this.entity.baseSpeed = 3.85;
        this.entity.showAt(new THREE.Vector3(29, 0, 68), 'patrol');
      }
    } else if (ch === 2) {
      const br = this.flags.brCount || 0;
      this.ui.setObjective(
        br >= 3
          ? '북쪽 지하 영안실 계단으로 내려가자'
          : `격리병동 301·304호와 의무기록실을 돌아 차단기 3개를 내리자 (${br}/3)`
      );
      this.entity.waypoints = [
        new THREE.Vector3(11.5, 0, 40),
        new THREE.Vector3(11.5, 0, 20),
        new THREE.Vector3(39.5, 0, 20),
        new THREE.Vector3(39.5, 0, 42),
      ];
      this.entity.baseSpeed = 3.95;
      this.entity.showAt(new THREE.Vector3(39.5, 0, 20), 'patrol');
    } else if (ch === 3) {
      const sp = this.flags.spCount || 0;
      this.ui.setObjective(
        this.flags.gotCourtyardKey
          ? '북동쪽 비상구 계단을 올라 안개 낀 정원으로 나가자'
          : sp >= 3
          ? '동쪽 냉동 증거보관실 자물쇠에 암호(0307)를 입력하자'
          : `영안실 시신 보관함 3곳을 조사해 냉동 보관실 암호를 찾자 (${sp}/3)`
      );
      this.entity.waypoints = [
        new THREE.Vector3(14, 0, 24),
        new THREE.Vector3(14, 0, 42),
        new THREE.Vector3(26, 0, 17),
        new THREE.Vector3(10, 0, 17),
      ];
      this.entity.baseSpeed = 4.0;
      this.entity.showAt(new THREE.Vector3(14, 0, 24), 'patrol');
    } else if (ch === 4) {
      const rel = this.flags.relCount || 0;
      this.ui.setObjective(
        rel >= 3
          ? '북동쪽 문 너머, 어젯밤의 다리로 나아가자'
          : `봉쇄된 정문 대신 정체성 파편 3개를 찾아 다리로 가는 문을 열자 (${rel}/3)`
      );
      this.entity.waypoints = [
        new THREE.Vector3(16, 0, 38),
        new THREE.Vector3(18, 0, 20),
        new THREE.Vector3(44, 0, 22),
        new THREE.Vector3(42, 0, 42),
      ];
      this.entity.baseSpeed = 4.1;
      this.entity.showAt(new THREE.Vector3(22, 0, 20), 'patrol');
    } else if (ch === 5) {
      const litCount = this.chapterHooks?.refs?.lit?.filter(Boolean).length ?? 0;
      const allLit = this.chapterHooks?.refs?.allLit?.() ?? false;
      this.ui.setObjective(
        allLit
          ? '흔들다리 한가운데로 걸어가 진실과 마주하자'
          : `절벽 주변 기억의 등불 3개를 밝혀 다리의 봉인을 풀자 (${litCount}/3)`
      );
      if (!allLit) {
        this.entity.waypoints = [
          new THREE.Vector3(18, 0, 50),
          new THREE.Vector3(40, 0, 50),
          new THREE.Vector3(40, 0, 42),
          new THREE.Vector3(18, 0, 42),
        ];
        this.entity.baseSpeed = 4.1;
        this.entity.showAt(new THREE.Vector3(29, 0, 46), 'patrol');
      }
    }
  }

  // =========================================================================
  // CHAPTER 5 CLIMAX: THE LAST NIGHT'S BRIDGE
  // =========================================================================
  private async startChapter5Climax(token: number): Promise<void> {
    if (!this.chapterHooks) return;
    this.ui.setChapterHeader(5, 'reality');
    this.audio.setLoop('drone', 0.48);
    this.audio.setLoop('rain', 0.6);
    this.audio.setLoop('wind', 0.55);

    // Start Chapter 5 dramatically outdoors on the stormy gorge rim looking straight at the Suspension Bridge!
    this.player.place(new THREE.Vector3(29.0, 0, 56.5), 0, -0.02);
    this.world.setDoorOpen('ch5_308', true, true);
    await this.player.setHeld(this.state.hasLost('flashlight') ? 'open' : 'flash');
    this.player.flashOn = true;
    await this.ui.fadeTo(0, 1.8);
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
    this.ui.setObjective('절벽 주변 기억의 등불 3개를 밝혀 다리의 봉인을 풀자 (0/3)');

    // Fully Evolved Entity patrols the misty gorge rim (humanized if 3+ senses taken!)
    await this.entity.setup();
    this.entity.waypoints = [
      new THREE.Vector3(18, 0, 50),
      new THREE.Vector3(40, 0, 50),
      new THREE.Vector3(40, 0, 42),
      new THREE.Vector3(18, 0, 42),
    ];
    this.entity.baseSpeed = 4.1;
    this.entity.showAt(new THREE.Vector3(29, 0, 46), 'patrol');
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
            this.audio.play('locked', 0.7);
            this.ui.say('잠겨 있다.');
            return;
          }
          this.flags.rope = true;
          this.audio.play('door', 0.7);
          this.ui.say('내 사물함이다. 침대 시트를 찢어 엮은 밧줄과… 빈 칼집. 칼은 어디 갔지?', 4.8);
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
          this.audio.play('pick', 0.75, 1, true);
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
          this.audio.play('door', 0.8);
          this.world.setDoorOpen('front', true);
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
          const val = await this.ui.showKeypad(`전자자물쇠 (힌트: 기록실 벽 숫자)`);
          this.player.control = true;
          this.requestPointerLock();
          if (val === this.state.data.code) {
            this.audio.play('good', 0.85, 1, true);
            this.world.setDoorOpen('service', true);
            this.ui.say('열렸다. 꿈속 벽에 피로 적혀 있던 숫자가 진짜였다.', 4.0);
          } else if (val) {
            this.audio.play('bad', 0.8, 1, true);
            this.ui.say('암호가 틀렸다. 꿈속 기록실 벽의 4자리 숫자를 떠올리자.', 3.8);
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
          this.audio.play('bang', 0.45);
          await this.travelTo(this.world.at(63, 30), 0, '지하 영안실을 통과해 건너편으로 가자');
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
            this.ui.setObjective('308호 사물함의 밧줄로 내려가거나 지하 연결통로로 우회하자');
            // HIGH TENSION: Awaken an active patrolling Stalker inside the hospital hallway on your way back!
            if (!this.flags.ch1HallStalker) {
              this.flags.ch1HallStalker = true;
              this.audio.play('slam', 0.85, 0.8);
              this.entity.waypoints = [
                new THREE.Vector3(29, 0, 62),
                new THREE.Vector3(29, 0, 82),
                new THREE.Vector3(22, 0, 74),
                new THREE.Vector3(36, 0, 72),
              ];
              this.entity.baseSpeed = 3.85;
              this.entity.showAt(new THREE.Vector3(29, 0, 75), 'patrol');
              setTimeout(() => {
                if (this.phase === 'reality') {
                  this.ui.say('……병원 안에서 문이 닫히는 소리가 났다. 누군가 복도를 돌아다니고 있다.', 4.0, true);
                }
              }, 2600);
            }
            return;
          }
          if (!this.flags.rope) {
            this.ui.say('내려가려면 밧줄이 필요하다. 308호 사물함을 뒤져보자.', 3.6);
            return;
          }
          hooks.refs.tiedRope.visible = true;
          this.entity.hide();
          this.audio.play('pick', 0.8);
          await this.travelTo(
            this.world.at(42, 30),
            0,
            '배수로를 지나 건너편으로 올라가자'
          );
          this.ui.say('떨어질 때 봤던 그 불빛… 꿈이 아니었으면 절대 몰랐을 길이다.', 4.0);
        },
      });

      // Drainage Tunnel: empty uniform & note in YOUR OWN handwriting!
      add({
        id: 'ch1_corpse',
        pos: new THREE.Vector3(92.0, 0.8, 35.0),
        radius: 2.8,
        label: '웅크린 환자복 조사',
        when: () => this.phase === 'reality',
        act: async () => {
          this.state.addClue('corpse_note');
          this.player.control = false;
          this.releasePointerLock();
          this.audio.play('pick', 0.8, 1, true);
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
          await this.travelTo(this.world.at(10, 9), -0.75, '관리동으로 들어가 전력을 복구하자');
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
            this.audio.play('door', 0.75, 0.8);
            const dr = hooks.refs.drawers[i];
            if (dr) dr.position.z += 0.65;
            if (this.flags.drCount === 1) {
              this.ui.say('비어 있다. 차가운 물기만 남아 있다.');
            } else if (this.flags.drCount === 2) {
              this.ui.say(`이름표만 놓여 있다. ‘307호. ${this.state.dateString()} 추락. 시신 미발견.’`, 4.6);
            } else {
              this.flags.morgueKey = true;
              this.audio.play('pick', 0.8);
              this.audio.play('riser', 0.85, 1.05);
              this.entity.baseSpeed = 3.75;
              this.entity.showAt(this.world.at(63, 30), 'chase', this.player.pos);
              this.ui.say('녹슨 철문 열쇠를 찾았다! ……뒤에서 무언가 바닥을 긁으며 달려온다!', 4.2, true);
            }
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
            this.audio.play('door', 0.8);
            this.world.setDoorOpen('morgue', true);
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
          await this.travelTo(this.world.at(18, 9), 0.75, '관리동으로 들어가 전력을 복구하자');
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
          this.audio.play('door', 0.8);
          this.world.setDoorOpen('office', true);
          this.ui.setObjective('관리동 안에서 퓨즈 2개를 찾아 배전함을 켜자 (0/2)');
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
          this.flags.fuses = (this.flags.fuses || 0) + 1;
          this.audio.play('pick', 0.8);
          this.ui.say(`퓨즈를 주웠다. (${this.flags.fuses}/2)`);
          this.ui.setObjective(
            this.flags.fuses >= 2 ? '배전함에 퓨즈를 끼워 전력을 켜자' : '남은 퓨즈를 찾자 (1/2)'
          );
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
          this.flags.fuses = (this.flags.fuses || 0) + 1;
          this.audio.play('pick', 0.8);
          this.ui.say(`퓨즈를 주웠다. (${this.flags.fuses}/2)`);
          this.ui.setObjective(
            this.flags.fuses >= 2 ? '배전함에 퓨즈를 끼워 전력을 켜자' : '남은 퓨즈를 찾자 (1/2)'
          );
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
            this.audio.play('locked', 0.7);
            this.ui.say(`퓨즈가 두 개 비어 있다. (${this.flags.fuses || 0}/2)`);
            return;
          }
          hooks.refs.setPowered(true);
          this.audio.play('power', 0.85);
          this.audio.setLoop('hum', 0.3);
          this.ui.say('불이 들어왔다. ……벽에 붙은 신문 기사가 보인다.', 4.0);
          this.ui.setObjective('경비실 벽의 신문 기사를 읽자');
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
          this.player.control = false;
          this.releasePointerLock();
          this.audio.play('pick', 0.75, 1, true);
          await this.ui.showNote(
            '찢겨진 신문 조각 — 다리 추락 사고',
            `${this.state.dateString()} 새벽 03시 07분, 병원 뒤편 흔들다리에서 308호 환자가 추락해 중태에 빠졌다.\n\n밧줄은 안쪽에서 칼로 잘려 있었으며, 구조 당시 의식 불명 상태였던 환자는 이렇게 중얼거렸다.\n\n“아직 깨어나기 싫어요… 꿈에서 다리가 끊어졌어요.”`
          );
          this.player.control = true;
          this.requestPointerLock();
          if (!this.flags.readNews) {
            this.flags.readNews = true;
            this.ui.say('308호…… 내 방이다. 다리를 자른 건… 설마…', 4.4);
            this.ui.setObjective('관리동 침대에 누워 눈을 감자');
            this.autoSaveCheckpoint(true);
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
          this.ui.say('눈꺼풀이 무겁다. ……동관 복도 너머에서 물소리가 들려온다.', 3.2);
          await this.ui.fadeTo(1, 1.6);
          await this.startChapter(2, false);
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
            this.audio.play('door', 0.8);
            this.world.setDoorOpen(id, true);
          },
        });
      }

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
            this.audio.play('power', 0.85, 0.9);
            this.player.emitNoise(0.95, bp);
            if (this.flags.brCount >= 3) {
              hooks.refs.drainFlood();
              this.world.setDoorOpen('ch2_exit', true);
              this.ui.say('모든 차단기를 내렸다! 동관 물이 빠지고 북쪽 지하 영안실 철문이 열렸다!', 4.8);
              this.ui.setObjective('북쪽 지하 영안실 계단으로 내려가자');
            } else {
              this.ui.say(`차단기를 내렸다. (${this.flags.brCount}/3) 큰 소리가 울려 퍼졌다… 발소리가 이쪽으로 온다!`, 3.8);
              this.ui.setObjective(`남은 고압 차단기를 내리자 (${this.flags.brCount}/3)`);
              // Immediately draw the Entity toward the loud breaker!
              if (this.entity.group.visible) {
                this.entity.investigateTarget = bp.clone();
                this.entity.mode = 'investigate';
              }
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
          this.audio.play('pick', 0.75, 1, true);
          await this.ui.showNote(
            '304호 거울 앞 메모 — 메아리',
            '“귀를 빼앗긴 뒤로 알게 됐다. 내가 발소리를 내면, 저쪽 귀를 타고 한 박자 늦은 메아리가 돌아온다.\n\n숨을 죽이고 조용히 귀를 기울이면 저쪽이 밟고 있는 복도 바닥 소리까지 느껴진다.\n\n그런데 소리가 가까워질수록 소름이 돋는 이유는… 그 걸음걸이가 원래 내 것이었기 때문이다.”'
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
          this.audio.play('pick', 0.75, 1, true);
          await this.ui.showNote(
            '의무 기록 — 해리성 혼수(Coma) 소견',
            '308호 환자는 다리 추락 직후 깊은 혼수상태에 빠졌다.\n\n뇌파는 현실로 깨어나려는 의지(본체)와, 죄책감 속에 영원히 숨으려는 방어 기억(꿈의 껍질)으로 분열되어 있다.\n\n감각이 하나씩 돌아올 때마다, 깨어나려는 쪽이 점점 완전한 인간의 형태를 되찾는다.',
            true
          );
          this.player.control = true;
          this.requestPointerLock();
          this.ui.say('……저게 나를 쫓는 게 아니라, 내 감각을 되찾으려는 거라고…?', 4.6, true);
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
          this.audio.play('door', 0.8);
          await this.ui.fadeTo(1, 1.3);
          await this.startChapter(3, false);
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
          this.audio.play('door', 0.8);
          this.world.setDoorOpen('ch3_308', true);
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
            this.audio.play('metal', 0.9, 0.85);
            const drawerPos = new THREE.Vector3(7.6, 0, 24 + i * 6.0);
            this.player.emitNoise(1.0, drawerPos);
            if (this.entity.group.visible) {
              this.entity.investigateTarget = drawerPos;
              this.entity.mode = 'investigate';
            }
            const dr = hooks.refs.specimenDrawers[i];
            if (dr) dr.position.z += 0.7;

            if (this.flags.spCount === 1) {
              this.ui.say('금속 문이 크게 울렸다! 안에는 얼어붙은 인식표 조각: [ 0 3 _ _ ]', 4.4);
            } else if (this.flags.spCount === 2) {
              this.state.addClue('morgue_evidence');
              this.ui.say('피 묻은 수술용 메스와 감식 보고서. 시신은 없다… 암호 뒷자리: [ _ _ 0 7 ]', 4.8);
            } else {
              this.ui.say('냉동 증거보관실 암호가 완성되었다: 0307. 동쪽 철문으로 가자!', 4.6);
              this.ui.setObjective('동쪽 냉동 증거보관실 자물쇠에 암호(0307)를 입력하자');
            }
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
          const val = await this.ui.showKeypad('냉동 증거보관실 암호 (영안실 보관함 조사)');
          this.player.control = true;
          this.requestPointerLock();
          if (val === '0307') {
            this.audio.play('good', 0.85, 1, true);
            this.world.setDoorOpen('ch3_vault', true);
            this.ui.say('철문이 열렸다. 차가운 냉기가 쏟아진다.', 3.6);
            this.ui.setObjective('증거보관실 책상에서 기록과 정원 열쇠를 확보하자');
          } else if (val) {
            this.audio.play('bad', 0.8, 1, true);
            this.ui.say('틀렸다. 307호의 번호… 네 자리 숫자다.');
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
          this.state.addClue('vault_truth');
          this.state.addClue('morgue_evidence');
          this.audio.play('pick', 0.85, 1, true);
          this.player.control = false;
          this.releasePointerLock();
          await this.ui.showNote(
            '증거보관실 거울 뒤 메모 — 0307',
            '03:07은 308호 환자가 다리에서 떨어진 시각이다.\n\n시신 보관함이 모두 비어 있는 이유는, 아무도 죽지 않았기 때문이다. 침대에서 몇 번이고 깨어났지만, 그 침대는 한 번도 깨어난 적 없는 혼수 병상이다.\n\n저쪽이 내 감각을 빼앗는 게 아니라… 되찾아가고 있다.\n\n[요양병원 정원 열쇠를 획득했다]',
            true
          );
          this.player.control = true;
          this.requestPointerLock();
          this.world.setDoorOpen('ch3_exit', true);
          this.ui.setObjective('북동쪽 비상구 계단을 올라 안개 낀 정원으로 나가자');
          this.autoSaveCheckpoint(true);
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
          this.audio.play('thunder', 0.8);
          await this.ui.fadeTo(1, 1.3);
          await this.startChapter(4, false);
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
            this.audio.play('door', 0.8);
            this.world.setDoorOpen(id, true);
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
        this.audio.play('memory', 0.85, 1, true);
        this.player.control = false;
        this.releasePointerLock();
        await this.ui.showNote(title, body, idx === 2);
        this.player.control = true;
        this.requestPointerLock();

        if (this.flags.relCount >= 3) {
          this.world.setDoorOpen('ch4_bridge_gate', true);
          this.ui.say('모든 기억의 파편이 모였다. 북동쪽, 어젯밤의 다리로 가는 문이 열렸다!', 4.8);
          this.ui.setObjective('북동쪽 문 너머, 어젯밤의 다리로 나아가자');
        } else {
          this.ui.setObjective(`정체성 파편을 모두 모으자 (${this.flags.relCount}/3)`);
        }
        this.autoSaveCheckpoint(true);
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
          await this.ui.fadeTo(1, 1.5);
          await this.startChapter(5, false);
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
            this.audio.play('door', 0.8);
            this.world.setDoorOpen(id, true);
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
            this.audio.play('memory', 0.9, 1.05, true);
            this.player.emitNoise(0.95, lp);
            if (hooks.refs.allLit()) {
              this.entity.hide();
              await this.entity.setup('man');
              this.entity.showAt(new THREE.Vector3(29, 0, 29.5), 'stand', this.player.pos);
              await this.player.setHeld('knife');
              this.ui.say('봉인이 풀렸다. 다리 한가운데, 등불을 든 ‘진짜 나’가 서 있다… 내 손엔 칼이 들려 있다.', 5.4);
              this.ui.setObjective('흔들다리 한가운데로 걸어가 진실과 마주하자');
            } else {
              this.ui.say(`기억의 등불이 켜졌다. (${litCount}/3) 어둠이 요동친다…`, 3.6);
              this.ui.setObjective(`기억의 등불을 모두 밝히자 (${litCount}/3)`);
            }
            this.autoSaveCheckpoint(true);
          },
        });
      });

      // Climax Confrontation at Center of Bridge!
      add({
        id: 'ch5_confront',
        pos: new THREE.Vector3(29.0, 1.2, 30.8),
        radius: 3.6,
        label: '어젯밤의 진실과 마주하기',
        when: () => this.phase === 'reality' && hooks.refs.allLit(),
        act: () => void this.runChapter5EndingChoice(),
      });
    }
  }

  private async runChapter5EndingChoice(): Promise<void> {
    const token = ++this.runToken;
    this.phase = 'cutscene';
    this.player.control = false;
    this.releasePointerLock();

    const hasTruth = this.state.truthScore() >= 3;
    const stolenCount = this.state.data.stolenParts.length;
    const choice = await this.ui.showClimaxChoice(hasTruth);
    if (token !== this.runToken) return;

    const stolenNames =
      stolenCount > 0
        ? this.state.data.stolenParts.map((p) => BODY_PARTS[p].nameKo).join(', ')
        : '없음 (모든 감각 유지)';

    const statsText = `깨어난 횟수: ${this.state.data.wakes}회\n현실 패치 수: ${this.state.data.realityPatches.length}개\n수집한 수사 단서: ${this.state.data.clues.length}개\n빼앗긴 신체 부위: ${stolenNames}`;

    if (choice === 'cut') {
      // Dark Loop Ending!
      this.audio.play('rope_snap', 0.95, 1, true);
      this.audio.play('crack', 0.9, 0.9, true);
      this.chapterHooks?.collapseBridge?.();
      this.audio.play('fall', 0.85, 1, true);
      this.entity.group.position.y = -32;
      this.ui.say('“……하지 마. 그러지 마.”', 2.4, true);
      await this.wait(2.2);
      this.ui.setFade(1);
      this.audio.play('bang', 0.9, 1, true);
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
    this.audio.play('memory', 0.9, 0.95, true);
    await this.player.setHeld('open');

    if (stolenCount >= 4) {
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
      await this.ui.fadeTo(1, 1.8);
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
    await this.ui.fadeTo(1, 2.2);
    this.phase = 'ending';

    if (hasTruth) {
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
        '모든 기억을 되찾진 못했지만, 당신은 다시 밧줄을 자르지 않았다.\n\n다리 끝에서 불어온 새벽바람에 안개가 걷히고, 당신은 마침내 끝나지 않던 308호의 꿈에서 벗어난다.\n\n(더 많은 단서를 찾거나 4개 이상의 감각이 동조된 채 다리에 서면 숨겨진 결말을 볼 수 있습니다.)',
        statsText
      );
    }
  }

  private async travelTo(pos: THREE.Vector3, yaw: number, nextObj: string): Promise<void> {
    this.player.control = false;
    await this.ui.fadeTo(1, 0.7);
    this.player.place(pos, yaw, 0);
    this.ui.setObjective(nextObj);
    await this.wait(0.25);
    await this.ui.fadeTo(0, 0.7);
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
          this.audio.play('bang', 0.9);
          this.audio.setLoop('chase', 0.55);
          this.ui.say('……뒤에서, 무언가가 문을 열고 나온다.', 3.4);
          this.ui.setObjective('도망쳐! 다리 쪽으로 뛰어!');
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
          this.audio.play('scrape', 0.85);
          this.ui.say('뒤에 누가 있다. ……쳐다보고 있으면, 움직이지 않는다.', 4.6, true);
        }
        if (this.flags.morgueStalk && cx === 63 && cz <= 13 && this.entity.group.visible) {
          this.entity.hide();
          this.audio.play('whisper', 0.8);
        }
      }
    }

    if (ch === 2 && this.phase === 'dream') {
      // Stepping deep into the central hydrotherapy hall triggers electrocution nightmare -> Reality Patch + Eye hijack (Sightjack Q)!
      if (cx >= 11 && cx <= 14 && cz <= 19) {
        void this.triggerRealityPatchHazard(
          'ch2_hall_flooded',
          async () => {
            this.audio.play('light_buzz', 1.0, 1.1, true);
            this.audio.play('scream', 0.7, 0.85, true);
            this.lightning = 1.0;
            this.player.shake = 0.08;
            this.ui.say('물속에서 전류가— 어둠 속에서 손끝이 내 오른쪽 눈에 닿았다!!', 1.6);
            await this.wait(1.0);
            this.player.shake = 0;
          },
          'eye'
        );
      }
    }

    if (ch === 3 && this.phase === 'dream') {
      // Stepping into the Service Elevator triggers cable snap crash -> Reality Patch + Flashlight hijack!
      if (cx >= 11 && cx <= 14 && cz <= 20) {
        void this.triggerRealityPatchHazard(
          'ch3_elevator_wrecked',
          async () => {
            this.audio.play('metal', 1.0, 0.7, true);
            this.audio.play('rope_snap', 1.0, 0.85, true);
            this.player.shake = 0.09;
            this.ui.say('승강기 케이블이 끊어졌다— 손에서 손전등이 뜯겨 나갔다!!', 1.6);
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
            this.audio.play('slam', 1.0, 0.75, true);
            this.audio.play('thunder', 1.0, 0.9, true);
            this.lightning = 1.0;
            this.player.shake = 0.085;
            this.ui.say('정문이 무너져 내린다— 빗소리가 갑자기 뚝 끊겼다!!', 1.6);
            await this.wait(1.05);
            this.player.shake = 0;
          },
          'ear'
        );
      }
    }

    // Unpredictable psychological dread events during exploration (knocks, behind-ear whispers, sudden 1.8s blackouts!)
    if (this.phase === 'reality' && this.player.control) {
      this.ambientScareTimer -= dt;
      if (this.ambientScareTimer <= 0) {
        this.ambientScareTimer = 11 + Math.random() * 11;
        const sounds = ['whisper', 'creak', 'knock', 'w_back', 'w_dont', 'ghost_scream_far', 'blood_drip', 'slam'];
        const pick = sounds[Math.floor(Math.random() * sounds.length)];
        const sidePan = (Math.random() > 0.5 ? 1 : -1) * (0.65 + Math.random() * 0.35);
        this.audio.play(pick, 0.42, 0.85 + Math.random() * 0.22, false, sidePan);
      }

      // Periodic sudden short hallway blackout & whisper scare when exploring indoors!
      const kNow = this.world.kindAt(this.player.pos);
      if (kNow === '.' || kNow === 'm' || kNow === 's' || kNow === 'c') {
        this.dreadBlackoutTimer -= dt;
        if (this.dreadBlackoutTimer <= 0 && !this.world.blackout) {
          this.dreadBlackoutTimer = 28 + Math.random() * 20;
          void this.runMicroBlackoutDread();
        }
      }
    }
  }

  private async runMicroBlackoutDread(): Promise<void> {
    const token = this.runToken;
    this.audio.play('light_die', 0.65, 0.92);
    this.world.blackout = true;
    this.player.flashFlicker = 0.25;
    await this.wait(0.35);
    if (token !== this.runToken) return;
    this.player.flashFlicker = 0.85;
    await this.wait(0.2);
    if (token !== this.runToken) return;
    this.player.flashFlicker = 0.1;
    const sidePan = Math.random() > 0.5 ? 0.85 : -0.85;
    this.audio.play('whisper', 0.6, 0.88, false, sidePan);
    await this.wait(1.1);
    if (token !== this.runToken) return;
    this.player.flashFlicker = 1.0;
    this.world.blackout = false;
  }

  private async runTunnelBlackoutScare(): Promise<void> {
    const token = this.runToken;
    this.world.blackout = true;
    for (let i = 0; i < 5; i++) {
      this.player.flashFlicker = i % 2 === 0 ? 0.1 : 0.75;
      await this.wait(0.11);
      if (token !== this.runToken) return;
    }
    this.player.flashFlicker = 0;
    this.ui.say('손전등이……', 1.5);
    await this.wait(1.4);
    if (token !== this.runToken) return;
    this.entity.showAt(new THREE.Vector3(85, 0, Math.max(41.5, this.player.pos.z - 3.6)), 'stand', this.player.pos);
    this.player.flashFlicker = 1;
    this.bloodFlash = 0.55;
    this.audio.play('whisper', 0.95);
    await this.wait(0.75);
    if (token !== this.runToken) return;
    this.player.flashFlicker = 0;
    await this.wait(0.5);
    this.entity.hide();
    this.player.flashFlicker = 1;
    this.world.blackout = false;
    this.ui.say('……잡으려는 게 아니었다. 손을 뻗어 나를 막으려는 것처럼 보였다.', 4.4, true);
  }

  private handlePlayerStep(loud: boolean): void {
    const k = this.world.kindAt(this.player.pos);
    const snd =
      k === ','
        ? 'step_out'
        : k === 's' || k === 'w'
        ? 'step_wet'
        : k === 'b'
        ? 'step_wood'
        : 'step';
    const pitch = 0.88 + Math.random() * 0.24;
    this.audio.play(snd, loud ? 0.8 : 0.48, pitch);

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
        setTimeout(() => {
          if (this.phase === 'reality') {
            this.ui.say('……방금 내 발소리가, 복도 저편에서 한 박자 늦게 메아리쳐 돌아왔다. 저쪽 귀를 통해서.', 4.4, true);
          }
        }, 550);
      }
    }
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
  private animate = (): void => {
    requestAnimationFrame(this.animate);
    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed += dt;

    if (!this.paused) {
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
      this.syncFocus += ((wantsSync ? 1 : 0) - this.syncFocus) * Math.min(1, dt * 6.5);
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
          // MUTUAL RESONANCE BACKFIRE! Entity feels you peeking through its skull!
          this.syncOverload = 0;
          this.syncCooldown = 2.6;
          this.bloodFlash = 0.62;
          this.player.shake = 0.04;
          setTimeout(() => {
            this.player.shake = 0;
          }, 350);
          this.audio.play('riser', 0.85, 1.2, true);
          this.audio.play('whisper', 1.0, 0.88, true);
          this.ui.say('“……거기서 내 감각으로 훔쳐보고 있었구나.”', 3.4, true);
          if (this.entity.group.visible && this.entity.mode !== 'stand') {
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
      this.syncBlink = Math.max(0, this.syncBlink - dt * 5.2);
      this.ui.setSyncOverload(this.syncOverload, this.syncCooldown > 0.2);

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
            this.audio.play('panting', 0.45 + (1 - d / 4.2) * 0.4, 0.95, true);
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
      if (mirror.pos.distanceTo(this.player.pos) < 11.5) {
        const prevShellVis = this.entity.playerShell.visible;
        const prevHandVis = this.player.handGroup.visible;
        this.entity.playerShell.visible = true;
        this.player.handGroup.visible = false;
        mirror.mesh.visible = false;
        this.renderer.setRenderTarget(mirror.target);
        this.renderer.render(this.scene, mirror.camera);
        mirror.mesh.visible = true;
        this.player.handGroup.visible = prevHandVis;
        this.entity.playerShell.visible = prevShellVis;
      }
    }

    // 2) Right-Eye Entity Vision real-time camera render (you literally see YOURSELF through the Entity's eyes!)
    const renderEntityEye =
      this.state.hasLost('eye') &&
      this.entity.group.visible &&
      this.phase !== 'title' &&
      this.phase !== 'ending';
    if (renderEntityEye) {
      const prevShellVis = this.entity.playerShell.visible;
      const prevHandVis = this.player.handGroup.visible;
      this.entity.playerShell.visible = !this.player.hiddenLocker;
      this.player.handGroup.visible = false;
      this.entity.setEyeRenderGlow(true);
      this.renderer.setRenderTarget(this.post.entityRenderTarget);
      this.renderer.render(this.scene, this.entity.entityCamera);
      this.entity.setEyeRenderGlow(false);
      this.player.handGroup.visible = prevHandVis;
      this.entity.playerShell.visible = prevShellVis;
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
      this.ui.setInteractPrompt(null);
      return;
    }

    const label = typeof best.label === 'function' ? best.label() : best.label;
    const needsHold = !!best.heavy && this.state.hasLost('arm');

    if (needsHold) {
      if (this.player.isKeyDown('KeyE')) {
        this.holdProgress += dt / 1.45;
        if (this.holdProgress >= 1) {
          this.holdProgress = 0;
          this.triggerInteract(best);
        }
      } else {
        this.holdProgress = Math.max(0, this.holdProgress - dt * 2.5);
      }
      this.ui.setInteractPrompt(`${label} (한 손으로 길게 누르기)`, this.holdProgress);
    } else {
      this.holdProgress = 0;
      this.ui.setInteractPrompt(label, 0);
    }
  }

  private updateAtmosphereAndFear(dt: number): void {
    const k = this.world.kindAt(this.player.pos);
    const outdoor = k === ',' || k === 'b' || k === 'g';
    const ch = this.state.data.chapter;

    // Deep, oppressive horror darkness & thick fog so your flashlight cone is your ONLY lifeline!
    let fogHex = 0x030407;
    let fogDensity = 0.068;
    let ambHex = 0x101520;
    let ambInt = 0.28;

    if (this.phase === 'dream') {
      fogHex = outdoor ? 0x050814 : 0x020305;
      fogDensity = outdoor ? 0.048 : 0.072;
      ambHex = outdoor ? 0x1a243b : 0x0d1018;
      ambInt = outdoor ? 0.48 : 0.24;
    } else if (ch >= 4) {
      fogHex = 0x060a14;
      fogDensity = outdoor ? 0.048 : 0.066;
      ambHex = 0x1a2538;
      ambInt = outdoor ? 0.48 : 0.3;
    } else if (k === 'm' || k === 'c') {
      fogHex = 0x040b10;
      fogDensity = 0.07;
      ambHex = 0x10202a;
      ambInt = 0.3;
    } else if (outdoor) {
      fogHex = 0x12171d;
      fogDensity = 0.052;
      ambHex = 0x2c3642;
      ambInt = 0.52;
    } else {
      fogHex = 0x040609;
      fogDensity = 0.064;
      ambHex = 0x141820;
      ambInt = 0.32;
    }

    this.fog.color.lerp(new THREE.Color(fogHex), Math.min(1, dt * 3));
    this.fog.density += (fogDensity - this.fog.density) * Math.min(1, dt * 3);
    (this.scene.background as THREE.Color).copy(this.fog.color);
    this.ambientLight.color.lerp(new THREE.Color(ambHex), Math.min(1, dt * 3));
    this.ambientLight.intensity += (ambInt - this.ambientLight.intensity) * Math.min(1, dt * 3);
    this.moonDirLight.intensity = outdoor ? (ch >= 4 ? 0.65 : 0.45) : 0.05;

    // Storm lightning flashes in Chapter 4 & 5!
    if (this.world.rainEnabled && outdoor) {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) {
        this.lightningTimer = 9 + Math.random() * 14;
        this.lightning = 1.0;
        this.audio.play('thunder', 0.72, 0.85 + Math.random() * 0.25);
      }
    }
    this.lightning = Math.max(0, this.lightning - dt * 2.8);
    this.bloodFlash = Math.max(0, this.bloodFlash - dt * 1.1);

    // Proximity fear, flashlight electrical interference & Heartbeat!
    let targetFear = 0;
    this.flashBuzzCooldown = Math.max(0, this.flashBuzzCooldown - dt);
    if (this.entity.group.visible && this.entity.mode !== 'stand') {
      const dist = this.entity.distTo(this.player.pos);
      targetFear = THREE.MathUtils.clamp(1 - dist / 16.5, 0, 1);
      this.audio.setLoop('chase', this.entity.mode === 'chase' ? 0.62 : targetFear * 0.42);
      // Flashlight sputters & buzzes ominously whenever the Entity creeps within 9m!
      if (!this.world.blackout && dist < 9.5) {
        const proximity = 1 - dist / 9.5;
        const glitch =
          Math.sin(this.elapsed * 29) * Math.sin(this.elapsed * 11.3) > 0.72 - proximity * 0.35
            ? 0.18
            : 1.0;
        this.player.flashFlicker = glitch;
        if (glitch < 0.5 && this.flashBuzzCooldown <= 0) {
          this.flashBuzzCooldown = 1.6;
          this.audio.play('light_buzz', 0.38 * proximity, 0.9 + Math.random() * 0.2);
        }
      } else if (!this.world.blackout) {
        this.player.flashFlicker = 1.0;
      }
    } else {
      this.audio.setLoop('chase', 0);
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
