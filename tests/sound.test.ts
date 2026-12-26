/// <reference types="vite/client" />
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { soundFile, type HorrorAudio } from '../src/audio';
import { SOUND_LOOPS, SOUND_TAKES } from '../src/soundBank';
import { Soundscape, ZONE_DETAILS, zoneAt, type SoundScene } from '../src/soundscape';
import { BODY_PARTS } from '../src/state';

const files = new Set(Object.keys(import.meta.glob('../public/assets/audio/*')).map((path) => path.split('/').pop()));
const sources = import.meta.glob<string>('../src/*.ts', { query: '?raw', import: 'default', eager: true });
const exists = (file: string) => files.has(file);

describe('sound files', () => {
  it('has a file for every take and loop in the bank', () => {
    const missing: string[] = [];
    for (const [name, takes] of Object.entries(SOUND_TAKES)) {
      for (let take = 1; take <= takes; take++) if (!exists(soundFile(name, take))) missing.push(soundFile(name, take));
    }
    for (const name of Object.keys(SOUND_LOOPS)) if (!exists(soundFile(name))) missing.push(soundFile(name));
    expect(missing).toEqual([]);
  });

  it('has a file for every sound the code asks for by name', () => {
    const asked = new Set<string>(Object.values(BODY_PARTS).map((part) => part.cryAudio));
    for (const details of Object.values(ZONE_DETAILS)) for (const [name] of details) asked.add(name);
    for (const text of Object.values(sources)) {
      const calls = /(?:(?:const (?:snd|sound|floor) =|audio\.(?:play|play3D|setLoop|playHijackedEcho)\()\s*|loop: |playStepsOutside\()([^,;]*)/g;
      for (const [, first] of text.matchAll(calls)) for (const [, name] of first.matchAll(/(?<!=== )'([a-z]\w*)'/g)) asked.add(name);
    }
    for (const floor of ['step', 'step_wet', 'step_wood', 'step_out']) asked.add(floor).add(`${floor}_run`);
    const missing = [...asked].filter((name) => !exists(soundFile(name)));
    expect(asked.size).toBeGreaterThan(50);
    expect(missing).toEqual([]);
  });
});

describe('Soundscape', () => {
  const setup = () => {
    const loops: Record<string, number> = {};
    const played: string[] = [];
    const audio = {
      setLoop: (name: string, volume: number) => (loops[name] = volume),
      setRoom: vi.fn(),
      setEnclosed: vi.fn(),
      setEmitters: vi.fn(),
      play: (name: string) => played.push(name),
      play3D: (name: string) => played.push(name),
    } as unknown as HorrorAudio;
    const scene = (over: Partial<SoundScene> = {}): SoundScene => ({
      chapter: 2, dream: false, kind: '.', pos: new THREE.Vector3(), raining: false, hidden: false,
      active: true, entity: null, stamina: 1, sprinting: false, ...over,
    });
    return { loops, played, scene, scape: new Soundscape(audio) };
  };
  const run = (scape: Soundscape, seconds: number, scene: SoundScene) => {
    for (let t = 0; t < seconds; t += 0.05) scape.update(0.05, scene);
  };

  it('quiets the place as it nears and plays drums only while it is after you', () => {
    const { loops, scene, scape } = setup();
    scape.update(0.05, scene());
    const calm = loops.bed_ward;
    expect(loops.chase_drums).toBe(0);
    scape.update(0.05, scene({ entity: { mode: 'patrol', dist: 3 } }));
    expect(loops.bed_ward).toBeLessThan(calm * 0.6);
    expect(loops.tension).toBeGreaterThan(0.3);
    expect(loops.chase_drums).toBe(0);
    scape.update(0.05, scene({ entity: { mode: 'chase', dist: 8 } }));
    expect(loops.chase_drums).toBeGreaterThan(0.5);
    expect(loops.tension).toBe(0);
  });

  it('makes no stray noises while it is close, so what you hear is really it', () => {
    const { played, scene, scape } = setup();
    run(scape, 60, scene({ entity: { mode: 'patrol', dist: 6 } }));
    expect(played).toEqual([]);
    run(scape, 60, scene());
    expect(played.length).toBeGreaterThan(2);
  });

  it('lets your breath go after a chase and when you run dry', () => {
    const { played, scene, scape } = setup();
    run(scape, 4, scene({ entity: { mode: 'chase', dist: 8 } }));
    expect(played).not.toContain('breath');
    run(scape, 3, scene({ entity: { mode: 'patrol', dist: 20 } }));
    expect(played).toContain('breath');
  });

  it('keeps rain outside and hears it on the roof from indoors', () => {
    const { loops, scene, scape } = setup();
    scape.update(0.05, scene({ chapter: 4, kind: ',', raining: true }));
    expect(loops.rain).toBeGreaterThan(0.2);
    expect(loops.rain_roof).toBe(0);
    scape.update(0.05, scene({ chapter: 4, kind: '.', raining: true }));
    expect(loops.rain).toBe(0);
    expect(loops.rain_roof).toBeGreaterThan(0.2);
  });

  it('keeps the place you came from in a doorway', () => {
    expect(zoneAt('D', 1, 0, 'yard')).toBe('yard');
    expect(zoneAt('s', 1, 90, 'ward')).toBe('drain');
    expect(zoneAt('s', 1, 126, 'ward')).toBe('morgue');
  });
});
