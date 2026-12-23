import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const CUTOUT_SET = new Set([
  'tree',
  'blood',
  'scrape',
  'moon',
  'w_hair',
  'handprint',
  'bloodtrail',
  'papers',
]);

const WET_ROUGHNESS: Record<string, number> = {
  w_face: 0.28,
  w_maw: 0.22,
  w_teeth: 0.28,
  gore: 0.25,
  blood: 0.2,
  bloodtrail: 0.22,
  water: 0.14,
  tile: 0.42,
  metal: 0.38,
  steel: 0.35,
  iron: 0.45,
};

const GLOW_ENERGY: Record<string, number> = {
  lamp: 2.2,
  moon: 1.5,
  eyeglow: 3.0,
};

const BUMP_STRENGTH: Record<string, number> = {
  wall: 0.04,
  wall_b: 0.05,
  floor: 0.03,
  concrete: 0.06,
  brick: 0.07,
  rock: 0.1,
  wood: 0.05,
  tile: 0.025,
  plaster: 0.04,
  ground: 0.06,
  forest: 0.05,
};

export class AssetLibrary {
  private texLoader = new THREE.TextureLoader();
  private gltfLoader = new GLTFLoader();
  private textures = new Map<string, THREE.Texture>();
  private materials = new Map<string, THREE.Material>();
  private modelCache = new Map<string, THREE.Group>();
  private modelPromises = new Map<string, Promise<THREE.Group>>();
  private maxAniso = 8;

  public init(renderer: THREE.WebGLRenderer): void {
    this.maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  }

  public getTexture(name: string, isColor = true): THREE.Texture {
    const key = `${name}:${isColor ? 'c' : 'd'}`;
    if (this.textures.has(key)) return this.textures.get(key)!;

    // Replace chunky low-res repeating wall/floor sprites with crisp 512x512 procedural horror textures!
    if (isColor && (name === 'wall' || name === 'wall_b')) {
      const tex = this.createHighResHospitalWallTex(name === 'wall_b');
      this.textures.set(key, tex);
      return tex;
    }

    const tex = this.texLoader.load(`./assets/textures/${name}.png`);
    // High-resolution smooth filtering (NO pixelated nearest-neighbor!)
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = this.maxAniso;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    this.textures.set(key, tex);
    return tex;
  }

  /** Crisp 512x512 aged hospital plaster & wainscot wall (eliminates chunky low-res repeating L-blotches!) */
  private createHighResHospitalWallTex(dampVariant: boolean): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;

    // Upper aged clinical plaster + lower muted hospital wainscot paint
    const splitY = 290;
    const upperGrad = ctx.createLinearGradient(0, 0, 0, splitY);
    upperGrad.addColorStop(0, dampVariant ? '#4b504c' : '#666358');
    upperGrad.addColorStop(1, dampVariant ? '#585c57' : '#736f63');
    ctx.fillStyle = upperGrad;
    ctx.fillRect(0, 0, 512, splitY);

    const lowerGrad = ctx.createLinearGradient(0, splitY, 0, 512);
    lowerGrad.addColorStop(0, dampVariant ? '#2b3939' : '#3a423e');
    lowerGrad.addColorStop(1, dampVariant ? '#1b2425' : '#262b28');
    ctx.fillStyle = lowerGrad;
    ctx.fillRect(0, splitY, 512, 512 - splitY);

    // Subtle wooden molding strip separating upper & lower halves
    ctx.fillStyle = '#2a2621';
    ctx.fillRect(0, splitY - 5, 512, 10);
    ctx.fillStyle = 'rgba(255,250,235,0.08)';
    ctx.fillRect(0, splitY - 5, 512, 2);

    // Fine organic plaster grain & subtle moisture streaks (seeded, seamless-feeling, NO blocky blotches!)
    let seed = dampVariant ? 913 : 308;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 1600; i++) {
      const x = rand() * 512;
      const y = rand() * 512;
      const r = 1 + rand() * 5;
      ctx.fillStyle =
        rand() > 0.5
          ? `rgba(20, 18, 16, ${0.02 + rand() * 0.045})`
          : `rgba(215, 210, 195, ${0.012 + rand() * 0.028})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Subtle vertical damp seepage near ceiling & baseboard
    for (let i = 0; i < 28; i++) {
      const x = rand() * 512;
      const w = 6 + rand() * 18;
      const h = 40 + rand() * 110;
      const g = ctx.createLinearGradient(x, 0, x, h);
      g.addColorStop(0, 'rgba(18, 16, 15, 0.24)');
      g.addColorStop(1, 'rgba(18, 16, 15, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, w, h);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = this.maxAniso;
    return tex;
  }

  public getMaterial(rawName: string): THREE.Material {
    const name = rawName.replace(/\.\d+$/, '').trim() || 'metal';
    if (this.materials.has(name)) return this.materials.get(name)!;

    if (name === 'w_void') {
      const m = new THREE.MeshBasicMaterial({
        color: 0x000000,
        fog: false,
        side: THREE.DoubleSide,
      });
      this.materials.set(name, m);
      return m;
    }

    const albedo = this.getTexture(name, true);
    const mat = new THREE.MeshStandardMaterial({
      map: albedo,
      roughness: WET_ROUGHNESS[name] ?? 0.88,
      metalness:
        name === 'metal' || name === 'steel' || name === 'iron'
          ? 0.55
          : name === 'water'
          ? 0.2
          : 0.04,
      side: THREE.DoubleSide,
    });

    if (name === 'w_face') {
      mat.normalMap = this.getTexture('w_nrm', false);
      mat.normalScale = new THREE.Vector2(0.85, 0.85);
    } else if (BUMP_STRENGTH[name]) {
      mat.bumpMap = this.getTexture(name, false);
      mat.bumpScale = BUMP_STRENGTH[name];
    }

    if (CUTOUT_SET.has(name)) {
      mat.alphaTest = 0.42;
      mat.transparent = name === 'blood' || name === 'bloodtrail' || name === 'handprint';
      if (mat.transparent) {
        mat.depthWrite = false;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -2;
      }
    }

    if (GLOW_ENERGY[name]) {
      mat.emissive = new THREE.Color(0xffffff);
      mat.emissiveMap = albedo;
      mat.emissiveIntensity = GLOW_ENERGY[name];
    }

    if (name === 'moon') {
      mat.fog = false;
    }

    this.materials.set(name, mat);
    return mat;
  }

  public async preloadModels(names: string[]): Promise<void> {
    await Promise.all(names.map((n) => this.loadModelTemplate(n).catch(() => null)));
  }

  private async loadModelTemplate(name: string): Promise<THREE.Group> {
    if (this.modelCache.has(name)) return this.modelCache.get(name)!;
    if (this.modelPromises.has(name)) return this.modelPromises.get(name)!;

    const promise = new Promise<THREE.Group>((resolve, reject) => {
      this.gltfLoader.load(
        `./assets/models/${name}.glb`,
        (gltf) => {
          const root = gltf.scene;
          root.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const mesh = obj as THREE.Mesh;
              mesh.castShadow = true;
              mesh.receiveShadow = true;
              const applyMat = (m: THREE.Material | null) => {
                const mName = m?.name || 'metal';
                return this.getMaterial(mName);
              };
              if (Array.isArray(mesh.material)) {
                mesh.material = mesh.material.map(applyMat);
              } else {
                mesh.material = applyMat(mesh.material);
              }
            }
          });
          this.modelCache.set(name, root);
          resolve(root);
        },
        undefined,
        (err) => reject(err)
      );
    });

    this.modelPromises.set(name, promise);
    return promise;
  }

  public async instantiateModel(name: string): Promise<THREE.Group> {
    try {
      const tpl = await this.loadModelTemplate(name);
      return tpl.clone(true);
    } catch {
      const fallback = new THREE.Group();
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 0.8, 0.6),
        this.getMaterial('metal')
      );
      box.position.y = 0.4;
      fallback.add(box);
      return fallback;
    }
  }
}
