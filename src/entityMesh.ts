import * as THREE from 'three';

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

/** High-resolution uncanny pale waxy skin texture for the faceless head */
function createFacelessSkinTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  // Pale bone-ivory / cold ash base
  const bg = ctx.createRadialGradient(256, 230, 30, 256, 256, 300);
  bg.addColorStop(0, '#cfc7b8');
  bg.addColorStop(0.55, '#a49b8d');
  bg.addColorStop(0.85, '#554f4b');
  bg.addColorStop(1, '#121114');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle organic skin mottling & faint sunken facial shadows (NO eyes, NO mouth — unsettlingly blank!)
  for (let i = 0; i < 420; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = 4 + Math.random() * 24;
    ctx.fillStyle =
      Math.random() > 0.5
        ? `rgba(45, 38, 42, ${0.02 + Math.random() * 0.04})`
        : `rgba(220, 212, 198, ${0.015 + Math.random() * 0.03})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Very delicate concave cheek/brow shading (NO dark horizontal bar across the blank mask!)
  const browShade = ctx.createRadialGradient(256, 200, 12, 256, 200, 110);
  browShade.addColorStop(0, 'rgba(225, 220, 210, 0.14)');
  browShade.addColorStop(1, 'rgba(35, 30, 34, 0)');
  ctx.fillStyle = browShade;
  ctx.fillRect(100, 100, 312, 240);

  // Subtle dark shadow fading from the back/sides of head into void
  const edge = ctx.createLinearGradient(0, 0, 512, 0);
  edge.addColorStop(0, 'rgba(8,8,12,0.92)');
  edge.addColorStop(0.18, 'rgba(8,8,12,0.0)');
  edge.addColorStop(0.82, 'rgba(8,8,12,0.0)');
  edge.addColorStop(1, 'rgba(8,8,12,0.92)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 512, 512);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Realistic wet human eye texture (glistening iris + dilated pupil + fine capillaries) */
function createUncannyEyeTexture(): THREE.CanvasTexture {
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
  const iris = ctx.createRadialGradient(128, 128, 10, 128, 128, 44);
  iris.addColorStop(0, '#141110');
  iris.addColorStop(0.55, '#3b2e26');
  iris.addColorStop(0.88, '#1b1514');
  iris.addColorStop(1, 'rgba(20,16,16,0)');
  ctx.fillStyle = iris;
  ctx.beginPath();
  ctx.arc(128, 128, 44, 0, Math.PI * 2);
  ctx.fill();

  // Deep dilated pupil
  ctx.fillStyle = '#030304';
  ctx.beginPath();
  ctx.arc(128, 128, 22, 0, Math.PI * 2);
  ctx.fill();

  // Wet cornea specular glint (makes the gaze feel startlingly ALIVE!)
  ctx.fillStyle = 'rgba(255, 250, 245, 0.92)';
  ctx.beginPath();
  ctx.arc(114, 114, 7, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface FacelessEntityRig {
  root: THREE.Group;
  parts: Record<string, THREE.Object3D>;
  eyeGroup: THREE.Group;
  earGroup: THREE.Group;
  flashlightGroup: THREE.Group;
  stolenSpot: THREE.SpotLight;
  stolenSpotTarget: THREE.Object3D;
  mistPoints: THREE.Points;
  faceMat: THREE.MeshStandardMaterial;
  shadowMat: THREE.MeshStandardMaterial;
}

/**
 * OPTION 1 SIGNATURE ENTITY:
 * Tall (~2.08m), smooth sculpted uncanny shadow-humanoid with a blank pale waxy face
 * surrounded by curling black mist. As it steals your Ear, Eye, Flashlight, Leg, Arm,
 * living human features graft onto its empty silhouette!
 */
export function buildFacelessShadowEntity(): FacelessEntityRig {
  const root = new THREE.Group();
  const parts: Record<string, THREE.Object3D> = {};

  const skinTex = createFacelessSkinTexture();
  const eyeTex = createUncannyEyeTexture();

  // Pitch-dark velvety shadow-cloth material with subtle eerie cold rim catch
  const shadowMat = new THREE.MeshStandardMaterial({
    color: 0x0b0c10,
    roughness: 0.86,
    metalness: 0.08,
    emissive: 0x05070b,
    emissiveIntensity: 0.45,
  });

  // Slightly translucent ragged shadow-shroud edges
  const shroudMat = new THREE.MeshStandardMaterial({
    color: 0x07080b,
    roughness: 0.95,
    metalness: 0.02,
    transparent: true,
    opacity: 0.84,
    side: THREE.DoubleSide,
  });

  // Pale bone-ivory waxy skin for faceless head & gaunt hands
  const faceMat = new THREE.MeshStandardMaterial({
    map: skinTex,
    color: 0xd8d0c2,
    roughness: 0.48,
    metalness: 0.02,
  });

  const handSkinMat = new THREE.MeshStandardMaterial({
    color: 0xa89f92,
    roughness: 0.56,
    metalness: 0.02,
  });

  // --- TORSO (Body pivot at pelvis height 1.02m — tall uncanny 2.08m proportion!) ---
  const body = new THREE.Group();
  body.position.set(0, 1.02, 0);
  root.add(body);
  parts.Body = body;

  // Smooth gaunt torso via LatheGeometry (28 smooth radial segments!)
  const torsoProfile = [
    new THREE.Vector2(0.01, -0.08),
    new THREE.Vector2(0.145, 0.0),
    new THREE.Vector2(0.125, 0.18),
    new THREE.Vector2(0.155, 0.36),
    new THREE.Vector2(0.205, 0.54),
    new THREE.Vector2(0.175, 0.66),
    new THREE.Vector2(0.068, 0.72),
    new THREE.Vector2(0.052, 0.82), // slender elongated neck
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoProfile, 28);
  torsoGeo.scale(1.08, 1.0, 0.66);
  const torsoMesh = new THREE.Mesh(torsoGeo, shadowMat);
  torsoMesh.castShadow = true;
  torsoMesh.receiveShadow = true;
  body.add(torsoMesh);

  // Draped dark coat / shroud strips hanging past knees
  const skirtGeo = new THREE.CylinderGeometry(0.15, 0.25, 0.96, 24, 4, true);
  skirtGeo.scale(1.05, 1.0, 0.72);
  const skirt = new THREE.Mesh(skirtGeo, shroudMat);
  skirt.position.set(0, -0.42, -0.01);
  body.add(skirt);

  // Subtle hunched shoulder cloak collar
  const collarGeo = new THREE.TorusGeometry(0.11, 0.048, 12, 24);
  collarGeo.scale(1.45, 0.95, 1.0);
  const collar = new THREE.Mesh(collarGeo, shadowMat);
  collar.rotation.x = Math.PI / 2 + 0.14;
  collar.position.set(0, 0.68, 0.0);
  body.add(collar);

  // --- UNCANNY FACELESS HEAD (Mounted on elongated neck) ---
  const head = new THREE.Group();
  head.position.set(0, 0.83, 0.02);
  body.add(head);
  parts.Head = head;

  // Smooth anatomical cranium + tapered jaw via LatheGeometry (32 segments — ZERO blocky facets!)
  const headProfile = [
    new THREE.Vector2(0.005, -0.02),
    new THREE.Vector2(0.048, 0.0),
    new THREE.Vector2(0.072, 0.05),
    new THREE.Vector2(0.088, 0.12),
    new THREE.Vector2(0.098, 0.19),
    new THREE.Vector2(0.094, 0.25),
    new THREE.Vector2(0.072, 0.295),
    new THREE.Vector2(0.028, 0.318),
    new THREE.Vector2(0.001, 0.324),
  ];
  const headGeo = new THREE.LatheGeometry(headProfile, 32);
  headGeo.scale(0.95, 1.0, 1.12);
  // Rotate so face texture center aligns with +Z
  headGeo.rotateY(-Math.PI / 2);
  const headMesh = new THREE.Mesh(headGeo, faceMat);
  headMesh.castShadow = true;
  head.add(headMesh);

  // Dark void hair/shadow strands clinging to back, crown, and draping down the temples (breaks up bare oval!)
  const crownGeo = new THREE.SphereGeometry(0.105, 24, 20, 0, Math.PI * 2, 0, Math.PI * 0.64);
  crownGeo.scale(0.96, 1.24, 1.12);
  const crown = new THREE.Mesh(crownGeo, shadowMat);
  crown.position.set(0, 0.185, -0.026);
  crown.rotation.x = -0.35;
  head.add(crown);

  for (const sx of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const strand = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.011 - i * 0.002, 0.18 + i * 0.05, 4, 8),
        shadowMat
      );
      strand.position.set(sx * (0.088 - i * 0.012), 0.14 - i * 0.02, 0.02 - i * 0.028);
      strand.rotation.z = sx * (0.12 + i * 0.04);
      head.add(strand);
    }
  }

  // --- STOLEN EYES GROUP (Hidden until Eye is stolen -> realistic wet staring human eyes emerge on the blank face!) ---
  const eyeGroup = new THREE.Group();
  eyeGroup.visible = false;
  head.add(eyeGroup);

  const socketMat = new THREE.MeshStandardMaterial({ color: 0x16090b, roughness: 0.7 });
  const eyeballMat = new THREE.MeshStandardMaterial({
    map: eyeTex,
    roughness: 0.12,
    metalness: 0.05,
    emissive: 0x302624,
    emissiveIntensity: 0.45,
  });

  for (const sx of [-1, 1]) {
    // Dark recessed eyelid slit
    const slit = new THREE.Mesh(new THREE.SphereGeometry(0.024, 16, 12), socketMat);
    slit.scale.set(1.25, 0.68, 0.55);
    slit.position.set(sx * 0.036, 0.162, 0.095);
    eyeGroup.add(slit);

    // Glistening wet eyeball staring straight forward (+Z)
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0175, 20, 16), eyeballMat);
    eye.position.set(sx * 0.036, 0.162, 0.102);
    eye.rotation.y = -Math.PI / 2;
    eyeGroup.add(eye);
  }

  // --- STOLEN EARS GROUP (Hidden until Ear is stolen -> pale human ears graft onto both sides of blank skull!) ---
  const earGroup = new THREE.Group();
  earGroup.visible = false;
  head.add(earGroup);

  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.0085, 10, 18, Math.PI * 1.45), handSkinMat);
    ear.position.set(sx * 0.092, 0.155, 0.0);
    ear.rotation.set(0.1, sx * 1.25, sx * 0.3);
    ear.scale.set(0.85, 1.35, 0.7);
    earGroup.add(ear);

    const lobe = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 10), handSkinMat);
    lobe.position.set(sx * 0.09, 0.128, 0.004);
    earGroup.add(lobe);
  }

  // --- ELONGATED ARMS & ARTICULATED SPINDLY HANDS ---
  for (const [sx, suffix] of [
    [1, 'L'],
    [-1, 'R'],
  ] as Array<[number, string]>) {
    const arm = new THREE.Group();
    arm.position.set(sx * 0.23, 0.62, 0);
    body.add(arm);
    parts['Arm' + suffix] = arm;

    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.34, 8, 16), shadowMat);
    upper.position.y = -0.2;
    upper.castShadow = true;
    arm.add(upper);

    const fore = new THREE.Group();
    fore.position.set(0, -0.41, 0);
    arm.add(fore);
    parts['Fore' + suffix] = fore;

    const lower = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.34, 8, 16), shadowMat);
    lower.position.y = -0.19;
    lower.castShadow = true;
    fore.add(lower);

    // Pale uncanny hand + 5 elongated slender fingers
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.036, 14, 12), handSkinMat);
    palm.scale.set(0.75, 1.35, 0.45);
    palm.position.set(0, -0.42, 0.01);
    fore.add(palm);

    for (let f = 0; f < 5; f++) {
      const finger = new THREE.Mesh(new THREE.CapsuleGeometry(0.0055, 0.085 + (f === 2 ? 0.02 : 0), 4, 8), handSkinMat);
      finger.position.set((f - 2) * 0.013, -0.5, 0.015 + (f === 0 ? 0.015 : 0));
      finger.rotation.x = 0.18 + (f % 2) * 0.08;
      fore.add(finger);
    }
  }

  // --- STOLEN FLASHLIGHT + SOFT VOLUMETRIC BEAM (Attached to Body at right-hand height so it ALWAYS aims forward!) ---
  const flashlightGroup = new THREE.Group();
  flashlightGroup.visible = false;
  flashlightGroup.position.set(-0.27, 0.3, 0.42);
  body.add(flashlightGroup);

  const flashBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.02, 0.24, 16),
    new THREE.MeshStandardMaterial({ color: 0x22252a, roughness: 0.4, metalness: 0.7 })
  );
  flashBody.rotation.x = Math.PI / 2;
  flashlightGroup.add(flashBody);

  const lens = new THREE.Mesh(
    new THREE.CircleGeometry(0.024, 16),
    new THREE.MeshBasicMaterial({ color: 0xfff4df })
  );
  lens.position.z = 0.125;
  flashlightGroup.add(lens);

  // Soft vertical-gradient volumetric light cone slicing FORWARD through dark fog (zero hard triangle edges!)
  const beamCanvas = document.createElement('canvas');
  beamCanvas.width = 64;
  beamCanvas.height = 256;
  const bCtx = beamCanvas.getContext('2d')!;
  const bGrad = bCtx.createLinearGradient(0, 0, 0, 256);
  bGrad.addColorStop(0, 'rgba(255,240,210,0.45)');
  bGrad.addColorStop(0.25, 'rgba(255,235,200,0.18)');
  bGrad.addColorStop(0.75, 'rgba(235,220,195,0.04)');
  bGrad.addColorStop(1, 'rgba(220,210,190,0.0)');
  bCtx.fillStyle = bGrad;
  bCtx.fillRect(0, 0, 64, 256);
  const beamTex = new THREE.CanvasTexture(beamCanvas);

  const beamGeo = new THREE.ConeGeometry(1.65, 8.5, 28, 1, true);
  beamGeo.translate(0, -4.25, 0);
  beamGeo.rotateX(-Math.PI / 2); // Tip at origin, flares cleanly along +Z (forward!)
  const beamMat = new THREE.MeshBasicMaterial({
    map: beamTex,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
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

  // --- LONG SLENDER LEGS ---
  for (const [sx, suffix] of [
    [1, 'L'],
    [-1, 'R'],
  ] as Array<[number, string]>) {
    const leg = new THREE.Group();
    leg.position.set(sx * 0.1, 1.0, 0);
    root.add(leg);
    parts['Leg' + suffix] = leg;

    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.44, 8, 16), shadowMat);
    thigh.position.y = -0.26;
    thigh.castShadow = true;
    leg.add(thigh);

    const shin = new THREE.Group();
    shin.position.set(0, -0.52, 0);
    leg.add(shin);
    parts['Shin' + suffix] = shin;

    const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.44, 8, 16), shadowMat);
    calf.position.y = -0.24;
    calf.castShadow = true;
    shin.add(calf);
  }

  // --- CURLING BLACK SHADOW-MIST AURA PARTICLES ---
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
  const mistPoints = new THREE.Points(mistGeo, mistMat);
  root.add(mistPoints);

  return {
    root,
    parts,
    eyeGroup,
    earGroup,
    flashlightGroup,
    stolenSpot,
    stolenSpotTarget,
    mistPoints,
    faceMat,
    shadowMat,
  };
}

/**
 * SMOOTH HD PLAYER SILHOUETTE (Used ONLY in Room 308 Haunted Mirror & Entity's Right-Eye Q View!)
 * Replaces the blocky PS1 `man.glb` doll so seeing yourself through the Entity's eyes looks truly haunting!
 */
/**
 * HAUNTING DARK SHADOW SILHOUETTE OF THE PLAYER (Seen through Entity's Sightjack Eyes & Room 308 Mirror!)
 * Deep dark human form with a subtle, eerie pulsing crimson heartbeat glow inside the chest —
 * zero awkward bright mannequin look!
 */
export function buildSmoothPlayerShell(): {
  group: THREE.Group;
  materials: THREE.MeshStandardMaterial[];
  heartCore: THREE.Mesh;
  heartLight: THREE.PointLight;
  sightjackAura: THREE.Group;
  sightjackRing: THREE.Mesh;
} {
  const group = new THREE.Group();
  const materials: THREE.MeshStandardMaterial[] = [];

  const shadowBodyMat = new THREE.MeshStandardMaterial({
    color: 0x0e1015,
    roughness: 0.92,
    metalness: 0.04,
    emissive: 0x08070a,
    emissiveIntensity: 0.4,
  });
  const paleEdgeMat = new THREE.MeshStandardMaterial({
    color: 0x26242a,
    roughness: 0.85,
    metalness: 0.04,
  });
  materials.push(shadowBodyMat, paleEdgeMat);

  // Dark human torso with realistic shoulders & waist
  const torsoPts = [
    new THREE.Vector2(0.01, 0.86),
    new THREE.Vector2(0.145, 0.88),
    new THREE.Vector2(0.135, 1.08),
    new THREE.Vector2(0.172, 1.32),
    new THREE.Vector2(0.195, 1.46),
    new THREE.Vector2(0.16, 1.54),
    new THREE.Vector2(0.06, 1.56),
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoPts, 24);
  torsoGeo.scale(1.08, 1.0, 0.66);
  group.add(new THREE.Mesh(torsoGeo, shadowBodyMat));

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.054, 0.12, 16), paleEdgeMat);
  neck.position.set(0, 1.6, 0);
  group.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.104, 24, 20), paleEdgeMat);
  head.scale.set(0.92, 1.12, 1.02);
  head.position.set(0, 1.74, 0.01);
  group.add(head);

  for (const sx of [-1, 1]) {
    const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.056, 14, 12), shadowBodyMat);
    shoulder.position.set(sx * 0.2, 1.46, 0);
    group.add(shoulder);

    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.48, 8, 14), shadowBodyMat);
    arm.position.set(sx * 0.22, 1.19, 0);
    arm.rotation.z = sx * 0.06;
    group.add(arm);

    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.74, 8, 16), shadowBodyMat);
    leg.position.set(sx * 0.092, 0.44, 0);
    group.add(leg);
  }

  // Living crimson heartbeat core (visible through walls during Q Sightjack!)
  const heartMat = new THREE.MeshBasicMaterial({
    color: 0xff2832,
    transparent: true,
    opacity: 0.9,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  const heartCore = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), heartMat);
  heartCore.position.set(0, 1.32, 0);
  heartCore.renderOrder = 999;
  group.add(heartCore);

  const heartLight = new THREE.PointLight(0xd92626, 2.4, 3.2, 1.6);
  heartLight.position.set(0.03, 1.32, 0.24);
  group.add(heartLight);

  // THROUGH-WALL CRIMSON SOUL SILHOUETTE (ONLY enabled inside Entity's Sightjack pass — NEVER in Mirror!)
  // Lets you immediately recognize YOUR OWN position & posture even behind hospital walls!
  const sightjackAura = new THREE.Group();
  sightjackAura.visible = false;
  const xrayMat = new THREE.MeshBasicMaterial({
    color: 0xe02834,
    transparent: true,
    opacity: 0.34,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  const xTorso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.56, 8, 16), xrayMat);
  xTorso.position.set(0, 1.24, 0);
  xTorso.renderOrder = 997;
  sightjackAura.add(xTorso);

  const xHead = new THREE.Mesh(new THREE.SphereGeometry(0.115, 16, 14), xrayMat);
  xHead.position.set(0, 1.74, 0);
  xHead.renderOrder = 997;
  sightjackAura.add(xHead);

  const xLegs = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.58, 6, 12), xrayMat);
  xLegs.position.set(0, 0.48, 0);
  xLegs.renderOrder = 997;
  sightjackAura.add(xLegs);

  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xff3b42,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  const sightjackRing = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.36, 32), ringMat);
  sightjackRing.rotation.x = -Math.PI / 2;
  sightjackRing.position.set(0, 0.08, 0);
  sightjackRing.renderOrder = 998;
  sightjackAura.add(sightjackRing);

  group.add(sightjackAura);

  return { group, materials, heartCore, heartLight, sightjackAura, sightjackRing };
}

/**
 * SMOOTH HD FIRST-PERSON HAND + METALLIC FLASHLIGHT / KNIFE / BLOODY HAND
 * Replaces blocky low-poly cuboid fingers from the old 300p repo!
 */
export function buildSmoothFirstPersonHand(
  kind: 'flash' | 'knife' | 'open' | 'open_blood'
): THREE.Group {
  const root = new THREE.Group();

  const sleeveMat = new THREE.MeshStandardMaterial({
    color: 0x7a6c4c, // muted worn hospital patient sleeve
    roughness: 0.9,
    metalness: 0.02,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: kind === 'open_blood' ? 0x8f4e48 : 0xb5957a,
    roughness: kind === 'open_blood' ? 0.36 : 0.62,
    metalness: 0.04,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x3b4048,
    roughness: 0.34,
    metalness: 0.78,
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0x8d95a0,
    roughness: 0.22,
    metalness: 0.88,
  });

  // Forearm & hospital sleeve cuff angled smoothly from bottom-right toward forward (-Z)
  const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.36, 10, 18), sleeveMat);
  forearm.rotation.x = Math.PI / 2 - 0.16;
  forearm.rotation.z = 0.18;
  forearm.position.set(0.06, -0.05, 0.2);
  root.add(forearm);

  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.05, 0.04, 18), sleeveMat);
  cuff.rotation.x = Math.PI / 2 - 0.14;
  cuff.position.set(0.025, -0.02, 0.04);
  root.add(cuff);

  // Smooth wrist + sculpted palm
  const wrist = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.06, 8, 14), skinMat);
  wrist.rotation.x = Math.PI / 2;
  wrist.position.set(0.012, -0.01, -0.01);
  root.add(wrist);

  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.046, 16, 14), skinMat);
  palm.scale.set(0.82, 0.72, 1.22);
  palm.position.set(0.0, -0.005, -0.065);
  root.add(palm);

  // 4 smooth articulated curved fingers wrapped snugly around the grip + natural thumb
  const grip = kind === 'flash' || kind === 'knife';
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.009, 0.044, 6, 12), skinMat);
    const zOff = -0.042 - i * 0.017;
    if (grip) {
      f.position.set(-0.022, 0.008, zOff);
      f.rotation.z = 1.25;
      f.rotation.x = 0.08;
    } else {
      f.position.set((i - 1.5) * 0.017, 0.008, -0.115);
      f.rotation.x = Math.PI / 2 - 0.25;
    }
    root.add(f);
  }
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.01, 0.038, 6, 12), skinMat);
  thumb.position.set(0.018, 0.022, -0.056);
  thumb.rotation.set(0.55, 0.15, -0.45);
  root.add(thumb);

  if (kind === 'flash') {
    // Sleek dark metallic flashlight with gunmetal head — lens faces FORWARD (-Z), NOT back toward player!
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.021, 0.24, 20), metalMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(-0.01, 0.01, -0.085);
    root.add(barrel);

    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.025, 0.055, 20), chromeMat);
    head.rotation.x = Math.PI / 2;
    head.position.set(-0.01, 0.01, -0.215);
    root.add(head);

    const lens = new THREE.Mesh(
      new THREE.CircleGeometry(0.026, 20),
      new THREE.MeshBasicMaterial({ color: 0xfff3d8, side: THREE.FrontSide })
    );
    lens.position.set(-0.01, 0.01, -0.244);
    lens.rotation.y = Math.PI; // Faces -Z (away from camera, front side forward!)
    root.add(lens);
  } else if (kind === 'knife') {
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.015, 0.12, 14), metalMat);
    handle.rotation.x = Math.PI / 2 - 0.2;
    handle.position.set(-0.01, 0.01, -0.07);
    root.add(handle);

    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.024, 0.18), chromeMat);
    blade.position.set(-0.01, 0.022, -0.2);
    root.add(blade);
  }

  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      (o as THREE.Mesh).castShadow = false;
      (o as THREE.Mesh).receiveShadow = false;
    }
  });

  return root;
}
