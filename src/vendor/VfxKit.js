/*
 * Adapted from OpenDCAI/GameFactory-3A (engine_adapters/three_js/plugin/A3GamePlayable/src/engine/vfx-kit.js)
 * Revision: 889fcac0dd974cf8eab64a507ece3d5c6ecba7ff
 * Licensed under the Apache License, Version 2.0 (see LICENSE-GameFactory-3A.txt and NOTICE-GameFactory-3A.md).
 */

/**
 * Particles and beams: the visual effects three.js does not ship.
 *
 * three.js has no particle system. `THREE.Points` is a draw call and a
 * point size, and `Sprite` is one quad per object — neither simulates
 * anything, neither pools anything, and a game that reaches for them
 * directly ends up with one `Sprite` per spark, a `requestAnimationFrame`
 * of its own, and nothing disposed.
 *
 * The design follows the two libraries that solved this for three.js
 * already, without taking either as a dependency:
 *
 *   - **three.quarks** contributes the shape: a *batched* renderer that
 *     owns many systems, a system described declaratively (life, speed,
 *     shape, behaviours over lifetime), and `RenderMode` — billboard,
 *     stretched billboard, mesh;
 *   - **Three-VFX** contributes the parameter vocabulary a designer
 *     actually types: `size`, `colorStart`/`colorEnd`, `fadeSize`,
 *     `fadeOpacity`, `emitterShape`, `emitterRadius`,
 *     `startPositionAsDirection`, `turbulence`, `friction`,
 *     `stretchBySpeed`, `blending`, `appearance`, `intensity`.
 *
 * Why it is self-contained rather than installed: a generated game is a
 * self-contained browser project that has to run offline with zero CDN
 * dependencies. The part that matters — pooled CPU simulation feeding one
 * instanced draw call — is compact and lives alongside the other vendored
 * Three.js helpers under `./vendor/`.
 *
 * Three properties are non-negotiable here and are what most hand-rolled
 * particle code gets wrong:
 *
 *   1. **One draw call per system.** A hundred sparks are a hundred
 *      instances of one quad, not a hundred objects.
 *   2. **A fixed pool.** Emission never allocates: it reuses the oldest
 *      slot. A game cannot leak GPU memory through its own hit sparks.
 *   3. **No canvas, no document, no GPU at construction time.** The
 *      shape mask is computed in the fragment shader instead of being
 *      drawn into a `<canvas>`, so every class here can be imported and
 *      stepped by a headless `vitest` test — which is the only kind of
 *      test a generated game gets.
 */

import * as THREE from 'three';

/** Where a particle is born inside the emitter. */
export const EmitterShape = Object.freeze({
  POINT: 'point',
  BOX: 'box',
  SPHERE: 'sphere',
  CONE: 'cone',
  DISK: 'disk',
  EDGE: 'edge',
});

/** How a particle quad combines with what is already in the frame. */
export const ParticleBlending = Object.freeze({
  /** Ordinary alpha blending. Smoke, dust, debris. */
  NORMAL: 'normal',
  /** Light adds to light. Fire, muzzle flash, magic, tracers. */
  ADDITIVE: 'additive',
  /** Darkens. Rarely wanted, included for completeness. */
  MULTIPLY: 'multiply',
});

/** The alpha mask applied inside the quad. */
export const ParticleAppearance = Object.freeze({
  /** The whole quad. Debris and flipbook textures. */
  DEFAULT: 'default',
  /** Soft radial falloff. The default, and what reads as "glow". */
  GRADIENT: 'gradient',
  /** Hard-edged disc. Bullet holes, dots. */
  CIRCULAR: 'circular',
  /** Hollow ring. Shockwaves, impact rings. */
  RING: 'ring',
});

/** What geometry each particle is drawn with. */
const ParticleRenderMode = Object.freeze({
  /** Camera-facing quad. */
  BILLBOARD: 'billboard',
  /** Camera-facing quad stretched along its screen-space velocity. */
  STRETCHED: 'stretched',
  /** An arbitrary `BufferGeometry`, optionally aligned to velocity. */
  MESH: 'mesh',
});

const APPEARANCE_CODES = Object.freeze({
  default: 0,
  gradient: 1,
  circular: 2,
  ring: 3,
});

const BLENDING_MODES = Object.freeze({
  normal: THREE.NormalBlending,
  additive: THREE.AdditiveBlending,
  multiply: THREE.MultiplyBlending,
});

const PARTICLE_VERTEX_SHADER = /* glsl */ `
attribute vec3 aOffset;
attribute vec3 aColor;
attribute vec4 aParams;

varying vec3 vColor;
varying float vAlpha;
varying vec2 vParticleUv;

void main() {
  vColor = aColor;
  vAlpha = aParams.z;
  vParticleUv = uv;

  vec4 viewPosition = modelViewMatrix * vec4(aOffset, 1.0);
  float size = aParams.x;
  float angle = aParams.y;
  float stretch = aParams.w;

  // Billboarding happens in view space, so the quad faces the camera
  // whatever the emitter's own transform is doing.
  vec2 corner = position.xy * size;
  corner.y *= stretch;
  float c = cos(angle);
  float s = sin(angle);
  corner = vec2(corner.x * c - corner.y * s, corner.x * s + corner.y * c);
  viewPosition.xy += corner;

  gl_Position = projectionMatrix * viewPosition;
}
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
uniform float uIntensity;
uniform int uAppearance;
#ifdef A3_USE_MAP
uniform sampler2D uMap;
#endif

varying vec3 vColor;
varying float vAlpha;
varying vec2 vParticleUv;

void main() {
  float radius = length(vParticleUv - 0.5) * 2.0;
  float mask = 1.0;
  if (uAppearance == 1) {
    mask = radius >= 1.0 ? 0.0 : pow(max(0.0001, 1.0 - radius), 1.6);
  } else if (uAppearance == 2) {
    mask = 1.0 - smoothstep(0.9, 1.0, radius);
  } else if (uAppearance == 3) {
    mask = (1.0 - smoothstep(0.9, 1.0, radius)) *
           smoothstep(0.42, 0.64, radius);
  }

  vec4 sampled = vec4(1.0);
  #ifdef A3_USE_MAP
  sampled = texture2D(uMap, vParticleUv);
  #endif

  float alpha = vAlpha * mask * sampled.a;
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(vColor * sampled.rgb * uIntensity, alpha);

  // A raw ShaderMaterial is outside the renderer's automatic output
  // pipeline, so it has to run tone mapping and the output colour space
  // itself. Without these two chunks an additive spark is the only thing
  // in the frame that ignores the game's exposure setting.
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Write a `number | [min, max]` parameter into a 2-element range tuple. */
function writeRange(target, value, fallbackMin, fallbackMax) {
  if (Array.isArray(value)) {
    target[0] = Number(value[0] ?? fallbackMin);
    target[1] = Number(value[1] ?? fallbackMax);
    return target;
  }
  if (value === undefined || value === null) {
    target[0] = Number(fallbackMin);
    target[1] = Number(fallbackMax);
    return target;
  }
  const single = Number(value);
  target[0] = single;
  target[1] = single;
  return target;
}

/** Read a `number | [min, max]` parameter as a range. */
function readRange(value, fallbackMin, fallbackMax) {
  return writeRange([0, 0], value, fallbackMin, fallbackMax);
}

/** Read a per-axis range, as Three-VFX writes `direction`. */
function readAxisRanges(value, fallback) {
  const source = Array.isArray(value) && value.length === 3 ? value : fallback;
  return [
    readRange(source[0], -1, 1),
    readRange(source[1], -1, 1),
    readRange(source[2], -1, 1),
  ];
}

function writeVector(target, value, fallback = [0, 0, 0]) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return target.set(
      Number(value.x ?? 0),
      Number(value.y ?? 0),
      Number(value.z ?? 0),
    );
  }
  const source = Array.isArray(value) ? value : fallback;
  return target.set(
    Number(source[0] ?? 0),
    Number(source[1] ?? 0),
    Number(source[2] ?? 0),
  );
}

function readVector(value, fallback = [0, 0, 0]) {
  return writeVector(new THREE.Vector3(), value, fallback);
}

function readColorList(value, fallback) {
  const list = Array.isArray(value) ? value : value ? [value] : fallback;
  return list.map((entry) => new THREE.Color(entry));
}

/**
 * A deterministic sequence, because an effect that looks different in a
 * test run than it does in the game cannot be asserted at all.
 */
function createRandom(seed) {
  let state = Number(seed) >>> 0 || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cheap divergence-free-ish flow field. Curl noise without the cost. */
function turbulence(target, x, y, z, time, frequency) {
  const fx = x * frequency;
  const fy = y * frequency;
  const fz = z * frequency;
  target.set(
    Math.sin(fy + time * 1.3) + Math.cos(fz * 1.7 - time),
    Math.sin(fz + time * 1.1) + Math.cos(fx * 1.9 + time * 0.7),
    Math.sin(fx + time * 0.9) + Math.cos(fy * 1.5 - time * 1.2),
  );
  return target;
}

/**
 * One pooled, self-simulating particle effect drawn in a single call.
 *
 * The simulation runs on the CPU. That is a deliberate trade: a GPU
 * compute pass needs WebGPU, cannot be stepped by a headless test, and
 * cannot answer "did this effect actually emit" without a read-back —
 * while a few thousand particles of `p += v·dt` cost microseconds and
 * stay fully observable. `getState()` is what a generated test asserts
 * instead of taking a screenshot.
 */
export class ParticleSystem {
  /**
   * @param {{maxParticles?: number, lifetime?: number | number[],
   *          size?: number | number[], sizeOverLife?: number[],
   *          opacityOverLife?: number[],
   *          colorStart?: string | string[], colorEnd?: string | string[],
   *          intensity?: number, appearance?: string, blending?: string,
   *          map?: THREE.Texture | null,
   *          speed?: number | number[], direction?: Array<number | number[]>,
   *          gravity?: number[], drag?: number,
   *          turbulence?: {intensity?: number, frequency?: number,
   *                        speed?: number} | null,
   *          emitterShape?: string, emitterRadius?: number[],
   *          emitterAngle?: number, emitterHeight?: number[],
   *          emitterDirection?: number[], emitterSize?: number[],
   *          surfaceOnly?: boolean, startPositionAsDirection?: boolean,
   *          rotation?: number | number[],
   *          rotationSpeed?: number | number[],
   *          stretchBySpeed?: {factor?: number, maxStretch?: number} | null,
   *          renderMode?: string, geometry?: THREE.BufferGeometry | null,
   *          material?: THREE.Material | null,
   *          orientToDirection?: boolean,
   *          emissionOverTime?: number, looping?: boolean,
   *          autoStart?: boolean, depthTest?: boolean,
   *          renderOrder?: number, name?: string, seed?: number}} [config]
   */
  constructor(config = {}) {
    const maxParticles = Math.max(
      1,
      Math.trunc(Number(config.maxParticles ?? 200)),
    );
    this.config = { ...config };
    this.name = String(config.name ?? 'vfx_particles');
    this.capacity = maxParticles;

    this.lifetime = readRange(config.lifetime, 0.6, 1.2);
    this.sizeRange = readRange(config.size, 0.1, 0.3);
    this.sizeOverLife = readRange(config.sizeOverLife, 1, 0);
    this.opacityOverLife = readRange(config.opacityOverLife, 1, 0);
    this.colorStart = readColorList(config.colorStart, ['#ffffff']);
    this.colorEnd = config.colorEnd ? readColorList(config.colorEnd, []) : null;
    this.speedRange = readRange(config.speed, 1, 2);
    this.directionRanges = readAxisRanges(config.direction, [
      [-1, 1],
      [-1, 1],
      [-1, 1],
    ]);
    this.gravity = readVector(config.gravity, [0, 0, 0]);
    this.drag = Math.max(0, Number(config.drag ?? 0));
    this.windResponse = Math.max(0, Number(config.windResponse ?? 0));
    this.windField = config.windField ?? null;
    this.unsubscribeWind = null;
    this.disposed = false;
    this.turbulence = config.turbulence
      ? {
          intensity: Number(config.turbulence.intensity ?? 0),
          frequency: Number(config.turbulence.frequency ?? 1),
          speed: Number(config.turbulence.speed ?? 1),
        }
      : null;

    this.emitterShape = String(
      config.emitterShape ?? EmitterShape.POINT,
    ).toLowerCase();
    this.emitterRadius = readRange(config.emitterRadius, 0, 0.2);
    this.emitterAngle = Number(config.emitterAngle ?? Math.PI / 4);
    this.emitterHeight = readRange(config.emitterHeight, 0, 0);
    this.emitterDirection = readVector(
      config.emitterDirection,
      [0, 1, 0],
    ).normalize();
    this.emitterSize = readVector(config.emitterSize, [0.2, 0.2, 0.2]);
    this.surfaceOnly = Boolean(config.surfaceOnly);
    this.startPositionAsDirection = Boolean(config.startPositionAsDirection);

    this.rotationRange = readRange(config.rotation, 0, Math.PI * 2);
    this.rotationSpeedRange = readRange(config.rotationSpeed, -1, 1);
    this.stretchBySpeed = config.stretchBySpeed
      ? {
          factor: Number(config.stretchBySpeed.factor ?? 0.1),
          maxStretch: Number(config.stretchBySpeed.maxStretch ?? 4),
        }
      : null;

    this.emissionOverTime = Math.max(0, Number(config.emissionOverTime ?? 0));
    this.looping = config.looping !== false;
    this.emitting = Boolean(config.autoStart) && this.emissionOverTime > 0;
    this.emissionCarry = 0;
    /**
     * Where continuous emission happens, in world space.
     *
     * A trail follows its object by moving *this* every frame, not by
     * parenting the particles: a parented particle would be dragged along
     * after it was emitted, and the streak would never form behind the
     * projectile.
     */
    this.emitterPosition = readVector(config.position, [0, 0, 0]);
    this.elapsedSeconds = 0;
    this.totalEmitted = 0;

    this.renderMode = String(
      config.renderMode ??
        (config.geometry
          ? ParticleRenderMode.MESH
          : config.stretchBySpeed
            ? ParticleRenderMode.STRETCHED
            : ParticleRenderMode.BILLBOARD),
    ).toLowerCase();
    this.orientToDirection = config.orientToDirection !== false;

    this.random = createRandom(config.seed ?? 0x51ff);

    // Structure-of-arrays, not an array of objects: the update loop
    // touches every field of every live particle each frame, and this is
    // the layout that does not allocate while doing it.
    this.positions = new Float32Array(maxParticles * 3);
    this.velocities = new Float32Array(maxParticles * 3);
    this.ages = new Float32Array(maxParticles);
    this.lifespans = new Float32Array(maxParticles);
    this.sizes = new Float32Array(maxParticles);
    this.rotations = new Float32Array(maxParticles);
    this.rotationSpeeds = new Float32Array(maxParticles);
    this.startColors = new Float32Array(maxParticles * 3);
    this.endColors = new Float32Array(maxParticles * 3);
    this.alive = new Uint8Array(maxParticles);
    this.cursor = 0;
    this.activeCount = 0;

    this.#scratch = {
      vector: new THREE.Vector3(),
      flow: new THREE.Vector3(),
      view: new THREE.Vector3(),
      origin: new THREE.Vector3(),
      axis: new THREE.Vector3(),
      color: new THREE.Color(),
      startColorPool: [new THREE.Color()],
      endColorPool: [new THREE.Color()],
      startColors: [],
      endColors: [],
      speedRange: [0, 0],
      sizeRange: [0, 0],
      lifeRange: [0, 0],
      emitContext: {
        origin: null,
        axis: null,
        spread: 0,
        scale: 1,
        speedRange: null,
        sizeRange: null,
        lifeRange: null,
        startColors: null,
        endColors: null,
      },
      continuousEmitOptions: { position: null },
      matrix: new THREE.Matrix4(),
      quaternion: new THREE.Quaternion(),
      scale: new THREE.Vector3(),
      up: new THREE.Vector3(0, 1, 0),
    };

    if (this.renderMode === ParticleRenderMode.MESH) {
      this.#buildMeshBatch(config);
    } else {
      this.#buildSpriteBatch(config);
    }
    this.object3D.name = this.name;
    this.object3D.renderOrder = Number(config.renderOrder ?? 0);
    // The bounding volume of a particle system is meaningless: particles
    // leave the emitter, and a frustum test against the emitter's own
    // point culls the whole effect the instant the emitter goes offscreen.
    this.object3D.frustumCulled = false;
  }

  #scratch;

  /** Begin continuous emission (`emissionOverTime` particles a second). */
  start() {
    this.emitting = this.emissionOverTime > 0;
    return this;
  }

  /** Stop continuous emission. Live particles finish their lives. */
  stop() {
    this.emitting = false;
    return this;
  }

  /**
   * Spawn particles now.
   *
   * Every spawn parameter can be overridden per call, which is what makes
   * one registered system serve every impact in a game: the same
   * `bullet_impact` emits at a different point, along a different normal,
   * with a different colour, without a second system being built.
   *
   * @param {number} [count]
   * @param {{position?: THREE.Vector3 | number[],
   *          direction?: THREE.Vector3 | number[],
   *          spread?: number, speed?: number | number[],
   *          size?: number | number[], lifetime?: number | number[],
   *          colorStart?: string | string[], colorEnd?: string | string[],
   *          scale?: number}} [options]
   * @returns {number} how many particles were actually spawned
   */
  emit(count = 1, options = {}) {
    const requested = Math.max(0, Math.trunc(Number(count) || 0));
    if (requested === 0) return 0;

    const origin = options.position
      ? writeVector(this.#scratch.origin, options.position)
      : null;
    const axis = options.direction
      ? writeVector(this.#scratch.axis, options.direction).normalize()
      : null;
    const spread = Number(options.spread ?? 0);
    const scale = Number(options.scale ?? 1);
    const speedRange = options.speed
      ? writeRange(
          this.#scratch.speedRange,
          options.speed,
          this.speedRange[0],
          this.speedRange[1],
        )
      : this.speedRange;
    const sizeRange = options.size
      ? writeRange(
          this.#scratch.sizeRange,
          options.size,
          this.sizeRange[0],
          this.sizeRange[1],
        )
      : this.sizeRange;
    const lifeRange = options.lifetime
      ? writeRange(
          this.#scratch.lifeRange,
          options.lifetime,
          this.lifetime[0],
          this.lifetime[1],
        )
      : this.lifetime;
    const startColors =
      options.colorStart &&
      (!Array.isArray(options.colorStart) || options.colorStart.length > 0)
        ? this.#resolveColorScratch(
            this.#scratch.startColorPool,
            this.#scratch.startColors,
            options.colorStart,
          )
        : this.colorStart;
    const endColors = options.colorEnd
      ? this.#resolveColorScratch(
          this.#scratch.endColorPool,
          this.#scratch.endColors,
          options.colorEnd,
        )
      : this.colorEnd;

    const context = this.#scratch.emitContext;
    context.origin = origin;
    context.axis = axis;
    context.spread = spread;
    context.scale = scale;
    context.speedRange = speedRange;
    context.sizeRange = sizeRange;
    context.lifeRange = lifeRange;
    context.startColors = startColors;
    context.endColors = endColors;

    let spawned = 0;
    for (let index = 0; index < requested; index += 1) {
      const slot = this.#claimSlot();
      if (slot < 0) break;
      this.#spawnInto(slot, context);
      spawned += 1;
    }
    this.totalEmitted += spawned;
    return spawned;
  }

  /** `emit` with a default count, kept for readability at call sites. */
  burst(count, options = {}) {
    return this.emit(count ?? this.capacity, options);
  }

  /** Kill every live particle without releasing GPU resources. */
  clear() {
    this.alive.fill(0);
    this.activeCount = 0;
    this.#syncBuffers(null);
    return this;
  }

  /**
   * Advance the simulation and upload the frame.
   *
   * @param {number} deltaSeconds
   * @param {THREE.Camera} [camera] required only for velocity stretching
   */
  update(deltaSeconds, camera = null) {
    const delta = Math.max(0, Number(deltaSeconds) || 0);
    if (delta === 0) {
      this.#syncBuffers(camera);
      return this;
    }
    this.elapsedSeconds += delta;

    if (this.emitting) {
      this.emissionCarry += this.emissionOverTime * delta;
      const whole = Math.floor(this.emissionCarry);
      if (whole > 0) {
        this.emissionCarry -= whole;
        const emitOptions = this.#scratch.continuousEmitOptions;
        emitOptions.position = this.emitterPosition;
        this.emit(whole, emitOptions);
      }
      if (!this.looping) this.emitting = false;
    }

    const damping = this.drag > 0 ? Math.exp(-this.drag * delta) : 1;
    const flow = this.#scratch.flow;
    let active = 0;
    for (let index = 0; index < this.capacity; index += 1) {
      if (!this.alive[index]) continue;
      const age = this.ages[index] + delta;
      if (age >= this.lifespans[index]) {
        this.alive[index] = 0;
        continue;
      }
      this.ages[index] = age;
      const base = index * 3;

      if (this.turbulence && this.turbulence.intensity !== 0) {
        turbulence(
          flow,
          this.positions[base],
          this.positions[base + 1],
          this.positions[base + 2],
          this.elapsedSeconds * this.turbulence.speed,
          this.turbulence.frequency,
        );
        const strength = this.turbulence.intensity * delta;
        this.velocities[base] += flow.x * strength;
        this.velocities[base + 1] += flow.y * strength;
        this.velocities[base + 2] += flow.z * strength;
      }

      this.velocities[base] =
        (this.velocities[base] + this.gravity.x * delta) * damping;
      this.velocities[base + 1] =
        (this.velocities[base + 1] + this.gravity.y * delta) * damping;
      this.velocities[base + 2] =
        (this.velocities[base + 2] + this.gravity.z * delta) * damping;

      if (this.windField && this.windResponse > 0) {
        this.#scratch.vector.set(this.positions[base], this.positions[base + 1], this.positions[base + 2]);
        this.windField.sample(this.#scratch.vector, this.windField.elapsedSeconds, flow);
        const follow = 1 - Math.exp(-this.windResponse * delta);
        this.velocities[base] += (flow.x - this.velocities[base]) * follow;
        this.velocities[base + 1] += (flow.y - this.velocities[base + 1]) * follow;
        this.velocities[base + 2] += (flow.z - this.velocities[base + 2]) * follow;
      }
      this.positions[base] += this.velocities[base] * delta;
      this.positions[base + 1] += this.velocities[base + 1] * delta;
      this.positions[base + 2] += this.velocities[base + 2] * delta;
      this.rotations[index] += this.rotationSpeeds[index] * delta;
      active += 1;
    }
    this.activeCount = active;
    this.#syncBuffers(camera);
    return this;
  }

  /** Bind the system to a host tick, including the camera it needs. */
  attachToHost(host) {
    this.unsubscribeWind?.();
    this.windField = host.wind ?? this.windField;
    this.unsubscribeWind = host.onTick((delta) => this.update(delta, host.camera));
    return this.unsubscribeWind;
  }

  /** @returns {object} observable state, which is what tests assert. */
  getState() {
    return {
      name: this.name,
      renderMode: this.renderMode,
      capacity: this.capacity,
      activeCount: this.activeCount,
      totalEmitted: this.totalEmitted,
      emitting: this.emitting,
      elapsedSeconds: Number(this.elapsedSeconds.toFixed(3)),
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeWind?.();
    this.unsubscribeWind = null;
    this.object3D.parent?.remove(this.object3D);
    this.geometry?.dispose?.();
    this.material?.dispose?.();
    this.alive.fill(0);
    this.activeCount = 0;
  }

  // --- internals ----------------------------------------------------

  #resolveColorScratch(pool, list, value) {
    const count = Array.isArray(value) ? value.length : 1;
    list.length = count;
    for (let index = 0; index < count; index += 1) {
      let color = pool[index];
      if (!color) {
        color = new THREE.Color();
        pool[index] = color;
      }
      color.set(Array.isArray(value) ? value[index] : value);
      list[index] = color;
    }
    return list;
  }

  #claimSlot() {
    for (let attempt = 0; attempt < this.capacity; attempt += 1) {
      const index = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
      if (!this.alive[index]) return index;
    }
    // Every slot is live. Overwriting the oldest is the only behaviour
    // that keeps a busy effect responsive; growing the pool would let a
    // firefight allocate without bound.
    const index = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    return index;
  }

  #spawnInto(slot, context) {
    const random = this.random;
    const base = slot * 3;
    const scale = context.scale;
    const wasAlive = this.alive[slot] === 1;

    const local = this.#sampleEmitterShape(this.#scratch.vector, random);
    const originX = context.origin ? context.origin.x : 0;
    const originY = context.origin ? context.origin.y : 0;
    const originZ = context.origin ? context.origin.z : 0;
    this.positions[base] = originX + local.x * scale;
    this.positions[base + 1] = originY + local.y * scale;
    this.positions[base + 2] = originZ + local.z * scale;

    let dx;
    let dy;
    let dz;
    if (this.startPositionAsDirection && local.lengthSq() > 1e-8) {
      const inverse = 1 / local.length();
      dx = local.x * inverse;
      dy = local.y * inverse;
      dz = local.z * inverse;
    } else {
      dx = THREE.MathUtils.lerp(
        this.directionRanges[0][0],
        this.directionRanges[0][1],
        random(),
      );
      dy = THREE.MathUtils.lerp(
        this.directionRanges[1][0],
        this.directionRanges[1][1],
        random(),
      );
      dz = THREE.MathUtils.lerp(
        this.directionRanges[2][0],
        this.directionRanges[2][1],
        random(),
      );
    }
    if (context.axis) {
      // A caller-supplied axis replaces the configured cone and keeps its
      // spread: an impact effect has to point away from the surface it
      // hit, and that normal is only known at the moment of the hit.
      const spread = context.spread || 0.45;
      dx = context.axis.x + (random() - 0.5) * spread * 2;
      dy = context.axis.y + (random() - 0.5) * spread * 2;
      dz = context.axis.z + (random() - 0.5) * spread * 2;
    }
    const length = Math.hypot(dx, dy, dz) || 1;
    const speed =
      THREE.MathUtils.lerp(
        context.speedRange[0],
        context.speedRange[1],
        random(),
      ) * scale;
    this.velocities[base] = (dx / length) * speed;
    this.velocities[base + 1] = (dy / length) * speed;
    this.velocities[base + 2] = (dz / length) * speed;

    this.ages[slot] = 0;
    this.lifespans[slot] = Math.max(
      1e-3,
      THREE.MathUtils.lerp(
        context.lifeRange[0],
        context.lifeRange[1],
        random(),
      ),
    );
    this.sizes[slot] =
      THREE.MathUtils.lerp(
        context.sizeRange[0],
        context.sizeRange[1],
        random(),
      ) * scale;
    this.rotations[slot] = THREE.MathUtils.lerp(
      this.rotationRange[0],
      this.rotationRange[1],
      random(),
    );
    this.rotationSpeeds[slot] = THREE.MathUtils.lerp(
      this.rotationSpeedRange[0],
      this.rotationSpeedRange[1],
      random(),
    );

    const start =
      context.startColors[
        Math.min(
          context.startColors.length - 1,
          Math.floor(random() * context.startColors.length),
        )
      ];
    this.startColors[base] = start.r;
    this.startColors[base + 1] = start.g;
    this.startColors[base + 2] = start.b;
    const end =
      context.endColors && context.endColors.length > 0
        ? context.endColors[
            Math.min(
              context.endColors.length - 1,
              Math.floor(random() * context.endColors.length),
            )
          ]
        : start;
    this.endColors[base] = end.r;
    this.endColors[base + 1] = end.g;
    this.endColors[base + 2] = end.b;

    this.alive[slot] = 1;
    if (!wasAlive) this.activeCount += 1;
  }

  #sampleEmitterShape(target, random) {
    const [innerRadius, outerRadius] = this.emitterRadius;
    switch (this.emitterShape) {
      case EmitterShape.BOX:
        return target.set(
          (random() - 0.5) * this.emitterSize.x * 2,
          (random() - 0.5) * this.emitterSize.y * 2,
          (random() - 0.5) * this.emitterSize.z * 2,
        );
      case EmitterShape.SPHERE: {
        const theta = random() * Math.PI * 2;
        const phi = Math.acos(2 * random() - 1);
        const radius = this.surfaceOnly
          ? outerRadius
          : THREE.MathUtils.lerp(innerRadius, outerRadius, random());
        return target.set(
          Math.sin(phi) * Math.cos(theta) * radius,
          Math.cos(phi) * radius,
          Math.sin(phi) * Math.sin(theta) * radius,
        );
      }
      case EmitterShape.DISK: {
        const angle = random() * Math.PI * 2;
        const radius = this.surfaceOnly
          ? outerRadius
          : THREE.MathUtils.lerp(innerRadius, outerRadius, Math.sqrt(random()));
        target.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
        return this.#alignToEmitterDirection(target);
      }
      case EmitterShape.CONE: {
        const angle = random() * Math.PI * 2;
        const height = THREE.MathUtils.lerp(
          this.emitterHeight[0],
          this.emitterHeight[1],
          random(),
        );
        const radius =
          THREE.MathUtils.lerp(innerRadius, outerRadius, random()) +
          Math.tan(this.emitterAngle) * height;
        target.set(Math.cos(angle) * radius, height, Math.sin(angle) * radius);
        return this.#alignToEmitterDirection(target);
      }
      case EmitterShape.EDGE: {
        const t = random() - 0.5;
        return target.set(
          this.emitterSize.x * 2 * t,
          this.emitterSize.y * 2 * t,
          this.emitterSize.z * 2 * t,
        );
      }
      default:
        return target.set(0, 0, 0);
    }
  }

  /** Rotate a +Y-authored shape onto the configured emitter normal. */
  #alignToEmitterDirection(target) {
    const direction = this.emitterDirection;
    if (Math.abs(direction.y - 1) < 1e-6) return target;
    const quaternion = this.#scratch.quaternion.setFromUnitVectors(
      this.#scratch.up,
      direction,
    );
    return target.applyQuaternion(quaternion);
  }

  #buildSpriteBatch(config) {
    const geometry = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('uv', quad.getAttribute('uv'));
    quad.dispose();

    this.attributeOffset = new THREE.InstancedBufferAttribute(
      new Float32Array(this.capacity * 3),
      3,
    );
    this.attributeColor = new THREE.InstancedBufferAttribute(
      new Float32Array(this.capacity * 3),
      3,
    );
    this.attributeParams = new THREE.InstancedBufferAttribute(
      new Float32Array(this.capacity * 4),
      4,
    );
    for (const attribute of [
      this.attributeOffset,
      this.attributeColor,
      this.attributeParams,
    ]) {
      attribute.setUsage(THREE.DynamicDrawUsage);
    }
    geometry.setAttribute('aOffset', this.attributeOffset);
    geometry.setAttribute('aColor', this.attributeColor);
    geometry.setAttribute('aParams', this.attributeParams);
    geometry.instanceCount = 0;

    const map = config.map ?? null;
    const material = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      uniforms: {
        uIntensity: { value: Number(config.intensity ?? 1) },
        uAppearance: {
          value:
            APPEARANCE_CODES[
              String(
                config.appearance ?? ParticleAppearance.GRADIENT,
              ).toLowerCase()
            ] ?? 1,
        },
        ...(map ? { uMap: { value: map } } : {}),
      },
      defines: map ? { A3_USE_MAP: '' } : {},
      transparent: true,
      // Depth *testing* stays on so a spark behind a wall is hidden;
      // depth *writing* stays off so overlapping particles do not carve
      // holes in each other.
      depthTest: config.depthTest !== false,
      depthWrite: false,
      blending:
        BLENDING_MODES[
          String(config.blending ?? ParticleBlending.NORMAL).toLowerCase()
        ] ?? THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: true,
    });

    this.geometry = geometry;
    this.material = material;
    this.object3D = new THREE.Mesh(geometry, material);
  }

  #buildMeshBatch(config) {
    const geometry = config.geometry ?? new THREE.TetrahedronGeometry(0.5);
    const material =
      config.material ??
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        depthWrite: false,
        blending:
          BLENDING_MODES[
            String(
              config.blending ?? ParticleBlending.NORMAL,
            ).toLowerCase()
          ] ?? THREE.NormalBlending,
      });
    const mesh = new THREE.InstancedMesh(geometry, material, this.capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    // `instanceColor` only exists once something writes it, and the
    // per-particle colour ramp needs it from the first frame.
    mesh.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(this.capacity * 3).fill(1),
      3,
    );
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.geometry = geometry;
    this.material = material;
    this.object3D = mesh;
  }

  /** Copy the live particles into the GPU buffers, compacted. */
  #syncBuffers(camera) {
    return this.renderMode === ParticleRenderMode.MESH
      ? this.#syncMeshBuffers()
      : this.#syncSpriteBuffers(camera);
  }

  #syncSpriteBuffers(camera) {
    const offsets = this.attributeOffset.array;
    const colors = this.attributeColor.array;
    const params = this.attributeParams.array;
    const stretching =
      this.stretchBySpeed !== null &&
      this.renderMode === ParticleRenderMode.STRETCHED;
    const view = this.#scratch.view;
    let write = 0;

    for (let index = 0; index < this.capacity; index += 1) {
      if (!this.alive[index]) continue;
      const source = index * 3;
      const target = write * 3;
      const progress = Math.min(1, this.ages[index] / this.lifespans[index]);

      offsets[target] = this.positions[source];
      offsets[target + 1] = this.positions[source + 1];
      offsets[target + 2] = this.positions[source + 2];

      const mix = progress;
      colors[target] =
        this.startColors[source] +
        (this.endColors[source] - this.startColors[source]) * mix;
      colors[target + 1] =
        this.startColors[source + 1] +
        (this.endColors[source + 1] - this.startColors[source + 1]) * mix;
      colors[target + 2] =
        this.startColors[source + 2] +
        (this.endColors[source + 2] - this.startColors[source + 2]) * mix;

      const sizeFactor = THREE.MathUtils.lerp(
        this.sizeOverLife[0],
        this.sizeOverLife[1],
        progress,
      );
      const alpha = THREE.MathUtils.lerp(
        this.opacityOverLife[0],
        this.opacityOverLife[1],
        progress,
      );
      const slot = write * 4;
      params[slot] = Math.max(0, this.sizes[index] * sizeFactor);
      params[slot + 1] = this.rotations[index];
      params[slot + 2] = Math.max(0, alpha);
      params[slot + 3] = 1;

      if (stretching && camera) {
        // Align the quad's local +Y with the *screen-space* velocity,
        // which is the only direction a stretched billboard can honestly
        // follow: a world-space direction pointing at the camera would
        // stretch a spark that visually is not moving at all.
        view
          .set(
            this.velocities[source],
            this.velocities[source + 1],
            this.velocities[source + 2],
          )
          .transformDirection(camera.matrixWorldInverse);
        const planar = Math.hypot(view.x, view.y);
        if (planar > 1e-5) {
          params[slot + 1] = Math.atan2(-view.x, view.y);
          params[slot + 3] = Math.min(
            this.stretchBySpeed.maxStretch,
            1 + planar * this.stretchBySpeed.factor,
          );
        }
      }
      write += 1;
    }

    this.geometry.instanceCount = write;
    this.attributeOffset.addUpdateRange(0, write * 3);
    this.attributeColor.addUpdateRange(0, write * 3);
    this.attributeParams.addUpdateRange(0, write * 4);
    this.attributeOffset.needsUpdate = true;
    this.attributeColor.needsUpdate = true;
    this.attributeParams.needsUpdate = true;
    return this;
  }

  #syncMeshBuffers() {
    const mesh = this.object3D;
    const matrix = this.#scratch.matrix;
    const quaternion = this.#scratch.quaternion;
    const scale = this.#scratch.scale;
    const position = this.#scratch.vector;
    const velocity = this.#scratch.flow;
    const color = this.#scratch.color;
    let write = 0;

    for (let index = 0; index < this.capacity; index += 1) {
      if (!this.alive[index]) continue;
      const source = index * 3;
      const progress = Math.min(1, this.ages[index] / this.lifespans[index]);
      const sizeFactor = THREE.MathUtils.lerp(
        this.sizeOverLife[0],
        this.sizeOverLife[1],
        progress,
      );
      const alpha = THREE.MathUtils.lerp(
        this.opacityOverLife[0],
        this.opacityOverLife[1],
        progress,
      );
      position.set(
        this.positions[source],
        this.positions[source + 1],
        this.positions[source + 2],
      );
      if (this.orientToDirection) {
        velocity.set(
          this.velocities[source],
          this.velocities[source + 1],
          this.velocities[source + 2],
        );
        if (velocity.lengthSq() > 1e-8) {
          quaternion.setFromUnitVectors(
            this.#scratch.up,
            velocity.normalize(),
          );
        } else {
          quaternion.identity();
        }
      } else {
        quaternion.setFromAxisAngle(this.#scratch.up, this.rotations[index]);
      }
      const size = Math.max(0, this.sizes[index] * sizeFactor);
      scale.setScalar(size);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(write, matrix);
      // A mesh particle has no per-instance alpha, so the colour ramp
      // carries the fade instead. Multiplying by alpha keeps an additive
      // mesh fading out and a normal-blended one darkening away.
      color.setRGB(
        (this.startColors[source] +
          (this.endColors[source] - this.startColors[source]) * progress) *
          alpha,
        (this.startColors[source + 1] +
          (this.endColors[source + 1] - this.startColors[source + 1]) *
            progress) *
          alpha,
        (this.startColors[source + 2] +
          (this.endColors[source + 2] - this.startColors[source + 2]) *
            progress) *
          alpha,
      );
      mesh.setColorAt(write, color);
      write += 1;
    }

    mesh.count = write;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return this;
  }
}
