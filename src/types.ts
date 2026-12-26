import type * as THREE from 'three';

export type Layer = 'dream' | 'reality';
export type ChapterId = 1 | 2 | 3 | 4 | 5;

export type BodyPartId = 'ear' | 'eye' | 'flashlight' | 'leg' | 'arm';

export type RealityPatchId =
  | 'ch1_bridge_cut'
  | 'ch2_hall_flooded'
  | 'ch3_elevator_wrecked'
  | 'ch4_gate_sealed'
  | 'ch5_bridge_fractured';

export interface BodyPartMeta {
  id: BodyPartId;
  nameKo: string;
  playerPenaltyKo: string;
  entityGainKo: string;
  cryAudio: string;
  modelFile: string;
}

export interface RealityPatchMeta {
  id: RealityPatchId;
  chapter: ChapterId;
  titleKo: string;
  dreamEventKo: string;
  realityEffectKo: string;
}

export interface ClueEntry {
  id: string;
  chapter: ChapterId;
  title: string;
  body: string;
  foundAt?: string;
}

export interface GameSaveState {
  version: 3;
  layer: Layer;
  code: string;
  morgueCode: string;
  chapter: ChapterId;
  maxChapterUnlocked: ChapterId;
  wakes: number;
  stolenParts: BodyPartId[];
  reclaimedParts: BodyPartId[];
  realityPatches: RealityPatchId[];
  clues: string[];
  zoneFlags: Record<string, any>;
  openDoors: string[];
  chapter1Route: string;
  endingReached: string[];
}

export interface AABB {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY?: number;
  maxY?: number;
  id?: string;
  enabled: boolean;
}

export interface Interactable {
  id: string;
  pos: THREE.Vector3;
  radius: number;
  label: string | (() => string);
  when: () => boolean;
  /** Duration in seconds to hold if player lost Arm (0 = instant, scaled when arm stolen) */
  heavy?: boolean;
  loud?: boolean;
  /** Always needs a held press, for choices that cannot be undone */
  hold?: boolean;
  /** Seconds a held press takes (default 1.45) */
  holdSec?: number;
  /** Keep partial progress when the key is released or the player looks away */
  keepProgress?: boolean;
  act: () => void | Promise<void>;
}

export interface LockerSpot {
  id: string;
  pos: THREE.Vector3;
  exitPos: THREE.Vector3;
  lookYaw: number;
  doorMesh?: THREE.Object3D;
}

export interface DoorData {
  id: string;
  pivot: THREE.Object3D;
  baseYaw: number;
  open: boolean;
  locked: boolean;
  collider: AABB;
  cell: [number, number];
}

export interface LightSpec {
  light: THREE.PointLight;
  baseEnergy: number;
  flicker: number;
  seed: number;
  when: () => boolean;
  glowMesh?: THREE.Object3D;
}

export interface ChapterRuntimeFlags {
  [key: string]: any;
}
