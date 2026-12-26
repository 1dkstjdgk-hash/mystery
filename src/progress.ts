import type { BodyPartId, ChapterId, GameSaveState, Layer, RealityPatchId } from './types';

export type { Layer } from './types';

const patches: Record<ChapterId, RealityPatchId> = {
  1: 'ch1_bridge_cut',
  2: 'ch2_hall_flooded',
  3: 'ch3_elevator_wrecked',
  4: 'ch4_gate_sealed',
  5: 'ch5_bridge_fractured',
};
const parts: BodyPartId[] = ['eye', 'flashlight', 'leg', 'ear', 'arm'];
const groups = {
  drCount: ['dr_0', 'dr_1', 'dr_2'],
  fuses: ['fuse_a', 'fuse_b'],
  brCount: ['br_0', 'br_1', 'br_2'],
  spCount: ['sp_0', 'sp_1', 'sp_2'],
  relCount: ['rel_1', 'rel_2', 'rel_3'],
};
const lanterns = ['lan_0', 'lan_1', 'lan_2'];

export function initialLayer(chapter: ChapterId): Layer {
  return chapter === 2 || chapter === 5 ? 'reality' : 'dream';
}

function count(flags: Record<string, any>, keys: string[]) {
  return keys.filter(key => flags[key] === true).length;
}

export function repairProgress(save: GameSaveState): GameSaveState {
  const flags = { ...save.zoneFlags };
  for (const [name, keys] of Object.entries(groups)) flags[name] = count(flags, keys);
  const doors = new Set(save.openDoors);
  if (save.chapter === 1) {
    flags.morgueKey = flags.drCount === 3;
    if (flags.morgueKey) doors.add('morgue');
    if (flags.fuses || flags.power || flags.readNews) doors.add('office');
  }
  if (save.chapter === 2 && flags.brCount === 3) doors.add('ch2_exit');
  if (save.chapter === 3 && flags.gotCourtyardKey) {
    doors.add('ch3_vault');
    doors.add('ch3_exit');
  }
  if (save.chapter === 4 && flags.relCount === 3) doors.add('ch4_bridge_gate');
  const layer = save.chapter === 2 && flags.valveShut ? 'reality' : save.layer;
  return { ...save, layer, zoneFlags: flags, openDoors: [...doors] };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function strings<T extends string = string>(value: unknown, allowed?: T[]): value is T[] {
  return Array.isArray(value) && value.every(item =>
    typeof item === 'string' && item.length > 0 && (!allowed || allowed.some(id => id === item)));
}

function chapter(value: unknown): value is ChapterId {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5;
}

export function normalizeSave(raw: unknown): GameSaveState | null {
  if (!record(raw)) return null;
  const legacy = raw.version === undefined;
  if (!legacy && raw.version !== 3) return null;
  const { code, morgueCode, chapter: ch, maxChapterUnlocked, wakes, stolenParts, reclaimedParts,
    realityPatches, clues, zoneFlags, openDoors, chapter1Route, endingReached } = raw;
  if (typeof code !== 'string' || !/^1[012](1[1-9]|2[0-8])$/.test(code) || morgueCode !== '0307' ||
      !chapter(ch) || !chapter(maxChapterUnlocked) || typeof wakes !== 'number' ||
      !Number.isSafeInteger(wakes) || wakes < 0 ||
      !strings(stolenParts, parts) || !strings(reclaimedParts, parts) ||
      !strings(realityPatches, Object.values(patches)) || !strings(clues) || !strings(openDoors) ||
      !strings(endingReached) || typeof chapter1Route !== 'string' ||
      !['', '배수로', '지하 영안실'].includes(chapter1Route) || !record(zoneFlags)) return null;

  const flags = { ...zoneFlags };
  for (const [key, value] of Object.entries(flags)) {
    if (Object.hasOwn(groups, key)) {
      if (!Number.isSafeInteger(value)) return null;
    } else if (typeof value !== 'boolean') return null;
  }
  if (legacy && ch === 1) {
    // A single legacy pickup had no location. Keep one and leave the other available.
    if (flags.fuses === 1 && !flags.fuse_b) flags.fuse_a = true;
    if (flags.fuses === 2 || flags.readNews) flags.fuse_a = flags.fuse_b = true;
    if (flags.readNews) flags.power = true;
  }
  if (legacy && ch === 2 && (flags.br_2 || flags.brCount === 3)) flags.valveShut = true;
  const layer = legacy ? (realityPatches.includes(patches[ch]) ? 'reality' : initialLayer(ch)) : raw.layer;
  if (layer !== 'dream' && layer !== 'reality') return null;
  return repairProgress({
    version: 3, layer, code, morgueCode, chapter: ch,
    maxChapterUnlocked: maxChapterUnlocked < ch ? ch : maxChapterUnlocked, wakes,
    stolenParts: [...new Set(stolenParts)], reclaimedParts: [...new Set(reclaimedParts)],
    realityPatches: [...new Set(realityPatches)], clues: [...new Set(clues)],
    zoneFlags: flags, openDoors, chapter1Route, endingReached: [...new Set(endingReached)],
  });
}

export function objectiveFor(chapter: ChapterId, layer: Layer, flags: Record<string, any>): string {
  if (layer === 'dream') {
    switch (chapter) {
      case 1: return flags.ch1Chase ? '다리 쪽으로 물러나자' : '308호 밖으로 나가 흔들다리 쪽으로 가자';
      case 2:
        if (!flags.valveShut) return '수치료실의 물을 멈추자';
        break;
      case 3: return '앞쪽 화물 승강기를 타고 지상으로 올라가자';
      case 4: return '안개 낀 정원을 가로질러 북쪽 정문으로 가자';
    }
  }
  switch (chapter) {
    case 1: {
      const fuses = count(flags, groups.fuses);
      const drawers = count(flags, groups.drCount);
      // Where the player stands decides first: waking in 308 means crossing the gorge again.
      if (flags.atOffice) {
        if (flags.readNews) return '관리동 침대에 누워 눈을 감자';
        if (flags.power) return '경비실 벽의 신문 기사를 읽자';
        if (fuses === 2) return '배전함에 퓨즈를 끼워 전력을 켜자';
        if (flags.officeOpen || fuses) return `관리동 안에서 퓨즈 2개를 찾자 (${fuses}/2)`;
        return '관리동으로 들어가 전력을 복구하자';
      }
      if (flags.inDrain) return '배수로를 지나 건너편으로 올라가자';
      if (flags.inMorgue) {
        return drawers === 3 ? '영안실 철문 너머 사다리를 올라가자'
          : `지하 영안실 서랍을 조사해 열쇠를 찾자 (${drawers}/3)`;
      }
      if (!flags.checkedBridge && !drawers) return '끊어진 다리를 확인하고 관리동으로 갈 우회로를 찾자';
      if (flags.officeOpen || fuses) {
        return flags.rope ? '끊어진 다리의 밧줄을 타고 관리동으로 돌아가자' : '지하 연결통로를 지나 관리동으로 돌아가자';
      }
      if (flags.rope) return '끊어진 다리에서 밧줄을 타고 배수로로 내려가자';
      if (drawers) return '지하 연결통로로 내려가 영안실을 지나가자';
      return '308호 사물함에서 밧줄을 찾아 배수로로 내려가거나 지하 연결통로로 가자';
    }
    case 2: {
      const breakers = count(flags, groups.brCount);
      if (breakers === 3) return '북쪽 지하 영안실 계단으로 내려가자';
      if (!flags.valveShut) return `물에 잠긴 수치료실을 지나갈 방법을 찾자 (차단기 ${breakers}/3)`;
      const rooms = ['304호', '301호', '동쪽 의무기록실'].filter((_, i) => !flags[groups.brCount[i]]);
      return `${rooms.join('·')}의 차단기를 내리자 (${breakers}/3)`;
    }
    case 3: {
      if (flags.gotCourtyardKey) return '북동쪽 비상구 계단으로 올라가 정원으로 나가자';
      if (flags.vaultOpen) return '증거보관실 책상에서 기록과 정원 열쇠를 확보하자';
      const drawers = count(flags, groups.spCount);
      return drawers === 3 ? '동쪽 냉동 증거보관실 자물쇠에 암호를 입력하자'
        : `영안실 시신 보관함을 조사해 암호를 찾자 (${drawers}/3)`;
    }
    case 4: {
      const relics = count(flags, groups.relCount);
      return relics === 3 ? '북동쪽 문 너머 어젯밤의 다리로 가자'
        : `경비초소와 온실, 종탑에서 정체성 파편을 모으자 (${relics}/3)`;
    }
    case 5: {
      const lit = count(flags, lanterns);
      if (lit === 3 && flags.bridgeNear) return '다리 한가운데에서 칼을 내려놓거나 밧줄을 자르자';
      return lit === 3 ? '흔들다리 한가운데로 걸어가자' : `절벽 주변 기억의 등불을 밝히자 (${lit}/3)`;
    }
  }
}

export function endingFor(action: 'cut' | 'drop', clues: string[], stolenCount: number): 'loop' | 'swap' | 'true' | 'normal' {
  if (action === 'cut') return 'loop';
  if (stolenCount >= 4) return 'swap';
  const found = ['nurse_log', 'corpse_note', 'mirror_chart'].filter(id => clues.includes(id));
  return found.length >= 2 ? 'true' : 'normal';
}
