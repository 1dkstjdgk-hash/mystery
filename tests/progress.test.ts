import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endingFor, normalizeSave, objectiveFor, repairProgress } from '../src/progress';
import { GameStateManager } from '../src/state';
import type { ChapterId } from '../src/types';

const fresh = () => new GameStateManager().data;
const key = 'last_night_bridge_3d_save_v2';

describe('local storage', () => {
  const items = new Map<string, string>();
  beforeEach(() => {
    items.clear();
    vi.stubGlobal('localStorage', {
      getItem: (id: string) => items.get(id) ?? null,
      setItem: (id: string, value: string) => items.set(id, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(['', '{broken', '{"code":"1011"}', JSON.stringify({ ...fresh(), stolenParts: null })])(
    'preserves corrupt input #%# and leaves live state alone', raw => {
      const manager = new GameStateManager();
      const before = manager.data;
      items.set(key, raw);
      expect(manager.load()).toBe(false);
      expect(manager.data).toBe(before);
      expect(items.get(key)).toBe(raw);
      expect(items.get(key + '_corrupt')).toBe(raw);
      manager.load();
      expect(items.size).toBe(2);
      items.set(key, 'another');
      manager.load();
      expect(items.get(key + '_corrupt')).toBe(raw);
      expect(items.get(key + '_corrupt_1')).toBe('another');
    });

  it('reports failed writes and protects a save if its backup failed', () => {
    const manager = new GameStateManager();
    items.set(key, '{');
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw Error('quota'); });
    expect(manager.save()).toBe(false);
    expect(manager.load()).toBe(false);
    spy.mockRestore();
    manager.resetNew();
    expect(items.get(key)).toBe('{');
    expect(manager.load()).toBe(false);
    expect(manager.save()).toBe(true);
  });

  it('never replaces a valid save with invalid live data', () => {
    const manager = new GameStateManager();
    expect(manager.save()).toBe(true);
    const before = items.get(key);
    manager.data.wakes = NaN;
    expect(manager.save()).toBe(false);
    expect(items.get(key)).toBe(before);
  });

  it.each([1, 2, 3, 4, 5] as const)('starts chapter %i in its intended layer', chapter => {
    const manager = new GameStateManager();
    manager.resetNew(chapter);
    const layer = chapter === 2 || chapter === 5 ? 'reality' : 'dream';
    expect(manager.data.layer).toBe(layer);
    expect(manager.load()).toBe(true);
    expect(manager.data).toMatchObject({ chapter, layer });
  });

  it('round trips explicit dreams even after a reality patch', () => {
    const manager = new GameStateManager();
    expect(manager.load()).toBe(false);
    manager.resetNew(2);
    manager.data.layer = 'dream';
    manager.data.zoneFlags = { br_1: true, brCount: 99, valveShut: false };
    manager.applyRealityPatch('ch2_hall_flooded');
    expect(manager.save()).toBe(true);
    const resume = new GameStateManager();
    expect(resume.load()).toBe(true);
    expect(resume.data).toMatchObject({ version: 3, chapter: 2, layer: 'dream',
      zoneFlags: { brCount: 1, br_1: true, valveShut: false } });
    resume.data.zoneFlags.valveShut = true;
    expect(resume.save()).toBe(true);
    expect(resume.load()).toBe(true);
    expect(resume.data).toMatchObject({ layer: 'reality', zoneFlags: { valveShut: true, br_1: true } });
  });
});

describe('normalization', () => {
  it.each([{ version: 4 }, { layer: 'cutscene' }, { chapter: 0 }, { chapter: 6 },
    { maxChapterUnlocked: 2.2 }, { wakes: -1 }, { code: '9999' }, { stolenParts: ['head'] },
    { realityPatches: ['bad'] }, { zoneFlags: [] }, { zoneFlags: { br_0: 'false' } },
    { clues: [1] }, { openDoors: null }])('rejects invalid fields %j', invalid => {
      expect(normalizeSave({ ...fresh(), ...invalid })).toBeNull();
    });

  it('migrates a versionless save without mutating it', () => {
    const { version, layer, ...legacy } = fresh();
    legacy.zoneFlags = { fuses: 2 };
    expect(normalizeSave(legacy)?.layer).toBe('dream');
    legacy.realityPatches.push('ch1_bridge_cut');
    const migrated = normalizeSave(legacy);
    expect(migrated).toMatchObject({ version: 3, layer: 'reality',
      zoneFlags: { fuse_a: true, fuse_b: true, fuses: 2 } });
    expect(legacy.zoneFlags).toEqual({ fuses: 2 });
    expect(normalizeSave(migrated)).toEqual(migrated);
    expect(normalizeSave({ ...legacy, chapter: 2 })?.layer).toBe('reality');
    expect(normalizeSave({ ...legacy, chapter: 5 })?.layer).toBe('reality');
  });

  it.each([{ br_2: true }, { brCount: 3 }, { br_2: true, brCount: 1 }])(
    'migrates legacy east access before recounting %j', zoneFlags => {
      const { version, layer, ...legacy } = fresh();
      const save = normalizeSave({ ...legacy, chapter: 2, zoneFlags });
      expect(save).toMatchObject({ layer: 'reality', zoneFlags: { valveShut: true } });
      expect(save?.zoneFlags.brCount).toBe(zoneFlags.br_2 ? 1 : 0);
      expect(normalizeSave(save)).toEqual(save);
    });

  it('leaves legacy west-only progress flooded', () => {
    const { version, layer, ...legacy } = fresh();
    const save = normalizeSave({ ...legacy, chapter: 2, zoneFlags: { br_0: true, br_1: true, brCount: 2 } });
    expect(save?.zoneFlags.valveShut).toBeFalsy();
    expect(save?.layer).toBe('reality');
  });

  it('keeps a single legacy fuse collectible distinct from the remaining fuse', () => {
    const { version, layer, ...legacy } = fresh();
    expect(normalizeSave({ ...legacy, zoneFlags: { fuses: 1 } })?.zoneFlags)
      .toMatchObject({ fuse_a: true, fuses: 1 });
  });
});

const all = (prefix: string, start = 0) =>
  Object.fromEntries([start, start + 1, start + 2].map(i => [prefix + '_' + i, true]));

describe('progress repair', () => {
  it.each<[ChapterId, Record<string, boolean>, string[]]>([
    [1, { ...all('dr'), fuse_a: true, fuse_b: true }, ['morgue', 'office']],
    [2, all('br'), ['ch2_exit']],
    [3, { ...all('sp'), gotCourtyardKey: true }, ['ch3_vault', 'ch3_exit']],
    [4, all('rel', 1), ['ch4_bridge_gate']],
    [5, all('lan'), []],
  ])('restores chapter %i without inventing doors', (chapter, zoneFlags, doors) => {
    const save = { ...fresh(), chapter, zoneFlags };
    const repaired = repairProgress(save);
    expect(repaired.openDoors).toEqual(doors);
    expect(save.openDoors).toEqual([]);
    expect(repairProgress(repaired)).toEqual(repaired);
    if (chapter === 1) expect(repaired.zoneFlags.morgueKey).toBe(true);
    if (chapter === 5) expect(objectiveFor(5, 'reality', repaired.zoneFlags)).toContain('한가운데');
  });

  it('does not solve the keypad or drain the hall by unlocking the exit', () => {
    expect(repairProgress({ ...fresh(), chapter: 3, zoneFlags: all('sp') }).openDoors).toEqual([]);
    expect(repairProgress({ ...fresh(), chapter: 2, zoneFlags: all('br') }).zoneFlags.valveShut).toBeFalsy();
    expect(repairProgress({ ...fresh(), chapter: 2, zoneFlags: { valveShut: true } }).openDoors).toEqual([]);
  });

  it('recounts individual flags and preserves unrelated doors', () => {
    const save = repairProgress({ ...fresh(), openDoors: ['front', 'front'], zoneFlags: {
      drCount: 3, fuses: 2, brCount: -1, spCount: 0, relCount: 99, dr_0: true,
      fuse_b: true, br_1: true, sp_0: true, sp_2: true, rel_3: true, rel_2: false,
    } });
    expect(save.zoneFlags).toMatchObject({ drCount: 1, fuses: 1, brCount: 1, spCount: 2, relCount: 1 });
    expect(save.openDoors).toEqual(['front', 'office']);
  });
});

describe('objectives', () => {
  it.each<[ChapterId, string]>([[1, '흔들다리'], [2, '물을 멈추자'], [3, '승강기'], [4, '정문']])(
    'chapter %i dream', (ch, target) => expect(objectiveFor(ch, 'dream', {})).toContain(target));
  it('updates when chased or returning from the valve', () => {
    expect(objectiveFor(1, 'dream', { ch1Chase: true })).toContain('물러나');
    expect(objectiveFor(2, 'dream', { valveShut: true })).toContain('차단기');
  });
  it('only directs the player east after draining the hall', () => {
    const west = { br_0: true, br_1: true };
    const flooded = objectiveFor(2, 'reality', west);
    expect(flooded).toContain('차단기 2/3');
    expect(flooded).not.toMatch(/침대|꿈|밸브|의무기록실/);
    const drained = objectiveFor(2, 'reality', { ...west, valveShut: true });
    expect(drained).toContain('동쪽 의무기록실');
    expect(drained).not.toMatch(/301|304/);
  });
  it.each<[ChapterId, Record<string, boolean>, string]>([
    [1, {}, '끊어진 다리'], [1, { checkedBridge: true }, '밧줄을 찾아 배수로'],
    [1, { checkedBridge: true, rope: true }, '밧줄을 타고'], [1, { inDrain: true }, '건너편'],
    [1, { inMorgue: true }, '0/3'], [1, { inMorgue: true, dr_0: true }, '1/3'], [1, { inMorgue: true, ...all('dr') }, '사다리'],
    [1, { atOffice: true }, '관리동'], [1, { atOffice: true, officeOpen: true }, '0/2'],
    [1, { atOffice: true, fuse_b: true }, '1/2'], [1, { atOffice: true, fuse_a: true, fuse_b: true }, '배전함'],
    [1, { atOffice: true, power: true }, '신문'], [1, { atOffice: true, readNews: true }, '침대'],
    // Back in 308 after getting further: the way across comes first
    [1, { checkedBridge: true, rope: true, fuse_a: true, fuse_b: true, power: true, readNews: true }, '관리동으로 돌아가자'],
    [1, { ...all('dr'), officeOpen: true }, '지하 연결통로를 지나'], [1, all('dr'), '영안실을 지나'],
    [2, {}, '물에 잠긴 수치료실'], [2, { valveShut: true }, '301'], [2, { valveShut: true, br_0: true }, '1/3'],
    [2, all('br'), '계단'], [3, {}, '0/3'], [3, { sp_0: true, sp_2: true }, '2/3'],
    [3, all('sp'), '자물쇠'], [3, { vaultOpen: true }, '열쇠'], [3, { gotCourtyardKey: true }, '비상구'],
    [4, {}, '0/3'], [4, { rel_1: true, usedShrine: true }, '1/3'], [4, all('rel', 1), '다리'],
    [5, {}, '0/3'], [5, { lan_1: true, lan_2: true }, '2/3'], [5, all('lan'), '한가운데'],
    [5, { ...all('lan'), bridgeNear: true }, '칼을 내려놓거나'],
  ])('chapter %i reality %j', (ch, flags, target) => {
    const text = objectiveFor(ch, 'reality', flags);
    expect(text).toContain(target);
    expect(text).not.toMatch(/\d{4}/);
  });
});

describe('ending priority', () => {
  const clues = ['nurse_log', 'mirror_chart', 'corpse_note'];
  it('cut overrides all', () => expect(endingFor('cut', clues, 5)).toBe('loop'));
  it('four losses override clues', () => expect(endingFor('drop', clues, 4)).toBe('swap'));
  it.each(clues)('any two except %s suffice', id =>
    expect(endingFor('drop', clues.filter(c => c !== id), 3)).toBe('true'));
  it('ignores duplicates and mandatory clues', () =>
    expect(endingFor('drop', ['nurse_log', 'nurse_log', 'newspaper', 'vault_truth'], 0)).toBe('normal'));
});
