/*
 * Adapted from OpenDCAI/GameFactory-3A (engine_adapters/three_js/plugin/A3GamePlayable/src/engine/visual-kit.js)
 * Revision: 889fcac0dd974cf8eab64a507ece3d5c6ecba7ff
 * Licensed under the Apache License, Version 2.0 (see LICENSE-GameFactory-3A.txt and NOTICE-GameFactory-3A.md).
 */

/**
 * Look-and-feel building blocks shared by every generated game.
 *
 * A generated three.js game usually has no imported art, so its content
 * comes from primitives. Primitives are not the reason such a game looks
 * like programmer art — these four things are:
 *
 *   1. no image-based lighting, so PBR materials have nothing to reflect
 *      and read as flat plastic;
 *   2. hard 90-degree edges, which never occur on a manufactured object;
 *   3. default material parameters, i.e. `roughness: 1, metalness: 0`
 *      for every surface in the scene;
 *   4. an unfitted shadow camera, which yields either no shadow or a
 *      blocky one.
 *
 * This module fixes 2-4 and is game-neutral; pair with `PMREMGenerator` or
 * `createSkyGradient(...)` / `createFillLight(...)` for environment lighting.
 */

import * as THREE from 'three';

/**
 * Self-contained beveled box geometry without external Three.js addon imports.
 * Clamps each tessellated box vertex to the inner core extents and projects it
 * outward by `radius`, yielding smooth rounded edges and continuous normals.
 */
function createRoundedBoxGeometry(width, height, depth, segments = 3, radius = 0.06) {
  const seg = Math.max(1, Math.min(16, Math.trunc(Number(segments) || 3))) * 2 + 1;
  const r = Math.max(0, Math.min(Number(radius) || 0, Math.min(width, height, depth) * 0.499));
  const geometry = new THREE.BoxGeometry(width, height, depth, seg, seg, seg);
  if (r <= 0) return geometry;
  const pos = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  const hx = Math.max(0, width * 0.5 - r);
  const hy = Math.max(0, height * 0.5 - r);
  const hz = Math.max(0, depth * 0.5 - r);
  const v = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    c.set(
      THREE.MathUtils.clamp(v.x, -hx, hx),
      THREE.MathUtils.clamp(v.y, -hy, hy),
      THREE.MathUtils.clamp(v.z, -hz, hz),
    );
    n.subVectors(v, c);
    if (n.lengthSq() > 1e-12) {
      n.normalize();
      pos.setXYZ(i, c.x + n.x * r, c.y + n.y * r, c.z + n.z * r);
      normal.setXYZ(i, n.x, n.y, n.z);
    }
  }
  pos.needsUpdate = true;
  normal.needsUpdate = true;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Physically plausible starting points for the materials a game needs.
 *
 * The numbers matter more than they look: `roughness` below ~0.05 is
 * mirror-like and reads as a bug, and a `metalness` between 0.1 and 0.9
 * describes no real material — a surface is either a conductor or it is
 * not. Dielectrics therefore stay at `metalness: 0` and get their shine
 * from `clearcoat` instead.
 */
export const MaterialPreset = Object.freeze({
  METAL: 'metal',
  PAINTED_METAL: 'painted_metal',
  GUNMETAL: 'gunmetal',
  PLASTIC: 'plastic',
  RUBBER: 'rubber',
  CLOTH: 'cloth',
  LEATHER: 'leather',
  WOOD: 'wood',
  STONE: 'stone',
  CONCRETE: 'concrete',
  TARMAC: 'tarmac',
  GRASS: 'grass',
  SAND: 'sand',
  GLASS: 'glass',
  EMISSIVE: 'emissive',
});

const PRESET_PARAMETERS = Object.freeze({
  metal: { metalness: 1, roughness: 0.28 },
  painted_metal: {
    metalness: 0,
    roughness: 0.42,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
  },
  gunmetal: { metalness: 1, roughness: 0.42 },
  plastic: {
    metalness: 0,
    roughness: 0.55,
    clearcoat: 0.6,
    clearcoatRoughness: 0.3,
  },
  rubber: { metalness: 0, roughness: 0.92 },
  cloth: { metalness: 0, roughness: 0.86, sheen: 0.5 },
  leather: { metalness: 0, roughness: 0.7, sheen: 0.2 },
  wood: { metalness: 0, roughness: 0.62 },
  stone: { metalness: 0, roughness: 0.85 },
  concrete: { metalness: 0, roughness: 0.9 },
  tarmac: { metalness: 0, roughness: 0.78 },
  grass: { metalness: 0, roughness: 0.95 },
  sand: { metalness: 0, roughness: 0.98 },
  glass: {
    metalness: 0,
    roughness: 0.05,
    transmission: 0.95,
    thickness: 0.4,
    transparent: true,
  },
  emissive: { metalness: 0, roughness: 0.4, emissiveIntensity: 2 },
});

/** Presets that need `MeshPhysicalMaterial` rather than the standard one. */
const PHYSICAL_PRESETS = new Set([
  'painted_metal',
  'plastic',
  'cloth',
  'leather',
  'glass',
]);

/**
 * Build a material from a preset.
 *
 * @param {string} preset a value of `MaterialPreset`
 * @param {object} [overrides] any material parameter, e.g. `{ color }`
 * @returns {THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial}
 */
export function createMaterial(preset, overrides = {}) {
  const key = String(preset ?? '').toLowerCase();
  const base = PRESET_PARAMETERS[key];
  if (!base) {
    throw new Error(
      `Unknown material preset ${String(preset)}; expected one of ` +
        Object.values(MaterialPreset).join(', '),
    );
  }
  const parameters = { color: 0xffffff, ...base, ...overrides };
  if (parameters.emissive === undefined && key === 'emissive') {
    parameters.emissive = parameters.color;
  }
  const Material = PHYSICAL_PRESETS.has(key)
    ? THREE.MeshPhysicalMaterial
    : THREE.MeshStandardMaterial;
  const material = new Material(parameters);
  material.name = `A3Game_${key}`;
  return material;
}

/**
 * A box with bevelled edges.
 *
 * A bevel is the cheapest possible upgrade to a blocky prop: a real
 * edge catches a highlight, and a mathematically sharp one cannot.
 *
 * @param {{width?: number, height?: number, depth?: number,
 *          radius?: number, segments?: number,
 *          material?: THREE.Material, preset?: string,
 *          color?: number | string,
 *          castShadow?: boolean, receiveShadow?: boolean,
 *          name?: string}} [options]
 * @returns {THREE.Mesh}
 */
export function createRoundedBox(options = {}) {
  const width = Number(options.width ??1);
  const height = Number(options.height ?? 1);
  const depth = Number(options.depth ?? 1);
  // A radius at or above half of the smallest side collapses the box, so
  // clamp instead of letting the geometry degenerate.
  const smallest = Math.min(width, height, depth);
  const radius = Math.min(
    Number(options.radius ?? Math.min(0.06, smallest * 0.18)),
    smallest * 0.499,
  );
  const geometry = createRoundedBoxGeometry(
    width,
    height,
    depth,
    Number(options.segments ?? 3),
    radius,
  );
  const material =
    options.material ??
    createMaterial(options.preset ?? MaterialPreset.PLASTIC, {
      color: options.color ?? 0xb9c0cc,
    });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = options.castShadow !== false;
  mesh.receiveShadow = options.receiveShadow !== false;
  if (options.name) mesh.name = options.name;
  return mesh;
}

/**
 * A directional "sun" whose shadow camera actually fits the play area.
 *
 * The default `DirectionalLight` shadow camera is a 10-metre box at the
 * origin. A200-metre race track therefore gets no shadow at all, and
 * shrinking the map to fit is not an option — so the extent is an
 * explicit parameter here.
 *
 * `normalBias` is set rather than `bias`: it scales with the geometry and
 * removes the shadow acne that a flat `bias` fixes only for one distance.
 *
 * @param {{color?: number | string, intensity?: number,
 *          position?: {x: number, y: number, z: number},
 *          target?: {x: number, y: number, z: number},
 *          radius?: number, mapSize?: number,
 *          near?: number, far?: number,
 *          castShadow?: boolean}} [options]
 * @returns {THREE.DirectionalLight}
 */
export function createSunLight(options = {}) {
  const light = new THREE.DirectionalLight(
    options.color ?? 0xfff3e0,
    Number(options.intensity ?? 2.4),
  );
  const position = options.position ?? { x: 40, y: 70, z: 30 };
  light.position.set(position.x, position.y, position.z);
  const target = options.target ?? { x: 0, y: 0, z: 0 };
  light.target.position.set(target.x, target.y, target.z);
  light.name = 'A3GameSun';
  light.userData.a3gameSun = options.syncEnvironment !== false;

  light.castShadow = options.castShadow !== false;
  if (light.castShadow) {
    const radius = Math.max(1, Number(options.radius ?? 40));
    const mapSize = Number(options.mapSize ?? 2048);
    light.shadow.mapSize.set(mapSize, mapSize);
    light.shadow.camera.left = -radius;
    light.shadow.camera.right = radius;
    light.shadow.camera.top = radius;
    light.shadow.camera.bottom = -radius;
    light.shadow.camera.near = Number(options.near ?? 0.5);
    light.shadow.camera.far = Number(
      options.far ?? light.position.length() + radius * 2,
    );
    light.shadow.normalBias = 0.035;
    light.shadow.bias = -0.0002;
    light.shadow.camera.updateProjectionMatrix();
  }
  return light;
}

/**
 * Sky and bounce fill, so surfaces facing away from the sun are not
 * black.
 *
 * This is not a substitute for an environment map — it has no
 * reflections — but it is what keeps the *unlit* side of an object
 * readable, and it costs one draw of nothing.
 *
 * @param {{skyColor?: number | string, groundColor?: number | string,
 *          intensity?: number}} [options]
 * @returns {THREE.HemisphereLight}
 */
export function createFillLight(options = {}) {
  const light = new THREE.HemisphereLight(
    options.skyColor ?? 0x9fc4ff,
    options.groundColor ?? 0x4a4034,
    Number(options.intensity ?? 0.6),
  );
  light.name = 'A3GameFill';
  return light;
}

/** Shared value-noise + fbm, used by the sky dome shader. */
const FBM_GLSL = /* glsl */ `
  float a3Hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float a3Noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(a3Hash(i + vec2(0.0, 0.0)), a3Hash(i + vec2(1.0, 0.0)), u.x),
      mix(a3Hash(i + vec2(0.0, 1.0)), a3Hash(i + vec2(1.0, 1.0)), u.x),
      u.y);
  }
  float a3Fbm(vec2 p) {
    float total = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < 5; i++) {
      total += amplitude * a3Noise(p);
      p = p * 2.03 + 17.3;
      amplitude *= 0.5;
    }
    return total;
  }
`;

/**
 * A stylised sky dome with a horizon gradient, a sun, and clouds.
 *
 * Why not `three/addons/objects/Sky.js`: it is a Preetham atmospheric
 * model, so it is accurate and it has no clouds, no cloud shadowing and
 * no artistic control beyond turbidity. An empty gradient is exactly
 * what makes a generated outdoor scene read as a tech demo. This dome
 * costs one draw call, produces drifting cumulus, and lets a game pick
 * its palette — which is the difference between "the sky is blue" and
 * "it is late afternoon in this world".
 *
 * The dome tracks the camera in `onBeforeRender`, so it can never be
 * left behind or clipped by the far plane however far the player
 * travels, and it is excluded from fog and from depth writes.
 *
 * @param {{radius?: number, zenith?: number|string, horizon?: number|string,
 *          ground?: number|string, sunColor?: number|string,
 *          sunDirection?: THREE.Vector3 | number[],
 *          sunSize?: number, sunGlow?: number,
 *          cloudCoverage?: number, cloudOpacity?: number,
 *          cloudSpeed?: number, cloudScale?: number,
 *          cloudColor?: number|string, cloudShadow?: number|string,
 *          haze?: number}} [options]
 * @returns {THREE.Mesh} with `userData.update(delta)` and
 *          `userData.setSunDirection(vec3)`
 */
export function createSkyGradient(options = {}) {
  const radius = Number(options.radius ?? 4000);
  const sun = readVector3(options.sunDirection, [0.35, 0.22, -1]).normalize();
  const uniforms = {
    uZenith: { value: new THREE.Color(options.zenith ?? 0x2a6fc4) },
    uHorizon: { value: new THREE.Color(options.horizon ?? 0xbcd7ee) },
    uGround: { value: new THREE.Color(options.ground ?? 0x6b6558) },
    uSunColor: { value: new THREE.Color(options.sunColor ?? 0xfff2d0) },
    uCloudColor: { value: new THREE.Color(options.cloudColor ?? 0xffffff) },
    uCloudShadow: { value: new THREE.Color(options.cloudShadow ?? 0x8a9bb0) },
    uSunDirection: { value: sun.clone() },
    uSunSize: { value: Number(options.sunSize ?? 0.004) },
    uSunGlow: { value: Number(options.sunGlow ?? 220) },
    uCloudCoverage: { value: Number(options.cloudCoverage ?? 0.48) },
    uCloudOpacity: { value: Number(options.cloudOpacity ?? 0.9) },
    uCloudScale: { value: Number(options.cloudScale ?? 1.6) },
    uCloudSpeed: { value: Number(options.cloudSpeed ?? 0.006) },
    uWindOffset: { value: new THREE.Vector2() },
    uWindDriven: { value: 0 },
    uHaze: { value: Number(options.haze ?? 0.35) },
    uTime: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    vertexShader: /* glsl */ `
      varying vec3 vDirection;
      void main() {
        vDirection = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDirection;
      uniform vec3 uZenith, uHorizon, uGround, uSunColor;
      uniform vec3 uCloudColor, uCloudShadow, uSunDirection;
      uniform float uSunSize, uSunGlow, uCloudCoverage, uCloudOpacity;
      uniform float uCloudScale, uCloudSpeed, uHaze, uTime, uWindDriven;
      uniform vec2 uWindOffset;
      ${FBM_GLSL}
      void main() {
        vec3 dir = normalize(vDirection);
        float height = dir.y;

        // Horizon gradient. The 0.42 exponent keeps the bright band low
        // and thin, which is what a real sky does and a linear mix does not.
        vec3 sky = mix(uHorizon, uZenith, height <= 0.0 ? 0.0 : pow(clamp(height, 0.0001, 1.0), 0.42));
        sky = mix(sky, uGround, 1.0 - smoothstep(-0.10, 0.0, height));

        float sunDot = clamp(dot(dir, normalize(uSunDirection)), 0.0, 1.0);
        float safeSunDot = max(0.0001, sunDot);
        // Forward scattering: the whole sky warms towards the sun, most
        // strongly near the horizon. Skipping this is why a gradient sky
        // looks like a painted backdrop.
        sky += uSunColor * (sunDot > 0.0 ? pow(safeSunDot, 6.0) : 0.0) * uHaze *
               (1.0 - smoothstep(0.0, 0.6, height));
        sky += uSunColor * (sunDot > 0.0 ? pow(safeSunDot, uSunGlow) : 0.0) * 0.9;
        float disc = 0.0;
        if (uSunSize > 0.0) {
          disc = smoothstep(1.0 - uSunSize, 1.0 - uSunSize * 0.25, sunDot);
        }
        sky += uSunColor * disc * 6.0;

        // Clouds live on a virtual plane above the camera, so the
        // projection stretches them towards the horizon exactly as a real
        // cloud deck does.
        float above = max(height, 0.035);
        vec2 plane = dir.xz / above * uCloudScale;
        vec2 drift = mix(vec2(uTime * uCloudSpeed * 60.0, uTime * uCloudSpeed * 22.0), uWindOffset * 0.09, uWindDriven);
        float shape = a3Fbm(plane * 0.09 + drift);
        vec2 detailDrift = mix(-drift * 1.7, uWindOffset * 0.31, uWindDriven);
        float detail = a3Fbm(plane * 0.31 + detailDrift);
        float density = shape * 0.78 + detail * 0.22;
        float cover = smoothstep(uCloudCoverage, uCloudCoverage + 0.22, density);
        cover *= smoothstep(0.015, 0.22, height) * uCloudOpacity;
        // One fbm sample offset towards the sun is enough to read as
        // self-shadowing, and it is what gives the deck volume.
        float lit = smoothstep(0.35, 0.75,
          a3Fbm((plane + normalize(uSunDirection).xz * 6.0) * 0.09 + drift));
        vec3 cloud = mix(uCloudShadow, uCloudColor, lit);
        cloud += uSunColor * (sunDot > 0.0 ? pow(safeSunDot, 24.0) : 0.0) * 0.6;

        vec3 color = mix(sky, cloud, cover);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), material);
  mesh.name = 'A3GameSkyGradient';
  mesh.frustumCulled = false;
  // Drawn first, with depth test off, so nothing in the scene can be
  // hidden behind it regardless of the far plane.
  mesh.renderOrder = -1000;
  mesh.onBeforeRender = (renderer, scene, camera) => {
    camera.getWorldPosition(mesh.position);
    if (mesh.parent) mesh.parent.worldToLocal(mesh.position);
    mesh.updateMatrixWorld(true);
  };
  mesh.userData.update = (delta, wind = options.windField) => {
    uniforms.uTime.value += Number(delta) || 0;
    if (wind) {
      const scale = uniforms.uCloudScale.value / Math.max(1, Number(options.cloudHeight ?? 120));
      uniforms.uWindOffset.value.set(-wind.displacement.x * scale, -wind.displacement.z * scale);
      uniforms.uWindDriven.value = 1;
    }
  };
  mesh.userData.setSunDirection = (direction) => {
    uniforms.uSunDirection.value.copy(
      readVector3(direction, [0.35, 0.22, -1]),
    ).normalize();
  };
  mesh.userData.uniforms = uniforms;
  return mesh;
}

/** Read a loose vector-ish value into a `THREE.Vector3`. */
function readVector3(value, fallback = [0, 0, 0]) {
  if (value?.isVector3) return value.clone();
  if (Array.isArray(value) && value.length >= 3) {
    return new THREE.Vector3(Number(value[0]), Number(value[1]), Number(value[2]));
  }
  if (value && typeof value === 'object' && 'x' in value) {
    return new THREE.Vector3(
      Number(value.x ?? 0),
      Number(value.y ?? 0),
      Number(value.z ?? 0),
    );
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}
