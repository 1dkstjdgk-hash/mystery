import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const HORROR_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    tEntityView: { value: null }, // Real-time 3D camera feed from inside the Entity's head!
    uHasEntityView: { value: 0 }, // 1 when Right Eye is stolen & Entity active
    uSyncFocus: { value: 0 }, // 0..1 when player holds Q ("빼앗긴 감각 동조")
    uSyncOverload: { value: 0 }, // 0..1 two-way psychic overload tension
    uTime: { value: 0 },
    uFear: { value: 0 },
    uBloodFlash: { value: 0 },
    uLightning: { value: 0 },
    uEyeLost: { value: 0 },
    uEarLost: { value: 0 },
    uErosion: { value: 0 }, // 0..1 Identity Erosion level (subtle pale cold drain)
    uRewind: { value: 0 },
    uBlink: { value: 0 },
    uDesat: { value: 0.14 },
    uHeartbeat: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tEntityView;
    uniform float uHasEntityView;
    uniform float uSyncFocus;
    uniform float uSyncOverload;
    uniform float uTime;
    uniform float uFear;
    uniform float uBloodFlash;
    uniform float uLightning;
    uniform float uEyeLost;
    uniform float uEarLost;
    uniform float uErosion;
    uniform float uRewind;
    uniform float uBlink;
    uniform float uDesat;
    uniform float uHeartbeat;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      vec2 uv = vUv;
      vec2 centered = uv - 0.5;
      float dist = length(centered);

      // Time-rewind radial tear & spiral pull
      if (uRewind > 0.001) {
        float angle = uRewind * 1.45 * (0.5 - dist);
        float s = sin(angle), c = cos(angle);
        vec2 rot = vec2(centered.x * c - centered.y * s, centered.x * s + centered.y * c);
        uv = 0.5 + rot * (1.0 - uRewind * 0.25);
        uv.x += sin(uv.y * 45.0 + uTime * 30.0) * 0.015 * uRewind;
      }

      // Chromatic aberration increases with fear, rewind, and sensory sync
      float ca = (0.0012 + uFear * 0.006 + uBloodFlash * 0.011 + uRewind * 0.02 + uSyncFocus * 0.0045);
      vec2 dir = normalize(centered + 0.0001) * ca * dist * 2.0;

      vec3 col;
      col.r = texture2D(tDiffuse, clamp(uv + dir, 0.001, 0.999)).r;
      col.g = texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).g;
      col.b = texture2D(tDiffuse, clamp(uv - dir, 0.001, 0.999)).b;
      col = clamp(col, 0.0, 1.0);

      // =========================================================================
      // SIREN-STYLE FULL-SCREEN SIGHTJACK ("눈 깜빡임 전체 시야 전환")
      // - Normal (uSyncFocus == 0): ZERO split-screen lines! If Right Eye is stolen, just a clean,
      //   subtle monocular shadow along the far-right margin (natural missing-eye feel).
      // - Holding Q (uSyncFocus -> 1): Clean 100% FULL-SCREEN nocturnal Entity perspective!
      //   Cold silver-slate filmic grade + subtle overload crimson edge tension — ZERO weird split lines!
      // =========================================================================
      if (uEyeLost > 0.01 && uHasEntityView > 0.5 && uSyncFocus > 0.5) {
        // Full-screen crisp 1:1 Sightjack perspective from inside the Entity's head!
        float jitter = (hash(vec2(floor(vUv.y * 180.0), floor(uTime * 24.0))) - 0.5) * 0.0025 * (0.4 + uSyncOverload * 1.4);
        vec2 eUv = clamp(vUv + vec2(jitter, 0.0), 0.002, 0.998);
        vec3 eCol;
        float eCa = 0.0025 + uSyncOverload * 0.007;
        eCol.r = texture2D(tEntityView, clamp(eUv + vec2(eCa, 0.0), 0.002, 0.998)).r;
        eCol.g = texture2D(tEntityView, eUv).g;
        eCol.b = texture2D(tEntityView, clamp(eUv - vec2(eCa, 0.0), 0.002, 0.998)).b;
        eCol = clamp(eCol, 0.0, 1.0);

        // Haunting cold nocturnal silver-blue grade, preserving crimson heartbeat glows!
        float eLum = dot(eCol, vec3(0.299, 0.587, 0.114));
        float redPop = max(0.0, eCol.r - max(eCol.g, eCol.b));
        vec3 nocturnal = vec3(eLum) * vec3(0.84, 0.93, 1.04) + vec3(redPop * 1.65, 0.0, 0.0);
        nocturnal = mix(nocturnal, eCol, 0.32);
        // Lift dark corridor detail cleanly so Sightjack is immediately legible & atmospheric
        nocturnal = pow(clamp(nocturnal, 0.0, 1.0), vec3(0.76)) * 1.15;

        // Subtle horizontal analog film scan texture & tightening crimson overload border
        float scan = 0.96 + 0.04 * sin(vUv.y * 540.0 + uTime * 8.0);
        nocturnal *= scan;
        float overloadRim = smoothstep(0.26, 0.78, dist) * uSyncOverload;
        nocturnal = mix(nocturnal, vec3(0.65, 0.06, 0.06), overloadRim * 0.55);

        col = clamp(nocturnal, 0.0, 1.0);
      } else {
        // Normal player eye view: clean & unobstructed!
        // If Right Eye is stolen, apply a subtle, natural organic dark shadow along the far-right periphery ONLY.
        if (uEyeLost > 0.01) {
          float blind = smoothstep(0.66, 0.98, vUv.x + dist * 0.16);
          col *= 1.0 - blind * 0.84 * uEyeLost;
        }
        // If holding Q with only Ear/Flashlight stolen (no Eye yet): calm dark acoustic-listening focus
        if (uSyncFocus > 0.01) {
          col *= 1.0 - uSyncFocus * 0.35 * smoothstep(0.18, 0.72, dist);
        }
      }

      // Identity Erosion subtle color drain (the more senses you lose, the paler & hollower YOUR world feels)
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      float totalDesat = clamp(uDesat + uErosion * 0.28, 0.0, 0.65);
      col = mix(col, vec3(luma) * vec3(0.92, 0.96, 1.03), totalDesat);
      // Gentle shadow lift so corridors stay clearly legible while keeping cold psychological dread
      col = pow(clamp(col, 0.0, 1.0), vec3(0.92));
      // Subtle filmic contrast
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.12);

      // Soft atmospheric vignette (never blinds the screen)
      float vigStrength = 0.72 + uFear * 0.44 + uEarLost * 0.22 * uHeartbeat + uSyncFocus * 0.24;
      float vig = clamp(1.0 - dot(centered, centered) * vigStrength, 0.0, 1.0);
      col *= pow(vig, 0.72);

      // Fear & blood red edge tint
      float bloodAmt = clamp(uBloodFlash + max(0.0, uFear - 0.38) * 0.72 * (0.7 + 0.3 * uHeartbeat), 0.0, 1.0);
      float edgeMask = smoothstep(0.2, 0.76, dist);
      col = mix(col, vec3(col.r * 1.45 + 0.16, col.g * 0.24, col.b * 0.24), bloodAmt * (0.35 + 0.65 * edgeMask));

      // Ear-loss acoustic ripple edge pulse (heightens when holding Q to listen!)
      if (uEarLost > 0.01) {
        float ring = sin(dist * 30.0 - uTime * (6.5 + uSyncFocus * 5.0)) * 0.5 + 0.5;
        col += vec3(0.05, 0.07, 0.1) * ring * edgeMask * uEarLost * (0.3 + 0.55 * uHeartbeat + 0.35 * uSyncFocus);
      }

      // Lightning flash
      col += vec3(0.68, 0.76, 0.92) * uLightning * 0.45;

      // Time-rewind negative flash
      if (uRewind > 0.001) {
        col = mix(col, vec3(0.85, 0.15, 0.12) - col * 0.4, uRewind * 0.55);
      }

      // Subtle high-res film grain
      float grain = (hash(vUv * vec2(1280.0, 720.0) + fract(uTime) * 100.0) - 0.5) * (0.03 + uFear * 0.028);
      col += grain;

      // Eyelid blink mask
      if (uBlink > 0.001) {
        float lid = abs(vUv.y - 0.5) * 2.0;
        float openEdge = 1.0 - uBlink;
        float mask = smoothstep(openEdge - 0.12, openEdge + 0.02, lid);
        col *= 1.0 - mask;
      }

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

export class HorrorPostProcess {
  public composer: EffectComposer;
  public pass: ShaderPass;
  public entityRenderTarget: THREE.WebGLRenderTarget;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera
  ) {
    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, camera));
    this.pass = new ShaderPass(HORROR_SHADER);
    this.composer.addPass(this.pass);

    // Crisp high-res offscreen 3D render target for full-screen Sightjack!
    this.entityRenderTarget = new THREE.WebGLRenderTarget(
      Math.min(1280, window.innerWidth),
      Math.min(800, window.innerHeight),
      {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
      }
    );
    this.pass.uniforms.tEntityView.value = this.entityRenderTarget.texture;
  }

  public setSize(w: number, h: number): void {
    this.composer.setSize(w, h);
    this.entityRenderTarget.setSize(Math.min(1280, w), Math.min(800, h));
  }

  public update(params: {
    time: number;
    fear: number;
    bloodFlash: number;
    lightning: number;
    eyeLost: number;
    earLost: number;
    hasEntityView: number;
    syncFocus: number;
    syncOverload: number;
    erosion: number;
    rewind: number;
    blink: number;
    desat: number;
    heartbeat: number;
  }): void {
    const u = this.pass.uniforms;
    u.uTime.value = params.time;
    u.uFear.value = params.fear;
    u.uBloodFlash.value = params.bloodFlash;
    u.uLightning.value = params.lightning;
    u.uEyeLost.value = params.eyeLost;
    u.uEarLost.value = params.earLost;
    u.uHasEntityView.value = params.hasEntityView;
    u.uSyncFocus.value = params.syncFocus;
    u.uSyncOverload.value = params.syncOverload;
    u.uErosion.value = params.erosion;
    u.uRewind.value = params.rewind;
    u.uBlink.value = params.blink;
    u.uDesat.value = params.desat;
    u.uHeartbeat.value = params.heartbeat;
  }

  public render(): void {
    this.composer.render();
  }
}
