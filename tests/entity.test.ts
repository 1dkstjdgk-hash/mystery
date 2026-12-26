import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { GameStateManager } from '../src/state';
import type { LockerSpot } from '../src/types';
import type { PlayerController } from '../src/player';
import type { AssetLibrary } from '../src/assets';
import type { HorrorAudio } from '../src/audio';

vi.mock('../src/entityMesh', () => {
  const makeRig = () => {
    const root = new THREE.Group();
    const eyeGroup = new THREE.Group();
    const earGroup = new THREE.Group();
    const flashlightGroup = new THREE.Group();
    flashlightGroup.visible = false; // hidden until stolen, as in the real rig
    const stolenSpot = new THREE.SpotLight();
    const stolenSpotTarget = new THREE.Object3D();
    flashlightGroup.add(stolenSpot, stolenSpotTarget);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.5, 0, 0.1, 1.0, 0], 3));
    const mistPoints = new THREE.Points(geo, new THREE.PointsMaterial());

    const parts: Record<string, THREE.Object3D> = {
      Body: new THREE.Group(),
      Head: new THREE.Group(),
      ArmL: new THREE.Group(),
      ArmR: new THREE.Group(),
      ForeL: new THREE.Group(),
      ForeR: new THREE.Group(),
      LegL: new THREE.Group(),
      LegR: new THREE.Group(),
      ShinL: new THREE.Group(),
      ShinR: new THREE.Group(),
      HandR: new THREE.Group(),
    };
    root.add(eyeGroup, earGroup, flashlightGroup, mistPoints);
    return {
      root,
      parts,
      grip: new THREE.Object3D(),
      bodyY: 1.02,
      setLiving: vi.fn(),
      eyeGroup,
      earGroup,
      flashlightGroup,
      faceMat: new THREE.MeshStandardMaterial(),
      mistPoints,
      stolenSpot,
      stolenSpotTarget,
    };
  };

  const makeShell = async () => ({
    group: new THREE.Group(),
    parts: {},
    grip: new THREE.Object3D(),
    torch: new THREE.Group(),
    mirrorLight: new THREE.PointLight(),
    materials: [new THREE.MeshStandardMaterial()],
    heartCore: new THREE.Sprite(),
    heartLight: new THREE.PointLight(),
    sightjackAura: new THREE.Group(),
    sightjackRing: new THREE.Mesh(new THREE.RingGeometry(), new THREE.MeshBasicMaterial()),
  });

  return {
    buildFacelessShadowEntity: async () => makeRig(),
    buildPatientDouble: async () => ({ ...makeRig(), carried: new THREE.Group() }),
    placeInHand: vi.fn(),
    buildSmoothPlayerShell: makeShell,
  };
});

import { UnknownEntity, type GridNav } from '../src/entity';

interface MockPlayer {
  pos: THREE.Vector3;
  yaw: number;
  eyeHeight: number;
  control: boolean;
  crouching: boolean;
  flashOn: boolean;
  hiddenLocker: LockerSpot | null;
  noiseLevel: number;
  lastNoisePos: THREE.Vector3;
  camera: THREE.PerspectiveCamera;
  forward: () => THREE.Vector3;
}

function createMockPlayer(pos = new THREE.Vector3(0, 0, 0)): MockPlayer {
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(pos.x, 1.62, pos.z);
  return {
    pos: pos.clone(),
    yaw: 0,
    eyeHeight: 1.62,
    control: true,
    crouching: false,
    flashOn: true,
    hiddenLocker: null,
    noiseLevel: 0,
    lastNoisePos: pos.clone(),
    camera: cam,
    forward: () => new THREE.Vector3(0, 0, -1),
  };
}

function createMockAudio(): HorrorAudio {
  return {
    play: vi.fn(),
    play3D: vi.fn(),
  } as unknown as HorrorAudio;
}

function createLocker(id: string, x: number, z: number): LockerSpot {
  return {
    id,
    pos: new THREE.Vector3(x, 0, z),
    exitPos: new THREE.Vector3(x, 0, z + 1.0),
    lookYaw: 0,
  };
}

async function createEntity(
  stolen: Array<'ear' | 'eye' | 'flashlight' | 'leg' | 'arm'> = [],
  kind: 'ghost' | 'man' = 'ghost'
) {
  const scene = new THREE.Scene();
  const state = new GameStateManager();
  state.data.stolenParts = [...stolen];
  const audio = createMockAudio();
  const assets = { instantiateModel: async () => new THREE.Group() } as unknown as AssetLibrary;
  const entity = new UnknownEntity(scene, assets, state, audio);
  await entity.setup(kind);
  entity.baseSpeed = 4.0;
  return { entity, state, audio };
}

function step(
  entity: UnknownEntity,
  player: MockPlayer,
  nav: GridNav,
  seconds: number,
  dt = 0.05
): void {
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i++) {
    entity.update(dt, player as unknown as PlayerController, nav, (i + 1) * dt);
  }
}

const openNav: GridNav = {
  cellSize: 2,
  findPath: (_from, to) => [_from.clone(), to.clone()],
  isLineOfSightClear: () => true,
};

describe('UnknownEntity vision', () => {
  it('cannot see a player 4m behind while patrolling', async () => {
    const { entity } = await createEntity();
    entity.waypoints = [new THREE.Vector3(0, 0, 20), new THREE.Vector3(0, 0, 30)];
    // Entity at origin facing +Z (yaw = 0)
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(0, 0, 10));
    const player = createMockPlayer(new THREE.Vector3(0, 0, -4));

    step(entity, player, openNav, 0.2);
    expect(entity.mode).toBe('patrol');
  });

  it('cannot see a player 4m away outside the ±60° cone, but sees inside front cone', async () => {
    const { entity } = await createEntity();
    const onAlert = vi.fn();
    entity.onAlert(onAlert);
    entity.waypoints = [new THREE.Vector3(0, 0, 20)];
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(0, 0, 10));

    // 75° off-axis at 4m -> outside ±60°
    const sideAngle = (75 * Math.PI) / 180;
    const player = createMockPlayer(
      new THREE.Vector3(Math.sin(sideAngle) * 4, 0, Math.cos(sideAngle) * 4)
    );
    step(entity, player, openNav, 0.1);
    expect(entity.mode).toBe('patrol');

    // Straight ahead at 6m -> inside ±60° and within 9.0 * 1.4 = 12.6m
    player.pos.set(0, 0, 6);
    step(entity, player, openNav, 0.1);
    expect(entity.mode).toBe('chase');
    expect(onAlert).toHaveBeenCalledWith('sight');
  });

  it('detects behind within 2.4m standing and 1.5m crouching, unless blocked by wall', async () => {
    const { entity } = await createEntity();
    entity.waypoints = [new THREE.Vector3(0, 0, 20)];

    // Crouched at 2.0m behind -> undetected (> 1.5m)
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(0, 0, 10));
    const player = createMockPlayer(new THREE.Vector3(0, 0, -2.0));
    player.crouching = true;
    step(entity, player, openNav, 0.05);
    expect(entity.mode).toBe('patrol');

    // Standing at 2.0m behind -> detected (<= 2.4m)
    player.crouching = false;
    step(entity, player, openNav, 0.05);
    expect(entity.mode).toBe('chase');

    // Crouched at 1.2m behind -> detected (<= 1.5m)
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(0, 0, 10));
    player.crouching = true;
    player.pos.set(0, 0, -1.2);
    step(entity, player, openNav, 0.05);
    expect(entity.mode).toBe('chase');

    // Wall blocks even at 1.0m behind
    const wallNav: GridNav = { ...openNav, isLineOfSightClear: () => false };
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(0, 0, 10));
    player.crouching = false;
    player.pos.set(0, 0, -1.0);
    step(entity, player, wallNav, 0.1);
    expect(entity.mode).toBe('patrol');
  });

  it('preserves flashlight, eye-stolen, and crouch sight distance multipliers', async () => {
    // No eye, flashlight OFF, standing: 9.0 * 0.45 = 4.05m
    const { entity } = await createEntity();
    entity.waypoints = [new THREE.Vector3(0, 0, 30)];
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(0, 0, 10));
    const player = createMockPlayer(new THREE.Vector3(0, 0, 5.0));
    player.flashOn = false;
    step(entity, player, openNav, 0.05);
    expect(entity.mode).toBe('patrol');

    // Turn flashlight ON: 9.0 * 1.4 = 12.6m -> seen at 11m, unseen at 14m
    player.flashOn = true;
    player.pos.set(0, 0, 14.0);
    step(entity, player, openNav, 0.05);
    expect(entity.mode).toBe('patrol');
    player.pos.set(0, 0, 11.0);
    step(entity, player, openNav, 0.05);
    expect(entity.mode).toBe('chase');

    // Eye stolen + flashlight ON: 15.5 * 1.4 = 21.7m -> seen at 18m
    const { entity: eyeEntity } = await createEntity(['eye']);
    eyeEntity.waypoints = [new THREE.Vector3(0, 0, 30)];
    eyeEntity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(0, 0, 10));
    player.pos.set(0, 0, 18.0);
    step(eyeEntity, player, openNav, 0.05);
    expect(eyeEntity.mode).toBe('chase');
  });
});

describe('UnknownEntity losing sight and search', () => {
  it('goes to last seen position when player hides around a corner, searches ~3s, then returns to patrol', async () => {
    const { entity } = await createEntity();
    entity.waypoints = [new THREE.Vector3(-20, 0, 0), new THREE.Vector3(-20, 0, 10)];
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(0, 0, 10));

    let losClear = true;
    const nav: GridNav = {
      cellSize: 2,
      findPath: (from, to) => [from.clone(), to.clone()],
      isLineOfSightClear: () => losClear,
    };

    const player = createMockPlayer(new THREE.Vector3(0, 0, 5));
    // Spot player at (0, 0, 5)
    step(entity, player, nav, 0.15);
    expect(entity.mode).toBe('chase');

    // Player ducks around a corner to (10, 0, 5) out of sight
    losClear = false;
    player.pos.set(10, 0, 5);

    // Move toward lastSeenPos (0, 0, 5), should NOT drift toward x=10
    step(entity, player, nav, 1.8);
    expect(entity.group.position.x).toBeLessThan(1.0);
    expect(entity.group.position.z).toBeGreaterThan(3.5);
    expect(entity.mode).toBe('chase');

    // Wait through ~3s search at lastSeenPos -> returns to patrol
    step(entity, player, nav, 3.6);
    expect(entity.mode).toBe('patrol');
    expect(entity.group.position.x).toBeLessThan(1.0);
  });

  it('loses a chased player who slips behind its back', async () => {
    const { entity } = await createEntity();
    entity.waypoints = [new THREE.Vector3(20, 0, 0)];
    entity.showAt(new THREE.Vector3(0, 0, 0), 'chase', new THREE.Vector3(0, 0, 6));
    const player = createMockPlayer(new THREE.Vector3(0, 0, 6));
    step(entity, player, openNav, 0.2);

    // In clear line of sight, but behind it and out of close range
    player.pos.set(0, 0, -5);
    step(entity, player, openNav, 1.0);
    expect(entity.group.position.z).toBeGreaterThan(1.5);
  });

  it('can re-acquire player by sound during the 3s search', async () => {
    const { entity } = await createEntity();
    entity.waypoints = [new THREE.Vector3(-20, 0, 0)];
    let losClear = true;
    const nav: GridNav = {
      cellSize: 2,
      findPath: (from, to) => [from.clone(), to.clone()],
      isLineOfSightClear: () => losClear,
    };

    entity.showAt(new THREE.Vector3(0, 0, 0), 'chase', new THREE.Vector3(0, 0, 2));
    const player = createMockPlayer(new THREE.Vector3(0, 0, 2));
    step(entity, player, nav, 0.1);

    // Hide around corner; entity arrives at (0, 0, 2) and starts searching
    losClear = false;
    player.pos.set(8, 0, 2);
    step(entity, player, nav, 1.5);
    expect(entity.mode).toBe('chase');

    // Player makes a loud sound mid-search -> entity switches to investigate sound
    player.noiseLevel = 0.9;
    player.lastNoisePos.set(7, 0, 2);
    step(entity, player, nav, 0.15);
    expect(entity.mode).toBe('investigate');
    expect(entity.investigateTarget?.x).toBeCloseTo(7);
  });

  it('can re-acquire player by sight during the 3s search', async () => {
    const { entity } = await createEntity();
    entity.waypoints = [new THREE.Vector3(-20, 0, 0)];
    let losClear = true;
    const nav: GridNav = {
      cellSize: 2,
      findPath: (from, to) => [from.clone(), to.clone()],
      isLineOfSightClear: () => losClear,
    };

    entity.showAt(new THREE.Vector3(0, 0, 0), 'chase', new THREE.Vector3(0, 0, 2));
    const player = createMockPlayer(new THREE.Vector3(0, 0, 2));
    step(entity, player, nav, 0.1);

    // Hide around corner so entity enters search at (0, 0, 2)
    losClear = false;
    player.pos.set(0, 0, 6);
    step(entity, player, nav, 1.5);
    expect(entity.mode).toBe('chase');

    // Step back into clear sight mid-search -> entity resumes moving toward (0, 0, 6)
    losClear = true;
    step(entity, player, nav, 1.0);
    expect(entity.mode).toBe('chase');
    expect(entity.group.position.z).toBeGreaterThan(3.0);
  });
});

describe('UnknownEntity witnessed lockers', () => {
  it('approaches a witnessed locker, waits ~1s, opens it, and catches without instant remote catch', async () => {
    const { entity } = await createEntity();
    const onCatch = vi.fn();
    const onLockerCheck = vi.fn();
    entity.onCatch(onCatch);
    entity.onLockerCheck(onLockerCheck);

    const locker = createLocker('lk_1', 0, 8);
    const player = createMockPlayer(locker.pos);
    player.hiddenLocker = locker;

    entity.showAt(new THREE.Vector3(0, 0, 0), 'chase', locker.exitPos);
    entity.noteLockerEntered(locker, player as unknown as PlayerController, openNav);

    // Must NOT catch from far away immediately
    step(entity, player, openNav, 0.5);
    expect(onCatch).not.toHaveBeenCalled();
    expect(onLockerCheck).not.toHaveBeenCalled();

    // Walks ~9m at 4m/s (~2.5s) + ~1s inspect delay -> opens and catches
    step(entity, player, openNav, 3.6);
    expect(onLockerCheck).toHaveBeenCalledWith('open', locker);
    expect(onCatch).toHaveBeenCalledTimes(1);
    expect(entity.distTo(locker.exitPos)).toBeLessThan(1.2);
  });

  it('returns to normal chase if player exits witnessed locker before it opens', async () => {
    const { entity } = await createEntity();
    const onCatch = vi.fn();
    const onLockerCheck = vi.fn();
    entity.onCatch(onCatch);
    entity.onLockerCheck(onLockerCheck);

    const locker = createLocker('lk_escape', 0, 8);
    const player = createMockPlayer(locker.pos);
    player.hiddenLocker = locker;

    entity.showAt(new THREE.Vector3(0, 0, 0), 'chase', locker.exitPos);
    entity.noteLockerEntered(locker, player as unknown as PlayerController, openNav);

    step(entity, player, openNav, 1.0);
    expect(onCatch).not.toHaveBeenCalled();

    // Player exits and runs far away before Entity reaches/opens the locker
    player.hiddenLocker = null;
    player.pos.set(6, 0, 14);
    step(entity, player, openNav, 0.5);
    expect(entity.mode).toBe('chase');
    expect(onLockerCheck).not.toHaveBeenCalled();
    expect(onCatch).not.toHaveBeenCalled();
  });
});

describe('UnknownEntity locker habit learning', () => {
  it('1st unwitnessed use is safe, 2nd rattles as warning, 3rd opens and catches', async () => {
    const { entity } = await createEntity();
    const onCatch = vi.fn();
    const onLockerCheck = vi.fn();
    entity.onCatch(onCatch);
    entity.onLockerCheck(onLockerCheck);
    entity.waypoints = [new THREE.Vector3(20, 0, 0), new THREE.Vector3(20, 0, 10)];

    const locker = createLocker('lk_habit', 0, 5);
    const player = createMockPlayer(locker.pos);
    player.hiddenLocker = locker;

    // 1st unwitnessed use (patrolling while player hides)
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(10, 0, 0));
    entity.noteLockerEntered(locker, player as unknown as PlayerController, openNav);

    // Finish an investigation near the locker -> 1st use stays safe
    entity.investigateTarget = new THREE.Vector3(0, 0, 1);
    entity.mode = 'investigate';
    step(entity, player, openNav, 4.0);
    expect(onLockerCheck).not.toHaveBeenCalled();
    expect(onCatch).not.toHaveBeenCalled();
    expect(entity.mode).toBe('patrol');

    // 2nd unwitnessed use -> after investigation ends, rattles handle and leaves without catching
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(10, 0, 0));
    entity.noteLockerEntered(locker, player as unknown as PlayerController, openNav);
    entity.investigateTarget = new THREE.Vector3(0, 0, 1);
    entity.mode = 'investigate';
    step(entity, player, openNav, 7.5);
    expect(onLockerCheck).toHaveBeenCalledWith('rattle', locker);
    expect(onCatch).not.toHaveBeenCalled();
    expect(entity.mode).toBe('patrol');

    // 3rd unwitnessed use -> after investigation ends, opens door and catches player inside
    onLockerCheck.mockClear();
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(10, 0, 0));
    entity.noteLockerEntered(locker, player as unknown as PlayerController, openNav);
    entity.investigateTarget = new THREE.Vector3(0, 0, 1);
    entity.mode = 'investigate';
    step(entity, player, openNav, 7.5);
    expect(onLockerCheck).toHaveBeenCalledWith('open', locker);
    expect(onCatch).toHaveBeenCalledTimes(1);
  });

  it('leaves a well-used locker alone until the head start is over', async () => {
    const { entity } = await createEntity();
    const onCatch = vi.fn();
    const onLockerCheck = vi.fn();
    entity.onCatch(onCatch);
    entity.onLockerCheck(onLockerCheck);
    entity.waypoints = [new THREE.Vector3(20, 0, 0), new THREE.Vector3(20, 0, 10)];
    const locker = createLocker('lk_grace', 0, 5);
    const player = createMockPlayer(locker.pos);
    player.hiddenLocker = locker;

    for (const [grace, catches] of [[true, 0], [false, 1]] as const) {
      entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(10, 0, 0));
      if (grace) entity.startGrace(new THREE.Vector3(0, 0, -30), 30);
      for (let i = 0; i < 3; i++) entity.noteLockerEntered(locker, player as unknown as PlayerController, openNav);
      entity.investigateTarget = new THREE.Vector3(0, 0, 1);
      entity.mode = 'investigate';
      step(entity, player, openNav, 7.5);
      expect(onLockerCheck).toHaveBeenCalledTimes(catches);
      expect(onCatch).toHaveBeenCalledTimes(catches);
    }
  });

  it('checks the most frequently used locker within 14m first and clears memory on resetMemory', async () => {
    const { entity } = await createEntity();
    const checks: Array<{ kind: string; id: string }> = [];
    entity.onLockerCheck((kind, lk) => checks.push({ kind, id: lk.id }));
    entity.waypoints = [new THREE.Vector3(25, 0, 0)];

    const lkA = createLocker('lk_a', 0, 4);
    const lkB = createLocker('lk_b', 0, 8);
    const player = createMockPlayer(new THREE.Vector3(30, 0, 30));
    player.hiddenLocker = lkA; // keep player out of sight/catch when checking lkB

    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(10, 0, 0));
    // lkA used 2 times, lkB used 3 times
    entity.noteLockerEntered(lkA, player as unknown as PlayerController, openNav);
    entity.noteLockerEntered(lkA, player as unknown as PlayerController, openNav);
    entity.noteLockerEntered(lkB, player as unknown as PlayerController, openNav);
    entity.noteLockerEntered(lkB, player as unknown as PlayerController, openNav);
    entity.noteLockerEntered(lkB, player as unknown as PlayerController, openNav);

    entity.investigateTarget = new THREE.Vector3(0, 0, 1);
    entity.mode = 'investigate';
    step(entity, player, openNav, 8.0);
    expect(checks[0]).toEqual({ kind: 'open', id: 'lk_b' });

    // resetMemory forgets all locker usage
    checks.length = 0;
    entity.resetMemory();
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(10, 0, 0));
    entity.investigateTarget = new THREE.Vector3(0, 0, 1);
    entity.mode = 'investigate';
    step(entity, player, openNav, 4.5);
    expect(checks).toHaveLength(0);
  });
});

describe('UnknownEntity navigation and compatibility', () => {
  it('uses findPath instead of direct steering when isWalkLineClear returns false', async () => {
    const { entity } = await createEntity();
    const findPath = vi.fn((from: THREE.Vector3, _to: THREE.Vector3) => [
      from.clone(),
      new THREE.Vector3(10, 0, 0),
      new THREE.Vector3(0, 0, 10),
    ]);
    const waterNav: GridNav = {
      cellSize: 2,
      findPath,
      isLineOfSightClear: () => true,
      isWalkLineClear: () => false,
    };

    entity.waypoints = [new THREE.Vector3(0, 0, 10)];
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol', new THREE.Vector3(0, 0, 10));
    const player = createMockPlayer(new THREE.Vector3(-30, 0, -30));

    step(entity, player, waterNav, 0.6);
    expect(findPath).toHaveBeenCalled();
    // Steered sideways along detour waypoint (10, 0, 0), not straight into water (+Z)
    expect(entity.group.position.x).toBeGreaterThan(0.5);
  });

  it('supports external Q-sync overload assignment and resets waypointIdx on showAt', async () => {
    const { entity } = await createEntity();
    entity.waypoints = [new THREE.Vector3(0, 0, 3), new THREE.Vector3(10, 0, 3)];
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol');
    const player = createMockPlayer(new THREE.Vector3(-30, 0, -30));

    // Advance past waypoint 0 -> heading toward waypoint 1 (+X)
    step(entity, player, openNav, 2.0);
    expect(entity.group.position.x).toBeGreaterThan(0.3);

    // showAt resets waypointIdx back to 0 (heads toward (0,0,3), not (10,0,3))
    entity.showAt(new THREE.Vector3(0, 0, 0), 'patrol');
    step(entity, player, openNav, 0.8);
    expect(entity.group.position.z).toBeGreaterThan(0.5);
    expect(Math.abs(entity.group.position.x)).toBeLessThan(0.2);

    // External Q-sync overload sets investigateTarget + mode='chase' while LOS is blocked
    const blockedNav: GridNav = {
      cellSize: 2,
      findPath: (from, to) => [from.clone(), to.clone()],
      isLineOfSightClear: () => false,
    };
    entity.investigateTarget = new THREE.Vector3(0, 0, 8);
    entity.mode = 'chase';
    step(entity, player, blockedNav, 1.0);
    expect(entity.group.position.z).toBeGreaterThan(2.5);
  });

  it('grafts the stolen flashlight onto the entity but never onto the double on the bridge', async () => {
    for (const [kind, carriesBeam] of [['ghost', true], ['man', false]] as const) {
      const { entity } = await createEntity(['flashlight'], kind);
      entity.showAt(new THREE.Vector3(0, 0, 0), 'stand');
      expect(entity.getStolenBeamWorldRay() !== null).toBe(carriesBeam);
    }
  });

  it('cannot notice or catch you at the start, and can again once you have left and the head start is over', async () => {
    const { entity } = await createEntity(['eye', 'ear']);
    let caught = 0;
    entity.onCatch(() => caught++);
    entity.waypoints = [new THREE.Vector3(0, 0, 3), new THREE.Vector3(0, 0, 30)];
    entity.showAt(new THREE.Vector3(0, 0, 4), 'patrol', new THREE.Vector3(0, 0, 0));
    entity.startGrace(new THREE.Vector3(0, 0, 0), 2);
    const player = createMockPlayer(new THREE.Vector3(0, 0, 0));
    player.noiseLevel = 1;

    step(entity, player, openNav, 8);
    expect(caught).toBe(0);
    expect(entity.mode).toBe('patrol');
    // The patrol point beside the start is left out, so it walked away.
    expect(entity.group.position.z).toBeGreaterThan(15);

    player.pos.set(0, 0, entity.group.position.z - 5);
    player.lastNoisePos.copy(player.pos);
    step(entity, player, openNav, 1);
    expect(entity.inGrace).toBe(true);
    expect(entity.mode).toBe('patrol');
    // Found right beside it: it stares first, and only then can it catch you.
    player.pos.set(entity.group.position.x, 0, entity.group.position.z + 0.8);
    step(entity, player, openNav, 1.5);
    expect(entity.inGrace).toBe(false);
    expect(caught).toBe(0);
    step(entity, player, openNav, 3);
    expect(caught).toBeGreaterThan(0);
  });
});
