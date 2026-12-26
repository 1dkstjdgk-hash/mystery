import * as THREE from 'three';
import { AABB, DoorData, LightSpec, LockerSpot } from './types';
import { AssetLibrary } from './assets';
import { GridNav } from './entity';
import { createSoftParticleTexture } from './entityMesh';

export type CellKind = '.' | ',' | 's' | 'm' | 'g' | 'b' | 'D' | 'w' | 'c';
// . indoor ward, , outdoor yard/forest, s tunnel/concrete, m morgue tile, g gorge, b bridge, D doorway, w flooded hall, c cold vault

export interface RectDef {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  kind: CellKind;
}

const CELL_HEIGHT: Record<CellKind, number> = {
  '.': 3.3,
  m: 3.3,
  c: 3.1,
  w: 3.3,
  s: 2.55,
  D: 2.35,
  ',': 6.0,
  g: 0,
  b: 0,
};

export class WorldBuilder implements GridNav {
  public readonly cellSize = 2.0;
  public root = new THREE.Group();
  public cells = new Map<string, CellKind>();
  public colliders: AABB[] = [];
  public doors = new Map<string, DoorData>();
  public lights: LightSpec[] = [];
  public lockers: LockerSpot[] = [];

  // Dynamic environment elements
  public dustSystem: THREE.Points | null = null;
  public rainSystem: THREE.Points | null = null;
  public rainEnabled = false;
  public blackout = false;
  /** Cells the entity must walk around for now, such as electrified water */
  public blockedCells = new Set<string>();

  // Real-time Haunted Mirrors (e.g. Room 308 Mirror showing your eroding reflection!)
  public mirrors: Array<{
    mesh: THREE.Mesh;
    camera: THREE.PerspectiveCamera;
    target: THREE.WebGLRenderTarget;
    pos: THREE.Vector3;
    normal: THREE.Vector3;
  }> = [];

  // Flashlight-Paradox Hidden Truths (ONLY visible when Entity's stolen beam hits them or Q-synced!)
  public hiddenTruths: Array<{
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    pos: THREE.Vector3;
  }> = [];

  private assets: AssetLibrary;
  private scene: THREE.Scene;
  private doorAnimations: Array<{
    door: DoorData;
    targetYaw: number;
  }> = [];

  constructor(scene: THREE.Scene, assets: AssetLibrary) {
    this.scene = scene;
    this.assets = assets;
    scene.add(this.root);
    this.createParticles();
  }

  public clear(): void {
    for (const m of this.mirrors) {
      m.target.dispose();
    }
    this.mirrors = [];
    this.hiddenTruths = [];
    this.root.clear();
    this.cells.clear();
    this.blockedCells.clear();
    this.colliders = [];
    this.doors.clear();
    this.lights = [];
    this.lockers = [];
    this.doorAnimations = [];
    this.rainEnabled = false;
    this.blackout = false;
  }

  public key(x: number, z: number): string {
    return `${x},${z}`;
  }

  public at(cx: number, cz: number, y = 0): THREE.Vector3 {
    return new THREE.Vector3((cx + 0.5) * this.cellSize, y, (cz + 0.5) * this.cellSize);
  }

  public cellOf(pos: THREE.Vector3): [number, number] {
    return [Math.floor(pos.x / this.cellSize), Math.floor(pos.z / this.cellSize)];
  }

  public kindAt(pos: THREE.Vector3): CellKind | '#' {
    const [x, z] = this.cellOf(pos);
    return this.cells.get(this.key(x, z)) ?? '#';
  }

  public buildLayout(rects: RectDef[], floorOverride?: Partial<Record<CellKind, string>>): void {
    for (const r of rects) {
      for (let x = r.x0; x <= r.x1; x++) {
        for (let z = r.z0; z <= r.z1; z++) {
          this.cells.set(this.key(x, z), r.kind);
        }
      }
    }

    const floorMatMap: Record<string, string> = {
      '.': floorOverride?.['.'] ?? 'floor',
      ',': floorOverride?.[','] ?? 'ground',
      s: floorOverride?.s ?? 'water',
      m: floorOverride?.m ?? 'tile',
      c: floorOverride?.c ?? 'tile',
      w: floorOverride?.w ?? 'tile',
      D: 'floor',
    };

    const wallMatMap: Record<string, string> = {
      '.': 'wall',
      s: 'concrete',
      m: 'tile',
      c: 'steel',
      w: 'wall_b',
      D: 'wall',
    };

    // Group quads per material for clean draw calls
    const buckets = new Map<
      string,
      { pos: number[]; norm: number[]; uv: number[]; idx: number[] }
    >();

    const addQuad = (
      mat: string,
      a: THREE.Vector3,
      b: THREE.Vector3,
      c: THREE.Vector3,
      d: THREE.Vector3,
      u0 = 0,
      v0 = 0,
      u1 = 1,
      v1 = 1
    ) => {
      let g = buckets.get(mat);
      if (!g) {
        g = { pos: [], norm: [], uv: [], idx: [] };
        buckets.set(mat, g);
      }
      const base = g.pos.length / 3;
      const n = new THREE.Vector3()
        .subVectors(b, a)
        .cross(new THREE.Vector3().subVectors(d, a))
        .normalize();
      for (const p of [a, b, c, d]) {
        g.pos.push(p.x, p.y, p.z);
        g.norm.push(n.x, n.y, n.z);
      }
      g.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const C = this.cellSize;
    const dirs: Array<[number, number]> = [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ];

    for (const [kStr, k] of this.cells.entries()) {
      const [cx, cz] = kStr.split(',').map(Number);
      const x = cx * C;
      const z = cz * C;
      const isGorge = k === 'g' || k === 'b';

      if (!isGorge) {
        const fk = floorMatMap[k] ?? 'floor';
        // Floor quad facing +Y
        addQuad(
          fk,
          new THREE.Vector3(x, 0, z + C),
          new THREE.Vector3(x + C, 0, z + C),
          new THREE.Vector3(x + C, 0, z),
          new THREE.Vector3(x, 0, z),
          (cx % 2) * 0.5,
          (cz % 2) * 0.5,
          (cx % 2) * 0.5 + 0.5,
          (cz % 2) * 0.5 + 0.5
        );

        // Ceiling for indoor cells
        if (k !== ',') {
          const h = CELL_HEIGHT[k];
          const ck = k === 's' ? 'concrete' : k === 'c' ? 'steel' : 'ceil';
          addQuad(
            ck,
            new THREE.Vector3(x, h, z),
            new THREE.Vector3(x + C, h, z),
            new THREE.Vector3(x + C, h, z + C),
            new THREE.Vector3(x, h, z + C),
            0,
            0,
            1,
            1
          );
        }
      }

      // Check 4 neighbors for walls & collision edges
      for (const [dx, dz] of dirs) {
        const nk = this.cells.get(this.key(cx + dx, cz + dz)) ?? '#';
        let lo = 0;
        let hi = CELL_HEIGHT[k];
        let mt = wallMatMap[k] ?? 'wall';
        let solidWall = false;

        if (isGorge) {
          if (nk === 'g' || nk === 'b') continue;
          lo = -32;
          hi = nk === '#' ? 7.5 : 0;
          mt = 'rock';
        } else if (k === ',') {
          if (nk === 'g' || nk === 'b' || nk === ',') continue;
          if (nk === '#') {
            mt = 'forest';
            hi = 8.0;
            solidWall = true;
          } else {
            mt = 'brick';
            if (nk === 'D') {
              lo = CELL_HEIGHT.D;
            } else {
              solidWall = true;
            }
          }
        } else if (nk === '#') {
          solidWall = true;
        } else {
          if (nk === ',' || CELL_HEIGHT[nk] >= hi) continue;
          lo = CELL_HEIGHT[nk];
        }

        // Wall quad facing inward toward cell center
        const midX = x + C * 0.5 + dx * C * 0.5;
        const midZ = z + C * 0.5 + dz * C * 0.5;
        const rx = -dz * C * 0.5;
        const rz = dx * C * 0.5;

        const a = new THREE.Vector3(midX + rx, lo, midZ + rz);
        const b = new THREE.Vector3(midX - rx, lo, midZ - rz);
        const c = new THREE.Vector3(midX - rx, hi, midZ - rz);
        const d = new THREE.Vector3(midX + rx, hi, midZ + rz);

        const repeatY = (hi - lo) / (mt === 'rock' || mt === 'forest' ? 6.0 : 3.2);
        addQuad(mt, a, b, c, d, 0, 0, 1, repeatY);

        if (solidWall) {
          const pad = 0.08;
          if (dx !== 0) {
            this.colliders.push({
              minX: midX - pad,
              maxX: midX + pad,
              minZ: z,
              maxZ: z + C,
              enabled: true,
            });
          } else {
            this.colliders.push({
              minX: x,
              maxX: x + C,
              minZ: midZ - pad,
              maxZ: midZ + pad,
              enabled: true,
            });
          }
        }
      }

      // Doorway side jambs (use plain dark wood frame, NOT 'door' texture which paints duplicate doorknobs!)
      if (k === 'D') {
        const alongZ = (this.cells.get(this.key(cx, cz + 1)) ?? '#') !== '#';
        const jambMat = this.assets.getMaterial('wood');
        for (const s of [-1, 1]) {
          const geo = new THREE.BoxGeometry(
            alongZ ? 0.24 : 1.98,
            2.35,
            alongZ ? 1.98 : 0.24
          );
          const mesh = new THREE.Mesh(geo, jambMat);
          mesh.position.set(
            x + 1 + (alongZ ? s * 0.88 : 0),
            1.175,
            z + 1 + (alongZ ? 0 : s * 0.88)
          );
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          this.root.add(mesh);
        }
      }
    }

    // Build batched meshes
    for (const [matName, g] of buckets.entries()) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.norm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
      geo.setIndex(g.idx);
      const mesh = new THREE.Mesh(geo, this.assets.getMaterial(matName));
      mesh.receiveShadow = true;
      mesh.castShadow = matName !== 'ground' && matName !== 'floor' && matName !== 'tile';
      this.root.add(mesh);
    }
  }

  public addCollider(
    cx: number,
    cz: number,
    w: number,
    d: number,
    id?: string
  ): AABB {
    const box: AABB = {
      minX: cx - w * 0.5,
      maxX: cx + w * 0.5,
      minZ: cz - d * 0.5,
      maxZ: cz + d * 0.5,
      id,
      enabled: true,
    };
    this.colliders.push(box);
    return box;
  }

  public async addProp(
    modelName: string,
    pos: THREE.Vector3,
    rotY = 0,
    colSize?: [number, number],
    scale = 1
  ): Promise<THREE.Group> {
    const m = await this.assets.instantiateModel(modelName);
    m.position.copy(pos);
    m.rotation.y = rotY;
    if (scale !== 1) m.scale.setScalar(scale);
    this.root.add(m);
    if (colSize) {
      const c = Math.abs(Math.cos(rotY));
      const s = Math.abs(Math.sin(rotY));
      const w = colSize[0] * c + colSize[1] * s;
      const d = colSize[0] * s + colSize[1] * c;
      this.addCollider(pos.x, pos.z, w, d);
    }
    return m;
  }

  public async addDoor(
    id: string,
    modelName: 'door' | 'steel_door',
    cx: number,
    cz: number,
    alongZ: boolean,
    locked = false
  ): Promise<DoorData> {
    const p = this.at(cx, cz);
    const pivot = new THREE.Group();
    pivot.position.set(
      p.x + (alongZ ? -0.7 : 0),
      0,
      p.z + (alongZ ? 0 : 0.7)
    );
    const baseYaw = alongZ ? 0 : Math.PI / 2;
    pivot.rotation.y = baseYaw;
    const m = await this.assets.instantiateModel(modelName);
    pivot.add(m);
    this.root.add(pivot);

    const collider = this.addCollider(
      p.x,
      p.z,
      alongZ ? 1.5 : 0.25,
      alongZ ? 0.25 : 1.5,
      `door_${id}`
    );

    const data: DoorData = {
      id,
      pivot,
      baseYaw,
      open: false,
      locked,
      collider,
      cell: [cx, cz],
    };
    this.doors.set(id, data);
    return data;
  }

  public setDoorOpen(id: string, open: boolean, snap = false): void {
    const door = this.doors.get(id);
    if (!door) return;
    door.open = open;
    door.collider.enabled = !open;
    const targetYaw = door.baseYaw + (open ? 1.65 : 0);
    if (snap) {
      door.pivot.rotation.y = targetYaw;
    } else {
      this.doorAnimations = this.doorAnimations.filter((a) => a.door !== door);
      this.doorAnimations.push({ door, targetYaw });
    }
  }

  public async addHideLocker(
    id: string,
    pos: THREE.Vector3,
    rotY: number
  ): Promise<LockerSpot> {
    await this.addProp('locker', pos, rotY, [0.55, 0.55]);
    const forward = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY));
    const exitPos = pos.clone().addScaledVector(forward, 1.05);
    const insidePos = pos.clone().addScaledVector(forward, 0.12);
    const lookYaw = Math.atan2(-forward.x, -forward.z);
    const spot: LockerSpot = { id, pos: insidePos, exitPos, lookYaw };
    this.lockers.push(spot);
    return spot;
  }

  public addDecal(
    matName: string,
    pos: THREE.Vector3,
    w: number,
    h: number,
    rotY = 0,
    horizontal = false
  ): THREE.Mesh {
    // Render high-res smooth glowing moon + soft feathered radial mist halo (zero hard outer ring!)
    if (matName === 'moon') {
      const moonGeo = new THREE.SphereGeometry(w * 0.36, 32, 32);
      const moonMat = new THREE.MeshBasicMaterial({
        color: 0xded8c8,
        fog: false,
      });
      const moon = new THREE.Mesh(moonGeo, moonMat);
      moon.position.copy(pos);

      const haloMat = new THREE.SpriteMaterial({
        map: createSoftParticleTexture(false),
        color: 0x90a8c8,
        transparent: true,
        opacity: 0.38,
        fog: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.scale.set(w * 1.9, w * 1.9, 1);
      moon.add(halo);
      this.root.add(moon);
      return moon;
    }
    const geo = new THREE.PlaneGeometry(w, h);
    const mesh = new THREE.Mesh(geo, this.assets.getMaterial(matName));
    mesh.position.copy(pos);
    if (horizontal) {
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = rotY;
    } else {
      mesh.rotation.y = rotY;
    }
    mesh.receiveShadow = true;
    this.root.add(mesh);
    return mesh;
  }

  /** Creates a crisp high-res canvas sign / bloody wall writing mesh */
  public addWallText(
    text: string,
    pos: THREE.Vector3,
    rotY: number,
    options?: {
      width?: number;
      height?: number;
      color?: string;
      bg?: string;
      font?: string;
      glow?: boolean;
    }
  ): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 192;
    const ctx = canvas.getContext('2d')!;
    if (options?.bg) {
      ctx.fillStyle = options.bg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.fillStyle = options?.color ?? '#8b0b0b';
    ctx.font = options?.font ?? 'bold 74px "Noto Serif KR", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = options?.glow
      ? new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.FrontSide })
      : new THREE.MeshStandardMaterial({
          map: tex,
          transparent: true,
          roughness: 0.7,
          side: THREE.FrontSide,
          depthWrite: false,
        });
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(options?.width ?? 2.2, options?.height ?? 0.85),
      mat
    );
    mesh.position.copy(pos);
    mesh.rotation.y = rotY;
    this.root.add(mesh);
    return mesh;
  }

  /**
   * FLASHLIGHT PARADOX INSCRIPTION:
   * Completely invisible under normal/player light — reveals in eerie crimson/pale glow
   * ONLY when the Entity's stolen flashlight beam sweeps over it (or softly when holding Q)!
   */
  public addHiddenTruthText(
    text: string,
    pos: THREE.Vector3,
    rotY: number,
    width = 2.4,
    height = 0.72
  ): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 160;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ff6b6b';
    ctx.font = 'bold 54px "Noto Serif KR", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = '#c41212';
    ctx.shadowBlur = 14;
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    mesh.position.copy(pos);
    mesh.rotation.y = rotY;
    this.root.add(mesh);
    this.hiddenTruths.push({ mesh, mat, pos: pos.clone() });
    return mesh;
  }

  /**
   * REAL-TIME ROOM 308 HAUNTED MIRROR:
   * Mounts a tarnished metal-framed hospital mirror whose surface renders a real-time
   * reflected view showing YOUR progressively hollowing reflection!
   */
  public addHauntedMirror(
    pos: THREE.Vector3,
    rotY: number,
    w = 1.15,
    h = 1.65
  ): THREE.Mesh {
    const target = new THREE.WebGLRenderTarget(256, 384, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    const cam = new THREE.PerspectiveCamera(58, w / h, 0.1, 35);
    const normal = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY)).normalize();
    cam.position.copy(pos).addScaledVector(normal, 0.08);
    cam.lookAt(pos.clone().addScaledVector(normal, 4.0));

    // Mirror frame
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.14, h + 0.14, 0.06),
      this.assets.getMaterial('iron')
    );
    frame.position.copy(pos).addScaledVector(normal, -0.04);
    frame.rotation.y = rotY;
    this.root.add(frame);

    // Mirror glass displaying live RenderTarget (horizontally flipped like a true mirror!)
    const tex = target.texture;
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.x = -1;
    tex.offset.x = 1;

    const glassMat = new THREE.MeshBasicMaterial({
      map: tex,
      color: new THREE.Color(0xc5d0cf), // slightly tarnished clinical mirror glass
    });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glassMat);
    glass.position.copy(pos);
    glass.rotation.y = rotY;
    this.root.add(glass);

    this.mirrors.push({ mesh: glass, camera: cam, target, pos: pos.clone(), normal });
    return glass;
  }

  public updateHiddenTruths(
    dt: number,
    beam: { origin: THREE.Vector3; dir: THREE.Vector3 } | null,
    syncFocus: number,
    flashlightStolen: boolean
  ): void {
    for (const ht of this.hiddenTruths) {
      let targetAlpha = 0.0;
      if (beam) {
        const toText = ht.pos.clone().sub(beam.origin);
        const d = toText.length();
        if (d < 22) {
          const alignment = beam.dir.dot(toText.normalize());
          if (alignment > 0.78) {
            targetAlpha = Math.min(1, ((alignment - 0.78) / 0.16) * (1 - d / 24));
          }
        }
      }
      // Subtle ghostly resonance if player lost flashlight & holds Q!
      if (flashlightStolen && syncFocus > 0.15) {
        targetAlpha = Math.max(targetAlpha, syncFocus * 0.42);
      }
      ht.mat.opacity += (targetAlpha - ht.mat.opacity) * Math.min(1, dt * 6);
    }
  }

  public addPointLight(
    pos: THREE.Vector3,
    colorHex: number,
    energy: number,
    distance: number,
    when: () => boolean,
    flicker = 0,
    withFixture = false,
    fixtureYaw = 0
  ): LightSpec {
    // Legible, cold atmospheric hospital lighting (clear corridors with moody dark corners)
    const physicalEnergy = energy * 5.2;
    const light = new THREE.PointLight(colorHex, physicalEnergy, distance * 1.38, 1.3);
    light.position.copy(pos);
    light.castShadow = false;
    this.root.add(light);

    const spec: LightSpec = {
      light,
      baseEnergy: physicalEnergy,
      flicker,
      seed: Math.random() * 50,
      when,
    };

    if (withFixture) {
      const fixture = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 0.08, 0.22),
        new THREE.MeshStandardMaterial({
          color: colorHex,
          emissive: colorHex,
          emissiveIntensity: 2.2,
          roughness: 0.3,
        })
      );
      fixture.position.set(pos.x, pos.y + 0.42, pos.z);
      fixture.rotation.y = fixtureYaw;
      this.root.add(fixture);
      spec.glowMesh = fixture;
    }

    this.lights.push(spec);
    return spec;
  }

  private createParticles(): void {
    // Floating eerie hospital dust motes
    const dustCount = 260;
    const dustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      dustPos[i * 3] = (Math.random() - 0.5) * 18;
      dustPos[i * 3 + 1] = Math.random() * 4.5;
      dustPos[i * 3 + 2] = (Math.random() - 0.5) * 18;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dustMat = new THREE.PointsMaterial({
      map: createSoftParticleTexture(false),
      color: 0xcfd9e6,
      size: 0.08,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.dustSystem = new THREE.Points(dustGeo, dustMat);
    this.scene.add(this.dustSystem);

    // Outdoor storm rain drops (soft slanting raindrop streaks — zero square dots!)
    const rainCount = 750;
    const rainPos = new Float32Array(rainCount * 3);
    for (let i = 0; i < rainCount; i++) {
      rainPos[i * 3] = (Math.random() - 0.5) * 26;
      rainPos[i * 3 + 1] = Math.random() * 12;
      rainPos[i * 3 + 2] = (Math.random() - 0.5) * 26;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    const rainMat = new THREE.PointsMaterial({
      map: createSoftParticleTexture(true),
      color: 0xb8cde4,
      size: 0.24,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    this.rainSystem = new THREE.Points(rainGeo, rainMat);
    this.rainSystem.visible = false;
    this.scene.add(this.rainSystem);
  }

  public update(
    dt: number,
    time: number,
    playerPos: THREE.Vector3,
    entityPos?: THREE.Vector3 | null
  ): void {
    // Animate swinging doors
    for (let i = this.doorAnimations.length - 1; i >= 0; i--) {
      const anim = this.doorAnimations[i];
      const diff = anim.targetYaw - anim.door.pivot.rotation.y;
      if (Math.abs(diff) < 0.01) {
        anim.door.pivot.rotation.y = anim.targetYaw;
        this.doorAnimations.splice(i, 1);
      } else {
        anim.door.pivot.rotation.y += diff * Math.min(1, dt * 6.5);
      }
    }

    // Atmospheric fluorescent / lantern lights — smoothly dim & softly quiver when the Entity nears (NO harsh blackout strobe!)
    for (const l of this.lights) {
      const on = l.when() && !this.blackout;
      if (!on) {
        l.light.intensity = 0;
        if (l.glowMesh) l.glowMesh.visible = false;
        continue;
      }
      if (l.glowMesh) l.glowMesh.visible = true;
      let k = 1.0;
      let proximityDim = 1.0;
      if (entityPos) {
        const dEnt = l.light.position.distanceTo(entityPos);
        if (dEnt < 11.5) {
          const p = 1 - dEnt / 11.5;
          // Cold presence drains brightness smoothly down to ~42% with a subtle eerie hum
          proximityDim = 1.0 - p * 0.52 + Math.sin(time * 9.5 + l.seed) * 0.06 * p;
        }
      }
      if (l.flicker > 0) {
        const q = time * 6.5 + l.seed;
        const n = Math.sin(q) * Math.sin(q * 2.13 + 1.0) * Math.sin(q * 0.37);
        k = 1.0 - l.flicker * Math.max(0, n) * 0.72;
      }
      l.light.intensity = l.baseEnergy * Math.max(0.32, k * proximityDim);
    }

    // Keep dust centered around player
    if (this.dustSystem) {
      this.dustSystem.position.set(playerPos.x, 0, playerPos.z);
      const arr = this.dustSystem.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < arr.count; i++) {
        let y = arr.getY(i) + dt * 0.08 * Math.sin(time + i);
        if (y > 4.5) y = 0.1;
        if (y < 0.1) y = 4.4;
        arr.setY(i, y);
      }
      arr.needsUpdate = true;
    }

    // Rain falling ONLY when player is actually outdoors (never falls through Room 308 ceiling!)
    if (this.rainSystem) {
      const k = this.kindAt(playerPos);
      const isOutdoors = k === ',' || k === 'b' || k === 'g';
      this.rainSystem.visible = this.rainEnabled && isOutdoors;
      if (this.rainSystem.visible) {
        this.rainSystem.position.set(playerPos.x, 0, playerPos.z);
        const arr = this.rainSystem.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < arr.count; i++) {
          let y = arr.getY(i) - dt * 13.5;
          if (y < 0) y = 11.5;
          arr.setY(i, y);
        }
        arr.needsUpdate = true;
      }
    }
  }

  // ---------- 2D Grid A* Pathfinding for Entity ----------
  public findPath(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    const start = this.cellOf(from);
    const goal = this.cellOf(to);
    if (start[0] === goal[0] && start[1] === goal[1]) return [to.clone()];

    const startKey = this.key(start[0], start[1]);
    const goalKey = this.key(goal[0], goal[1]);

    const open: Array<{ x: number; z: number; f: number; g: number }> = [
      { x: start[0], z: start[1], g: 0, f: Math.abs(goal[0] - start[0]) + Math.abs(goal[1] - start[1]) },
    ];
    const cameFrom = new Map<string, string>();
    const gScore = new Map<string, number>([[startKey, 0]]);
    const closed = new Set<string>();

    const dirs: Array<[number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    let iterations = 0;
    while (open.length > 0 && iterations++ < 450) {
      open.sort((a, b) => a.f - b.f);
      const cur = open.shift()!;
      const curKey = this.key(cur.x, cur.z);
      if (curKey === goalKey) {
        const result: THREE.Vector3[] = [];
        let k: string | undefined = goalKey;
        while (k) {
          const [px, pz] = k.split(',').map(Number);
          result.unshift(this.at(px, pz));
          k = cameFrom.get(k);
        }
        return result;
      }
      closed.add(curKey);

      for (const [dx, dz] of dirs) {
        const nx = cur.x + dx;
        const nz = cur.z + dz;
        const nKey = this.key(nx, nz);
        if (closed.has(nKey)) continue;
        const kind = this.cells.get(nKey);
        if (!kind || kind === 'g' || this.blockedCells.has(nKey)) continue;

        const tentativeG = cur.g + 1;
        if (tentativeG < (gScore.get(nKey) ?? Infinity)) {
          cameFrom.set(nKey, curKey);
          gScore.set(nKey, tentativeG);
          const h = Math.abs(goal[0] - nx) + Math.abs(goal[1] - nz);
          open.push({ x: nx, z: nz, g: tentativeG, f: tentativeG + h });
        }
      }
    }

    return [from.clone(), to.clone()];
  }

  public isWalkLineClear(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const steps = Math.max(4, Math.ceil(from.distanceTo(to) / 0.5));
    const p = new THREE.Vector3();
    for (let i = 1; i <= steps; i++) {
      p.lerpVectors(from, to, i / steps);
      const [x, z] = this.cellOf(p);
      const key = this.key(x, z);
      if (this.cells.get(key) === 'g' || this.blockedCells.has(key)) return false;
    }
    return this.isLineOfSightClear(from, to);
  }

  /** How much stands between a sound and an ear: 0 in the open, 1 behind about two metres of wall. */
  public soundBlocked(from: THREE.Vector3, to: THREE.Vector3): number {
    const steps = Math.max(4, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 0.4));
    const metres = Math.hypot(to.x - from.x, to.z - from.z) / steps;
    const p = new THREE.Vector3();
    let wall = 0;
    let door = 0;
    for (let i = 1; i < steps; i++) {
      p.lerpVectors(from, to, i / steps);
      if (this.kindAt(p) === '#') wall += metres;
      for (const d of this.doors.values()) {
        const c = d.collider;
        if (!d.open && p.x > c.minX - 0.2 && p.x < c.maxX + 0.2 && p.z > c.minZ - 0.2 && p.z < c.maxZ + 0.2) door = 0.45;
      }
    }
    return Math.min(1, wall / 2 + door);
  }

  public isLineOfSightClear(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const steps = Math.max(4, Math.ceil(from.distanceTo(to) / 0.6));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = from.x + (to.x - from.x) * t;
      const z = from.z + (to.z - from.z) * t;
      const k = this.kindAt(new THREE.Vector3(x, 0, z));
      if (k === '#') return false;
      // Check closed doors
      for (const d of this.doors.values()) {
        if (!d.open && d.collider.enabled) {
          if (
            x >= d.collider.minX - 0.1 &&
            x <= d.collider.maxX + 0.1 &&
            z >= d.collider.minZ - 0.1 &&
            z <= d.collider.maxZ + 0.1
          ) {
            return false;
          }
        }
      }
    }
    return true;
  }
}
