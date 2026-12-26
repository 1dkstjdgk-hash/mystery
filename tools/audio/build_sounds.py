"""Builds the game's recorded sound effects from free source recordings.

    python build_sounds.py SOURCE_DIR ../../public/assets/audio ../../src/soundBank.ts

SOURCE_DIR holds meta/ and cc0/ as fetched by fetch_sources.py. Every one-shot is trimmed, filtered and
levelled; every loop is crossfaded into itself. Needs numpy, scipy and soundfile.
"""
import sys
from pathlib import Path

import numpy as np
import scipy.signal as sig
import soundfile as sf

SR = 44100
PAD = 0.1  # seconds of wrapped audio on both sides of a loop, so MP3 encoder delay cannot open a gap

src_dir, out_dir, bank_file = (Path(p) for p in sys.argv[1:4])
rng = np.random.default_rng(307)
used = set()


# ---------------------------------------------------------------- operations
def load(name, a=0.0, b=None, stereo=False):
    folder = 'meta' if (src_dir / 'meta' / f'{name}.ogg').exists() else 'cc0'
    path = next((src_dir / folder / f'{name}{ext}' for ext in ('.ogg', '.wav')
                 if (src_dir / folder / f'{name}{ext}').exists()), None)
    if path is None:
        raise FileNotFoundError(name)
    used.add(f'{folder}/{path.name}')
    x, sr = sf.read(path, always_2d=True)
    x = x[int(a * sr):int(b * sr) if b else None]
    if sr != SR:
        x = sig.resample_poly(x, SR, sr, axis=0)
    if stereo:
        return np.repeat(x, 2, axis=1) if x.shape[1] == 1 else x[:, :2]
    return x.mean(1)


def flt(x, kind, hz, order=2):
    return sig.sosfilt(sig.butter(order, hz, kind, fs=SR, output='sos'), x, axis=0)


def lp(x, hz):
    return flt(x, 'low', hz)


def hp(x, hz):
    return flt(x, 'high', hz)


def pitch(x, k):
    """Plays x at k times the speed: lower and longer below 1."""
    n = int(len(x) / k)
    t = np.linspace(0, len(x) - 1, n)
    if x.ndim == 1:
        return np.interp(t, np.arange(len(x)), x)
    return np.stack([np.interp(t, np.arange(len(x)), c) for c in x.T], 1)


def unit(x):
    return x / (np.abs(x).max() + 1e-9)


def mix(*layers):
    """Layers are (signal, gain, start second); each signal is peak-normalised first."""
    n = max(int(at * SR) + len(x) for x, _, at in layers)
    out = np.zeros(n)
    for x, gain, at in layers:
        i = int(at * SR)
        out[i:i + len(x)] += unit(x) * gain
    return out


def fade(x, a=0.004, b=0.04):
    x = x.copy()
    na, nb = max(1, int(a * SR)), max(1, min(len(x), int(b * SR)))
    shape = (-1,) + (1,) * (x.ndim - 1)
    x[:na] *= np.linspace(0, 1, na).reshape(shape)
    x[-nb:] *= (np.cos(np.linspace(0, np.pi, nb)) * 0.5 + 0.5).reshape(shape)
    return x


def trim(x, floor=0.02):
    """Cuts silence so a sound starts the moment it is triggered."""
    loud = np.where(np.abs(x) > np.abs(x).max() * floor)[0]
    return x[max(0, loud[0] - int(0.003 * SR)):loud[-1] + int(0.05 * SR)]


def loudness(x, win=0.05):
    m = x if x.ndim == 1 else x.mean(1)
    n = max(1, int(win * SR))
    return np.sqrt(np.convolve(m ** 2, np.ones(n) / n, 'same').max())


def level(x, target):
    """Sets the loudest 50 ms to `target` RMS, bending peaks instead of clipping them."""
    x = x * (target / (loudness(x) + 1e-9))
    return np.tanh(x / 0.95) * 0.95


def noise(sec):
    return rng.standard_normal(int(sec * SR))


# ---------------------------------------------------------------- output
shots, loops = {}, {}


def write(name, x):
    sf.write(out_dir / f'{name}.mp3', np.clip(x, -0.98, 0.98), SR, format='MP3',
             subtype='MPEG_LAYER_III', compression_level=0.45)


def shot(name, target, *takes, tail=0.05):
    shots[name] = len(takes)
    for i, x in enumerate(takes, 1):
        write(f'{name}_{i}', level(fade(trim(hp(x, 45)), b=tail), target))


def loop(name, target, x, seconds, cross=1.0):
    n, c = int(seconds * SR), int(cross * SR)
    assert len(x) >= n + c, (name, len(x) / SR)
    head = x[:n + c].copy()
    w = np.linspace(0, np.pi / 2, c)
    if x.ndim == 2:
        w = w[:, None]
    body = head[:n].copy()
    body[:c] = head[:c] * np.sin(w) + head[n:n + c] * np.cos(w)
    m = body if body.ndim == 1 else body.mean(1)
    body = body * (target / np.sqrt((m ** 2).mean()))
    body = np.tanh(body / 0.95) * 0.95
    p = int(PAD * SR)
    write(name, np.concatenate([body[-p:], body, body[:p]]))
    loops[name] = seconds


FEET = 'FEETHmn_Shoe{}_OS_0{}'
WM = '100-CC0-wood-metal-SFX__'
C1 = '100-CC0-SFX__'
C2 = '100-cc0-sfx-2__sfx100v2_'
WATER = '40-cc0-water-splash-slime-sfx__'
RPG = 'kenney_rpgaudio__Audio__'
IMP = 'kenney_impactsounds__Audio__'
R5 = range(1, 6)


def feet(kind, i):
    return trim(load(FEET.format(kind, i)))


# ---------------------------------------------------------------- your footsteps (bare feet: dull, close)
pad = [load(f'{IMP}footstep_carpet_00{i}') for i in (0, 1, 3, 1, 0)]
shot('step', 0.15, *[mix((lp(feet('ConcreteWalk', i), 1700), 1, 0), (pad[i - 1], 0.5, 0)) for i in R5])
shot('step_run', 0.2, *[mix((lp(feet('ConcreteRun', i), 2600), 1, 0), (pad[i - 1], 0.5, 0)) for i in R5])
wade = ['splash_02', 'splash_03', 'splash_13', 'splash_06', 'splash_12']
wade_run = ['splash_08', 'splash_14', 'splash_15', 'splash_05', 'splash_11']
shot('step_wet', 0.15, *[mix((lp(feet('ConcreteWalk', i), 1700), 0.8, 0),
                             (lp(trim(load(WATER + w)), 5200), 0.55, 0.01)) for i, w in zip(R5, wade)])
shot('step_wet_run', 0.2, *[mix((lp(feet('ConcreteRun', i), 2600), 0.8, 0),
                                (lp(trim(load(WATER + w)), 6500), 0.8, 0.01)) for i, w in zip(R5, wade_run)])
shot('step_wood', 0.16, *[lp(feet('WoodWalk', i), 3200) for i in R5])
shot('step_wood_run', 0.21, *[lp(feet('WoodRun', i), 4200) for i in R5])
shot('step_out', 0.13, *[mix((lp(feet('DirtWalk', i), 5200), 1, 0),
                             (lp(feet('GrassWalk', i), 4200), 0.45, 0)) for i in R5])
shot('step_out_run', 0.18, *[mix((lp(feet('DirtRun', i), 6000), 1, 0),
                                 (lp(feet('GrassRun', i), 5000), 0.45, 0)) for i in R5])

# ---------------------------------------------------------------- its footsteps (heavier, slower, harder)
thump = [lp(load(f'FGHTImpt_Kick_OS_0{i}', 0, 0.35), 130) for i in R5]
shot('ghost_step', 0.2, *[mix((pitch(feet('ConcreteWalk', i), 0.8), 1, 0),
                              (thump[i - 1], 0.6, 0.01)) for i in R5])
shot('ghost_run', 0.24, *[mix((pitch(feet('ConcreteRun', i), 0.84), 1, 0),
                              (thump[i - 1], 0.8, 0)) for i in R5])
drag = load('WOODFric_LargeWoodMetalDrag_OS_01')
shot('ghost_drag', 0.18, *[lp(hp(drag[int(a * SR):int((a + 0.62) * SR)], 90), 1500)
                           * np.hanning(int(0.62 * SR)) for a in (0.2, 0.95, 1.7)], tail=0.2)

# ---------------------------------------------------------------- doors, lockers, drawers
knob, knob2 = load('DOORHdwr_OfficeDoorKnob_OS_01'), load('DOORHdwr_FrontDoorKnob_OS_01')
creak = [load(f'{RPG}creak{i}') for i in (1, 2, 3)]
shot('door', 0.17,
     mix((knob[:int(0.3 * SR)], 0.55, 0), (load('DOORWood_FrontDoorOpen_OS_01'), 0.8, 0.22),
         (lp(pitch(creak[0], 0.72), 3200), 0.55, 0.42)),
     mix((knob2[:int(0.32 * SR)], 0.5, 0), (load('DOORWood_FrontDoorOpen_OS_01'), 0.75, 0.24),
         (lp(pitch(creak[1], 0.66), 3000), 0.6, 0.4)), tail=0.2)
shot('door_shut', 0.2,
     mix((load('DOORWood_FrontDoorClose_OS_01'), 1, 0), (thump[0], 0.5, 0.12)),
     mix((load('DOORWood_OfficeDoorClose_OS_01'), 1, 0), (thump[3], 0.4, 0.1)), tail=0.2)
squeal = [load(f'METLFric_ScratchCreepy_OS_0{i}') for i in (1, 2)]
shot('door_iron', 0.2,
     mix((load('MECHLvr_LeverPull_OS_04'), 0.55, 0), (load('DOORMetl_HatchOpen_OS_01'), 1, 0.42),
         (lp(pitch(squeal[0], 0.62), 2200)[:int(1.9 * SR)], 0.4, 0.7)), tail=0.6)
shot('locked', 0.13, knob, knob2, pitch(knob, 0.92))
shot('knob_slow', 0.1, pitch(knob, 0.55), tail=0.3)
shot('unlock', 0.14, load('MECHLock_DoorUnlockKey_OS_03', 0.1, 1.9), load('MECHLock_DoorUnlockKey_OS_02', 0.2, 1.5))
shot('locker', 0.17,
     mix((load(WM + 'metal_open_01'), 0.9, 0), (lp(pitch(creak[2], 0.8), 3500), 0.4, 0.2)),
     mix((load(WM + 'lock_open_01'), 0.6, 0), (load(WM + 'metal_sheet_06'), 0.7, 0.3)), tail=0.15)
shot('locker_shut', 0.17,
     mix((load(WM + 'metal_close_01'), 0.9, 0), (load(WM + 'metal_sheet_03'), 0.4, 0.05)),
     mix((load(WM + 'metal_slam_01'), 0.9, 0), (load(WM + 'metal_sheet_02'), 0.35, 0.05)), tail=0.15)
sheets = [load(f'{WM}metal_sheet_0{i}') for i in (1, 2, 5, 3)]
shot('locker_rattle', 0.18,
     mix((knob, 0.6, 0), (sheets[0], 0.8, 0.1), (sheets[1], 0.7, 0.29), (sheets[2], 0.9, 0.46), (sheets[3], 0.8, 0.7)),
     mix((knob2, 0.6, 0), (sheets[1], 0.8, 0.06), (sheets[2], 0.9, 0.24), (sheets[0], 0.7, 0.52)), tail=0.15)
roll = hp(load('DOORSlid_SlidingDoorOpen_OS_01'), 90)
shot('drawer_steel', 0.21,
     mix((load('MECHLvr_LeverPull_OS_04'), 0.6, 0), (lp(roll, 3800), 0.7, 0.4), (load(C1 + 'metal_12'), 0.9, 1.75)),
     mix((load('MECHLvr_LeverPull_OS_03', 0.2), 0.6, 0), (lp(pitch(roll, 0.9), 3400), 0.7, 0.35),
         (load('METLImpt_MetalHitSurface_OS_01'), 0.9, 1.9)), tail=0.4)

# ---------------------------------------------------------------- hands: machinery, pick-ups, paper, cloth
zap = [sig.lfilter([1], [1, -0.4], np.tanh(hp(noise(d), 1800) * 2)) *
       np.repeat(rng.random(int(d * 160) + 1) > 0.45, SR // 160 + 1)[:int(d * SR)] *
       np.exp(-np.linspace(0, 5, int(d * SR))) for d in (0.35, 0.5, 0.28)]
shot('spark', 0.1, *[lp(z, 7500) for z in zap])
shot('lever', 0.17, *[load(f'MECHLvr_LeverPull_OS_0{i}') for i in (1, 2, 6)])
shot('breaker', 0.23,
     *[mix((load('METLHndl_ElectricBoxOpen_OS_01'), 0.45, 0), (load(f'MECHLvr_LeverPull_OS_0{i}'), 1, 0.7),
           (lp(zap[z], 6000), 0.35, 0.95 + d), (thump[z], 0.7, 1.0 + d))
       for i, z, d in ((2, 0, 0), (5, 1, -0.2), (1, 2, 0.2))], tail=0.3)
valve = load('WATRPlmb_ValveTurn_OS_01')
shot('valve_turn', 0.14, *[mix((pitch(valve, k), 0.9, 0), (lp(pitch(squeal[j], 0.8), 2600)[:int(0.8 * SR)], s, 0.05))
                           for k, j, s in ((0.85, 0, 0.3), (0.74, 1, 0.22), (0.94, 0, 0.2))], tail=0.2)
shot('water_stop', 0.17, mix((pitch(load('WATRPlmb_FaucetOff_OS_01'), 0.6), 0.8, 0),
                             (lp(load('METLImpt_MetalHitSurface_OS_01'), 700), 0.9, 1.0),
                             (lp(load('METLImpt_MetalHitSurface_OS_01'), 500), 0.5, 1.5)), tail=0.5)
shot('ladder', 0.14, mix(*[(lp(feet('MetalWalk', i), 5000), 0.7 + 0.06 * i, 0.44 * k)
                           for k, i in enumerate((1, 3, 2, 5, 4))]), tail=0.3)
shot('stairs', 0.13, mix(*[(lp(feet('ConcreteWalk', i), 2400 - 260 * k), 1 - 0.14 * k, 0.48 * k)
                           for k, i in enumerate((1, 2, 3, 4, 5))]), tail=0.3)
shot('paper', 0.1, load('bb_-_Books_Paper_Writing_(Jan_2021)__Page_Turn_1', 0.3, 2.2),
     load('bb_-_Books_Paper_Writing_(Jan_2021)__Page_Turn_2', 0.3, 2.2),
     load('bb_-_Books_Paper_Writing_(Jan_2021)__Page_Turn_3', 0.3, 2.0), tail=0.25)
shot('paper_crumple', 0.1, load('PAPRHndl_PaperCrumple_OS_01', 0.15, 1.7), tail=0.3)
shot('notebook', 0.1, load(RPG + 'bookFlip1'), load(RPG + 'bookFlip2'), load(RPG + 'bookFlip3'))
shot('pick_glass', 0.1, mix((load(IMP + 'impactGlass_light_001'), 0.8, 0), (load(WM + 'metal_hit_03'), 0.3, 0.06)),
     mix((load(IMP + 'impactGlass_light_003'), 0.8, 0), (load(WM + 'metal_hit_03'), 0.3, 0.05)))
shot('pick_key', 0.12, load(WM + 'keys_02'), load('OBJKey_KeyDrop_OS_01'))
shot('cloth', 0.09, *[lp(load(f'CLOTHMvmt_ClothingMovement_OS_0{i}'), 5000) for i in (1, 2, 3, 4)])
shot('bed', 0.11, mix((lp(load('CLOTHMvmt_ClothingMovement_OS_03'), 4500), 0.8, 0),
                      (lp(pitch(load(WM + 'metal_spring_01'), 0.6), 2600), 0.35, 0.25),
                      (lp(pitch(creak[0], 0.6), 1800), 0.4, 0.35),
                      (lp(load('CLOTHMvmt_ClothingMovement_OS_04'), 4500), 0.6, 0.8)), tail=0.3)
shot('knife', 0.1, load('Micro_Pack_-_Kitchen_Knives__Big_Knife_-_Unsheath_2'), tail=0.4)
shot('knife_drop', 0.15, mix((load('METLImpt_MetalObjDrop_OS_02'), 0.9, 0), (load('FOODTware_SpoonDrop_OS_01'), 0.5, 0.28)),
     tail=0.4)
shot('click', 0.09, load('MECHSwtch_SwitchSmallOn_OS_01'), load('MECHSwtch_SwitchSmallOff_OS_02'))
fire = load('fire_loop')
shot('ignite', 0.14, mix((lp(load('SWSH_Swoosh_OS_02'), 1600), 0.9, 0),
                         (fire[:int(1.8 * SR)] * np.exp(-np.linspace(0, 3, int(1.8 * SR))), 0.7, 0.15)), tail=0.6)

# ---------------------------------------------------------------- set pieces
groan = [load(f'METLFric_ScratchCreepyReverb_OS_0{i}') for i in (1, 2)]
shot('metal_groan', 0.17, *[mix((lp(pitch(g, 0.45), 1500), 1, 0),
                                (load(f'DSGNImpt_ImpactCreepyReverb_OS_0{i}'), 0.5, 0.2)) for i, g in enumerate(groan, 1)],
     tail=1.0)
shot('cable_snap', 0.24, mix((load('WEAPSwrd_SwordScrape_OS_02'), 0.6, 0), (load(WM + 'metal_falling_01'), 0.8, 0.12),
                             (load('DSGNImpt_ImpactCreepyReverb_OS_02'), 1, 0.35)), tail=0.8)
gate = load('DOORMetl_GarageDoorClose_OS_01', 5.4)
shot('gate_fall', 0.24, mix((lp(gate, 5000), 0.8, 0), (load('DOORMetl_HatchClose_OS_01'), 1, 3.1),
                            (load(WM + 'metal_falling_01'), 0.6, 3.25),
                            (load('DSGNImpt_ImpactCreepyReverb_OS_01'), 0.8, 3.2)), tail=1.0)
creaks = [load(f'WOODFric_CreaksCreepy_OS_0{i}') for i in (1, 2)]
shot('rope_creak', 0.09, lp(pitch(creaks[0][int(0.3 * SR):int(1.5 * SR)], 0.5), 1600),
     lp(pitch(creaks[1][int(0.4 * SR):int(1.6 * SR)], 0.5), 1400),
     lp(pitch(creaks[0][int(1.8 * SR):int(2.9 * SR)], 0.55), 1500), tail=0.5)
shot('plank_creak', 0.12, *[mix((lp(pitch(c, 0.7), 2600), 0.8, 0), (load(f'{WM}wood_cracking_0{i}'), s, 0.1))
                            for i, (c, s) in enumerate(zip(creak, (0.25, 0.15, 0.3)), 1)], tail=0.15)

# ---------------------------------------------------------------- voices and breath
hush = load('VOXWhsp_WhispersCreepy_OS_01')
shot('whisper', 0.09, hush[int(0.1 * SR):int(1.7 * SR)], hush[int(1.7 * SR):int(3.2 * SR)],
     pitch(hush[int(3.0 * SR):int(4.6 * SR)], 0.92), tail=0.35)
puff = load('HMNBrth_FemaleBreathing_OS_01')
shot('breath', 0.075, *[lp(pitch(puff[int(a * SR):int(b * SR)], 0.9), 5000) for a, b in ((0, 2.0), (1.9, 3.8), (3.8, 5.8))],
     tail=0.3)

# ---------------------------------------------------------------- things heard somewhere in the building
drops = load('water_drops')
peaks, _ = sig.find_peaks(np.convolve(np.abs(drops), np.ones(400) / 400, 'same'), distance=int(0.45 * SR))
peaks = sorted(peaks, key=lambda p: -np.abs(drops[p - 200:p + 200]).max())[:4]
shot('amb_drip', 0.1, *[drops[max(0, p - int(0.03 * SR)):p + int(0.5 * SR)] for p in peaks], tail=0.3)
shot('amb_pipe', 0.13,
     lp(pitch(load('METLImpt_MetalHitSurface_OS_01'), 0.6), 900),
     mix((lp(pitch(load(C1 + 'metal_10'), 0.7), 800), 1, 0), (lp(pitch(load(C1 + 'metal_10'), 0.7), 700), 0.6, 0.55)),
     lp(pitch(load(C1 + 'metal_08'), 0.55), 900), tail=0.4)
shot('amb_creak', 0.09, *[lp(pitch(c, 0.55), 1700) for c in creak], tail=0.3)
shot('amb_trolley', 0.1, lp(hp(load('Micro_Pack_-_Chairmat__Chair_Roll_1'), 90), 1800),
     lp(hp(load('Micro_Pack_-_Chairmat__Chair_Roll_3'), 90), 1800), tail=0.6)
shot('amb_chain', 0.08, lp(load('CHAINMvmt_ChainsCreepy_OS_01', 0.1, 3.2), 5000),
     lp(load('CHAINMvmt_ChainsCreepy_OS_02', 0.1, 2.8), 5000), tail=0.6)
shot('amb_moan', 0.07, lp(pitch(load('VOXFem_GroanCreepy_OS_01'), 0.85), 1100),
     lp(pitch(load('VOXMale_GroanCreepy_OS_01'), 0.9), 1000), tail=0.8)
shot('amb_branch', 0.1, load(WM + 'wood_cracking_02'), load(WM + 'wood_cracking_04'),
     mix((load(WM + 'wood_breaking_02'), 0.8, 0), (load(FEET.format('GrassWalk', 3)), 0.5, 0.2)))

# ---------------------------------------------------------------- loops: rooms, weather
room = lambda n: load(f'AMBHome_RoomTone_LOOP_0{n}', stereo=True)
sec = lambda x, s: x[:int(s * SR)]
u2 = lambda x: x / np.sqrt((x ** 2).mean())
loop('bed_ward', 0.05, u2(hp(sec(room(1), 14), 50)) + 0.5 * u2(lp(hp(load('MACHHvac_HVAC_LOOP_01', 0, 14, True), 60), 400)), 12)
loop('bed_morgue', 0.06, u2(hp(load('AMBInd_RoomToneMachineRoom_LOOP_01', 4, 20, True), 45))
     + 0.45 * u2(lp(load('MACHMisc_MachineHum_LOOP_02', 4, 20, True), 900)), 14)
loop('bed_drain', 0.05, u2(lp(load('WATRFlow_CreekInWoods_LOOP_01', 3, 17, True), 1300))
     + 0.7 * u2(hp(sec(room(2), 14), 50)), 12)
loop('wind', 0.06, hp(load('eerie_wind', 4, 22, True), 60), 16, 2)
loop('rain', 0.06, lp(load('RAIN_CityRain_LOOP_01', 5, 21, True), 9000), 14)
loop('rain_roof', 0.06, lp(load('RAINInt_ForestCabinRain_LOOP_01', 5, 21, True), 1500), 14)

# ---------------------------------------------------------------- loops: things that stand somewhere
loop('lamp_hum', 0.06, lp(hp(load('MACHMisc_MachineHum_LOOP_02', 2, 8), 180), 3500), 5)
loop('compressor', 0.09, hp(load('MACHMisc_MachineGeneric_LOOP_02', 3, 14), 45), 10)
loop('water_lap', 0.06, load('WATRLap_WaterLapping_LOOP_01', 6, 19), 12)
loop('water_rush', 0.09, lp(load('WATRFlow_River_LOOP_01', 6, 16), 3200), 9)
loop('drip', 0.035, load('water_drops', 0, 12), 11, 0.3)
loop('fire', 0.07, fire, 2.6, 0.3)
loop('ghost_breathing', 0.07, lp(pitch(load('HMNBrth_MaleBreathing_OS_01', 0.05, 7.6), 0.72), 2600), 9.6, 0.5)

# ---------------------------------------------------------------- loops: tension
loop('tension', 0.07, lp(hp(load('DSGNDron_DroneCreepy_OS_01', 5, 25), 60), 1800), 18, 2)
beat = 60 / 132
bars = np.zeros(int(beat * 18 * SR))
for b in range(18):
    for off, gain, k in ((0, 1.0, 0), (0.5, 0.45, 2), (0.75, 0.6 if b % 2 else 0, 3)):
        hit = lp(pitch(load(f'FGHTImpt_Kick_OS_0{k + 1}', 0, 0.5), 0.7), 1400)
        i = int((b + off) * beat * SR)
        hit = unit(hit)[:len(bars) - i] * gain
        bars[i:i + len(hit)] += hit
strings = np.concatenate([load(f'MUSCStr_StringsCreepy_OS_0{i}', 0.2, 3.4) for i in (1, 2)])
strings = hp(lp(pitch(strings, 0.72), 3200), 150)
strings = np.tile(strings, 2)[:len(bars)]
loop('chase_drums', 0.12, u2(bars) + 0.6 * u2(strings), beat * 16, beat)

# ---------------------------------------------------------------- the list the game reads
lines = ['// Written by tools/audio/build_sounds.py: do not edit by hand.', '',
         '/** Recorded one-shots and how many takes each has: name_1.mp3 to name_N.mp3. */',
         'export const SOUND_TAKES: Record<string, number> = {',
         *[f'  {k}: {v},' for k, v in sorted(shots.items())], '};', '',
         '/** Recorded loops and their length in seconds; the file has LOOP_PAD of wrapped audio on both sides. */',
         'export const SOUND_LOOPS: Record<string, number> = {',
         *[f'  {k}: {v:.4f},' for k, v in sorted(loops.items())], '};', '',
         f'export const LOOP_PAD = {PAD};', '']
bank_file.write_text('\n'.join(lines), encoding='utf-8')
files = list(out_dir.glob('*.mp3'))
unused = set((Path(__file__).parent / 'sources.txt').read_text(encoding='utf-8').split()[::2]) - used
if unused:
    print('listed in sources.txt but not used:', *sorted(unused))
print(len(shots), 'sounds,', sum(shots.values()), 'takes,', len(loops), 'loops,',
      round(sum(f.stat().st_size for f in files) / 1e6, 2), 'MB')
