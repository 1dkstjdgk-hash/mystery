import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

/** Soft radial smoke / mist sprite texture (no square pixel points!) */
export function createSoftParticleTexture(streak = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = streak ? 128 : 64;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);

  if (streak) {
    const grad = ctx.createLinearGradient(32, 0, 32, 128);
    grad.addColorStop(0, 'rgba(195,215,235,0)');
    grad.addColorStop(0.35, 'rgba(195,215,235,0.65)');
    grad.addColorStop(0.85, 'rgba(220,235,250,0.85)');
    grad.addColorStop(1, 'rgba(220,235,250,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(28, 0, 8, 128);
  } else {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.35, 'rgba(220,225,235,0.45)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Characters are modelled in Blender (tools/characters) from one human base mesh: the patient of
// room 308, and the same body stretched and dried out into the unknown entity.
type CharacterFile = 'player' | 'entity' | 'hands' | 'gown';
const loader = new GLTFLoader();
const files = new Map<CharacterFile, Promise<THREE.Group>>();

// The flashlight is far brighter than a studio light: darken the painted colours so faces and cloth
// keep their detail in the beam. Metals have no reflections to show here, so they are toned down too.
const TONE: Record<CharacterFile, Record<string, number>> = {
  player: { skin: 0.42, cloth: 0.29, hair: 0.12, bandage: 0.36, button: 0.6 },
  entity: { skin: 0.42, cloth: 0.62, live: 0.5, button: 0.7 },
  hands: { hand: 0.85, sleeve: 0.7 },
  gown: { cloth: 0.24, paper: 0.26, inside: 0.4 },
};

function toneMaterials(name: CharacterFile, scene: THREE.Group): THREE.Group {
  const seen = new Set<THREE.Material>();
  scene.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (!mat || seen.has(mat)) return;
    seen.add(mat);
    const tone = TONE[name][mat.name];
    if (tone) mat.color.multiplyScalar(tone);
    if (mat.metalness > 0.5) mat.metalness = 0.45;
    // Thin locks catch highlights from every side and turn white.
    if (mat.name === 'hair') mat.roughness = 1;
  });
  return scene;
}

function loadCharacter(name: CharacterFile): Promise<THREE.Group> {
  let file = files.get(name);
  if (!file) {
    const url = `./assets/models/characters/${name}.glb`;
    file = loader
      .loadAsync(url)
      .catch(() => loader.loadAsync(url))
      .then((gltf) => toneMaterials(name, gltf.scene));
    // A failed download must not stick: the next caller tries again.
    file.catch(() => files.delete(name));
    files.set(name, file);
  }
  return file;
}

export async function preloadCharacters(): Promise<void> {
  await Promise.allSettled([loadCharacter('player'), loadCharacter('entity'), loadCharacter('hands')]);
}

const PART_NAMES = [
  'Body', 'Head', 'ArmL', 'ForeL', 'HandL', 'ArmR', 'ForeR', 'HandR',
  'LegL', 'ShinL', 'FootL', 'LegR', 'ShinR', 'FootR',
];

interface Figure {
  root: THREE.Group;
  parts: Record<string, THREE.Object3D>;
  meshes: Map<string, THREE.SkinnedMesh>;
  /** Point inside the right palm where a held object sits. */
  grip: THREE.Object3D;
}

/** Fallback when a model file cannot be loaded: plain, but visible and fully playable. */
function plainFigure(height: number): Figure {
  const root = new THREE.Group();
  const parts: Record<string, THREE.Object3D> = {};
  for (const name of PART_NAMES) root.add((parts[name] = new THREE.Group()));
  parts.Body.position.y = height * 0.5;
  parts.Head.position.y = height * 0.9;
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.2, height - 0.4, 8, 20),
    new THREE.MeshStandardMaterial({ color: 0x1a1816, roughness: 0.9 })
  );
  parts.Body.add(body);
  const grip = new THREE.Object3D();
  parts.HandR.add(grip);
  return { root, parts, meshes: new Map(), grip };
}

async function buildFigure(file: 'player' | 'entity', height: number, gripDrop: number): Promise<Figure> {
  let source: THREE.Group;
  try {
    source = await loadCharacter(file);
  } catch (error) {
    console.error(`Character model "${file}" failed to load`, error);
    return plainFigure(height);
  }
  const root = cloneSkinned(source) as THREE.Group;
  const parts: Record<string, THREE.Object3D> = {};
  const meshes = new Map<string, THREE.SkinnedMesh>();
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) parts[o.name] = o;
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    meshes.set(mesh.name, mesh);
    // The bind-pose bounds are wrong once the bones move.
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.name !== 'hair' && mesh.name !== 'buttons';
    mesh.receiveShadow = true;
  });
  const grip = new THREE.Object3D();
  grip.position.set(0, -gripDrop, 0.03);
  parts.HandR.add(grip);
  return { root, parts, meshes, grip };
}

/** Realistic wet human eye texture (glistening iris + dilated pupil + fine capillaries) */
function createEyeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Sclera (slightly bloodshot off-white)
  const bg = ctx.createRadialGradient(128, 128, 20, 128, 128, 128);
  bg.addColorStop(0, '#ebe6dc');
  bg.addColorStop(0.7, '#d0c2ba');
  bg.addColorStop(1, '#7a3c3c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 256);

  // Fine blood capillaries around outer edge
  ctx.strokeStyle = 'rgba(135, 22, 22, 0.42)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(128 + Math.cos(a) * 124, 128 + Math.sin(a) * 124);
    ctx.quadraticCurveTo(
      128 + Math.cos(a + 0.12) * 86,
      128 + Math.sin(a + 0.12) * 86,
      128 + Math.cos(a) * 58,
      128 + Math.sin(a) * 58
    );
    ctx.stroke();
  }

  // Dark cold iris
  const iris = ctx.createRadialGradient(128, 128, 10, 128, 128, 50);
  iris.addColorStop(0, '#141110');
  iris.addColorStop(0.6, '#5a4634');
  iris.addColorStop(0.88, '#1b1514');
  iris.addColorStop(1, 'rgba(20,16,16,0)');
  ctx.fillStyle = iris;
  ctx.beginPath();
  ctx.arc(128, 128, 50, 0, Math.PI * 2);
  ctx.fill();

  // Deep dilated pupil
  ctx.fillStyle = '#030304';
  ctx.beginPath();
  ctx.arc(128, 128, 25, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Eyeball whose iris is projected straight along +Z, so it stays round. */
function createEyeball(radius: number, map: THREE.Texture): THREE.Mesh {
  const geo = new THREE.SphereGeometry(radius, 24, 18);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, 0.5 + (pos.getX(i) / radius) * 0.36, 0.5 + (pos.getY(i) / radius) * 0.36);
  }
  return new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ map, color: 0x8a8a8a, roughness: 0.12 })
  );
}

/** Upper and lower lid, raw along the edge: skin that split around an eye that was never meant to be there. */
function createTornLids(radius: number): THREE.Mesh[] {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, side: THREE.DoubleSide });
  const skin = new THREE.Color(0x4a3f38);
  const raw = new THREE.Color(0x2a0709);
  return [0.36, 0.44].map((gap, lower) => {
    const span = Math.PI / 2 - gap;
    const geo = new THREE.SphereGeometry(radius * 1.09, 40, 14, 0, Math.PI * 2, 0, span);
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    const colors = new Float32Array(pos.count * 3);
    const tint = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const edge = 1 - uv.getY(i);
      tint.copy(skin).lerp(raw, THREE.MathUtils.smoothstep(edge, 0.55, 0.98));
      tint.toArray(colors, i * 3);
      // The corners of the eye close: the edge dips towards the middle on both sides.
      const side = Math.abs(pos.getX(i)) / radius;
      const drop = edge * (0.42 * side * side + 0.05 * Math.sin(pos.getX(i) * 900 + lower * 2));
      pos.setY(i, pos.getY(i) - drop * radius * Math.max(0, pos.getZ(i) / radius));
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (lower) geo.rotateZ(Math.PI);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, mat);
  });
}

/** Puts eyeballs on the model's eye markers and hands them to the head bone. */
function mountEyes(figure: Figure, names: string[], radius: number, forward: number, torn: boolean): THREE.Group {
  const eyes = new THREE.Group();
  figure.root.updateMatrixWorld(true);
  const map = createEyeTexture();
  for (const name of names) {
    const marker = figure.root.getObjectByName(name);
    if (!marker) continue;
    const at = marker.getWorldPosition(new THREE.Vector3());
    const eye = createEyeball(radius, map);
    eye.position.copy(at);
    eye.position.z += forward;
    eyes.add(eye);
    if (torn) for (const lid of createTornLids(radius)) {
      lid.position.copy(eye.position);
      eyes.add(lid);
    }
  }
  figure.root.add(eyes);
  figure.parts.Head.attach(eyes);
  return eyes;
}

/** The flashlight from the first-person hand, centred on its grip and pointing along +Z. */
async function createTorch(): Promise<THREE.Group> {
  const torch = new THREE.Group();
  try {
    const flash = (await loadCharacter('hands')).getObjectByName('flash');
    const inner = new THREE.Group();
    for (const child of flash?.children ?? []) {
      if (child.name.startsWith('torch')) inner.add(child.clone());
    }
    inner.position.set(-0.01, -0.01, -0.05);
    inner.rotation.y = Math.PI;
    torch.add(inner);
  } catch {
    // The light itself still works without the casing.
  }
  return torch;
}

const gripWorld = new THREE.Vector3();

/** Moves a held object to the palm while leaving its own aim alone. */
export function placeInHand(grip: THREE.Object3D, held: THREE.Object3D): void {
  if (!held.parent) return;
  grip.updateWorldMatrix(true, false);
  held.position.copy(held.parent.worldToLocal(grip.getWorldPosition(gripWorld)));
}

export interface FacelessEntityRig {
  root: THREE.Group;
  parts: Record<string, THREE.Object3D>;
  grip: THREE.Object3D;
  /** Rest height of the pelvis; the walk cycle bounces around it. */
  bodyY: number;
  eyeGroup: THREE.Object3D;
  earGroup: THREE.Object3D;
  flashlightGroup: THREE.Group;
  stolenSpot: THREE.SpotLight;
  stolenSpotTarget: THREE.Object3D;
  mistPoints: THREE.Points;
  faceMat: THREE.MeshStandardMaterial;
  /** Set only on the double: the lantern it holds. Stolen parts are never grafted onto that body. */
  carried?: THREE.Object3D;
  /** Living flesh replaces the dead limb once that part has been taken. */
  setLiving: (part: 'arm' | 'leg', on: boolean) => void;
}

function createStolenBeam(): Pick<FacelessEntityRig, 'flashlightGroup' | 'stolenSpot' | 'stolenSpotTarget'> {
  const flashlightGroup = new THREE.Group();
  flashlightGroup.visible = false;

  // Soft vertical-gradient volumetric light cone slicing FORWARD through dark fog (zero hard triangle edges!)
  const beamGeo = new THREE.ConeGeometry(1.65, 8.5, 28, 1, true);
  beamGeo.translate(0, -4.25, 0);
  beamGeo.rotateX(-Math.PI / 2); // Tip at origin, flares cleanly along +Z (forward!)
  // Fades along its length and towards the silhouette, so the cone never shows a hard edge
  const beamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying float vAlong;
      varying vec3 vNormalView;
      varying vec3 vToEye;
      void main() {
        vAlong = position.z / 8.5;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vToEye = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying float vAlong;
      varying vec3 vNormalView;
      varying vec3 vToEye;
      void main() {
        float facing = abs(dot(normalize(vNormalView), normalize(vToEye)));
        float fade = pow(1.0 - clamp(vAlong, 0.0, 1.0), 2.2);
        gl_FragColor = vec4(vec3(1.0, 0.93, 0.8) * facing * facing * fade * 0.3, 1.0);
      }`,
  });
  const beamCone = new THREE.Mesh(beamGeo, beamMat);
  beamCone.position.z = 0.13;
  beamCone.rotation.x = 0.08; // Slight downward aim toward corridor floor
  flashlightGroup.add(beamCone);

  const stolenSpot = new THREE.SpotLight(0xfff1dc, 44.0, 28, Math.PI / 5.0, 0.58, 1.35);
  stolenSpot.position.set(0, 0, 0.15);
  const stolenSpotTarget = new THREE.Object3D();
  stolenSpotTarget.position.set(0, -0.5, 7.5);
  flashlightGroup.add(stolenSpot, stolenSpotTarget);
  stolenSpot.target = stolenSpotTarget;
  return { flashlightGroup, stolenSpot, stolenSpotTarget };
}

function createMist(): THREE.Points {
  const mistCount = 58;
  const mistPos = new Float32Array(mistCount * 3);
  for (let i = 0; i < mistCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const rad = 0.15 + Math.random() * 0.36;
    mistPos[i * 3] = Math.cos(a) * rad;
    mistPos[i * 3 + 1] = 0.1 + Math.random() * 1.95;
    mistPos[i * 3 + 2] = Math.sin(a) * rad;
  }
  const mistGeo = new THREE.BufferGeometry();
  mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPos, 3));
  const mistMat = new THREE.PointsMaterial({
    map: createSoftParticleTexture(false),
    color: 0x090b10,
    size: 0.65,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  return new THREE.Points(mistGeo, mistMat);
}

/** The unknown entity: skin grown shut over a screaming face, wearing the same gown marked 308. */
export async function buildFacelessShadowEntity(): Promise<FacelessEntityRig> {
  const figure = await buildFigure('entity', 2.05, 0.15);
  const { root, parts, meshes, grip } = figure;

  // Only your right eye is taken, so a single eye opens in the sealed face.
  const eyeGroup = mountEyes(figure, ['eyeR'], 0.0165, 0.003, true);
  eyeGroup.visible = false;
  const earGroup = meshes.get('ears') ?? new THREE.Group();
  earGroup.visible = false;

  const beam = createStolenBeam();
  beam.flashlightGroup.add(await createTorch());
  parts.Body.add(beam.flashlightGroup);
  const mistPoints = createMist();
  root.add(mistPoints);

  const reference = meshes.get('live_ref');
  const living = reference?.material as THREE.Material | undefined;
  reference?.removeFromParent();
  const limbs = { arm: meshes.get('armL'), leg: meshes.get('legR') };
  const dead = limbs.arm?.material as THREE.Material | undefined;

  return {
    root,
    parts,
    grip,
    bodyY: parts.Body.position.y,
    eyeGroup,
    earGroup,
    ...beam,
    mistPoints,
    faceMat: (meshes.get('head')?.material as THREE.MeshStandardMaterial) ?? new THREE.MeshStandardMaterial(),
    setLiving: (part, on) => {
      const limb = limbs[part];
      if (limb && living && dead) limb.material = on ? living : dead;
    },
  };
}

/** The other self waiting on the bridge: the patient, whole, with a lantern in hand. */
export async function buildPatientDouble(lantern: THREE.Object3D): Promise<FacelessEntityRig> {
  const figure = await buildFigure('player', 1.73, 0.09);
  const { root, parts, grip } = figure;
  const eyeGroup = mountEyes(figure, ['eyeL', 'eyeR'], 0.0122, 0, false);

  const box = new THREE.Box3().setFromObject(lantern);
  const size = box.getSize(new THREE.Vector3());
  const scale = 0.3 / Math.max(0.01, size.y);
  lantern.scale.multiplyScalar(scale);
  lantern.position.set(0, -box.max.y * scale, 0);
  const glow = new THREE.PointLight(0xffb870, 3.2, 7, 1.5);
  glow.position.set(0, -0.16, 0.16);
  const carried = new THREE.Group();
  carried.add(lantern, glow);
  root.add(carried);
  placeInHand(grip, carried);

  // The rig interface needs these, but they stay hidden: nothing is grafted onto this body.
  const beam = createStolenBeam();
  const mistPoints = createMist();
  mistPoints.visible = false;
  return {
    root,
    parts,
    grip,
    carried,
    bodyY: parts.Body.position.y,
    eyeGroup,
    earGroup: new THREE.Group(),
    ...beam,
    mistPoints,
    faceMat: new THREE.MeshStandardMaterial(),
    setLiving: () => {},
  };
}

/** The empty gown sitting in the drain: a person from afar, nobody inside up close. */
export async function buildEmptyGown(): Promise<THREE.Group> {
  const gown = new THREE.Group();
  try {
    gown.add((await loadCharacter('gown')).clone(true));
  } catch (error) {
    console.error('Empty gown model failed to load', error);
    const heap = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.2, 0.3, 8, 18),
      new THREE.MeshStandardMaterial({ color: 0x4a3c1c, roughness: 0.95 })
    );
    heap.position.set(0, 0.35, 0.22);
    gown.add(heap);
  }
  gown.traverse((o) => {
    o.castShadow = o.receiveShadow = true;
  });
  return gown;
}

export interface PlayerShell {
  group: THREE.Group;
  parts: Record<string, THREE.Object3D>;
  grip: THREE.Object3D;
  torch: THREE.Group;
  /** Faint light on your face, turned on only while the mirror is being drawn. */
  mirrorLight: THREE.PointLight;
  materials: THREE.MeshStandardMaterial[];
  heartCore: THREE.Sprite;
  heartLight: THREE.PointLight;
  sightjackAura: THREE.Group;
  sightjackRing: THREE.Mesh;
}

/** Your own body, seen only in the room 308 mirror and through the entity's eye while holding Q. */
export async function buildSmoothPlayerShell(): Promise<PlayerShell> {
  const figure = await buildFigure('player', 1.73, 0.09);
  const { root: group, parts, meshes, grip } = figure;
  mountEyes(figure, ['eyeL', 'eyeR'], 0.0122, 0, false);

  // Own copies: these fade with the stolen senses, the double on the bridge does not.
  const own = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  for (const mesh of meshes.values()) {
    const shared = mesh.material as THREE.MeshStandardMaterial;
    let copy = own.get(shared);
    if (!copy) own.set(shared, (copy = shared.clone()));
    mesh.material = copy;
  }

  const torch = await createTorch();
  group.add(torch);
  const mirrorLight = new THREE.PointLight(0xc4d2de, 0, 3.4, 1.4);
  mirrorLight.position.set(0.3, 1.6, 0.75);
  group.add(mirrorLight);

  // Through-wall silhouette and heartbeat, shown only inside the sightjack view
  const sightjackAura = new THREE.Group();
  sightjackAura.visible = false;
  const xrayMat = new THREE.MeshBasicMaterial({
    color: 0xe02834,
    transparent: true,
    opacity: 0.2,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  for (const name of ['head', 'armL', 'armR', 'legL', 'legR', 'shirt', 'pants']) {
    const mesh = meshes.get(name);
    if (!mesh) continue;
    const ghost = new THREE.SkinnedMesh(mesh.geometry, xrayMat);
    ghost.bind(mesh.skeleton, mesh.bindMatrix);
    ghost.frustumCulled = false;
    ghost.renderOrder = 997;
    sightjackAura.add(ghost);
  }

  const heartCore = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: createSoftParticleTexture(false),
      color: 0xff2832,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false,
      fog: false,
    })
  );
  const heartHolder = new THREE.Group();
  heartHolder.position.set(0.03, 1.27, 0.02);
  heartHolder.scale.setScalar(0.34);
  heartHolder.add(heartCore);
  heartCore.renderOrder = 999;
  const heartLight = new THREE.PointLight(0xd92626, 2.4, 3.2, 1.6);
  heartLight.position.set(0.03, 1.27, 0.34);

  const sightjackRing = new THREE.Mesh(
    new THREE.RingGeometry(0.28, 0.36, 32),
    new THREE.MeshBasicMaterial({
      color: 0xff3b42,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      fog: false,
    })
  );
  sightjackRing.rotation.x = -Math.PI / 2;
  sightjackRing.position.set(0, 0.08, 0);
  sightjackRing.renderOrder = 998;
  sightjackAura.add(heartHolder, heartLight, sightjackRing);
  group.add(sightjackAura);

  return {
    group,
    parts,
    grip,
    torch,
    mirrorLight,
    materials: [...own.values()],
    heartCore,
    heartLight,
    sightjackAura,
    sightjackRing,
  };
}

/** Fallback first-person hand: a plain fist, with a plain torch or blade so you still know what you hold. */
function plainHand(kind: 'flash' | 'knife' | 'open' | 'open_blood'): THREE.Group {
  const hand = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, color: number, z: number, y = 0) => {
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.8 }));
    mesh.position.set(0, y, z);
    hand.add(mesh);
  };
  add(new THREE.SphereGeometry(0.045, 16, 12), kind === 'open_blood' ? 0x5a1a16 : 0x6a5548, 0);
  add(new THREE.CapsuleGeometry(0.036, 0.3, 6, 14).rotateX(Math.PI / 2), 0x4a3c1c, 0.2, -0.02);
  if (kind === 'flash') add(new THREE.CylinderGeometry(0.024, 0.02, 0.2, 16).rotateX(-Math.PI / 2), 0x17181a, -0.06, 0.03);
  if (kind === 'knife') add(new THREE.BoxGeometry(0.006, 0.028, 0.17), 0x8a8f94, -0.12, 0.02);
  return hand;
}

/** First-person right hand and whatever it holds; the model is already in view space. */
export async function buildSmoothFirstPersonHand(
  kind: 'flash' | 'knife' | 'open' | 'open_blood'
): Promise<THREE.Group> {
  const hand = new THREE.Group();
  let source: THREE.Object3D | undefined;
  try {
    source = (await loadCharacter('hands')).getObjectByName(kind === 'open_blood' ? 'open' : kind);
  } catch (error) {
    console.error('First-person hand model failed to load', error);
  }
  if (!source) return plainHand(kind);
  hand.add(source.clone(true));
  hand.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    if (kind === 'open_blood' && mesh.name.startsWith('skin')) {
      const bloody = (mesh.material as THREE.MeshStandardMaterial).clone();
      bloody.color.set(0xb0483f);
      bloody.roughness = 0.3;
      mesh.material = bloody;
    }
  });
  return hand;
}
