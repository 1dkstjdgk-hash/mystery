import * as THREE from 'three';
import { LOOP_PAD, SOUND_LOOPS, SOUND_TAKES } from './soundBank';

interface LoopEntry {
  source: AudioBufferSourceNode | null;
  gain: GainNode;
  target: number;
  current: number;
  bypassMuffle: boolean;
}

/** Loops that play in your ears rather than at a place. The ones without a recording are the older .wav files. */
const LOOP_FILES: Array<{ name: string; bypassMuffle: boolean }> = [
  { name: 'drone', bypassMuffle: false },
  { name: 'chase', bypassMuffle: false },
  { name: 'chase_drums', bypassMuffle: true },
  { name: 'tension', bypassMuffle: false },
  { name: 'bed_ward', bypassMuffle: false },
  { name: 'bed_morgue', bypassMuffle: false },
  { name: 'bed_drain', bypassMuffle: false },
  { name: 'wind', bypassMuffle: false },
  { name: 'rain', bypassMuffle: false },
  { name: 'rain_roof', bypassMuffle: false },
  { name: 'title_music', bypassMuffle: false },
  { name: 'tinnitus', bypassMuffle: true },
];

/** Older .wav one-shots still in use, fetched ahead so their first play is not late. */
const PRELOAD_WAVS = [
  'heart', 'gasp', 'riser', 'memory', 'ghost_breath', 'eyes_open', 'good', 'bad', 'key', 'power', 'light_buzz',
  'rope_snap', 'crack', 'fall', 'thunder', 'w_back', 'w_dont', 'cry_arm', 'cry_ear', 'cry_eye', 'cry_leg',
];

/** Something that makes a steady sound where it stands. */
export interface Emitter {
  loop: string;
  /** Read every frame, so it can follow something that moves */
  pos: THREE.Vector3;
  volume: number;
  range: number;
  when?: () => boolean;
}

interface LiveEmitter {
  def: Emitter;
  gain: GainNode;
  muffle: BiquadFilterNode;
  place: Placement;
  source: AudioBufferSourceNode;
}

/**
 * HRTF gives direction on headphones, but low sounds such as footsteps come out nearly equal in both speakers,
 * so a plain left-right balance is added on top.
 */
interface Placement {
  panner: PannerNode;
  balance: StereoPannerNode;
}

/** How much a place rings. */
export type Room = 'hall' | 'tiled' | 'tunnel' | 'open';
const ROOM_ECHO: Record<Room, number> = { hall: 0.34, tiled: 0.58, tunnel: 0.8, open: 0.07 };

/** Which file holds this sound; recorded sounds have several takes. */
export function soundFile(name: string, take = 1): string {
  if (SOUND_TAKES[name]) return `${name}_${take}.mp3`;
  return SOUND_LOOPS[name] ? `${name}.mp3` : `${name}.wav`;
}

export class HorrorAudio {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private worldBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private muffleFilter: BiquadFilterNode | null = null;
  private internalBus: GainNode | null = null;
  private echoBus: BiquadFilterNode | null = null;

  // Procedural mysterious/horror dark ambient & Sightjack resonance synths
  private subOscA: OscillatorNode | null = null;
  private subOscB: OscillatorNode | null = null;
  private subGain: GainNode | null = null;
  private eerieOsc: OscillatorNode | null = null;
  private eerieGain: GainNode | null = null;
  private sightjackOscA: OscillatorNode | null = null;
  private sightjackOscB: OscillatorNode | null = null;
  private sightjackGain: GainNode | null = null;
  private mysteryNoteTimer = 4.5;

  private buffers = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<AudioBuffer | null>>();
  private loops = new Map<string, LoopEntry>();
  private masterVolume = 0.36;
  private earStolen = false;
  private syncFocus = 0;
  private syncOverload = 0;
  private fearLevel = 0;
  private listenerPos = new THREE.Vector3();
  private listenerYaw = 0;
  private initialized = false;
  private paused = false;
  private lastTake = new Map<string, number>();
  private emitters: Emitter[] = [];
  private live = new Map<Emitter, LiveEmitter>();
  private emitterTimer = 0;
  private enclosed = false;
  private room: Room = 'hall';
  /** 0 with nothing in between, 1 behind thick walls */
  private occlusion: (from: THREE.Vector3, to: THREE.Vector3) => number = () => 0;

  public unlock(): void {
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();

      // Master safety compressor so quiet creepy whispers stay rich while loud peaks never hurt ears!
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -16;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.005;
      this.compressor.release.value = 0.18;
      this.compressor.connect(this.ctx.destination);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVolume;
      this.masterGain.connect(this.compressor);

      // Muffle filter for Ear-loss penalty (drops world sounds to underwater 260Hz!)
      this.muffleFilter = this.ctx.createBiquadFilter();
      this.muffleFilter.type = 'lowpass';
      this.muffleFilter.frequency.value = this.earStolen ? 260 : 22000;
      this.muffleFilter.Q.value = this.earStolen ? 2.2 : 0.7;
      this.muffleFilter.connect(this.masterGain);

      this.worldBus = this.ctx.createGain();
      this.worldBus.gain.value = this.earStolen ? 0.22 : 1.0;
      this.worldBus.connect(this.muffleFilter);

      // Procedural Cold Cavernous Hospital Hall Reverb (Impulse Response)
      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = this.createDarkHallImpulse(this.ctx, 2.8, 2.4);
      const reverbFilter = this.ctx.createBiquadFilter();
      reverbFilter.type = 'lowpass';
      reverbFilter.frequency.value = 2100; // dark brooding reverb tail, never harsh metallic hiss
      this.reverbSend = this.ctx.createGain();
      this.reverbSend.gain.value = ROOM_ECHO[this.room];
      this.worldBus.connect(this.reverbSend);
      this.reverbSend.connect(this.convolver);
      this.convolver.connect(reverbFilter);
      reverbFilter.connect(this.muffleFilter);

      // Internal bus (heartbeat, tinnitus, Sightjack resonance, UI — bypasses Ear muffle!)
      this.internalBus = this.ctx.createGain();
      this.internalBus.gain.value = 1.0;
      this.internalBus.connect(this.masterGain);

      // Hijacked Ear-Canal Bandpass Echo Bus
      this.echoBus = this.ctx.createBiquadFilter();
      this.echoBus.type = 'bandpass';
      this.echoBus.frequency.value = 1100;
      this.echoBus.Q.value = 1.9;
      this.echoBus.connect(this.internalBus);

      this.initProceduralSoundscape();
      this.initialized = true;
      void this.startLoops();
      void this.preloadShots();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  /** Generates a rich dark concrete corridor convolution reverb impulse response */
  private createDarkHallImpulse(
    ctx: AudioContext,
    duration: number,
    decay: number
  ): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * duration);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, decay);
        const white = Math.random() * 2 - 1;
        // Progressive lowpass damping over tail length for eerie misty hall acoustics
        lp = lp * 0.72 + white * 0.28;
        data[i] = lp * env;
      }
    }
    return buf;
  }

  /**
   * Procedural Psychological Horror Layer:
   * 1. Deep detuned infrasound binaural drone (41Hz + 42.3Hz) — felt in the chest!
   * 2. Dissonant bowed-metal shimmer that swells as fear rises
   * 3. Surreal otherworldly Sightjack resonance when holding Q (rises in pitch as overload nears!)
   */
  private initProceduralSoundscape(): void {
    if (!this.ctx || !this.worldBus || !this.internalBus) return;

    // 1) Deep brooding binaural sub-drone
    this.subGain = this.ctx.createGain();
    this.subGain.gain.value = 0.04;
    const subLp = this.ctx.createBiquadFilter();
    subLp.type = 'lowpass';
    subLp.frequency.value = 110;
    this.subGain.connect(subLp);
    subLp.connect(this.worldBus);

    this.subOscA = this.ctx.createOscillator();
    this.subOscA.type = 'sine';
    this.subOscA.frequency.value = 41.2; // low E1
    this.subOscB = this.ctx.createOscillator();
    this.subOscB.type = 'triangle';
    this.subOscB.frequency.value = 42.45; // slow eerie 1.25Hz binaural throb
    this.subOscA.connect(this.subGain);
    this.subOscB.connect(this.subGain);
    this.subOscA.start();
    this.subOscB.start();

    // 2) Fear-reactive bowed-metal dissonance (Silent Hill / waterphone tension)
    this.eerieGain = this.ctx.createGain();
    this.eerieGain.gain.value = 0.0001;
    const eerieFilter = this.ctx.createBiquadFilter();
    eerieFilter.type = 'bandpass';
    eerieFilter.frequency.value = 620;
    eerieFilter.Q.value = 6.5;
    this.eerieGain.connect(eerieFilter);
    eerieFilter.connect(this.worldBus);

    this.eerieOsc = this.ctx.createOscillator();
    this.eerieOsc.type = 'sawtooth';
    this.eerieOsc.frequency.value = 155.56; // Eb3 dissonant against E1!
    this.eerieOsc.connect(this.eerieGain);
    this.eerieOsc.start();

    // 3) Surreal Sightjack (Q) psychic link hum + overload tritone riser!
    this.sightjackGain = this.ctx.createGain();
    this.sightjackGain.gain.value = 0.0001;
    const sjFilter = this.ctx.createBiquadFilter();
    sjFilter.type = 'bandpass';
    sjFilter.frequency.value = 480;
    sjFilter.Q.value = 4.0;
    this.sightjackGain.connect(sjFilter);
    sjFilter.connect(this.internalBus);

    this.sightjackOscA = this.ctx.createOscillator();
    this.sightjackOscA.type = 'sine';
    this.sightjackOscA.frequency.value = 110;
    this.sightjackOscB = this.ctx.createOscillator();
    this.sightjackOscB.type = 'sine';
    this.sightjackOscB.frequency.value = 155.5; // eerie tritone interval
    this.sightjackOscA.connect(this.sightjackGain);
    this.sightjackOscB.connect(this.sightjackGain);
    this.sightjackOscA.start();
    this.sightjackOscB.start();
  }

  /** Plays a rare, haunting, reverb-drenched mysterious piano/bell note (Silent Hill / Limbo mystery vibe!) */
  public playMysteryNote(): void {
    if (!this.ctx || !this.convolver || !this.worldBus) return;
    // Haunted minor / Phrygian mystery scale (E, F, G, B, C, Eb) in mid-high sparse register
    const freqs = [329.63, 349.23, 392.0, 493.88, 523.25, 622.25, 659.25];
    const freq = freqs[Math.floor(Math.random() * freqs.length)];
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const overtone = this.ctx.createOscillator();
    osc.type = 'sine';
    overtone.type = 'triangle';
    // Slight eerie detune (-6 cents) like an old damp hospital piano
    osc.frequency.setValueAtTime(freq * 0.996, now);
    overtone.frequency.setValueAtTime(freq * 2.004, now);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.075, now + 0.04);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 3.6);

    const otGain = this.ctx.createGain();
    otGain.gain.value = 0.16;

    const pan = this.ctx.createStereoPanner();
    pan.pan.value = (Math.random() - 0.5) * 1.3;

    osc.connect(env);
    overtone.connect(otGain);
    otGain.connect(env);
    env.connect(pan);
    pan.connect(this.convolver); // 100% wet ghostly hall echo!
    pan.connect(this.worldBus);

    osc.start(now);
    overtone.start(now);
    osc.stop(now + 3.8);
    overtone.stop(now + 3.8);
  }

  public setMasterVolume(v: number): void {
    this.masterVolume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      const level = this.masterVolume * (this.paused ? 0.35 : 1);
      this.masterGain.gain.setTargetAtTime(level, this.ctx.currentTime, 0.05);
    }
  }

  public getMasterVolume(): number {
    return this.masterVolume;
  }

  public setListenerTransform(pos: THREE.Vector3, yaw: number): void {
    this.listenerPos.copy(pos);
    this.listenerYaw = yaw;
  }

  public setAtmosphericState(fear: number, syncFocus: number, syncOverload: number): void {
    this.fearLevel = Math.max(0, Math.min(1, fear));
    this.syncFocus = Math.max(0, Math.min(1, syncFocus));
    this.syncOverload = Math.max(0, Math.min(1, syncOverload));
    this.applyEarFilter();
  }

  public setEarStolen(stolen: boolean): void {
    this.earStolen = stolen;
    this.applyEarFilter();
    this.setLoop('tinnitus', stolen ? 0.09 : 0.0);
  }

  public setSyncFocus(focus: number): void {
    this.syncFocus = Math.max(0, Math.min(1, focus));
    this.applyEarFilter();
  }

  /** Behind a locker door: the world is dulled, your own body is not. */
  public setEnclosed(enclosed: boolean): void {
    this.enclosed = enclosed;
  }

  public setRoom(room: Room): void {
    if (room === this.room) return;
    this.room = room;
    if (this.reverbSend && this.ctx) {
      this.reverbSend.gain.setTargetAtTime(ROOM_ECHO[room], this.ctx.currentTime, 0.4);
    }
  }

  public setOcclusion(test: (from: THREE.Vector3, to: THREE.Vector3) => number): void {
    this.occlusion = test;
  }

  /** Turns the whole game down behind the pause menu. */
  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.setMasterVolume(this.masterVolume);
  }

  private applyEarFilter(): void {
    if (!this.ctx || !this.muffleFilter || !this.worldBus) return;
    const now = this.ctx.currentTime;
    if (!this.earStolen) {
      // Gently darken world highs when Sightjacking with Q even if Ear intact
      const clear = 22000 - this.syncFocus * 18500;
      const freq = this.enclosed ? Math.min(clear, 2600) : clear;
      this.muffleFilter.frequency.setTargetAtTime(freq, now, 0.14);
      this.muffleFilter.Q.setTargetAtTime(0.7 + this.syncFocus * 1.1, now, 0.14);
      const inside = this.enclosed ? 0.85 : 1;
      this.worldBus.gain.setTargetAtTime((1.0 - this.syncFocus * 0.25) * inside, now, 0.14);
    } else {
      const freq = 260 + this.syncFocus * 1050;
      const vol = 0.2 + this.syncFocus * 0.28;
      this.muffleFilter.frequency.setTargetAtTime(freq, now, 0.12);
      this.muffleFilter.Q.setTargetAtTime(2.3, now, 0.12);
      this.worldBus.gain.setTargetAtTime(vol, now, 0.12);
    }
  }

  private async loadBuffer(file: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    if (this.buffers.has(file)) return this.buffers.get(file)!;
    if (this.loading.has(file)) return this.loading.get(file)!;

    const p = (async () => {
      try {
        const res = await fetch(`./assets/audio/${file}`);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const buf = await this.ctx!.decodeAudioData(arr);
        this.buffers.set(file, buf);
        return buf;
      } catch {
        return null;
      } finally {
        this.loading.delete(file);
      }
    })();

    this.loading.set(file, p);
    return p;
  }

  /** Fetches the short sounds a few at a time, so the first footstep or door is not heard late. */
  private async preloadShots(): Promise<void> {
    const files = PRELOAD_WAVS.map((name) => soundFile(name));
    for (const [name, takes] of Object.entries(SOUND_TAKES)) {
      for (let take = 1; take <= takes; take++) files.push(soundFile(name, take));
    }
    // Footsteps first: they are heard the moment you can move.
    files.sort((a, b) => Number(b.startsWith('step')) - Number(a.startsWith('step')));
    const next = async (): Promise<void> => {
      for (let file = files.shift(); file; file = files.shift()) await this.loadBuffer(file);
    };
    await Promise.all(Array.from({ length: 6 }, next));
  }

  /** A random take of the sound, never the same one twice in a row. */
  private pickFile(name: string): string {
    const takes = SOUND_TAKES[name] ?? 1;
    if (takes === 1) return soundFile(name);
    const last = this.lastTake.get(name) ?? 0;
    let take = 1 + Math.floor(Math.random() * (last ? takes - 1 : takes));
    if (last && take >= last) take++;
    this.lastTake.set(name, take);
    return soundFile(name, take);
  }

  private loopSource(name: string, buf: AudioBuffer): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const seconds = SOUND_LOOPS[name];
    if (seconds) {
      src.loopStart = LOOP_PAD;
      src.loopEnd = LOOP_PAD + seconds;
    }
    return src;
  }

  private async startLoops(): Promise<void> {
    if (!this.ctx || !this.worldBus || !this.internalBus) return;
    for (const def of LOOP_FILES) {
      const gain = this.ctx.createGain();
      gain.gain.value = 0.0001;
      gain.connect(def.bypassMuffle ? this.internalBus : this.worldBus);
      const entry: LoopEntry = {
        source: null,
        gain,
        target: 0,
        current: 0,
        bypassMuffle: def.bypassMuffle,
      };
      this.loops.set(def.name, entry);
      void this.loadBuffer(soundFile(def.name)).then((buf) => {
        if (!buf || !this.ctx) return;
        const src = this.loopSource(def.name, buf);
        src.connect(entry.gain);
        src.start(0);
        entry.source = src;
      });
    }
  }

  public setLoop(name: string, targetVol: number): void {
    const entry = this.loops.get(name);
    if (entry) {
      entry.target = Math.max(0, Math.min(1, targetVol));
    }
  }

  public stopAllLoops(): void {
    for (const [name, entry] of this.loops.entries()) {
      if (name === 'tinnitus' && this.earStolen) continue;
      entry.target = 0;
    }
  }

  public update(dt: number): void {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    const k = Math.min(1, dt * 2.8);
    for (const entry of this.loops.values()) {
      entry.current += (entry.target - entry.current) * k;
      entry.gain.gain.setTargetAtTime(Math.max(0.0001, entry.current), now, 0.05);
    }

    this.updateEmitters(dt);

    // Modulate dark sub-drone & bowed-metal dissonance with fear!
    if (this.subGain && this.subOscB) {
      const subVol = 0.04 + this.fearLevel * 0.1;
      this.subGain.gain.setTargetAtTime(subVol, now, 0.18);
      this.subOscB.frequency.setTargetAtTime(42.3 + this.fearLevel * 2.8, now, 0.2);
    }
    if (this.eerieGain && this.eerieOsc) {
      const eerieVol = this.fearLevel > 0.18 ? (this.fearLevel - 0.18) * 0.075 : 0.0001;
      this.eerieGain.gain.setTargetAtTime(eerieVol, now, 0.25);
      this.eerieOsc.frequency.setTargetAtTime(
        155.56 + Math.sin(now * 0.7) * 4.5 + this.fearLevel * 28,
        now,
        0.15
      );
    }

    // Modulate Sightjack psychic hum & rising overload tritone pitch!
    if (this.sightjackGain && this.sightjackOscA && this.sightjackOscB) {
      const sjVol = this.syncFocus > 0.05 ? 0.055 * this.syncFocus + this.syncOverload * 0.095 : 0.0001;
      this.sightjackGain.gain.setTargetAtTime(sjVol, now, 0.08);
      this.sightjackOscA.frequency.setTargetAtTime(108 + this.syncOverload * 38, now, 0.1);
      this.sightjackOscB.frequency.setTargetAtTime(153 + this.syncOverload * 78, now, 0.1);
    }

    // Sparse mysterious echoing notes during calm eerie exploration
    if (this.fearLevel < 0.35 && this.syncFocus < 0.2) {
      this.mysteryNoteTimer -= dt;
      if (this.mysteryNoteTimer <= 0) {
        this.mysteryNoteTimer = 11 + Math.random() * 14;
        this.playMysteryNote();
      }
    }
  }

  /** Plays a one-shot through whatever `route` builds between it and the bus. */
  private start(name: string, volume: number, pitch: number, route: (gain: GainNode) => void): void {
    if (!this.ctx) return;
    const asked = this.ctx.currentTime;
    void this.loadBuffer(this.pickFile(name)).then((buf) => {
      // A sound that took this long to arrive no longer belongs to what is on screen.
      if (!buf || !this.ctx || this.ctx.currentTime - asked > 1.5) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = Math.max(0.3, Math.min(2.5, pitch));
      const gain = this.ctx.createGain();
      gain.gain.value = Math.max(0.001, Math.min(0.85, volume * 0.72));
      src.connect(gain);
      route(gain);
      src.start(0);
    });
  }

  public play(name: string, volume = 0.8, pitch = 1.0, bypassMuffle = false, pan = 0): void {
    this.start(name, volume, pitch, (gain) => {
      const panner = this.ctx!.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      gain.connect(panner);
      panner.connect(bypassMuffle ? this.internalBus! : this.worldBus!);
    });
  }

  /**
   * HIJACKED EAR ACOUSTIC ECHO:
   * Sounds YOU make echo back through the Entity's ear canal with stereo direction & distance delay!
   */
  public playHijackedEcho(
    name: string,
    distanceToEntity: number,
    baseVol = 0.75,
    pitch = 1.0,
    entityPos?: THREE.Vector3
  ): void {
    if (!this.earStolen || !this.ctx || !this.echoBus) return;
    if (distanceToEntity > 28) return;

    const delaySec = Math.max(0.035, Math.min(0.68, distanceToEntity / 28.0));
    const closeness = Math.max(0.18, 1.0 - distanceToEntity / 28.0);
    const vol = baseVol * closeness * (0.68 + this.syncFocus * 0.42);
    const stereoPan = entityPos ? this.computeStereoPan(entityPos) : 0;

    void this.loadBuffer(this.pickFile(name)).then((buf) => {
      if (!buf || !this.ctx || !this.echoBus) return;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = Math.max(0.5, Math.min(2.0, pitch * 0.95));
      const gain = this.ctx.createGain();
      gain.gain.value = Math.max(0.02, Math.min(0.9, vol));
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = stereoPan;
      src.connect(gain);
      gain.connect(panner);
      panner.connect(this.echoBus);
      src.start(this.ctx.currentTime + delaySec);
    });
  }

  /** Computes realistic left/right stereo pan (-1..+1) relative to where the player is facing! */
  private computeStereoPan(sourcePos: THREE.Vector3): number {
    const dx = sourcePos.x - this.listenerPos.x;
    const dz = sourcePos.z - this.listenerPos.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.15) return 0;
    const rightX = Math.cos(this.listenerYaw);
    const rightZ = -Math.sin(this.listenerYaw);
    const dot = (dx / len) * rightX + (dz / len) * rightZ;
    return Math.max(-0.92, Math.min(0.92, dot * 0.92));
  }

  /** Where a point in the world lies from your head: x to the right, z behind you. */
  private placeInHead({ panner, balance }: Placement, sourcePos: THREE.Vector3, now?: number): void {
    const dx = sourcePos.x - this.listenerPos.x;
    const dz = sourcePos.z - this.listenerPos.z;
    const sin = Math.sin(this.listenerYaw);
    const cos = Math.cos(this.listenerYaw);
    // Right on top of you a direction means nothing, so it settles in front.
    const x = dx * cos - dz * sin;
    const z = Math.hypot(dx, dz) < 0.3 ? -0.3 : dx * sin + dz * cos;
    const side = this.computeStereoPan(sourcePos) * 0.6;
    if (now === undefined) {
      balance.pan.value = side;
      panner.positionX.value = x;
      panner.positionZ.value = z;
    } else {
      balance.pan.setTargetAtTime(side, now, 0.05);
      panner.positionX.setTargetAtTime(x, now, 0.05);
      panner.positionZ.setTargetAtTime(z, now, 0.05);
    }
  }

  private makePlacement(): Placement {
    const panner = this.ctx!.createPanner();
    panner.panningModel = 'HRTF';
    panner.rolloffFactor = 0; // distance is handled by the gains here
    const balance = this.ctx!.createStereoPanner();
    panner.connect(balance);
    return { panner, balance };
  }

  /** Walls take the edge off a sound, and so does having it behind you; its low end still comes through. */
  private muffleHz(blocked: number, sourcePos: THREE.Vector3): number {
    const dx = sourcePos.x - this.listenerPos.x;
    const dz = sourcePos.z - this.listenerPos.z;
    const behind = (dx * Math.sin(this.listenerYaw) + dz * Math.cos(this.listenerYaw)) / (Math.hypot(dx, dz) || 1);
    return 16000 * Math.pow(0.05, blocked) * (1 - Math.max(0, behind) * 0.6);
  }

  /** A sound at a place: fades with distance, comes from its direction, and is dulled by walls in between. */
  public play3D(
    name: string,
    sourcePos: THREE.Vector3,
    listenerPos: THREE.Vector3,
    maxDist = 22,
    baseVol = 0.9,
    pitch = 1.0
  ): void {
    const dist = Math.hypot(sourcePos.x - listenerPos.x, sourcePos.z - listenerPos.z);
    if (dist > maxDist) return;
    const atten = Math.pow(1 - dist / maxDist, 1.45);
    const leakBypass = this.earStolen && this.syncFocus > 0.35;
    const blocked = leakBypass ? 0 : this.occlusion(sourcePos, listenerPos);
    const at = sourcePos.clone();
    this.start(name, baseVol * atten * (leakBypass ? 0.88 : 1.0) * (1 - blocked * 0.3) * 1.25, pitch, (gain) => {
      const muffle = this.ctx!.createBiquadFilter();
      muffle.type = 'lowpass';
      muffle.frequency.value = this.muffleHz(blocked, at);
      const place = this.makePlacement();
      this.placeInHead(place, at);
      gain.connect(muffle);
      muffle.connect(place.panner);
      place.balance.connect(leakBypass ? this.internalBus! : this.worldBus!);
    });
  }

  /** Replaces everything that makes a steady sound in the world. */
  public setEmitters(emitters: Emitter[]): void {
    for (const def of [...this.live.keys()]) this.stopEmitter(def);
    this.emitters = emitters;
    this.emitterTimer = 0;
  }

  private stopEmitter(def: Emitter): void {
    const node = this.live.get(def);
    if (!node || !this.ctx) return;
    this.live.delete(def);
    node.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.15);
    node.source.stop(this.ctx.currentTime + 1);
  }

  /** Starts emitters you come near, moves the ones playing and stops the ones you left behind. */
  private updateEmitters(dt: number): void {
    if (!this.ctx || !this.worldBus) return;
    this.emitterTimer -= dt;
    if (this.emitterTimer > 0) return;
    this.emitterTimer = 0.1;
    const now = this.ctx.currentTime;
    for (const def of this.emitters) {
      const dist = Math.hypot(def.pos.x - this.listenerPos.x, def.pos.z - this.listenerPos.z);
      const audible = dist < def.range && (!def.when || def.when());
      let node = this.live.get(def);
      if (!audible) {
        if (node) this.stopEmitter(def);
        continue;
      }
      if (!node) {
        const buf = this.buffers.get(soundFile(def.loop));
        if (!buf) {
          void this.loadBuffer(soundFile(def.loop));
          continue;
        }
        const gain = this.ctx.createGain();
        gain.gain.value = 0.0001;
        const muffle = this.ctx.createBiquadFilter();
        muffle.type = 'lowpass';
        const place = this.makePlacement();
        this.placeInHead(place, def.pos);
        const source = this.loopSource(def.loop, buf);
        source.connect(gain);
        gain.connect(muffle);
        muffle.connect(place.panner);
        place.balance.connect(this.worldBus);
        // Two lamps humming in step would sound like one.
        source.start(0, LOOP_PAD + Math.random() * SOUND_LOOPS[def.loop]);
        node = { def, gain, muffle, place, source };
        this.live.set(def, node);
      }
      const blocked = this.occlusion(def.pos, this.listenerPos);
      const volume = def.volume * Math.pow(1 - dist / def.range, 1.45) * (1 - blocked * 0.4);
      node.gain.gain.setTargetAtTime(Math.max(0.0001, volume), now, 0.12);
      node.muffle.frequency.setTargetAtTime(this.muffleHz(blocked, def.pos), now, 0.12);
      this.placeInHead(node.place, def.pos, now);
    }
  }
}
