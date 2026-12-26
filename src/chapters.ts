import * as THREE from 'three';
import { ChapterId, Interactable, AABB } from './types';
import { RectDef, WorldBuilder } from './worldBuilder';
import { AssetLibrary } from './assets';
import { buildEmptyGown } from './entityMesh';

export interface ChapterSceneHooks {
  chapter: ChapterId;
  bedPos: THREE.Vector3;
  bedLookYaw: number;
  standPos: THREE.Vector3;
  mirrorPos: THREE.Vector3;
  /** Toggle dream vs reality geometry */
  setRealityMode: (isReality: boolean, patched: boolean) => void;
  /** Optional chapter-specific per-frame animation (sparks, swaying bridge, etc.) */
  tick?: (dt: number, time: number) => void;
  /** Optional bridge collapse animation for Ch1 / Ch5 */
  collapseBridge?: () => void;
  /** Optional chapter references */
  refs: Record<string, any>;
}

/** A letter folded twice and opened again. */
function createFoldedLetter(): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(0.21, 0.29, 1, 6);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const row = Math.floor(i / 2);
    pos.setY(i, row % 2 ? 0.018 : 0.002 + (row === 0 || row === 6 ? 0.012 : 0));
  }
  const flat = geo.toNonIndexed();
  flat.computeVertexNormals();
  // Lines of unreadable handwriting on yellowed paper, dark enough to stand out on a white sheet.
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 176;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#7d6a45';
  ctx.fillRect(0, 0, 128, 176);
  ctx.strokeStyle = '#17130f';
  ctx.lineWidth = 2;
  for (let y = 22; y < 160; y += 13) {
    ctx.beginPath();
    for (let x = 14; x < (y > 140 ? 60 : 114); x += 3) ctx.lineTo(x, y + Math.sin(x * 1.7 + y) * 3);
    ctx.stroke();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const letter = new THREE.Mesh(
    flat,
    new THREE.MeshStandardMaterial({ map, color: 0x8c8c8c, roughness: 0.95, side: THREE.DoubleSide })
  );
  letter.rotation.y = 0.6;
  letter.castShadow = letter.receiveShadow = true;
  return letter;
}

/** A jagged piece of the bell tower's mirror, propped up so it catches the light. */
function createMirrorShard(): THREE.Mesh {
  const outline = [[-0.1, 0], [0.07, -0.01], [0.115, 0.09], [0.05, 0.15], [0.07, 0.27], [-0.03, 0.2], [-0.085, 0.13]];
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const shard = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.006, bevelEnabled: false }), [
    new THREE.MeshStandardMaterial({ color: 0x46565e, roughness: 0.12, metalness: 0.35, emissive: 0x10181d }),
    new THREE.MeshStandardMaterial({ color: 0x2f4a45, roughness: 0.3 }),
  ]);
  shard.rotation.set(-0.95, 0.35, 0.1);
  shard.castShadow = true;
  return shard;
}

/** Shared helper: builds uncanny shifting Room 308 elements (haunted mirror, tally marks, wheelchair, blood traces) */
async function decorateRoom308(
  world: WorldBuilder,
  originX: number,
  originZ: number,
  wakes: number
): Promise<THREE.Vector3> {
  // Beds 308 & empty Bed 307
  await world.addProp('bed', new THREE.Vector3(originX + 5.3, 0, originZ + 7.4), 0, [1.0, 2.05]);
  await world.addProp('bed', new THREE.Vector3(originX + 1.4, 0, originZ + 7.4), 0, [1.0, 2.05]);
  await world.addProp('screen', new THREE.Vector3(originX + 3.3, 0, originZ + 6.8), Math.PI / 2, [0.35, 2.4]);
  // Keep cart safely away from doorway in all chapters (x + 2.0)
  await world.addProp('cart', new THREE.Vector3(originX + 2.0, 0, originZ + 0.9), 0, [1.0, 0.6]);
  await world.addProp('ivstand', new THREE.Vector3(originX + 2.3, 0, originZ + 7.2), 0.4);

  // REAL-TIME ROOM 308 HAUNTED MIRROR on west wall (shows your progressively hollowing reflection!)
  const mirrorPos = new THREE.Vector3(originX + 0.08, 1.55, originZ + 2.8);
  world.addHauntedMirror(mirrorPos, Math.PI / 2, 1.15, 1.65);
  world.addPointLight(new THREE.Vector3(originX + 1.4, 2.3, originZ + 2.8), 0xc5d8d4, 1.8, 7, () => true, 0.15);

  // Uncanny shift: wheelchair rotates closer toward Bed 308 as wake count increases!
  const chairYaw = -2.4 + Math.min(wakes, 5) * 0.28;
  const chairZ = originZ + 8.6 - Math.min(wakes, 4) * 0.45;
  await world.addProp('wheelchair', new THREE.Vector3(originX + 10.2, 0, chairZ), chairYaw, [0.7, 0.8]);

  // Lockers along east wall
  for (let i = 0; i < 4; i++) {
    await world.addProp('locker', new THREE.Vector3(originX + 11.4, 0, originZ + 1.5 + i * 0.72), -Math.PI / 2, [0.55, 0.55]);
  }

  // Bloodstains & wall tallies that subtly multiply every time you wake up
  world.addDecal('blood', new THREE.Vector3(originX + 5.3, 0.015, originZ + 5.7), 1.1, 0.9, 0.3, true);
  if (wakes >= 1) {
    world.addDecal('bloodtrail', new THREE.Vector3(originX + 2.2, 0.016, originZ + 5.6), 1.2, 2.2, 0.2, true);
  }
  if (wakes >= 2) {
    world.addDecal('handprint', new THREE.Vector3(originX + 0.08, 1.55, originZ + 6.8), 0.45, 0.45, Math.PI / 2);
  }

  const tally = wakes > 0 ? '| '.repeat(Math.min(wakes, 12)).trim() : '';
  if (tally) {
    world.addWallText(tally, new THREE.Vector3(originX + 0.06, 1.45, originZ + 4.8), Math.PI / 2, {
      color: '#5a0909',
      width: 2.0,
      height: 0.65,
      font: 'bold 64px serif',
    });
  }

  // Face inward (+Z) with FrontSide so '308호' reads cleanly left-to-right from inside Room 308 (never mirrored '호803'!)
  world.addWallText('308호', new THREE.Vector3(originX + 7.4, 2.25, originZ + 0.06), 0, {
    color: '#c7be9e',
    width: 1.1,
    height: 0.45,
    font: 'bold 58px "Noto Serif KR", serif',
  });

  return mirrorPos;
}

// =========================================================================
// CHAPTER 1: 끊어진 다리 (The Broken Bridge)
// =========================================================================
export async function buildChapter1(
  world: WorldBuilder,
  assets: AssetLibrary,
  code: string,
  wakes: number
): Promise<ChapterSceneHooks> {
  const layout: RectDef[] = [
    // Outpost / Management Building (North)
    { x0: 11, z0: 2, x1: 14, z1: 5, kind: '.' },
    { x0: 15, z0: 4, x1: 15, z1: 4, kind: 'D' },
    { x0: 16, z0: 2, x1: 19, z1: 5, kind: '.' },
    { x0: 13, z0: 6, x1: 13, z1: 6, kind: 'D' },
    // Far side clearing
    { x0: 8, z0: 7, x1: 20, z1: 11, kind: ',' },
    // Gorge & Suspension Bridge
    { x0: 6, z0: 12, x1: 22, z1: 19, kind: 'g' },
    { x0: 14, z0: 12, x1: 14, z1: 19, kind: 'b' },
    // Near side clearing
    { x0: 10, z0: 20, x1: 18, z1: 27, kind: ',' },
    // Front door & Hospital Lobby / Corridor / Ward 308
    { x0: 14, z0: 28, x1: 14, z1: 28, kind: 'D' },
    { x0: 11, z0: 29, x1: 17, z1: 32, kind: '.' },
    { x0: 14, z0: 33, x1: 14, z1: 33, kind: 'D' },
    { x0: 14, z0: 34, x1: 15, z1: 42, kind: '.' },
    // Nurse station (west)
    { x0: 13, z0: 36, x1: 13, z1: 36, kind: 'D' },
    { x0: 9, z0: 35, x1: 12, z1: 38, kind: '.' },
    // Record room (east)
    { x0: 16, z0: 35, x1: 16, z1: 35, kind: 'D' },
    { x0: 17, z0: 34, x1: 20, z1: 36, kind: '.' },
    // Service stair to basement morgue
    { x0: 16, z0: 40, x1: 16, z1: 40, kind: 'D' },
    { x0: 17, z0: 39, x1: 20, z1: 41, kind: 's' },
    // Ward 308
    { x0: 14, z0: 43, x1: 14, z1: 43, kind: 'D' },
    { x0: 11, z0: 44, x1: 16, z1: 48, kind: '.' },
    // Drainage Tunnel (east bypass)
    { x0: 42, z0: 20, x1: 42, z1: 30, kind: 's' },
    { x0: 42, z0: 20, x1: 48, z1: 20, kind: 's' },
    { x0: 48, z0: 8, x1: 48, z1: 20, kind: 's' },
    { x0: 45, z0: 17, x1: 46, z1: 19, kind: 's' },
    // Underground Morgue (far east bypass)
    { x0: 60, z0: 20, x1: 67, z1: 27, kind: 'm' },
    { x0: 63, z0: 28, x1: 63, z1: 30, kind: 's' },
    { x0: 63, z0: 19, x1: 63, z1: 19, kind: 'D' },
    { x0: 63, z0: 10, x1: 63, z1: 18, kind: 's' },
  ];

  world.buildLayout(layout);

  // Gorge cliffs & bridge side guardrails
  world.addCollider(20, 24.0, 16, 0.3);
  world.addCollider(38, 24.0, 16, 0.3);
  world.addCollider(20, 40.0, 16, 0.3);
  world.addCollider(38, 40.0, 16, 0.3);
  world.addCollider(27.9, 32.0, 0.18, 16.0);
  world.addCollider(30.1, 32.0, 0.18, 16.0);

  // Bridge posts & whole bridge vs broken bridge
  const woodMat = assets.getMaterial('wood');
  const ropeMat = assets.getMaterial('sheet');
  for (const z of [23.8, 40.2]) {
    for (const x of [28.05, 29.95]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.75, 0.22), woodMat);
      post.position.set(x, 0.78, z);
      post.castShadow = true;
      world.root.add(post);
    }
  }

  // Whole bridge group
  const bridgeWhole = new THREE.Group();
  const planks: THREE.Mesh[] = [];
  for (let i = 0; i < 34; i++) {
    const p = new THREE.Mesh(
      new THREE.BoxGeometry(1.78 + 0.1 * (i % 3), 0.08, 0.42),
      woodMat
    );
    p.position.set(29, -0.04, 24.24 + i * 0.47);
    p.rotation.y = 0.025 * ((i % 4) - 1.5);
    p.castShadow = true;
    p.receiveShadow = true;
    bridgeWhole.add(p);
    planks.push(p);
  }
  const bridgeRopes = new THREE.Group();
  for (const x of [28.05, 29.95]) {
    for (let i = 0; i < 8; i++) {
      const za = 24.0 + i * 2;
      const ya = 1.4 - 0.42 * Math.sin((Math.PI * i) / 8);
      const yb = 1.4 - 0.42 * Math.sin((Math.PI * (i + 1)) / 8);
      const seg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 2.04), ropeMat);
      seg.position.set(x, (ya + yb) / 2, za + 1);
      seg.rotation.x = Math.atan2(ya - yb, 2.0);
      bridgeRopes.add(seg);
      const vert = new THREE.Mesh(new THREE.BoxGeometry(0.03, ya, 0.03), ropeMat);
      vert.position.set(x, ya / 2, za);
      bridgeRopes.add(vert);
    }
  }
  bridgeWhole.add(bridgeRopes);
  world.root.add(bridgeWhole);

  // Broken bridge group (visible when Reality Patch ch1_bridge_cut is active!)
  const bridgeBroken = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 0.4), woodMat);
    p.position.set(29, -0.05, 39.8 - i * 0.5);
    p.rotation.z = 0.08 * i;
    bridgeBroken.add(p);
  }
  for (let i = 0; i < 6; i++) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.4, 0.08), woodMat);
    p.position.set(29.05, -0.85 - i * 0.56, 38.2 - i * 0.04);
    p.rotation.z = 0.14 * Math.sin(i * 2);
    bridgeBroken.add(p);
  }
  for (let i = 0; i < 5; i++) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.4, 0.08), woodMat);
    p.position.set(28.9, -0.5 - i * 0.6, 24.25);
    p.rotation.z = 0.14 * Math.cos(i * 3);
    bridgeBroken.add(p);
  }
  bridgeBroken.visible = false;
  world.root.add(bridgeBroken);

  const bridgeBlockNear = world.addCollider(29, 39.8, 2.4, 0.4, 'ch1_bridge_block_near');
  const bridgeBlockFar = world.addCollider(29, 24.0, 2.4, 0.4, 'ch1_bridge_block_far');
  bridgeBlockNear.enabled = false;
  bridgeBlockFar.enabled = false;

  // Rope tied to descend to drainage tunnel
  const tiedRope = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 11, 8), ropeMat);
  tiedRope.position.set(30.0, -4.5, 38.95);
  tiedRope.visible = false;
  world.root.add(tiedRope);

  // Glowing tunnel portal down in the gorge (seen when falling!)
  const gorgeLamp = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 2.4), assets.getMaterial('lamp'));
  gorgeLamp.position.set(29, -10.8, 24.15);
  world.root.add(gorgeLamp);

  // Doors
  await world.addDoor('front', 'door', 14, 28, true, false);
  await world.addDoor('service', 'steel_door', 16, 40, false, true);
  await world.addDoor('office', 'door', 13, 6, true, false);
  await world.addDoor('morgue', 'steel_door', 63, 19, true, true);

  // Room 308 props
  const mirrorPos = await decorateRoom308(world, 22, 88, wakes);
  await world.addHideLocker('ch1_locker_hall', new THREE.Vector3(28.25, 0, 79.6), Math.PI / 2);

  // Corridor, Lobby, Nurse Station, Record Room props
  await world.addProp('gurney', new THREE.Vector3(31.2, 0, 76.5), 0.08, [0.75, 2.0]);
  await world.addProp('wheelchair', new THREE.Vector3(28.8, 0, 70.4), 2.2, [0.7, 0.8]);
  await world.addProp('desk', new THREE.Vector3(19.6, 0, 71.6), Math.PI / 2, [1.5, 0.7]);
  await world.addProp('chair', new THREE.Vector3(20.6, 0, 71.9), -Math.PI / 2 - 0.35);
  await world.addProp('shelf', new THREE.Vector3(21.5, 0, 77.4), Math.PI, [1.3, 0.5]);
  for (let i = 0; i < 3; i++) {
    await world.addProp('shelf', new THREE.Vector3(35.5 + i * 1.5, 0, 73.5), Math.PI, [1.3, 0.5]);
  }
  await world.addProp('ladder', new THREE.Vector3(41.6, -0.4, 81.0), -Math.PI / 2);

  // Drainage tunnel props (empty gown marked 307, sitting against the wall + ladder)
  const gown = await buildEmptyGown();
  gown.position.set(92, 0, 34.04);
  gown.scale.setScalar(1.1);
  world.root.add(gown);
  world.addCollider(92, 34.3, 0.5, 0.55);
  await world.addProp('ladder', world.at(48, 8, -0.3).add(new THREE.Vector3(0, 0, -0.85)), 0);

  // Underground Morgue props + hide locker
  const drawers: THREE.Object3D[] = [];
  for (let i = 0; i < 5; i++) {
    const u = await world.addProp('morgue', new THREE.Vector3(121.0, 0, 43 + i * 2.2), Math.PI / 2, [1.0, 1.0]);
    if (i % 2 === 0) {
      const dr = u.getObjectByName('Drawer1') ?? u;
      drawers.push(dr);
    }
  }
  await world.addProp('gurney', new THREE.Vector3(125.4, 0, 45.2), 0.2, [0.75, 2.0]);
  await world.addProp('gurney', new THREE.Vector3(130.0, 0, 48.8), -0.3, [0.75, 2.0]);
  await world.addHideLocker('ch1_locker_morgue', new THREE.Vector3(135.2, 0, 46.0), -Math.PI / 2);
  await world.addProp('ladder', world.at(63, 10, -0.3).add(new THREE.Vector3(0, 0, -0.85)), 0);

  // Outpost / Management Building props
  await world.addProp('bed', new THREE.Vector3(23.2, 0, 5.4), 0, [1.0, 2.0]);
  await world.addProp('desk', new THREE.Vector3(28.7, 0, 4.6), 0, [1.5, 0.7]);
  await world.addProp('generator', new THREE.Vector3(36.0, 0, 5.2), 0, [2.1, 1.0]);
  await world.addProp('shelf', new THREE.Vector3(39.4, 0, 9.0), -Math.PI / 2, [1.3, 0.5]);
  const fusebox = await world.addProp('fusebox', new THREE.Vector3(33.6, 1.5, 4.08), 0);
  const fuseA = await world.addProp('fuse', new THREE.Vector3(28.95, 0.8, 4.65), 0.5);
  const fuseB = await world.addProp('fuse', new THREE.Vector3(39.3, 0.78, 8.8), 1.3);

  // Trees outdoors
  for (let i = 0; i < 24; i++) {
    const south = i < 13;
    const x = south ? 20.5 + ((i * 3.7) % 17) : 16.5 + ((i * 4.3) % 24);
    const z = south ? 42.5 + ((i * 2.9) % 11) : 15.5 + ((i * 2.1) % 7);
    if (Math.abs(x - 29) < 2.8) continue;
    await world.addProp('tree', new THREE.Vector3(x, 0, z), i * 1.1, [0.35, 0.35], 0.85 + (i % 4) * 0.14);
  }

  // Dream-only vs Reality-only decals
  const dreamOnly: THREE.Object3D[] = [];
  const dayOnly: THREE.Object3D[] = [];

  const bloodCodeMesh = world.addWallText(code, new THREE.Vector3(41.92, 1.62, 71.0), -Math.PI / 2, {
    color: '#9c0909',
    width: 2.3,
    height: 1.0,
    font: 'bold 115px "Noto Serif KR", serif',
  });
  const bloodSubMesh = world.addWallText('그날을 잊지 마', new THREE.Vector3(41.92, 0.9, 71.0), -Math.PI / 2, {
    color: '#780808',
    width: 2.2,
    height: 0.65,
    font: 'bold 54px "Noto Serif KR", serif',
  });
  dreamOnly.push(bloodCodeMesh, bloodSubMesh);

  const scrapeMesh = world.addDecal('scrape', new THREE.Vector3(41.92, 1.48, 71.0), 2.5, 1.5, -Math.PI / 2);
  dayOnly.push(scrapeMesh);

  const moonMesh = world.addDecal('moon', new THREE.Vector3(42, 34, -34), 10, 10, 0);
  dreamOnly.push(moonMesh);

  const lan1 = await world.addProp('lantern', new THREE.Vector3(27.6, 1.0, 40.4));
  const lan2 = await world.addProp('lantern', new THREE.Vector3(30.4, 1.0, 23.5));
  dreamOnly.push(lan1, lan2);

  // Wall signs & decorations
  world.addDecal('keypad', new THREE.Vector3(31.94, 1.35, 82.6), 0.32, 0.44, -Math.PI / 2);
  world.addDecal('news', new THREE.Vector3(24.8, 1.6, 4.06), 0.72, 0.88, 0);
  world.addWallText('비상구', new THREE.Vector3(29, 2.75, 58.08), 0, {
    color: '#4fff88',
    width: 1.2,
    height: 0.4,
    font: 'bold 54px "Noto Sans KR", sans-serif',
    glow: true,
  });
  world.addWallText('기록실', new THREE.Vector3(31.94, 1.85, 73.0), -Math.PI / 2, {
    color: '#9c927d',
    width: 1.0,
    height: 0.35,
    font: 'bold 48px "Noto Sans KR", sans-serif',
  });
  world.addWallText('지하 연결통로', new THREE.Vector3(31.94, 1.88, 82.6), -Math.PI / 2, {
    color: '#9c927d',
    width: 1.4,
    height: 0.35,
    font: 'bold 42px "Noto Sans KR", sans-serif',
  });

  // Lighting
  let isRealityMode = false;
  let powered = false;
  const isDream = () => !isRealityMode;
  const isDay = () => isRealityMode;
  const isPowered = () => powered;

  world.addPointLight(new THREE.Vector3(30, 2.7, 72), 0xa8e6b8, 3.2, 11, () => true, 0.72, true, Math.PI / 2);
  world.addPointLight(new THREE.Vector3(30, 2.7, 81), 0x99d6a8, 2.0, 9, isDream, 0.9, true, Math.PI / 2);
  world.addPointLight(new THREE.Vector3(29, 2.6, 58.8), 0x33ff77, 2.4, 8, () => true, 0.08);
  world.addPointLight(new THREE.Vector3(40.4, 2.3, 71), 0xff2218, 4.5, 9, isDream, 0.32);
  world.addPointLight(new THREE.Vector3(28, 1.2, 40.9), 0xff9a44, 5.2, 11, isDream, 0.2);
  world.addPointLight(new THREE.Vector3(30.1, 1.2, 23.1), 0xff9a44, 5.2, 11, isDream, 0.2);
  world.addPointLight(new THREE.Vector3(29, -10.8, 25.5), 0xffbe66, 9.0, 15, () => true, 0.12);
  world.addPointLight(new THREE.Vector3(24.5, 2.2, 92), 0x8ea4b8, 2.2, 10, isDay, 0.05);
  world.addPointLight(world.at(42, 29, 2.1), 0xffbe66, 3.2, 10, () => true, 0.45);
  world.addPointLight(world.at(48, 9, 2.1), 0x99bbdd, 3.2, 10, () => true, 0.15);
  world.addPointLight(new THREE.Vector3(127, 2.7, 48), 0x8ad6eb, 3.6, 13, () => true, 0.82, true, 0);
  world.addPointLight(new THREE.Vector3(26, 2.6, 8), 0xffdc9e, 5.0, 13, isPowered, 0.1, true, 0);
  world.addPointLight(new THREE.Vector3(36, 2.6, 8), 0xffdc9e, 5.0, 13, isPowered, 0.1, true, 0);

  let collapsing = false;
  let collapseTime = 0;

  return {
    chapter: 1,
    bedPos: new THREE.Vector3(27.35, 0, 95.6),
    bedLookYaw: 0,
    standPos: new THREE.Vector3(28.8, 0, 95.2),
    mirrorPos,
    refs: {
      fuseA,
      fuseB,
      fusebox,
      drawers,
      tiedRope,
      setPowered: (v: boolean) => {
        powered = v;
      },
      isPowered: () => powered,
    },
    setRealityMode: (reality: boolean, patched: boolean) => {
      isRealityMode = reality;
      collapsing = false;
      for (const n of dreamOnly) n.visible = !reality;
      for (const n of dayOnly) n.visible = reality;
      const broken = reality && patched;
      bridgeWhole.visible = !broken;
      bridgeBroken.visible = broken;
      bridgeBlockNear.enabled = broken;
      bridgeBlockFar.enabled = broken;
      bridgeRopes.visible = true;
      for (let i = 0; i < planks.length; i++) {
        planks[i].position.set(29, -0.04, 24.24 + i * 0.47);
        planks[i].rotation.set(0, 0.025 * ((i % 4) - 1.5), 0);
      }
    },
    collapseBridge: () => {
      collapsing = true;
      collapseTime = 0;
      bridgeRopes.visible = false;
    },
    tick: (dt: number, time: number) => {
      if (collapsing) {
        collapseTime += dt;
        for (let i = 0; i < planks.length; i++) {
          const delay = (i % 7) * 0.06;
          const t = Math.max(0, collapseTime - delay);
          planks[i].position.y = -0.04 - t * t * 14.5;
          planks[i].rotation.x += dt * (2.5 + (i % 3));
          planks[i].rotation.z += dt * ((i % 2 === 0 ? 1 : -1) * 3.1);
        }
      } else if (bridgeWhole.visible) {
        // Subtle eerie wind sway on bridge planks
        for (let i = 0; i < planks.length; i++) {
          const midFactor = Math.sin((Math.PI * i) / planks.length);
          planks[i].position.y = -0.04 + Math.sin(time * 2.1 + i * 0.25) * 0.035 * midFactor;
        }
      }
    },
  };
}

// =========================================================================
// CHAPTER 2: 침수된 동관 (The Flooded East Wing — 수치료실 & 격리병동)
// =========================================================================
export async function buildChapter2(
  world: WorldBuilder,
  assets: AssetLibrary,
  wakes: number
): Promise<ChapterSceneHooks> {
  const layout: RectDef[] = [
    // Ward 308 Safe Anchor (South)
    { x0: 10, z0: 26, x1: 15, z1: 30, kind: '.' },
    { x0: 12, z0: 25, x1: 12, z1: 25, kind: 'D' },
    // South Cross Corridor
    { x0: 5, z0: 23, x1: 15, z1: 24, kind: '.' },
    // Central East Wing Hydrotherapy Hall (floods & electrifies when patched!)
    { x0: 11, z0: 10, x1: 14, z1: 22, kind: 'w' },
    // West Side Isolation Corridor & Rooms 301, 304 (Breaker 1 & 2)
    { x0: 5, z0: 10, x1: 6, z1: 22, kind: '.' },
    { x0: 4, z0: 19, x1: 4, z1: 19, kind: 'D' },
    { x0: 1, z0: 17, x1: 3, z1: 21, kind: '.' }, // Room 304
    { x0: 4, z0: 12, x1: 4, z1: 12, kind: 'D' },
    { x0: 1, z0: 10, x1: 3, z1: 14, kind: '.' }, // Room 301 Hydro Control
    // East Side Exam Room & Control Room (Breaker 3 + Dr. Kang's Morpheus Chart)
    { x0: 19, z0: 10, x1: 20, z1: 22, kind: '.' },
    { x0: 21, z0: 15, x1: 21, z1: 15, kind: 'D' },
    { x0: 22, z0: 13, x1: 25, z1: 18, kind: '.' }, // Dr. Kang's Exam Room
    // The east wing is only reachable through the hydrotherapy hall, once the water is gone
    { x0: 15, z0: 12, x1: 18, z1: 12, kind: '.' },
    { x0: 15, z0: 20, x1: 18, z1: 20, kind: '.' },
    // North Cross Corridor & Basement Descent Gate
    { x0: 5, z0: 8, x1: 15, z1: 9, kind: '.' },
    { x0: 12, z0: 7, x1: 12, z1: 7, kind: 'D' },
    { x0: 10, z0: 4, x1: 15, z1: 6, kind: 's' }, // Basement Stairs
  ];

  world.buildLayout(layout);

  const mirrorPos = await decorateRoom308(world, 20, 52, wakes);

  // Flashlight-Paradox Hidden Truths (only revealed by Entity's stolen light or Q-sync!)
  world.addHiddenTruthText('저건 괴물이 아니야', new THREE.Vector3(10.1, 1.75, 29.5), Math.PI / 2);
  world.addHiddenTruthText('원래 네 걸음걸이였어', new THREE.Vector3(41.9, 1.75, 34.0), -Math.PI / 2);

  // Doors
  await world.addDoor('ch2_308', 'door', 12, 25, true, false);
  await world.addDoor('ch2_304', 'door', 4, 19, false, false);
  await world.addDoor('ch2_301', 'door', 4, 12, false, false);
  await world.addDoor('ch2_exam', 'door', 21, 15, false, false);
  await world.addDoor('ch2_exit', 'steel_door', 12, 7, true, true);

  // Hideable lockers in side corridors for tense stealth!
  await world.addHideLocker('ch2_lock_w1', new THREE.Vector3(10.5, 0, 34.0), Math.PI / 2);
  await world.addHideLocker('ch2_lock_w2', new THREE.Vector3(10.5, 0, 23.0), Math.PI / 2);
  await world.addHideLocker('ch2_lock_e1', new THREE.Vector3(41.4, 0, 38.0), -Math.PI / 2);
  await world.addHideLocker('ch2_lock_e2', new THREE.Vector3(41.4, 0, 22.0), -Math.PI / 2);
  await world.addHideLocker('ch2_lock_exam', new THREE.Vector3(51.4, 0, 36.6), -Math.PI / 2);

  // Drain valve on the hall's west wall: turning it means turning your back on the hall
  const iron = assets.getMaterial('iron');
  const valvePipe = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 3.2, 12), iron);
  valvePipe.position.set(22.2, 1.6, 31.5);
  world.root.add(valvePipe);
  const valveWheel = new THREE.Group();
  const rimMat = new THREE.MeshStandardMaterial({ color: 0x8c1a14, roughness: 0.55, metalness: 0.4 });
  valveWheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.035, 10, 28), rimMat));
  for (let i = 0; i < 2; i++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.04, 0.04), rimMat);
    spoke.rotation.z = (i * Math.PI) / 2;
    valveWheel.add(spoke);
  }
  const valveMount = new THREE.Group();
  valveMount.position.set(22.42, 1.35, 31.5);
  valveMount.rotation.y = Math.PI / 2;
  valveMount.add(valveWheel);
  world.root.add(valveMount);
  world.addPointLight(new THREE.Vector3(23.0, 2.3, 31.5), 0xff4a33, 3.2, 8, () => true, 0.2);

  // Wet trail from the hall to Bed 308
  world.addDecal('bloodtrail', new THREE.Vector3(25.35, 0.02, 57.4), 0.9, 2.0, 0, true);

  // Flooded Electrified Hallway Patch Visuals & Collider!
  const floodGroup = new THREE.Group();
  const waterMat = new THREE.MeshStandardMaterial({
    map: assets.getTexture('water'),
    color: 0x26485a,
    roughness: 0.12,
    metalness: 0.35,
    transparent: true,
    opacity: 0.86,
  });
  const floodPlane = new THREE.Mesh(new THREE.PlaneGeometry(7.9, 25.8), waterMat);
  floodPlane.rotation.x = -Math.PI / 2;
  floodPlane.position.set(26, 0.24, 33);
  floodGroup.add(floodPlane);

  // Floating eerie hospital gurney & sparking cable
  const sparkLights: THREE.PointLight[] = [];
  for (let i = 0; i < 3; i++) {
    const sl = new THREE.PointLight(0x66ccff, 4.5, 9, 1.5);
    sl.position.set(26 + (i - 1) * 1.4, 0.65, 26 + i * 7);
    floodGroup.add(sl);
    sparkLights.push(sl);
  }
  floodGroup.visible = false;
  world.root.add(floodGroup);

  const floodBlockSouth = world.addCollider(26, 45.2, 8.0, 0.5, 'ch2_flood_s');
  const floodBlockNorth = world.addCollider(26, 20.6, 8.0, 0.5, 'ch2_flood_n');
  floodBlockSouth.enabled = false;
  floodBlockNorth.enabled = false;

  // 3 Circuit Breakers (fuseboxes)
  const b1 = await world.addProp('fusebox', new THREE.Vector3(2.2, 1.45, 39.0), Math.PI / 2);
  const b2 = await world.addProp('fusebox', new THREE.Vector3(2.2, 1.45, 24.5), Math.PI / 2);
  const b3 = await world.addProp('fusebox', new THREE.Vector3(51.8, 1.45, 31.0), -Math.PI / 2);

  // Room props
  await world.addProp('bed', new THREE.Vector3(4.5, 0, 41.2), Math.PI / 2, [2.0, 1.0]);
  await world.addProp('gurney', new THREE.Vector3(4.8, 0, 26.8), 0.3, [0.75, 2.0]);
  await world.addProp('desk', new THREE.Vector3(47.8, 0, 33.8), -Math.PI / 2, [0.7, 1.5]);
  await world.addProp('chair', new THREE.Vector3(46.6, 0, 33.6), Math.PI / 2);
  await world.addProp('shelf', new THREE.Vector3(49.5, 0, 26.6), 0, [1.3, 0.5]);
  await world.addProp('wheelchair', new THREE.Vector3(26.0, 0, 36.0), 0.7, [0.7, 0.8]);
  await world.addProp('ladder', new THREE.Vector3(25.0, -0.3, 9.0), 0);

  // Atmospheric wall writings
  world.addWallText('304호 격리실', new THREE.Vector3(7.9, 2.1, 39.0), Math.PI / 2, {
    color: '#c4bca6',
    width: 1.4,
    height: 0.4,
    font: 'bold 46px "Noto Sans KR", sans-serif',
  });
  world.addWallText('두 번 숨지 마', new THREE.Vector3(2.1, 1.6, 36.2), Math.PI / 2, {
    color: '#7a0a0a',
    width: 2.0,
    height: 0.6,
    font: 'bold 54px "Noto Serif KR", serif',
  });
  world.addWallText('의무 기록실', new THREE.Vector3(42.1, 2.1, 31.0), -Math.PI / 2, {
    color: '#b8c4c0',
    width: 1.6,
    height: 0.4,
    font: 'bold 44px "Noto Sans KR", sans-serif',
  });
  world.addWallText('지하 영안실 계단', new THREE.Vector3(25.0, 2.55, 15.8), 0, {
    color: '#ff6644',
    width: 1.8,
    height: 0.45,
    font: 'bold 46px "Noto Sans KR", sans-serif',
    glow: true,
  });

  // Blood decals
  world.addDecal('blood', new THREE.Vector3(26, 0.02, 42), 1.4, 1.2, 0.4, true);
  world.addDecal('bloodtrail', new THREE.Vector3(11.5, 0.02, 31), 1.1, 2.4, 0, true);
  world.addDecal('handprint', new THREE.Vector3(45.5, 1.5, 37.9), 0.5, 0.5, Math.PI);

  // Flickering clinical lights
  world.addPointLight(new THREE.Vector3(26, 2.8, 47), 0x9cd8b4, 2.8, 12, () => true, 0.55, true, 0);
  world.addPointLight(new THREE.Vector3(26, 2.8, 33), 0x80c4e8, 2.4, 13, () => true, 0.85, true, Math.PI / 2);
  world.addPointLight(new THREE.Vector3(11.5, 2.8, 33), 0x92c4a6, 2.2, 11, () => true, 0.7, true, Math.PI / 2);
  world.addPointLight(new THREE.Vector3(39.5, 2.8, 33), 0x92c4a6, 2.2, 11, () => true, 0.65, true, Math.PI / 2);
  world.addPointLight(new THREE.Vector3(47.5, 2.7, 31), 0xffe2a8, 2.8, 10, () => true, 0.25, true, 0);
  world.addPointLight(new THREE.Vector3(25, 2.7, 17), 0xff4433, 2.6, 10, () => true, 0.4);

  let drained = false;
  let floodActive = false;
  const applyFlood = () => {
    floodGroup.visible = floodActive;
    floodBlockSouth.enabled = floodActive;
    floodBlockNorth.enabled = floodActive;
    for (let x = 11; x <= 14; x++) {
      for (let z = 10; z <= 22; z++) {
        if (floodActive) world.blockedCells.add(world.key(x, z));
        else world.blockedCells.delete(world.key(x, z));
      }
    }
  };

  return {
    chapter: 2,
    bedPos: new THREE.Vector3(25.35, 0, 59.6),
    bedLookYaw: 0,
    standPos: new THREE.Vector3(26.8, 0, 59.2),
    mirrorPos,
    refs: {
      breakers: [b1, b2, b3],
      drainFlood: () => {
        drained = true;
        floodActive = false;
        applyFlood();
      },
      setValveTurn: (progress: number) => {
        valveWheel.rotation.z = -progress * Math.PI * 5;
      },
      isFloodActive: () => floodActive,
    },
    setRealityMode: (reality: boolean, patched: boolean) => {
      floodActive = reality && patched && !drained;
      applyFlood();
    },
    tick: (_dt: number, time: number) => {
      if (floodActive) {
        for (let i = 0; i < sparkLights.length; i++) {
          const burst = Math.sin(time * 24 + i * 4.1) * Math.sin(time * 7.3 + i) > 0.62 ? 1.0 : 0.08;
          sparkLights[i].intensity = 7.0 * burst;
        }
      }
    },
  };
}

// =========================================================================
// CHAPTER 3: 영안실의 기록 (The Morgue Archive — 지하 영안실 & 냉동 보관소)
// =========================================================================
export async function buildChapter3(
  world: WorldBuilder,
  assets: AssetLibrary,
  wakes: number
): Promise<ChapterSceneHooks> {
  const layout: RectDef[] = [
    // Room 308 Dream/Wake Anchor (connected via basement access door)
    { x0: 10, z0: 26, x1: 15, z1: 30, kind: '.' },
    { x0: 12, z0: 25, x1: 12, z1: 25, kind: 'D' },
    // Basement Archive Entry Hall
    { x0: 11, z0: 21, x1: 14, z1: 24, kind: 's' },
    // Service Elevator Bay (North of entry — collapses in nightmare!)
    { x0: 11, z0: 18, x1: 14, z1: 20, kind: 's' },
    // West Morgue Specimen Wing (opens when elevator wrecks!)
    { x0: 3, z0: 10, x1: 10, z1: 22, kind: 'm' },
    // North Connecting Cold Corridor
    { x0: 3, z0: 8, x1: 20, z1: 9, kind: 'c' },
    // East Cold Evidence Vault (locked behind keypad 0307)
    { x0: 17, z0: 10, x1: 17, z1: 10, kind: 'D' },
    { x0: 16, z0: 11, x1: 21, z1: 16, kind: 'c' },
    // Courtyard Exit Stair (North-East)
    { x0: 20, z0: 7, x1: 20, z1: 7, kind: 'D' },
    { x0: 19, z0: 4, x1: 22, z1: 6, kind: 's' },
  ];

  world.buildLayout(layout);
  const mirrorPos = await decorateRoom308(world, 20, 52, wakes);
  world.addHiddenTruthText('조각을 이으면, 네가 떨어진 시각', new THREE.Vector3(21.9, 1.85, 31.0), -Math.PI / 2);
  world.addHiddenTruthText('네 눈으로 나를 봐', new THREE.Vector3(6.1, 1.85, 36.5), Math.PI / 2);

  await world.addDoor('ch3_308', 'door', 12, 25, true, false);
  await world.addDoor('ch3_vault', 'steel_door', 17, 10, true, true);
  await world.addDoor('ch3_exit', 'steel_door', 20, 7, true, true);

  // Wrecked Elevator Patch Obstacle
  const wreckGroup = new THREE.Group();
  const steelMat = assets.getMaterial('steel');
  const ironMat = assets.getMaterial('iron');
  const cab = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.4, 2.6), steelMat);
  cab.position.set(26, 1.0, 38.5);
  cab.rotation.set(0.24, 0.12, -0.18);
  wreckGroup.add(cab);
  for (let i = 0; i < 4; i++) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.2, 0.16), ironMat);
    beam.position.set(24.5 + i * 1.0, 1.4, 39.8);
    beam.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.42;
    wreckGroup.add(beam);
  }
  wreckGroup.visible = false;
  world.root.add(wreckGroup);
  const wreckCol = world.addCollider(26, 39.2, 4.6, 2.8, 'ch3_wreck');
  wreckCol.enabled = false;

  // Morgue Specimen Units (3 interactive steel drawers with loud clang!)
  const specimenDrawers: THREE.Object3D[] = [];
  for (let i = 0; i < 6; i++) {
    const u = await world.addProp('morgue', new THREE.Vector3(6.9, 0, 24 + i * 3.0), Math.PI / 2, [1.0, 1.1]);
    if (i === 0 || i === 2 || i === 4) {
      specimenDrawers.push(u.getObjectByName('Drawer1') ?? u);
    }
  }

  // Bodybags, gurneys, and hideable lockers in the freezing morgue!
  await world.addProp('gurney', new THREE.Vector3(14.5, 0, 30), 0.12, [0.8, 2.0]);
  await world.addProp('bodybag', new THREE.Vector3(14.5, 0.92, 30), 0.12);
  await world.addProp('gurney', new THREE.Vector3(14.5, 0, 37), -0.18, [0.8, 2.0]);
  await world.addProp('bodybag', new THREE.Vector3(14.5, 0.92, 37), -0.18);
  await world.addHideLocker('ch3_lock1', new THREE.Vector3(20.6, 0, 26.5), -Math.PI / 2);
  await world.addHideLocker('ch3_lock2', new THREE.Vector3(20.6, 0, 38.0), -Math.PI / 2);
  await world.addHideLocker('ch3_lock3', new THREE.Vector3(8.5, 0, 16.6), 0);

  // Cold Evidence Vault props
  await world.addProp('desk', new THREE.Vector3(38.0, 0, 29.0), Math.PI, [1.5, 0.7]);
  await world.addProp('shelf', new THREE.Vector3(43.2, 0, 27.0), -Math.PI / 2, [1.3, 0.5]);
  const keyProp = await world.addProp('key', new THREE.Vector3(38.2, 0.85, 29.0), 0.4);
  await world.addProp('ladder', new THREE.Vector3(41.0, -0.3, 9.0), 0);

  // Keypad decal & eerie labels
  world.addDecal('keypad', new THREE.Vector3(33.4, 1.38, 19.92), 0.34, 0.45, Math.PI);
  world.addDecal('blood', new THREE.Vector3(13, 0.02, 33), 1.6, 1.4, 0.5, true);
  world.addDecal('bloodtrail', new THREE.Vector3(25.5, 0.02, 41), 1.0, 2.5, 0.1, true);
  world.addWallText('화물 승강기', new THREE.Vector3(26, 2.35, 36.1), 0, {
    color: '#d8b468',
    width: 1.6,
    height: 0.42,
    font: 'bold 48px "Noto Sans KR", sans-serif',
  });
  world.addWallText('냉동 증거보관실', new THREE.Vector3(35.0, 2.45, 19.9), Math.PI, {
    color: '#7cd8ff',
    width: 1.9,
    height: 0.45,
    font: 'bold 44px "Noto Sans KR", sans-serif',
    glow: true,
  });
  world.addWallText('시신은 어디에 있나', new THREE.Vector3(6.1, 1.75, 29.5), Math.PI / 2, {
    color: '#880b0b',
    width: 2.4,
    height: 0.65,
    font: 'bold 54px "Noto Serif KR", serif',
  });

  // Cold mortuary lighting
  world.addPointLight(new THREE.Vector3(26, 2.7, 45), 0x8cc2cc, 2.4, 11, () => true, 0.6, true, 0);
  world.addPointLight(new THREE.Vector3(13.5, 2.8, 33), 0x6cd8f5, 3.4, 14, () => true, 0.78, true, Math.PI / 2);
  world.addPointLight(new THREE.Vector3(13.5, 2.8, 22), 0x6cd8f5, 2.8, 12, () => true, 0.45, true, Math.PI / 2);
  world.addPointLight(new THREE.Vector3(26, 2.7, 17), 0x7ab4cc, 2.4, 12, () => true, 0.5, true, 0);
  world.addPointLight(new THREE.Vector3(38, 2.7, 27), 0xd4f0ff, 3.2, 11, () => true, 0.2, true, 0);
  world.addPointLight(new THREE.Vector3(41, 2.6, 12), 0x55ff88, 2.2, 8, () => true, 0.1);

  return {
    chapter: 3,
    bedPos: new THREE.Vector3(25.35, 0, 59.6),
    bedLookYaw: 0,
    standPos: new THREE.Vector3(26.8, 0, 59.2),
    mirrorPos,
    refs: {
      specimenDrawers,
      keyProp,
    },
    setRealityMode: (reality: boolean, patched: boolean) => {
      const wrecked = reality && patched;
      wreckGroup.visible = wrecked;
      wreckCol.enabled = wrecked;
    },
  };
}

// =========================================================================
// CHAPTER 4: 안개 낀 정원과 종탑 (The Fog Courtyard & Bell Tower)
// =========================================================================
export async function buildChapter4(
  world: WorldBuilder,
  assets: AssetLibrary,
  wakes: number
): Promise<ChapterSceneHooks> {
  const layout: RectDef[] = [
    // Ward 308 Safe Room (South)
    { x0: 12, z0: 27, x1: 17, z1: 31, kind: '.' },
    { x0: 14, z0: 26, x1: 14, z1: 26, kind: 'D' },
    // Wide Rain-Swept Fog Courtyard
    { x0: 6, z0: 8, x1: 24, z1: 25, kind: ',' },
    // West Guardhouse (Relic 1: 307's Tag)
    { x0: 5, z0: 19, x1: 5, z1: 19, kind: 'D' },
    { x0: 2, z0: 17, x1: 4, z1: 21, kind: '.' },
    // East Greenhouse / Conservatory (Relic 2: Director's Confession + Surgical Reliquary!)
    { x0: 25, z0: 17, x1: 25, z1: 17, kind: 'D' },
    { x0: 26, z0: 15, x1: 29, z1: 20, kind: '.' },
    // North-West Bell Tower Base (Relic 3: Unsent Escape Map)
    { x0: 7, z0: 7, x1: 7, z1: 7, kind: 'D' },
    { x0: 5, z0: 3, x1: 9, z1: 6, kind: 's' },
    // North Main Iron Gate (collapses / chains shut when patched!)
    { x0: 14, z0: 5, x1: 16, z1: 7, kind: ',' },
    // North-East Bridge Trail Gate (opens once 3 Relics gathered!)
    { x0: 22, z0: 7, x1: 22, z1: 7, kind: 'D' },
    { x0: 21, z0: 4, x1: 24, z1: 6, kind: ',' },
  ];

  world.buildLayout(layout);
  world.rainEnabled = true;

  const mirrorPos = await decorateRoom308(world, 24, 54, wakes);
  world.addHiddenTruthText('껍질에 매달려 있는 건 너야', new THREE.Vector3(31, 2.2, 22.0), 0);

  await world.addDoor('ch4_308', 'door', 14, 26, true, false);
  await world.addDoor('ch4_guard', 'door', 5, 19, false, false);
  await world.addDoor('ch4_green', 'door', 25, 17, false, false);
  await world.addDoor('ch4_tower', 'steel_door', 7, 7, true, false);
  await world.addDoor('ch4_bridge_gate', 'steel_door', 22, 7, true, true);

  // Main Iron Gate Sealed Patch Barrier
  const sealedGateGroup = new THREE.Group();
  const ironMat = assets.getMaterial('iron');
  for (let i = 0; i < 8; i++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.8, 0.14), ironMat);
    bar.position.set(28.2 + i * 0.78, 1.9, 15.6);
    sealedGateGroup.add(bar);
  }
  const cross = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.3, 0.25), ironMat);
  cross.position.set(31, 1.6, 15.6);
  cross.rotation.z = 0.08;
  sealedGateGroup.add(cross);
  sealedGateGroup.visible = false;
  world.root.add(sealedGateGroup);
  const sealedGateCol = world.addCollider(31, 15.6, 6.4, 0.7, 'ch4_gate_col');
  sealedGateCol.enabled = false;

  // Hide lockers / dark alcoves in courtyard structures
  await world.addHideLocker('ch4_lock_guard', new THREE.Vector3(5.0, 0, 42.0), Math.PI / 2);
  await world.addHideLocker('ch4_lock_green', new THREE.Vector3(58.4, 0, 39.2), -Math.PI / 2);
  await world.addHideLocker('ch4_lock_tower', new THREE.Vector3(11.0, 0, 12.2), Math.PI / 2);

  // Courtyard eerie trees & lantern posts
  const treeCoords: Array<[number, number]> = [
    [16, 44], [21, 38], [38, 44], [44, 37], [18, 28], [41, 27],
    [25, 32], [35, 31], [15, 20], [45, 21], [23, 21], [37, 20],
  ];
  for (let i = 0; i < treeCoords.length; i++) {
    const [tx, tz] = treeCoords[i];
    await world.addProp('tree', new THREE.Vector3(tx, 0, tz), i * 0.9, [0.42, 0.42], 1.15 + (i % 3) * 0.22);
  }

  // Moon looming above the foggy courtyard
  world.addDecal('moon', new THREE.Vector3(31, 30, -24), 12, 12, 0);

  // Relics & Surgical Shrine (to reclaim 1 stolen body part!)
  await world.addProp('desk', new THREE.Vector3(6.8, 0, 36.2), 0, [1.5, 0.7]);
  const relic1 = await world.addProp('tag', new THREE.Vector3(6.8, 0.85, 36.2), 0.3, undefined, 2.2);

  await world.addProp('gurney', new THREE.Vector3(56.0, 0, 34.0), 0.2, [0.8, 2.0]);
  const relic2 = createFoldedLetter();
  relic2.position.set(56.0, 1.065, 34.0);
  world.root.add(relic2);

  // Surgical Reliquary Altar in Greenhouse corner (reclaim stolen body part!)
  await world.addProp('cart', new THREE.Vector3(53.4, 0, 39.5), Math.PI, [1.0, 0.6]);
  const shrineGlow = world.addPointLight(new THREE.Vector3(53.4, 1.5, 39.5), 0xff4466, 2.8, 6.5, () => true, 0.25);

  await world.addProp('desk', new THREE.Vector3(15.0, 0, 8.2), 0, [1.5, 0.7]);
  const relic3 = createMirrorShard();
  relic3.position.set(15.0, 0.83, 8.2);
  world.root.add(relic3);

  // Signs
  world.addWallText('정문 출구', new THREE.Vector3(31, 2.9, 15.8), 0, {
    color: '#ffaa77',
    width: 1.8,
    height: 0.48,
    font: 'bold 50px "Noto Sans KR", sans-serif',
    glow: true,
  });
  world.addWallText('경비초소', new THREE.Vector3(11.8, 2.2, 39.0), Math.PI / 2, {
    color: '#c9c2a8',
    width: 1.3,
    height: 0.4,
    font: 'bold 46px "Noto Sans KR", sans-serif',
  });
  world.addWallText('온실 · 처치실', new THREE.Vector3(50.2, 2.2, 35.0), -Math.PI / 2, {
    color: '#a8d4b8',
    width: 1.6,
    height: 0.4,
    font: 'bold 44px "Noto Sans KR", sans-serif',
  });
  world.addWallText('종탑', new THREE.Vector3(15.0, 2.6, 15.8), 0, {
    color: '#d8cfa8',
    width: 1.1,
    height: 0.42,
    font: 'bold 52px "Noto Serif KR", serif',
  });
  world.addWallText('다리로 가는 길', new THREE.Vector3(45.0, 2.5, 15.8), 0, {
    color: '#77ffaa',
    width: 1.9,
    height: 0.45,
    font: 'bold 44px "Noto Sans KR", sans-serif',
    glow: true,
  });

  // Stormy courtyard lanterns
  world.addPointLight(new THREE.Vector3(30, 3.2, 48), 0x8ea8c4, 2.6, 14, () => true, 0.25);
  world.addPointLight(new THREE.Vector3(31, 3.2, 18), 0xff8855, 3.8, 13, () => true, 0.3);
  world.addPointLight(new THREE.Vector3(7.5, 2.5, 38), 0xffcc88, 2.8, 9, () => true, 0.35);
  world.addPointLight(new THREE.Vector3(55.5, 2.6, 35), 0x88d4b0, 2.6, 11, () => true, 0.5);
  world.addPointLight(new THREE.Vector3(15, 2.8, 10), 0xffb866, 3.4, 11, () => true, 0.25);
  world.addPointLight(new THREE.Vector3(45, 2.7, 14), 0x66ffaa, 2.4, 9, () => true, 0.15);

  return {
    chapter: 4,
    bedPos: new THREE.Vector3(29.35, 0, 61.6),
    bedLookYaw: 0,
    standPos: new THREE.Vector3(30.8, 0, 61.2),
    mirrorPos,
    refs: {
      relic1,
      relic2,
      relic3,
      shrineGlow,
    },
    setRealityMode: (reality: boolean, patched: boolean) => {
      const sealed = reality && patched;
      sealedGateGroup.visible = sealed;
      sealedGateCol.enabled = sealed;
    },
  };
}

// =========================================================================
// CHAPTER 5: 어젯밤의 다리 — 마지막 진실 (The Final Bridge)
// =========================================================================
export async function buildChapter5(
  world: WorldBuilder,
  assets: AssetLibrary,
  wakes: number
): Promise<ChapterSceneHooks> {
  const layout: RectDef[] = [
    // Far Shrine Cliff (North — dawn horizon)
    { x0: 10, z0: 3, x1: 18, z1: 9, kind: ',' },
    // The Final Suspension Bridge over the Abyss
    { x0: 6, z0: 10, x1: 22, z1: 19, kind: 'g' },
    { x0: 14, z0: 10, x1: 14, z1: 19, kind: 'b' },
    // South Gorge Rim & Ruined Chapel Courtyard (3 Memory Lanterns to light!)
    { x0: 7, z0: 20, x1: 21, z1: 30, kind: ',' },
    // West Ruined Chapel Alcove (Lantern 1)
    { x0: 6, z0: 24, x1: 6, z1: 24, kind: 'D' },
    { x0: 3, z0: 22, x1: 5, z1: 26, kind: 's' },
    // East Memory Gazebo (Lantern 2)
    { x0: 22, z0: 24, x1: 22, z1: 24, kind: 'D' },
    { x0: 23, z0: 22, x1: 25, z1: 26, kind: 's' },
    // Room 308 Anchor (South)
    { x0: 14, z0: 31, x1: 14, z1: 31, kind: 'D' },
    { x0: 11, z0: 32, x1: 16, z1: 36, kind: '.' },
  ];

  world.buildLayout(layout);
  world.rainEnabled = true;

  const mirrorPos = await decorateRoom308(world, 22, 64, wakes);
  world.addHiddenTruthText('이제 깨어날 시간이야', new THREE.Vector3(29, 2.2, 40.5), 0);
  await world.addDoor('ch5_308', 'door', 14, 31, true, false);
  await world.addDoor('ch5_west', 'door', 6, 24, false, false);
  await world.addDoor('ch5_east', 'door', 22, 24, false, false);

  // Gorge guardrails + bridge sides
  world.addCollider(20, 20.0, 16, 0.3);
  world.addCollider(38, 20.0, 16, 0.3);
  world.addCollider(20, 40.0, 16, 0.3);
  world.addCollider(38, 40.0, 16, 0.3);
  world.addCollider(27.85, 30.0, 0.18, 20.0);
  world.addCollider(30.15, 30.0, 0.18, 20.0);

  // Bridge barrier unlocked once 3 Memory Lanterns are lit!
  const sealBarrier = world.addCollider(29, 39.8, 2.6, 0.4, 'ch5_seal');
  sealBarrier.enabled = true;

  // Suspension Bridge
  const woodMat = assets.getMaterial('wood');
  const ropeMat = assets.getMaterial('sheet');
  const bridgeGroup = new THREE.Group();
  const planks: THREE.Mesh[] = [];
  for (let i = 0; i < 42; i++) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.08, 0.42), woodMat);
    p.position.set(29, -0.04, 20.2 + i * 0.475);
    p.castShadow = true;
    p.receiveShadow = true;
    bridgeGroup.add(p);
    planks.push(p);
  }
  const ropesGroup = new THREE.Group();
  for (const x of [28.02, 29.98]) {
    for (let i = 0; i < 10; i++) {
      const za = 20.0 + i * 2;
      const ya = 1.42 - 0.45 * Math.sin((Math.PI * i) / 10);
      const yb = 1.42 - 0.45 * Math.sin((Math.PI * (i + 1)) / 10);
      const seg = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 2.04), ropeMat);
      seg.position.set(x, (ya + yb) / 2, za + 1);
      seg.rotation.x = Math.atan2(ya - yb, 2.0);
      ropesGroup.add(seg);
    }
  }
  bridgeGroup.add(ropesGroup);
  world.root.add(bridgeGroup);

  // 3 Memory Lanterns to dispel the nightmare barrier
  const lit = [false, false, false];
  // Until it is lit, a lantern holds only an ember: enough to find it, clearly not burning.
  const ember = new THREE.MeshBasicMaterial({ color: 0x4a1606 });
  const flames: Array<() => void> = [];
  for (const [x, z] of [[8.5, 49.0], [48.5, 49.0], [29.0, 41.2]]) {
    const lantern = await world.addProp('lantern', new THREE.Vector3(x, 0.9, z));
    const glow = lantern.getObjectByName('Glow') as THREE.Mesh | undefined;
    const burning = glow?.material;
    if (glow) glow.material = ember;
    flames.push(() => {
      if (glow && burning) glow.material = burning;
    });
  }

  world.addPointLight(new THREE.Vector3(8.5, 1.6, 49.0), 0xffaa44, 6.5, 12, () => lit[0], 0.15);
  world.addPointLight(new THREE.Vector3(48.5, 1.6, 49.0), 0xffaa44, 6.5, 12, () => lit[1], 0.15);
  world.addPointLight(new THREE.Vector3(29.0, 1.6, 41.2), 0xffaa44, 6.5, 12, () => lit[2], 0.15);

  // Hide lockers in the side ruins
  await world.addHideLocker('ch5_lock_w', new THREE.Vector3(7.0, 0, 52.2), Math.PI / 2);
  await world.addHideLocker('ch5_lock_e', new THREE.Vector3(50.8, 0, 52.2), -Math.PI / 2);

  // Giant crimson-tinted moon & eerie trees
  world.addDecal('moon', new THREE.Vector3(29, 28, -28), 16, 16, 0);
  for (let i = 0; i < 14; i++) {
    const x = 15 + ((i * 5.3) % 28);
    const z = 43 + ((i * 3.1) % 15);
    if (Math.abs(x - 29) < 3.4) continue;
    await world.addProp('tree', new THREE.Vector3(x, 0, z), i * 0.7, [0.4, 0.4], 1.15);
  }

  // Bridge eerie glow & cliff beacons so the stormy canyon & suspension bridge silhouette pops through the fog!
  world.addPointLight(new THREE.Vector3(29, 2.5, 42), 0xff8c44, 5.2, 18, () => true, 0.25);
  world.addPointLight(new THREE.Vector3(29, 2.2, 30), 0xff9955, 5.0, 20, () => true, 0.16);
  world.addPointLight(new THREE.Vector3(29, 2.8, 52), 0x8eaad4, 3.8, 18, () => true, 0.22);
  world.addPointLight(new THREE.Vector3(18, 2.5, 48), 0x7c99be, 2.8, 16, () => true, 0.35);
  world.addPointLight(new THREE.Vector3(40, 2.5, 48), 0x7c99be, 2.8, 16, () => true, 0.35);

  let collapsing = false;
  let collapseT = 0;

  return {
    chapter: 5,
    bedPos: new THREE.Vector3(27.35, 0, 71.6),
    bedLookYaw: 0,
    standPos: new THREE.Vector3(28.8, 0, 71.2),
    mirrorPos,
    refs: {
      lit,
      lightLantern: (idx: number) => {
        lit[idx] = true;
        flames[idx]();
        if (lit[0] && lit[1] && lit[2]) {
          sealBarrier.enabled = false;
        }
      },
      allLit: () => lit[0] && lit[1] && lit[2],
    },
    setRealityMode: () => {
      collapsing = false;
    },
    collapseBridge: () => {
      collapsing = true;
      collapseT = 0;
      ropesGroup.visible = false;
    },
    tick: (dt: number, time: number) => {
      if (collapsing) {
        collapseT += dt;
        for (let i = 0; i < planks.length; i++) {
          const t = Math.max(0, collapseT - (i % 6) * 0.05);
          planks[i].position.y = -0.04 - t * t * 14;
          planks[i].rotation.x += dt * 3;
        }
      } else {
        for (let i = 0; i < planks.length; i++) {
          const mid = Math.sin((Math.PI * i) / planks.length);
          planks[i].position.y = -0.04 + Math.sin(time * 2.4 + i * 0.22) * 0.045 * mid;
        }
      }
    },
  };
}
