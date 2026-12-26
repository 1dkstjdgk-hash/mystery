import {
  BODY_PARTS,
  BODY_PART_ORDER,
  CLUE_CATALOG,
  GameStateManager,
  REALITY_PATCHES,
} from './state';
import { BodyPartId, ChapterId } from './types';

function isTouchOnlyDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  if (window.matchMedia('(any-pointer: fine)').matches) return false;
  const hasCoarse =
    window.matchMedia('(pointer: coarse)').matches ||
    window.matchMedia('(any-pointer: coarse)').matches;
  const hasTouch = (navigator.maxTouchPoints ?? 0) > 0 || 'ontouchstart' in window;
  const noHover = window.matchMedia('(hover: none)').matches;
  return hasCoarse && (hasTouch || noHover);
}

const BODY_CONTROL_NOTES: Partial<Record<BodyPartId, string>> = {
  leg: '이동 속도가 줄고 달리기 호흡 소모가 커집니다. 서서 걸으면 발소리가 크게 울리므로 C(웅크리기)로 소음을 줄이세요.',
  arm: '문·차단기·보관함 등 무거운 장치는 E 키를 길게 눌러야 작동합니다.',
  eye: 'Q를 길게 눌러 존재의 시야에 동조할 수 있습니다. 너무 오래 유지하면 위치가 들킵니다.',
  ear: 'Q를 길게 눌러 존재의 청각에 동조할 수 있습니다. 너무 오래 유지하면 위치가 들킵니다.',
  flashlight: 'Q를 길게 눌러 빼앗긴 손전등의 빛에 동조할 수 있습니다. 너무 오래 유지하면 위치가 들킵니다.',
};

export interface UIHandlers {
  onNewGame: () => void;
  onContinue: () => void;
  onResume: () => void;
  onReturnTitle: () => void;
  onSensitivityChange: (v: number) => void;
  onVolumeChange: (v: number) => void;
  onMotionIntensityChange: (v: number) => void;
}

const ZONE_NAMES: Record<ChapterId, string> = {
  1: '요양병원 308호 · 흔들다리',
  2: '동관 수치료실 · 격리병동',
  3: '지하 영안실 · 냉동 보관소',
  4: '안개 낀 정원 · 종탑',
  5: '어젯밤의 다리',
};

const ZONE_SHORT: Record<ChapterId, string> = {
  1: '병동 308호',
  2: '동관',
  3: '지하 영안실',
  4: '안개 정원',
  5: '어젯밤의 다리',
};

export class HorrorUI {
  private root: HTMLElement;
  private state: GameStateManager;
  private handlers: UIHandlers;

  private hudLayer!: HTMLElement;
  private crosshair!: HTMLElement;
  private chapterBadge!: HTMLElement;
  private objectiveText!: HTMLElement;
  private worldModePill!: HTMLElement;
  private bodyPartsRow!: HTMLElement;
  private bodyPenalties!: HTMLElement;
  private bottomActionBar!: HTMLElement;
  private syncFocusLabel!: HTMLElement;
  private staminaFill!: HTMLElement;
  private noiseFill!: HTMLElement;
  private interactBox!: HTMLElement;
  private interactPrompt!: HTMLElement;
  private holdBarWrap!: HTMLElement;
  private holdBarFill!: HTMLElement;
  private subtitleBox!: HTMLElement;
  private autosaveToast!: HTMLElement;
  private fadeCurtain!: HTMLElement;
  private lockerOverlay!: HTMLElement;
  private patchBanner!: HTMLElement;
  private clickCaptureBar!: HTMLElement;

  private titleScreen!: HTMLElement;
  private pauseScreen!: HTMLElement;
  private noteScreen!: HTMLElement;
  private keypadScreen!: HTMLElement;
  private notebookScreen!: HTMLElement;
  private choiceScreen!: HTMLElement;
  private endingScreen!: HTMLElement;
  private mobileNoticeScreen!: HTMLElement;

  private subTimer = 0;
  private bannerTimer = 0;
  private saveToastTimer = 0;
  private noteResolve: (() => void) | null = null;
  private keypadResolve: ((code: string) => void) | null = null;
  private keypadValue = '';
  private notebookTab: 'clues' | 'patches' | 'body' = 'clues';
  private baseModalOpen = false;
  private mobileBlocked = false;
  public modalOpen = false;
  public hasUsedSyncOnce = false;

  constructor(container: HTMLElement, state: GameStateManager, handlers: UIHandlers) {
    this.root = container;
    this.state = state;
    this.handlers = handlers;
    this.buildDOM();
    this.initMobileGuard();
  }

  private buildDOM(): void {
    const html = `
      <div id="locker-overlay"></div>
      <div id="fade-curtain"></div>
      <div id="click-capture-bar">화면을 클릭하면 1인칭 시점으로 전환됩니다 (우클릭 드래그로도 시점 회전 가능)</div>

      <div id="hud-layer">
        <div id="crosshair"></div>
        <div id="top-left-hud">
          <div id="chapter-badge">CHAPTER 1 · 끊어진 다리</div>
          <div id="objective-text"></div>
          <div id="world-mode-pill">현실</div>
        </div>
        <div id="body-status-hud">
          <div class="body-parts-row" id="body-parts-row"></div>
          <div id="body-penalties"></div>
          <div id="sync-focus-label">빼앗긴 감각에 동조 중…</div>
          <div id="controls-hint">Tab 수사 수첩 · Esc 메뉴</div>
        </div>
        <div id="meters-hud">
          <div class="meter-row"><span>호흡</span><div class="meter-track"><div class="meter-fill" id="stamina-fill"></div></div></div>
          <div class="meter-row"><span>소음</span><div class="meter-track"><div class="meter-fill" id="noise-fill"></div></div></div>
        </div>
        <div id="interact-box">
          <div id="interact-prompt"></div>
          <div id="hold-bar-wrap"><div id="hold-bar-fill"></div></div>
        </div>
        <div id="subtitle-box"></div>
        <div id="bottom-action-bar"></div>
        <div id="autosave-toast"><span class="save-dot"></span><span>자동 저장됨</span></div>
      </div>

      <div id="patch-banner">
        <div class="tag" id="patch-tag"></div>
        <div class="title" id="patch-title"></div>
        <div class="desc" id="patch-desc"></div>
      </div>

      <div id="title-screen" class="overlay-screen"></div>
      <div id="pause-screen" class="overlay-screen hidden"></div>
      <div id="note-screen" class="overlay-screen hidden"></div>
      <div id="keypad-screen" class="overlay-screen hidden"></div>
      <div id="notebook-screen" class="overlay-screen hidden"></div>
      <div id="choice-screen" class="overlay-screen hidden"></div>
      <div id="ending-screen" class="overlay-screen hidden"></div>
      <div id="mobile-notice-screen" class="overlay-screen hidden"></div>
    `;
    const wrap = document.createElement('div');
    wrap.innerHTML = html;
    while (wrap.firstChild) this.root.appendChild(wrap.firstChild);

    this.hudLayer = document.getElementById('hud-layer')!;
    this.crosshair = document.getElementById('crosshair')!;
    this.chapterBadge = document.getElementById('chapter-badge')!;
    this.objectiveText = document.getElementById('objective-text')!;
    this.worldModePill = document.getElementById('world-mode-pill')!;
    this.bodyPartsRow = document.getElementById('body-parts-row')!;
    this.bodyPenalties = document.getElementById('body-penalties')!;
    this.bottomActionBar = document.getElementById('bottom-action-bar')!;
    this.syncFocusLabel = document.getElementById('sync-focus-label')!;
    this.staminaFill = document.getElementById('stamina-fill')!;
    this.noiseFill = document.getElementById('noise-fill')!;
    this.interactBox = document.getElementById('interact-box')!;
    this.interactPrompt = document.getElementById('interact-prompt')!;
    this.holdBarWrap = document.getElementById('hold-bar-wrap')!;
    this.holdBarFill = document.getElementById('hold-bar-fill')!;
    this.subtitleBox = document.getElementById('subtitle-box')!;
    this.autosaveToast = document.getElementById('autosave-toast')!;
    this.fadeCurtain = document.getElementById('fade-curtain')!;
    this.lockerOverlay = document.getElementById('locker-overlay')!;
    this.patchBanner = document.getElementById('patch-banner')!;
    this.clickCaptureBar = document.getElementById('click-capture-bar')!;

    this.titleScreen = document.getElementById('title-screen')!;
    this.pauseScreen = document.getElementById('pause-screen')!;
    this.noteScreen = document.getElementById('note-screen')!;
    this.keypadScreen = document.getElementById('keypad-screen')!;
    this.notebookScreen = document.getElementById('notebook-screen')!;
    this.choiceScreen = document.getElementById('choice-screen')!;
    this.endingScreen = document.getElementById('ending-screen')!;
    this.mobileNoticeScreen = document.getElementById('mobile-notice-screen')!;

    this.renderMobileNotice();
    this.refreshBodyHUD();
  }

  private setModalState(open: boolean): void {
    this.baseModalOpen = open;
    const effective = this.baseModalOpen || this.mobileBlocked;
    this.modalOpen = effective;
    document.body.dataset.modalOpen = effective ? 'true' : 'false';
    window.dispatchEvent(new CustomEvent('lnb:modalchange', { detail: { open: effective } }));
  }

  private renderMobileNotice(): void {
    this.mobileNoticeScreen.innerHTML = `
      <div class="mobile-notice-card" role="dialog" aria-modal="true" aria-labelledby="mobile-notice-title">
        <div class="mobile-notice-kicker">PC ONLY · KEYBOARD &amp; MOUSE</div>
        <h1 class="mobile-notice-title" id="mobile-notice-title">어젯밤의 다리</h1>
        <p class="mobile-notice-lead">이 게임은 PC(키보드와 마우스) 환경에서 플레이해 주세요.</p>
        <p class="mobile-notice-desc">
          1인칭 시점 회전과 이동, 웅크리기, 감각 동조를 동시에 조작해야 하므로 휴대폰 및 터치 전용 기기에서는 플레이를 지원하지 않습니다.
        </p>
        <div class="mobile-notice-reqs">
          <span>권장 조작</span>
          <div>WASD 이동 · 마우스 시점 · Shift 달리기 · C 웅크리기 · F 손전등 · E 상호작용 · Q 길게 누르기</div>
        </div>
        <p class="mobile-notice-foot">PC 브라우저에서 같은 주소로 열거나, 키보드와 마우스를 연결하면 바로 시작할 수 있습니다.</p>
      </div>
    `;
  }

  private initMobileGuard(): void {
    const sync = () => {
      const blocked = isTouchOnlyDevice();
      this.mobileBlocked = blocked;
      this.mobileNoticeScreen.classList.toggle('hidden', !blocked);
      this.setModalState(this.baseModalOpen);
    };
    sync();
    if (typeof window.matchMedia === 'function') {
      const mqFine = window.matchMedia('(any-pointer: fine)');
      const mqCoarse = window.matchMedia('(pointer: coarse)');
      mqFine.addEventListener?.('change', sync);
      mqCoarse.addEventListener?.('change', sync);
    }
    window.addEventListener('resize', sync);
  }

  public setHudVisible(v: boolean): void {
    this.hudLayer.style.display = v ? 'block' : 'none';
  }

  public setClickCaptureHint(v: boolean): void {
    this.clickCaptureBar.classList.toggle('visible', v);
  }

  public setLockerView(active: boolean): void {
    this.lockerOverlay.classList.toggle('active', active);
  }

  public setFade(alpha: number): void {
    this.fadeCurtain.style.opacity = String(Math.max(0, Math.min(1, alpha)));
  }

  public async fadeTo(alpha: number, durationSec: number): Promise<void> {
    this.fadeCurtain.style.transition = `opacity ${durationSec}s ease`;
    this.fadeCurtain.style.opacity = String(Math.max(0, Math.min(1, alpha)));
    await new Promise((r) => setTimeout(r, durationSec * 1000));
  }

  public setChapterHeader(ch: ChapterId, _mode: 'dream' | 'reality'): void {
    // Seamless location header — NO immersion-breaking "CHAPTER X" labels!
    this.chapterBadge.textContent = ZONE_NAMES[ch];
  }

  public flashAutoSave(): void {
    this.autosaveToast.classList.add('show');
    this.saveToastTimer = 2.4;
  }

  public setObjective(text: string): void {
    this.objectiveText.textContent = text ? `▪ ${text}` : '';
  }

  public say(text: string, duration = 3.8, whisper = false): void {
    this.subtitleBox.textContent = text;
    this.subtitleBox.classList.toggle('whisper', whisper);
    this.subtitleBox.style.opacity = text ? '1' : '0';
    this.subTimer = text ? duration : 0;
  }

  public showBanner(tag: string, title: string, desc: string, duration = 5.4): void {
    document.getElementById('patch-tag')!.textContent = tag;
    document.getElementById('patch-title')!.textContent = title;
    document.getElementById('patch-desc')!.textContent = desc;
    this.patchBanner.classList.add('show');
    this.bannerTimer = duration;
  }

  public refreshBodyHUD(syncActive = false): void {
    const earLost = this.state.hasLost('ear');
    const eyeLost = this.state.hasLost('eye');
    const flashLost = this.state.hasLost('flashlight');
    const legLost = this.state.hasLost('leg');
    const armLost = this.state.hasLost('arm');

    // Frameless anatomical human silhouette ONLY (zero redundant text labels, zero heavy box!)
    const svg = `
      <div class="body-silhouette-wrap">
        <svg class="body-silhouette-svg" viewBox="0 0 100 164" xmlns="http://www.w3.org/2000/svg">
          <!-- Torso & Head Base -->
          <path class="anat-base" d="M38 42 C38 38 62 38 62 42 L64 88 C64 92 36 92 36 88 Z" />
          <ellipse class="anat-base" cx="50" cy="22" rx="12.5" ry="15" />

          <!-- Ears (귀) on sides of head -->
          <path class="anat-part ${earLost ? 'stolen' : ''}" d="M37 18 C32.5 18 32.5 27 37 27" />
          <path class="anat-part ${earLost ? 'stolen' : ''}" d="M63 18 C67.5 18 67.5 27 63 27" />

          <!-- Eyes (오른쪽 눈 = viewer's left on facing figure) -->
          <circle class="anat-eye-dot ${eyeLost ? 'stolen' : ''}" cx="45" cy="21" r="${eyeLost ? '3.1' : '1.9'}" />
          <circle class="anat-eye-dot" cx="55" cy="21" r="1.7" />
          ${eyeLost ? '<line x1="41" y1="17" x2="49" y2="25" stroke="#ff5a5a" stroke-width="1.3" />' : ''}

          <!-- Right Arm holding Flashlight (손전등) -->
          <path class="anat-base" d="M36 45 L25 68 L22 86 L29 87 L33 70 L39 54 Z" />
          <rect class="anat-part ${flashLost ? 'stolen' : ''}" x="14" y="83" width="13" height="6" rx="2" transform="rotate(-18 20 86)" />
          <polygon class="anat-beam ${flashLost ? 'stolen' : ''}" points="14,88 0,76 0,104" />

          <!-- Left Arm (왼팔) -->
          <path class="anat-part ${armLost ? 'stolen' : ''}" d="M64 45 L75 70 L78 92 L71 93 L67 72 L61 54 Z" />

          <!-- Left Leg (intact support) -->
          <path class="anat-base" d="M51 90 L61 90 L64 152 L55 152 L52 114 Z" />

          <!-- Right Leg (다리) -->
          <path class="anat-part ${legLost ? 'stolen' : ''}" d="M39 90 L49 90 L48 114 L45 152 L36 152 Z" />
        </svg>
      </div>
    `;
    this.bodyPartsRow.innerHTML = svg;

    // Show concise active limb-loss control cues only when leg or arm is missing
    const penalties: string[] = [];
    if (legLost) {
      penalties.push('<div class="penalty-pill">다리 결손 · 걸음 소음↑ (C 웅크리기)</div>');
    }
    if (armLost) {
      penalties.push('<div class="penalty-pill">왼팔 결손 · 무거운 조작 E 길게 누르기</div>');
    }
    this.bodyPenalties.innerHTML = penalties.join('');

    // Minimalist bottom HUD: ONLY show sleek [Q] 감각 동조 when a hijackable sense is actually stolen!
    const hasSyncSense = earLost || eyeLost || flashLost;
    if (hasSyncSense) {
      const hintClass = !this.hasUsedSyncOnce ? 'pulse-hint' : '';
      this.bottomActionBar.innerHTML = `
        <div class="action-key-pill hijack-sync ${syncActive ? 'active' : ''} ${hintClass}" id="pill-q-sync">
          <kbd>Q</kbd>길게 눌러 감각 동조
          <div id="sync-overload-bar"></div>
        </div>
      `;
    } else {
      this.bottomActionBar.innerHTML = '';
    }
    this.setSyncActive(syncActive);
  }

  public setSyncOverload(level: number, stunned: boolean, liveLabel?: string): void {
    const bar = document.getElementById('sync-overload-bar');
    if (bar) {
      bar.style.width = `${Math.round(Math.max(0, Math.min(1, level)) * 100)}%`;
    }
    if (stunned) {
      this.syncFocusLabel.textContent = '시선이 맞닿았다 — 연결이 끊어졌다';
      this.syncFocusLabel.classList.add('active');
    } else if (level > 0.62 && this.syncFocusLabel.classList.contains('active')) {
      this.syncFocusLabel.textContent = '⚠ 저쪽이 내 시선을 느끼고 있다…';
    } else if (liveLabel && this.syncFocusLabel.classList.contains('active')) {
      this.syncFocusLabel.textContent = liveLabel;
    }
  }

  public setSyncActive(active: boolean): void {
    const pill = document.getElementById('pill-q-sync');
    if (pill) {
      pill.classList.toggle('active', active);
      if (active) {
        this.hasUsedSyncOnce = true;
        pill.classList.remove('pulse-hint');
      }
    }
    const parts: string[] = [];
    if (this.state.hasLost('eye')) parts.push('존재의 시야');
    if (this.state.hasLost('ear')) parts.push('존재의 청각');
    if (this.state.hasLost('flashlight')) parts.push('빼앗긴 빛');
    this.syncFocusLabel.textContent = parts.length > 0 ? `동조 중 · ${parts.join(' / ')}` : '';
    this.syncFocusLabel.classList.toggle('active', active && parts.length > 0);
  }

  public setInteractPrompt(label: string | null, holdProgress = 0): void {
    if (!label) {
      this.interactBox.classList.remove('visible');
      this.crosshair.classList.remove('focused');
      this.holdBarWrap.style.display = 'none';
      return;
    }
    this.crosshair.classList.add('focused');
    this.interactBox.classList.add('visible');
    const isHold = holdProgress > 0 || label.includes('길게 누르기');
    this.interactPrompt.innerHTML = isHold
      ? `<kbd class="hold-key">E 길게</kbd>${label}`
      : `<kbd>E</kbd>${label}`;
    if (isHold) {
      this.holdBarWrap.style.display = 'block';
      this.holdBarFill.style.width = `${Math.min(100, holdProgress * 100)}%`;
    } else {
      this.holdBarWrap.style.display = 'none';
    }
  }

  public updateMeters(stamina: number, noise: number): void {
    this.staminaFill.style.width = `${Math.round(stamina * 100)}%`;
    this.noiseFill.style.width = `${Math.round(noise * 100)}%`;
    // Auto-hide meters when calm/full so the viewport stays 95% pure horror immersion!
    const stamRow = this.staminaFill.closest('.meter-row');
    const noiseRow = this.noiseFill.closest('.meter-row');
    if (stamRow) stamRow.classList.toggle('visible', stamina < 0.96);
    if (noiseRow) noiseRow.classList.toggle('visible', noise > 0.2);
  }

  public update(dt: number): void {
    if (this.subTimer > 0) {
      this.subTimer -= dt;
      if (this.subTimer <= 0) {
        this.subtitleBox.style.opacity = '0';
      }
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.patchBanner.classList.remove('show');
      }
    }
    if (this.saveToastTimer > 0) {
      this.saveToastTimer -= dt;
      if (this.saveToastTimer <= 0) {
        this.autosaveToast.classList.remove('show');
      }
    }
  }

  public hideAllModals(): void {
    this.titleScreen.classList.add('hidden');
    this.pauseScreen.classList.add('hidden');
    this.noteScreen.classList.add('hidden');
    this.keypadScreen.classList.add('hidden');
    this.notebookScreen.classList.add('hidden');
    this.choiceScreen.classList.add('hidden');
    this.endingScreen.classList.add('hidden');
    this.setModalState(false);
  }

  public showTitle(hasSave: boolean): void {
    this.hideAllModals();
    this.setHudVisible(false);
    this.setClickCaptureHint(false);
    this.titleScreen.classList.remove('hidden');
    this.setModalState(true);

    const savedLoc = ZONE_SHORT[this.state.data.chapter] ?? '병동 308호';

    this.titleScreen.innerHTML = `
      <div class="title-content">
        <div class="title-kicker">PSYCHOLOGICAL MYSTERY HORROR</div>
        <h1 class="title-main">어젯밤의 다리</h1>
        <p class="title-sub">
          꿈에서 당한 죽음은 현실에 덧씌워지고,<br/>
          빼앗긴 나의 감각은 어둠 속 존재의 것이 된다.
        </p>
        <div class="menu-buttons">
          ${hasSave ? `<button class="horror-btn" id="btn-continue">이어하기 · ${savedLoc}</button>` : ''}
          <button class="horror-btn" id="btn-new">${hasSave ? '처음부터 다시 시작' : '눈을 뜬다'}</button>
        </div>
        <div class="title-controls">
          WASD 이동 · Shift 달리기 · C 웅크리기(눌러서 전환) · F 손전등 · E 상호작용 · Q 길게 누르기 감각 동조 · Tab 수첩 · Esc 일시 정지<br/>
          ※ 진행 상황은 구역과 사건에 따라 자동으로 기록됩니다. 이어폰 착용을 권장합니다.
        </div>
      </div>
    `;

    this.titleScreen.querySelector('#btn-continue')?.addEventListener('click', () => {
      this.handlers.onContinue();
    });
    this.titleScreen.querySelector('#btn-new')?.addEventListener('click', () => {
      this.handlers.onNewGame();
    });
  }

  public showPause(sens: number, vol: number, motion = 1.0): void {
    this.hideAllModals();
    this.pauseScreen.classList.remove('hidden');
    this.setModalState(true);

    const legLost = this.state.hasLost('leg');
    const armLost = this.state.hasLost('arm');
    const limbAlerts: string[] = [];
    if (legLost) {
      limbAlerts.push(
        `<div class="pause-limb-alert"><strong>다리 결손:</strong> 이동이 느려지고 달리기 호흡 소모가 커집니다. 서서 걸으면 발소리가 크게 울리므로 <kbd>C</kbd> 웅크리기로 소음을 줄이세요.</div>`
      );
    }
    if (armLost) {
      limbAlerts.push(
        `<div class="pause-limb-alert"><strong>왼팔 결손:</strong> 문·차단기·보관함 등 무거운 장치는 <kbd>E</kbd>를 길게 눌러 조작합니다.</div>`
      );
    }
    const limbSectionHtml =
      limbAlerts.length > 0
        ? `<div class="pause-limb-notes">${limbAlerts.join('')}</div>`
        : `<div class="pause-limb-hint">※ 다리나 팔을 빼앗기면 이동 소음·호흡과 무거운 장치의 E 길게 누르기 조작이 달라집니다.</div>`;

    this.pauseScreen.innerHTML = `
      <div class="pause-card">
        <h2>일시 정지</h2>
        <div class="menu-buttons">
          <button class="horror-btn" id="p-resume">계속하기</button>
          <button class="horror-btn small" id="p-continue">마지막 자동 저장에서 다시</button>
          <button class="horror-btn small" id="p-title">타이틀 화면으로</button>
        </div>
        <div class="pause-controls">
          <div class="pause-section-title">조작 안내</div>
          <div class="pause-controls-grid">
            <div class="ctrl-item"><kbd>WASD</kbd><span>이동</span></div>
            <div class="ctrl-item ${legLost ? 'affected' : ''}"><kbd>Shift</kbd><span>달리기</span></div>
            <div class="ctrl-item ${legLost ? 'affected' : ''}"><kbd>C</kbd><span>웅크리기 (눌러서 전환)</span></div>
            <div class="ctrl-item"><kbd>F</kbd><span>손전등</span></div>
            <div class="ctrl-item ${armLost ? 'affected' : ''}"><kbd>E</kbd><span>상호작용 · 사물함</span></div>
            <div class="ctrl-item"><kbd>Q 길게 누르기</kbd><span>감각 동조</span></div>
            <div class="ctrl-item"><kbd>Tab</kbd><span>수사 수첩</span></div>
            <div class="ctrl-item"><kbd>Esc</kbd><span>일시 정지 / 닫기</span></div>
          </div>
          ${limbSectionHtml}
        </div>
        <div class="setting-row">
          <label>마우스 감도</label>
          <input type="range" id="p-sens" min="0.0007" max="0.0055" step="0.0001" value="${sens}" />
        </div>
        <div class="setting-row">
          <label>음량</label>
          <input type="range" id="p-vol" min="0" max="1" step="0.02" value="${vol}" />
        </div>
        <div class="setting-row">
          <label>카메라 흔들림 강도 <span id="p-motion-val">${Math.round(motion * 100)}%</span></label>
          <input type="range" id="p-motion" min="0" max="1.5" step="0.05" value="${motion}" />
        </div>
      </div>
    `;

    this.pauseScreen.querySelector('#p-resume')!.addEventListener('click', () => this.handlers.onResume());
    this.pauseScreen.querySelector('#p-continue')!.addEventListener('click', () => this.handlers.onContinue());
    this.pauseScreen.querySelector('#p-title')!.addEventListener('click', () => this.handlers.onReturnTitle());
    (this.pauseScreen.querySelector('#p-sens') as HTMLInputElement).addEventListener('input', (e) =>
      this.handlers.onSensitivityChange(Number((e.target as HTMLInputElement).value))
    );
    (this.pauseScreen.querySelector('#p-vol') as HTMLInputElement).addEventListener('input', (e) =>
      this.handlers.onVolumeChange(Number((e.target as HTMLInputElement).value))
    );
    (this.pauseScreen.querySelector('#p-motion') as HTMLInputElement).addEventListener('input', (e) => {
      const val = Number((e.target as HTMLInputElement).value);
      const lbl = this.pauseScreen.querySelector('#p-motion-val');
      if (lbl) lbl.textContent = `${Math.round(val * 100)}%`;
      this.handlers.onMotionIntensityChange(val);
    });
  }

  public showNote(title: string, body: string, dark = false): Promise<void> {
    this.hideAllModals();
    this.noteScreen.classList.remove('hidden');
    this.setModalState(true);
    this.noteScreen.innerHTML = `
      <div class="note-card ${dark ? 'dark' : ''}">
        <div class="note-title">${title}</div>
        <div class="note-body">${body}</div>
        <button class="note-close-btn" id="note-close">닫기 (E / Esc)</button>
      </div>
    `;
    return new Promise<void>((resolve) => {
      this.noteResolve = resolve;
      this.noteScreen.querySelector('#note-close')!.addEventListener('click', () => this.closeNote());
    });
  }

  public closeNote(): void {
    if (!this.noteResolve) return;
    const r = this.noteResolve;
    this.noteResolve = null;
    this.noteScreen.classList.add('hidden');
    this.setModalState(false);
    r();
  }

  public showKeypad(title = '전자 자물쇠'): Promise<string> {
    this.hideAllModals();
    this.keypadScreen.classList.remove('hidden');
    this.setModalState(true);
    this.keypadValue = '';

    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '지움', '0', '닫기'];
    this.keypadScreen.innerHTML = `
      <div class="keypad-card">
        <div style="font-size:13px;color:#99a8a2;margin-bottom:10px;text-align:center;">${title}</div>
        <div class="keypad-display" id="kp-disp">_ _ _ _</div>
        <div class="keypad-grid">
          ${keys.map((k) => `<button class="keypad-key" data-k="${k}">${k}</button>`).join('')}
        </div>
      </div>
    `;

    this.keypadScreen.querySelectorAll('.keypad-key').forEach((btn) => {
      btn.addEventListener('click', () => this.pressKeypad((btn as HTMLElement).dataset.k!));
    });

    return new Promise<string>((resolve) => {
      this.keypadResolve = resolve;
    });
  }

  public pressKeypad(k: string): void {
    if (!this.keypadResolve) return;
    if (k === '닫기') {
      const r = this.keypadResolve;
      this.keypadResolve = null;
      this.keypadScreen.classList.add('hidden');
      this.setModalState(false);
      r('');
      return;
    }
    if (k === '지움') {
      this.keypadValue = this.keypadValue.slice(0, -1);
    } else if (/^\d$/.test(k)) {
      this.keypadValue = (this.keypadValue + k).slice(0, 4);
    }
    const disp = document.getElementById('kp-disp');
    if (disp) {
      let s = '';
      for (let i = 0; i < 4; i++) s += (this.keypadValue[i] ?? '_') + ' ';
      disp.textContent = s.trim();
    }
    if (this.keypadValue.length === 4) {
      const val = this.keypadValue;
      const r = this.keypadResolve;
      this.keypadResolve = null;
      setTimeout(() => {
        this.keypadScreen.classList.add('hidden');
        this.setModalState(false);
        r(val);
      }, 140);
    }
  }

  public toggleNotebook(forceClose = false): boolean {
    if (forceClose || !this.notebookScreen.classList.contains('hidden')) {
      this.notebookScreen.classList.add('hidden');
      this.setModalState(false);
      return false;
    }
    this.hideAllModals();
    this.notebookScreen.classList.remove('hidden');
    this.setModalState(true);
    this.renderNotebook();
    return true;
  }

  private renderNotebook(): void {
    let bodyHtml = '';
    if (this.notebookTab === 'clues') {
      const found = this.state.data.clues;
      if (found.length === 0) {
        bodyHtml = `<div class="nb-item"><p>아직 기록된 단서가 없다. 병동 곳곳의 일지, 메모, 유품을 조사하자.</p></div>`;
      } else {
        bodyHtml = found
          .map((id) => {
            const c = CLUE_CATALOG[id];
            if (!c) return '';
            return `<div class="nb-item"><h4>[${ZONE_SHORT[c.chapter]}] ${c.title}</h4><p>${c.body}</p></div>`;
          })
          .join('');
      }
    } else if (this.notebookTab === 'patches') {
      const patches = this.state.data.realityPatches;
      if (patches.length === 0) {
        bodyHtml = `<div class="nb-item"><p>아직 현실에 덧씌워진 악몽의 흔적이 없다.</p></div>`;
      } else {
        bodyHtml = patches
          .map((id) => {
            const p = REALITY_PATCHES[id];
            return `<div class="nb-item danger"><h4>[현실 패치] ${p.titleKo}</h4><p>꿈: ${p.dreamEventKo}\n현실: ${p.realityEffectKo}</p></div>`;
          })
          .join('');
      }
    } else {
      bodyHtml = BODY_PART_ORDER.map((id) => {
        const meta = BODY_PARTS[id];
        const lost = this.state.hasLost(id);
        const ctrlNote = BODY_CONTROL_NOTES[id];
        return `
          <div class="nb-item ${lost ? 'danger' : ''}">
            <h4>${meta.nameKo} — ${lost ? '빼앗김 (존재가 흡수함)' : '온전함'}</h4>
            <p>${
              lost
                ? `• 나의 결손: ${meta.playerPenaltyKo}\n• 존재의 진화: ${meta.entityGainKo}${ctrlNote ? `\n• 조작 변화: ${ctrlNote}` : ''}`
                : '아직 빼앗기지 않았다.'
            }</p>
          </div>
        `;
      }).join('');
    }

    this.notebookScreen.innerHTML = `
      <div class="notebook-card">
        <div class="notebook-header">
          <div class="notebook-tabs">
            <button class="nb-tab ${this.notebookTab === 'clues' ? 'active' : ''}" data-t="clues">수사 단서 (${this.state.data.clues.length})</button>
            <button class="nb-tab ${this.notebookTab === 'patches' ? 'active' : ''}" data-t="patches">현실 패치 (${this.state.data.realityPatches.length})</button>
            <button class="nb-tab ${this.notebookTab === 'body' ? 'active' : ''}" data-t="body">신체 · 존재 진화 (${this.state.data.stolenParts.length}/5)</button>
          </div>
          <button class="nb-tab nb-close" id="nb-close">닫기 (Tab)</button>
        </div>
        <div class="notebook-body">${bodyHtml}</div>
      </div>
    `;

    this.notebookScreen.querySelectorAll('.nb-tab[data-t]').forEach((b) => {
      b.addEventListener('click', () => {
        this.notebookTab = (b as HTMLElement).dataset.t as 'clues' | 'patches' | 'body';
        this.renderNotebook();
      });
    });
    this.notebookScreen.querySelector('#nb-close')!.addEventListener('click', () => {
      this.toggleNotebook(true);
      this.handlers.onResume();
    });
  }

  public showClimaxChoice(hasTruth: boolean): Promise<'truth' | 'cut'> {
    this.hideAllModals();
    this.choiceScreen.classList.remove('hidden');
    this.setModalState(true);

    this.choiceScreen.innerHTML = `
      <div class="choice-card">
        <h2>어젯밤의 다리 위 — 누가 진짜 나인가</h2>
        <p>
          안개 너머, 내 손전등과 내 걸음걸이를 가진 ‘그것’이 다리 한가운데 차분히 서 있다.<br/>
          내 손에는 차가운 칼이 들려 있고, 팽팽한 다리 밧줄이 바로 눈앞에 있다.<br/>
          ${
            hasTruth
              ? '거울 속 비어가던 내 얼굴, 혼수 병상 기록, 내 필체의 유서… 이제 모든 진실을 안다. 저쪽이 깨어나려는 진짜 나고, 나는 어젯밤 다리에 남은 껍질이다.'
              : '이상할 정도로 익숙한 눈빛이다. 저 사람을 떨어뜨려야 내가 살 수 있는 걸까, 아니면 내가 놓아줘야 끝나는 걸까.'
          }
        </p>
        <div class="choice-actions">
          <button class="choice-btn truth" id="ch-truth">
            칼을 내려놓고 ‘진짜 나’에게 돌아간다 ${hasTruth ? '(진 엔딩 · 하나의 새벽)' : '(수용의 선택)'}
          </button>
          <button class="choice-btn" id="ch-cut">
            껍질을 지키기 위해 다리 밧줄을 자른다
          </button>
        </div>
      </div>
    `;

    return new Promise<'truth' | 'cut'>((resolve) => {
      this.choiceScreen.querySelector('#ch-truth')!.addEventListener('click', () => {
        this.choiceScreen.classList.add('hidden');
        this.setModalState(false);
        resolve('truth');
      });
      this.choiceScreen.querySelector('#ch-cut')!.addEventListener('click', () => {
        this.choiceScreen.classList.add('hidden');
        this.setModalState(false);
        resolve('cut');
      });
    });
  }

  public showEnding(tag: string, title: string, body: string, stats: string): void {
    this.hideAllModals();
    this.setHudVisible(false);
    this.endingScreen.classList.remove('hidden');
    this.setModalState(true);
    this.endingScreen.innerHTML = `
      <div class="ending-card">
        <div class="ending-tag">${tag}</div>
        <h1 class="ending-title">${title}</h1>
        <div class="ending-body">${body}</div>
        <div class="ending-stats">${stats}</div>
        <div class="menu-buttons">
          <button class="horror-btn" id="end-replay">어젯밤의 다리로 다시 돌아가기</button>
          <button class="horror-btn small" id="end-title">타이틀 화면으로</button>
        </div>
      </div>
    `;
    this.endingScreen.querySelector('#end-replay')!.addEventListener('click', () => this.handlers.onContinue());
    this.endingScreen.querySelector('#end-title')!.addEventListener('click', () => this.handlers.onReturnTitle());
  }
}
