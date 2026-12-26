import * as THREE from 'three';
import type { Emitter, HorrorAudio, Room } from './audio';
import type { EntityMode } from './entity';
import type { CellKind } from './worldBuilder';

export type Zone = 'ward' | 'morgue' | 'drain' | 'yard' | 'bridge' | 'shed';

/** What the player can hear at this moment, read from the game once per frame. */
export interface SoundScene {
  chapter: number;
  dream: boolean;
  kind: CellKind | '#';
  pos: THREE.Vector3;
  raining: boolean;
  hidden: boolean;
  /** Playing, not in a cutscene */
  active: boolean;
  /** null while it is not in the world, or only standing far off as an apparition */
  entity: { mode: EntityMode; dist: number } | null;
  stamina: number;
  sprinting: boolean;
}

const BEDS = ['bed_ward', 'bed_morgue', 'bed_drain', 'wind', 'rain', 'rain_roof', 'drone'] as const;
type Bed = (typeof BEDS)[number];

const ZONE_BEDS: Record<Zone, Partial<Record<Bed, number>>> = {
  ward: { bed_ward: 0.62, wind: 0.1 },
  morgue: { bed_morgue: 0.7 },
  drain: { bed_drain: 0.3 },
  yard: { wind: 0.62 },
  bridge: { wind: 0.95 },
  shed: { bed_ward: 0.25, wind: 0.22 },
};

const ZONE_ROOM: Record<Zone, Room> = {
  ward: 'hall',
  morgue: 'tiled',
  drain: 'tunnel',
  yard: 'open',
  bridge: 'open',
  shed: 'hall',
};

/** Sounds of the place itself: [name, how often, volume]. */
export const ZONE_DETAILS: Record<Zone, Array<[string, number, number]>> = {
  ward: [
    ['amb_creak', 3, 0.7], ['amb_pipe', 3, 0.7], ['amb_drip', 2, 0.6], ['amb_trolley', 1, 0.6],
    ['door_shut', 1, 0.45], ['amb_moan', 1, 0.7], ['whisper', 1, 0.5], ['w_dont', 0.6, 0.5], ['w_back', 0.6, 0.5],
  ],
  morgue: [
    ['amb_drip', 4, 0.8], ['amb_pipe', 3, 0.8], ['amb_chain', 1.5, 0.5], ['amb_moan', 1, 0.7], ['amb_trolley', 1, 0.6],
  ],
  drain: [['amb_drip', 6, 0.9], ['amb_pipe', 2, 0.8], ['whisper', 0.7, 0.5]],
  yard: [['amb_branch', 4, 0.7], ['amb_chain', 1.5, 0.5], ['amb_creak', 1.5, 0.6], ['w_back', 0.5, 0.5]],
  bridge: [['rope_creak', 4, 0.9], ['plank_creak', 3, 0.7]],
  shed: [['amb_creak', 3, 0.8], ['amb_drip', 3, 0.8], ['amb_pipe', 1, 0.6]],
};

/** Which place a floor cell belongs to. Doorways belong to the place you came from. */
export function zoneAt(kind: CellKind | '#', chapter: number, x: number, before: Zone): Zone {
  if (kind === 'b') return 'bridge';
  if (kind === ',' || kind === 'g') return 'yard';
  if (kind === 'm' || kind === 'c') return 'morgue';
  if (kind === '.' || kind === 'w') return 'ward';
  if (kind === 's') {
    if (chapter === 1) return x > 120 ? 'morgue' : x > 80 ? 'drain' : 'ward';
    if (chapter === 3) return 'morgue';
    if (chapter >= 4) return 'shed';
    return 'ward';
  }
  return before;
}

/**
 * Decides what the world sounds like: the bed of the place, the things in it, and how tight the tension is.
 * The place goes quieter as the entity nears, so its steps and breath are what you hear.
 */
export class Soundscape {
  private zone: Zone = 'ward';
  private detailTimer = 9;
  private lastDetail = '';
  private chaseTime = 0;
  private calmTimer = 0;
  private breathTimer = 0;
  private outOfBreath = false;
  private hushLeft = 0;

  constructor(private audio: HorrorAudio) {}

  /** A new area: forget the old one and place what makes a steady sound here. */
  public enter(emitters: Emitter[]): void {
    this.audio.setEmitters(emitters);
    this.detailTimer = 9;
    this.chaseTime = this.calmTimer = this.breathTimer = this.hushLeft = 0;
    this.outOfBreath = false;
  }

  public leave(): void {
    this.audio.setEmitters([]);
    this.audio.setRoom('hall');
    this.audio.setEnclosed(false);
  }

  /** Everything falls silent for a moment. */
  public hush(seconds: number): void {
    this.hushLeft = Math.max(this.hushLeft, seconds);
  }

  public update(dt: number, s: SoundScene): void {
    this.zone = zoneAt(s.kind, s.chapter, s.pos.x, this.zone);
    this.audio.setRoom(ZONE_ROOM[this.zone]);
    this.audio.setEnclosed(s.hidden);
    this.hushLeft = Math.max(0, this.hushLeft - dt);

    const mode = s.active && s.entity ? s.entity.mode : null;
    const near = s.active && s.entity ? THREE.MathUtils.clamp(1 - s.entity.dist / 17, 0, 1) : 0;
    const chasing = mode === 'chase';
    this.trackChase(dt, chasing, s.active);

    const quiet = this.hushLeft > 0 ? 0.04 : chasing ? 0.4 : 1 - near * 0.65;
    const open = this.zone === 'yard' || this.zone === 'bridge';
    for (const bed of BEDS) {
      let volume = ZONE_BEDS[this.zone][bed] ?? 0;
      if (bed === 'drone') volume = s.dream ? 0.4 : open ? 0.28 : 0.2;
      if (s.raining && bed === 'rain') volume = open ? 0.4 : 0;
      if (s.raining && bed === 'rain_roof') volume = open ? 0 : 0.35;
      this.audio.setLoop(bed, volume * quiet);
    }

    const aware = mode === 'investigate' || mode === 'stalk';
    const dread = chasing || !mode || this.hushLeft > 0 ? 0 : aware ? 0.25 + near * 0.45 : near * 0.55;
    this.audio.setLoop('tension', dread);
    this.audio.setLoop('chase', chasing ? 0.42 : near * 0.22);
    this.audio.setLoop('chase_drums', chasing ? 0.7 + near * 0.3 : 0);

    if (!s.active) return;
    this.tickBreath(dt, s);
    this.tickDetails(dt, s, near, !!mode && (chasing || aware));
  }

  /** Getting away is heard too: the drums stop, and you let your breath go. */
  private trackChase(dt: number, chasing: boolean, active: boolean): void {
    if (chasing) {
      this.chaseTime += dt;
      return;
    }
    if (active && this.chaseTime > 2.5) {
      this.calmTimer = 6;
      this.breathTimer = 0.7;
      this.outOfBreath = true;
    }
    this.chaseTime = 0;
    this.calmTimer = Math.max(0, this.calmTimer - dt);
  }

  private tickBreath(dt: number, s: SoundScene): void {
    if (s.stamina < 0.3) this.outOfBreath = true;
    else if (s.stamina > 0.75 && this.calmTimer <= 0) this.outOfBreath = false;
    this.breathTimer -= dt;
    if (!this.outOfBreath || this.breathTimer > 0) return;
    this.breathTimer = 2.15;
    this.audio.play('breath', s.hidden ? 0.45 : 0.95 - s.stamina * 0.4, s.sprinting ? 1.12 : 1, true);
  }

  private tickDetails(dt: number, s: SoundScene, near: number, hunted: boolean): void {
    // While it is close or after you, every sound you hear is really it.
    if (hunted || near > 0.35 || this.calmTimer > 0) {
      this.detailTimer = Math.max(this.detailTimer, 4);
      return;
    }
    this.detailTimer -= dt;
    if (this.detailTimer > 0) return;
    this.detailTimer = 7 + Math.random() * 10;

    const pool = ZONE_DETAILS[this.zone].filter(([name]) => name !== this.lastDetail);
    let roll = Math.random() * pool.reduce((sum, [, weight]) => sum + weight, 0);
    const [name, , volume] = pool.find(([, weight]) => (roll -= weight) <= 0) ?? pool[0];
    this.lastDetail = name;
    const angle = Math.random() * Math.PI * 2;
    const dist = 6 + Math.random() * 7;
    const from = new THREE.Vector3(s.pos.x + Math.cos(angle) * dist, 0, s.pos.z + Math.sin(angle) * dist);
    this.audio.play3D(name, from, s.pos, 26, volume, 0.92 + Math.random() * 0.14);
  }
}
