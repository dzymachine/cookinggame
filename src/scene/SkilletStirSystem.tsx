import React, {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { ThreeEvent, useFrame } from '@react-three/fiber';
import {
  BallCollider,
  CuboidCollider,
  CylinderCollider,
  Physics,
  RapierRigidBody,
  RigidBody,
  useBeforePhysicsStep,
} from '@react-three/rapier';
import { useStoreWithEqualityFn } from 'zustand/traditional';
import { computeVesselEmulsion, getItemVisualColor } from '../sim/engine';
import { INGREDIENTS } from '../sim/ingredients';
import { KitchenItem, VesselEmulsion, VesselState } from '../sim/types';
import { useKitchenStore } from '../store/useKitchenStore';
import { useUiStore } from '../store/useUiStore';
import {
  registerSkilletSnapshotProvider,
  SkilletPieceSnapshot,
} from '../store/skilletSnapshot';
import { FoodMesh3D, PIECE_COUNTS, PieceGeometry, seededOffset } from './FoodMesh3D';
import { RealisticModel } from './RealisticModels';

export interface SkilletStirSystemProps {
  vessel?: VesselState;
  stirPulse?: number;
  enabled: boolean; // true when at stove station in creative mode
  onQuickClick?: () => void; // called on tap/click without drag (e.g., drop item or one-click auto stir)
  onAutoStirComplete?: () => void;
}

interface PiecePhysics {
  x: number;
  z: number;
  liftY: number;
  vx: number;
  vy: number;
  vz: number;
  rotY: number;
  vRotY: number;
  tiltX: number;
  tiltZ: number;
  airRotX: number;
  airRotZ: number;
  vAirRotX: number;
  vAirRotZ: number;
  baseY: number;
  scaleX: number;
  scaleZ: number;
  shade: number;
  seed: number;
}

interface ItemRenderMeta {
  item: KitchenItem;
  mode: 'instanced' | 'whole';
  count: number;
  isSeasoning: boolean;
  isSoftAromatic: boolean;
  mass: number;
  maxR: number;
  glazeStrength: number;
  slumpFactor: number;
  dissolveScale: number;
}

interface RapierProxySpec {
  key: string;
  itemId: string;
  pieceIndex: number;
  radius: number;
  mass: number;
  maxR: number;
  isWhole: boolean;
  defId: string;
}

const SAUCE_Y = 0.04;
const PAN_FLOOR_COLLIDER_TOP_Y = 0.04;
const SPOON_FLOOR_Y = 0.046;
const SPOON_LIFT_Y = 0.28;
const INTERACT_PLANE_Y = 0.075;
const INTERACT_RADIUS = 0.29;
const SPOON_MAX_RADIUS = 0.17;
const WAKE_RADIUS = 0.14;
const AUTO_STIR_DURATION = 1.4;
const MANUAL_STIR_ARC_STEP = 0.3;
const MANUAL_STIR_THROTTLE_MS = 260;
const MANUAL_STIR_AMOUNT = 0.08;
const BUTTER_MELT_START_C = 32;
const BUTTER_MELT_END_C = 52;
const BUTTER_MELT_MIN_SCALE = 0.08;

const BOWL_WALL_SEGMENTS = 16;
const BOWL_WALL_DATA = Array.from({ length: BOWL_WALL_SEGMENTS }, (_, i) => {
  const theta = (i * Math.PI * 2) / BOWL_WALL_SEGMENTS;
  const qYaw = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    theta
  );
  const qTilt = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    0.56
  );
  const q = qYaw.multiply(qTilt);
  const r = 0.252;
  return {
    pos: [Math.sin(theta) * r, 0.105, Math.cos(theta) * r] as [
      number,
      number,
      number,
    ],
    quat: [q.x, q.y, q.z, q.w] as [number, number, number, number],
  };
});

// Pre-allocated mutable scratch structures for zero-allocation Rapier calls
const _rapierVec = { x: 0, y: 0, z: 0 };
const _rapierVel = { x: 0, y: 0, z: 0 };

export function isPureLiquid(defId: string): boolean {
  return defId === 'olive_oil' || defId === 'chicken_stock' || defId === 'lemon';
}

export function computeButterMeltScale(vesselTempC: number): number {
  const t = THREE.MathUtils.clamp(
    (vesselTempC - BUTTER_MELT_START_C) /
      (BUTTER_MELT_END_C - BUTTER_MELT_START_C),
    0,
    1
  );
  return THREE.MathUtils.lerp(1, BUTTER_MELT_MIN_SCALE, t);
}

export function isMeltedButter(item: KitchenItem, vesselTempC: number): boolean {
  if (item.defId !== 'butter') return false;
  return (
    item.stage === 'golden' ||
    item.stage === 'burnt' ||
    vesselTempC >= BUTTER_MELT_END_C
  );
}

export function isSoftAromaticDef(defId: string): boolean {
  return defId === 'yellow_onion' || defId === 'tomato' || defId === 'garlic';
}

export function computeBowlLift(x: number, z: number): number {
  const rDist = Math.hypot(x, z);
  return Math.max(0, rDist - 0.12) * 0.16 + Math.max(0, rDist - 0.19) * 0.45;
}

function getWholeRimPad(defId: string): number {
  switch (defId) {
    case 'egg':
      return 0.125;
    case 'chicken_breast':
      return 0.085;
    case 'yellow_onion':
      return 0.05;
    case 'tomato':
      return 0.048;
    case 'butter':
      return 0.04;
    default:
      return 0.032;
  }
}

export function computeWholeBowlLift(
  defId: string,
  x: number,
  z: number
): number {
  const rDist = Math.hypot(x, z);
  const pad = getWholeRimPad(defId) * Math.min(1, rDist / 0.08);
  const effR = rDist + pad;
  return Math.max(0, effR - 0.12) * 0.16 + Math.max(0, effR - 0.19) * 0.45;
}

function getWholeItemMaxR(defId: string, form?: KitchenItem['form']): number {
  switch (defId) {
    case 'egg':
      if (form === 'omelette') return 0.032;
      if (form === 'whisked') return 0.04;
      if (form === 'scrambled') return 0.055;
      return 0.085;
    case 'chicken_breast':
      return 0.12;
    case 'yellow_onion':
      return 0.14;
    case 'tomato':
      return 0.145;
    case 'butter':
      return 0.15;
    default:
      return 0.155;
  }
}

function getProxyBallRadius(meta: ItemRenderMeta): number {
  if (meta.mode === 'whole') {
    switch (meta.item.defId) {
      case 'chicken_breast':
        return 0.068;
      case 'egg':
        return 0.065;
      case 'yellow_onion':
        return 0.062;
      case 'tomato':
        return 0.06;
      case 'butter':
        return 0.05;
      default:
        return 0.045;
    }
  }
  if (meta.item.defId === 'pasta') return 0.024;
  switch (meta.item.cutStyle) {
    case 'chunky':
      return 0.026;
    case 'sliced':
      return 0.024;
    case 'julienned':
      return 0.02;
    case 'minced':
      return 0.015;
    default:
      return 0.018;
  }
}

function getPieceSeparationRadius(
  meta: ItemRenderMeta,
  vesselTempC: number
): number {
  if (meta.isSeasoning) return 0;
  if (meta.mode === 'whole') {
    switch (meta.item.defId) {
      case 'chicken_breast':
        return 0.088;
      case 'egg':
        if (meta.item.form === 'whisked') return 0.035;
        if (meta.item.form === 'omelette') return 0.085;
        return 0.095;
      case 'yellow_onion':
        return 0.075;
      case 'tomato':
        return 0.072;
      case 'butter':
        return 0.056 * computeButterMeltScale(vesselTempC);
      default:
        return 0.055;
    }
  }
  if (meta.item.defId === 'pasta') return 0.028;
  switch (meta.item.cutStyle) {
    case 'chunky':
      return 0.03;
    case 'sliced':
      return 0.028;
    case 'julienned':
      return 0.024;
    case 'minced':
      return 0.013;
    default:
      return 0.019;
  }
}

function clampPieceInsideRadius(p: PiecePhysics, maxR: number): void {
  const r = Math.hypot(p.x, p.z);
  if (r > maxR && r > 0.0001) {
    const s = maxR / r;
    p.x *= s;
    p.z *= s;
  }
}

export function computeSlumpFactor(item: KitchenItem, mixProgress: number): number {
  if (!isSoftAromaticDef(item.defId)) return 0;
  const cookFactor = Math.min(
    1,
    item.cookProgress * 0.72 + (item.stage === 'caramelized' ? 0.35 : 0)
  );
  return Math.max(0, Math.min(1, mixProgress * 0.55 + cookFactor * 0.45));
}

export function computeGlazeStrength(
  item: KitchenItem,
  emulsion: VesselEmulsion
): number {
  if (item.stage === 'burnt') return 0.06;
  if (item.defId === 'kosher_salt' || item.defId === 'black_pepper') return 0;
  const maxBlend = emulsion.hasSauceBase ? 0.42 : 0.14;
  return Math.max(0, Math.min(0.42, emulsion.mixProgress * maxBlend));
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function createInitialPieces(
  meta: ItemRenderMeta,
  wholeIndex: number,
  isNewDrop: boolean
): PiecePhysics[] {
  const { item, mode, count, isSeasoning, maxR } = meta;
  const pieces: PiecePhysics[] = [];
  const pasta = item.defId === 'pasta';

  if (mode === 'whole') {
    const seed = hashSeed(`${item.id}_0`);
    const angle = wholeIndex * 2.39996 + hashSeed(item.id) * 0.8;
    const dist =
      wholeIndex === 0 ? 0.025 : Math.min(maxR * 0.65, 0.075 + wholeIndex * 0.025);
    pieces.push({
      x: Math.cos(angle) * dist,
      z: Math.sin(angle) * dist,
      liftY: isNewDrop ? 0.19 + (wholeIndex % 3) * 0.025 : 0,
      vx: isNewDrop ? (seed - 0.5) * 0.14 : 0,
      vy: isNewDrop ? -0.25 : 0,
      vz: isNewDrop ? (hashSeed(`${item.id}_vz`) - 0.5) * 0.14 : 0,
      rotY: hashSeed(`${item.id}_rot`) * Math.PI * 2,
      vRotY: isNewDrop ? (seed - 0.5) * 1.4 : 0,
      tiltX: 0,
      tiltZ: 0,
      airRotX: isNewDrop ? (seed - 0.5) * 0.35 : 0,
      airRotZ: isNewDrop ? (hashSeed(`${item.id}_az`) - 0.5) * 0.35 : 0,
      vAirRotX: isNewDrop ? (seed - 0.5) * 2.2 : 0,
      vAirRotZ: isNewDrop ? (hashSeed(`${item.id}_vaz`) - 0.5) * 2.2 : 0,
      baseY: 0.042,
      scaleX: 1,
      scaleZ: 1,
      shade: 1,
      seed,
    });
    return pieces;
  }

  const spread = isSeasoning ? 0.175 : Math.min(maxR - 0.015, 0.165);
  for (let i = 0; i < count; i++) {
    const [sx, , sz] = seededOffset(item.id, i, spread);
    const seed = hashSeed(`${item.id}_seed_${i}`);
    const height = isSeasoning
      ? 0.056
      : pasta
        ? 0.058
        : item.cutStyle === 'chunky'
          ? 0.064
          : item.cutStyle === 'minced'
            ? 0.049
            : 0.056;
    const dropLift = isNewDrop
      ? (isSeasoning ? 0.14 : 0.16) + (i % 5) * 0.026 + seed * 0.035
      : 0;
    pieces.push({
      x: sx,
      z: sz,
      liftY: dropLift,
      vx: isNewDrop ? (seed - 0.5) * 0.18 : 0,
      vy: isNewDrop ? -0.28 : 0,
      vz: isNewDrop ? (hashSeed(`${item.id}_vz_${i}`) - 0.5) * 0.18 : 0,
      rotY: i * 1.37 + hashSeed(`${item.id}_${i}`) * 0.6,
      vRotY: isNewDrop ? (seed - 0.5) * 2.8 : 0,
      tiltX: 0,
      tiltZ: 0,
      airRotX: isNewDrop && !isSeasoning ? (seed - 0.5) * 0.5 : 0,
      airRotZ: isNewDrop && !isSeasoning ? ((i % 3) - 1) * 0.25 : 0,
      vAirRotX: isNewDrop && !isSeasoning ? (seed - 0.5) * 4.5 : 0,
      vAirRotZ: isNewDrop && !isSeasoning ? ((i % 2 === 0 ? 1 : -1) * 3.0) : 0,
      baseY: height + (i % 3) * 0.0035,
      scaleX: 0.86 + (i % 5) * 0.06,
      scaleZ: 0.92 + (i % 4) * 0.06,
      shade: 0.84 + (i % 6) * 0.032,
      seed,
    });
  }
  return pieces;
}

export function buildSwirlTexture(): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const half = size * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5 - half) / half;
      const ny = (y + 0.5 - half) / half;
      const r = Math.hypot(nx, ny);
      const angle = Math.atan2(ny, nx);

      // Gentle organic rim ripple so liquid puddle edge looks soft and natural
      const edgeR =
        0.97 + Math.sin(angle * 5) * 0.014 + Math.cos(angle * 3) * 0.01;
      let alpha = 0;
      if (r < edgeR) {
        const feather = Math.max(0, Math.min(1, (edgeR - r) / 0.14));
        alpha = feather * feather * (3 - 2 * feather);
      }

      // Subtle glossy marbling ribbons visible when rotated by spoon swirl
      const ribbon1 = Math.sin(r * 16 - angle * 2.0);
      const ribbon2 = Math.cos(r * 10 + angle * 3.0);
      const lum = Math.max(
        0.84,
        Math.min(1, 0.94 + (ribbon1 * 0.045 + ribbon2 * 0.025) * (1 - r * 0.35))
      );
      const byte = Math.round(lum * 255);

      const idx = (y * size + x) * 4;
      data[idx] = byte;
      data[idx + 1] = byte;
      data[idx + 2] = byte;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Clean procedural wooden spoon fallback with cupped bowl DOWN (y=0..0.11)
 * and tapered handle UP (y=0.11..0.42). Zero hand/skin sphere.
 */
const ProceduralWoodenSpoon: React.FC = () => (
  <group>
    {/* Cupped oval spoon bowl resting at y = 0..0.105 */}
    <mesh position={[0, 0.055, 0]} scale={[1.05, 1.45, 0.38]} castShadow receiveShadow>
      <sphereGeometry args={[0.042, 14, 10]} />
      <meshStandardMaterial color="#b98350" roughness={0.62} />
    </mesh>
    {/* Concave inner shadow highlight of bowl */}
    <mesh position={[0, 0.058, 0.012]} scale={[0.78, 1.15, 0.22]}>
      <sphereGeometry args={[0.036, 12, 8]} />
      <meshStandardMaterial color="#9e6c3f" roughness={0.72} />
    </mesh>
    {/* Smooth tapered wooden neck and handle reaching upward */}
    <mesh position={[0, 0.26, -0.004]} castShadow receiveShadow>
      <cylinderGeometry args={[0.011, 0.015, 0.31, 10]} />
      <meshStandardMaterial color="#c48f5a" roughness={0.58} />
    </mesh>
    {/* Rounded top tip of wooden handle */}
    <mesh position={[0, 0.415, -0.004]} castShadow>
      <sphereGeometry args={[0.0115, 10, 8]} />
      <meshStandardMaterial color="#c48f5a" roughness={0.58} />
    </mesh>
  </group>
);

interface InstancedSkilletItemProps {
  meta: ItemRenderMeta;
  emulsion: VesselEmulsion;
  registerMesh: (id: string, mesh: THREE.InstancedMesh | null) => void;
  initColors: (id: string, mesh: THREE.InstancedMesh) => void;
}

const InstancedSkilletItem: React.FC<InstancedSkilletItemProps> = ({
  meta,
  emulsion,
  registerMesh,
  initColors,
}) => {
  const { item, count, isSeasoning, glazeStrength } = meta;
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const isTranslucent = item.stage === 'translucent';
  const isCaramel = item.stage === 'caramelized';
  const isBurnt = item.stage === 'burnt';

  const baseColor = getItemVisualColor(item);
  const blendedColor = useMemo(() => {
    if (isSeasoning || isBurnt || glazeStrength <= 0.001) return baseColor;
    const c = new THREE.Color(baseColor).lerp(
      new THREE.Color(emulsion.sauceColor),
      glazeStrength
    );
    return `#${c.getHexString()}`;
  }, [baseColor, emulsion.sauceColor, glazeStrength, isSeasoning, isBurnt]);

  const baseRoughness = isBurnt
    ? 0.96
    : isCaramel
      ? 0.2
      : isTranslucent
        ? 0.28
        : 0.55;
  const roughness = isSeasoning
    ? 0.6
    : isBurnt
      ? 0.96
      : emulsion.hasSauceBase
        ? Math.max(0.18, baseRoughness - emulsion.mixProgress * 0.28)
        : baseRoughness;

  const baseClearcoat = isSeasoning
    ? 0
    : isCaramel
      ? 0.85
      : isTranslucent
        ? 0.5
        : 0.15;
  const clearcoat =
    isSeasoning || isBurnt
      ? 0
      : emulsion.hasSauceBase
        ? Math.max(
            baseClearcoat,
            THREE.MathUtils.lerp(
              baseClearcoat,
              Math.min(0.85, emulsion.sauceGloss),
              Math.min(1, emulsion.mixProgress * 1.15 + 0.12)
            )
          )
        : baseClearcoat;

  const saltDissolveOpacity =
    item.defId === 'kosher_salt' && emulsion.hasSauceBase
      ? Math.max(0.22, 1 - emulsion.mixProgress * 0.72)
      : 1;
  const transparent = isTranslucent || saltDissolveOpacity < 0.99;
  const opacity = isTranslucent ? 0.78 : saltDissolveOpacity;

  useLayoutEffect(() => {
    const batch = meshRef.current;
    if (!batch) return;
    registerMesh(item.id, batch);
    initColors(item.id, batch);
    return () => {
      registerMesh(item.id, null);
    };
  }, [item.id, count, registerMesh, initColors]);

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, count]}
      castShadow={!isSeasoning}
      receiveShadow
      frustumCulled={false}
    >
      <PieceGeometry defId={item.defId} cutStyle={item.cutStyle} />
      <meshPhysicalMaterial
        color={blendedColor}
        roughness={roughness}
        clearcoat={clearcoat}
        transparent={transparent}
        opacity={opacity}
      />
    </instancedMesh>
  );
};

interface WholeSkilletItemProps {
  meta: ItemRenderMeta;
  emulsion: VesselEmulsion;
  registerGroup: (id: string, group: THREE.Group | null) => void;
}

const WholeSkilletItem: React.FC<WholeSkilletItemProps> = ({
  meta,
  emulsion,
  registerGroup,
}) => {
  const { item, glazeStrength, slumpFactor } = meta;
  const groupRef = useRef<THREE.Group>(null);
  const popGroupRef = useRef<THREE.Group>(null);
  const prevFormRef = useRef(item.form);
  const popProgressRef = useRef(1);
  const popActiveRef = useRef(false);

  useLayoutEffect(() => {
    registerGroup(item.id, groupRef.current);
    return () => {
      registerGroup(item.id, null);
    };
  }, [item.id, item.form, item.constituents?.length, registerGroup]);

  useLayoutEffect(() => {
    if (item.defId === 'egg' && item.form !== prevFormRef.current) {
      prevFormRef.current = item.form;
      popProgressRef.current = 0;
      popActiveRef.current = true;
    } else if (item.form !== prevFormRef.current) {
      prevFormRef.current = item.form;
    }
  }, [item.defId, item.form]);

  useFrame((_, rawDelta) => {
    if (!popActiveRef.current || !popGroupRef.current) return;
    const dt = Math.min(Math.max(rawDelta, 0.001), 0.05);
    popProgressRef.current = Math.min(1, popProgressRef.current + dt / 0.24);
    const t = popProgressRef.current;
    const env = Math.sin(t * Math.PI);

    if (item.form === 'yolk_broken') {
      popGroupRef.current.scale.set(
        1 + 0.14 * env,
        1 - 0.16 * env,
        1 + 0.14 * env
      );
    } else if (item.form === 'whisked') {
      popGroupRef.current.scale.set(
        1 + 0.11 * env,
        1 - 0.08 * env,
        1 + 0.11 * env
      );
    } else {
      popGroupRef.current.scale.set(
        1 - 0.04 * env,
        1 + 0.14 * env,
        1 - 0.04 * env
      );
    }

    if (t >= 1) {
      popGroupRef.current.scale.set(1, 1, 1);
      popActiveRef.current = false;
    }
  });

  return (
    <group ref={groupRef}>
      <group ref={popGroupRef}>
        <FoodMesh3D
          item={item}
          scale={1}
          inVessel={item.defId !== 'butter'}
          glazeColor={emulsion.sauceColor}
          glazeStrength={glazeStrength}
          slump={slumpFactor}
        />
      </group>
    </group>
  );
};

const SkilletBowlCollider: React.FC = React.memo(() => (
  <RigidBody type="fixed" colliders={false} restitution={0.18} friction={0.28}>
    {/* Thick skillet floor whose top surface sits flush at y = 0.040 */}
    <CylinderCollider args={[0.035, 0.24]} position={[0, 0.005, 0]} />
    {/* 16 sloped perimeter wall segments matching brass_pan_01's curved rim */}
    {BOWL_WALL_DATA.map((wall, idx) => (
      <CuboidCollider
        key={idx}
        args={[0.068, 0.11, 0.018]}
        position={wall.pos}
        quaternion={wall.quat}
      />
    ))}
  </RigidBody>
));
SkilletBowlCollider.displayName = 'SkilletBowlCollider';

interface SkilletProxyBodyProps {
  spec: RapierProxySpec;
  registerBody: (key: string, rb: RapierRigidBody | null) => void;
  physicsMapRef: React.MutableRefObject<Map<string, PiecePhysics[]>>;
}

const SkilletProxyBody: React.FC<SkilletProxyBodyProps> = React.memo(
  ({ spec, registerBody, physicsMapRef }) => {
    const rbRef = useRef<RapierRigidBody | null>(null);

    const initialPos = useMemo<[number, number, number]>(() => {
      const piece = physicsMapRef.current.get(spec.itemId)?.[spec.pieceIndex];
      const x = piece?.x ?? 0;
      const z = piece?.z ?? 0;
      const restLift = spec.isWhole
        ? computeWholeBowlLift(spec.defId, x, z)
        : computeBowlLift(x, z);
      const lift = piece ? Math.max(restLift, piece.liftY) : 0.18;
      return [x, PAN_FLOOR_COLLIDER_TOP_Y + spec.radius + lift, z];
    }, [spec.key]);

    useEffect(() => {
      const rb = rbRef.current;
      registerBody(spec.key, rb);
      return () => {
        registerBody(spec.key, null);
      };
    }, [spec.key, registerBody]);

    return (
      <RigidBody
        ref={rbRef}
        type="dynamic"
        colliders={false}
        ccd
        canSleep
        lockRotations
        linearDamping={0.65}
        angularDamping={1.4}
        position={initialPos}
      >
        <BallCollider
          args={[spec.radius]}
          mass={spec.mass}
          restitution={0.18}
          friction={0.28}
        />
      </RigidBody>
    );
  }
);
SkilletProxyBody.displayName = 'SkilletProxyBody';

interface SpoonState {
  sx: number;
  sz: number;
  svx: number;
  svz: number;
  presence: number;
  yaw: number;
  autoActive: boolean;
  autoElapsed: number;
  dragging: boolean;
  hovered: boolean;
  dragTargetX: number;
  dragTargetZ: number;
  dragStartX: number;
  dragStartZ: number;
  dragTotalTravel: number;
  dragArcAccum: number;
  lastManualStirMs: number;
  swirlAngularVel: number;
  sauceRadius: number;
  sauceOpacity: number;
  sauceGloss: number;
}

interface SkilletRapierControllerProps {
  enabled: boolean;
  rapierActive: boolean;
  timeScale: number;
  proxySpecs: RapierProxySpec[];
  proxyBodyMapRef: React.MutableRefObject<Map<string, RapierRigidBody>>;
  pendingDropIdsRef: React.MutableRefObject<Set<string>>;
  pendingTossRef: React.MutableRefObject<boolean>;
  needsBodySyncRef: React.MutableRefObject<boolean>;
  rapierReadyRef: React.MutableRefObject<boolean>;
  rootGroupRef: React.RefObject<THREE.Group>;
  physicsMapRef: React.MutableRefObject<Map<string, PiecePhysics[]>>;
  instancedRefs: React.MutableRefObject<Map<string, THREE.InstancedMesh>>;
  wholeRefs: React.MutableRefObject<Map<string, THREE.Group>>;
  dirtyMatrixRef: React.MutableRefObject<Set<string>>;
  spoonStateRef: React.MutableRefObject<SpoonState>;
  latestRef: React.MutableRefObject<{
    renderMetas: ItemRenderMeta[];
    emulsion: VesselEmulsion;
    targetSauceRadius: number;
    vesselProp?: VesselState;
    onAutoStirComplete?: () => void;
  }>;
  uploadInstancedMatrices: (
    meta: ItemRenderMeta,
    batch: THREE.InstancedMesh,
    pieces: PiecePhysics[]
  ) => void;
  scratch: {
    obj: THREE.Object3D;
    vec: THREE.Vector3;
    ray: THREE.Ray;
    invMat: THREE.Matrix4;
    colorTarget: THREE.Color;
    tint: THREE.Color;
  };
  onSettled: () => void;
}

const SkilletRapierController: React.FC<SkilletRapierControllerProps> = ({
  enabled,
  rapierActive,
  timeScale,
  proxySpecs,
  proxyBodyMapRef,
  pendingDropIdsRef,
  pendingTossRef,
  needsBodySyncRef,
  rapierReadyRef,
  rootGroupRef,
  physicsMapRef,
  instancedRefs,
  wholeRefs,
  dirtyMatrixRef,
  spoonStateRef,
  latestRef,
  uploadInstancedMatrices,
  scratch,
  onSettled,
}) => {
  const settleAccumRef = useRef(0);

  useEffect(() => {
    rapierReadyRef.current = true;
    return () => {
      rapierReadyRef.current = false;
    };
  }, [rapierReadyRef]);

  useBeforePhysicsStep(() => {
    if (!enabled || timeScale === 0 || !rapierActive) return;
    const root = rootGroupRef.current;
    if (!root) return;

    const bodies = proxyBodyMapRef.current;
    const pendingDrops = pendingDropIdsRef.current;
    const doToss = pendingTossRef.current;
    const doSync = needsBodySyncRef.current;

    if (doToss) {
      pendingTossRef.current = false;
      needsBodySyncRef.current = false;
      settleAccumRef.current = 0;

      for (let i = 0; i < proxySpecs.length; i++) {
        const spec = proxySpecs[i];
        const rb = bodies.get(spec.key);
        const piece = physicsMapRef.current.get(spec.itemId)?.[spec.pieceIndex];
        if (!rb || !piece) continue;

        const restLift = spec.isWhole
          ? computeWholeBowlLift(spec.defId, piece.x, piece.z)
          : computeBowlLift(piece.x, piece.z);
        const localY =
          PAN_FLOOR_COLLIDER_TOP_Y +
          spec.radius +
          Math.max(restLift, piece.liftY);
        scratch.vec.set(piece.x, localY, piece.z);
        root.localToWorld(scratch.vec);
        _rapierVec.x = scratch.vec.x;
        _rapierVec.y = scratch.vec.y;
        _rapierVec.z = scratch.vec.z;
        rb.setTranslation(_rapierVec, true);

        const r = Math.hypot(piece.x, piece.z);
        const nx =
          r > 0.002 ? piece.x / r : Math.cos(piece.seed * Math.PI * 2);
        const nz =
          r > 0.002 ? piece.z / r : Math.sin(piece.seed * Math.PI * 2);
        const tx = -nz;
        const tz = nx;

        // Chef's forward-rim wrist-flick wave: high flip toward front lip curving back to center
        const rimBoost =
          THREE.MathUtils.clamp((0.12 - piece.z) * 1.4, -0.15, 0.34) + r * 0.95;
        const vy = spec.isWhole
          ? 1.32 + rimBoost * 0.55 + piece.seed * 0.24
          : 1.6 + rimBoost * 0.72 + piece.seed * 0.34;
        const inwardCurl = 0.36 + r * 1.15;
        const swirlKick = 0.22 + (piece.seed - 0.5) * 0.28;

        _rapierVel.x = -nx * inwardCurl + tx * swirlKick;
        _rapierVel.y = vy;
        _rapierVel.z = -nz * inwardCurl + tz * swirlKick;
        rb.setLinvel(_rapierVel, true);
        rb.wakeUp();

        const flipSign = piece.seed > 0.5 ? 1 : -1;
        const flipSpeed = spec.isWhole
          ? 7.8 + piece.seed * 3.4
          : 10.8 + piece.seed * 5.2;
        piece.airRotX = 0;
        piece.airRotZ = 0;
        piece.vAirRotX =
          flipSpeed * (0.72 + 0.28 * Math.cos(piece.seed * 6.28));
        piece.vAirRotZ = flipSign * flipSpeed * 0.45;
        piece.vRotY = flipSign * (2.8 + piece.seed * 3.2);
      }
      pendingDrops.clear();
      return;
    }

    // Sync settled body positions (after 2D spoon stir) & launch newly dropped items
    if (doSync || pendingDrops.size > 0) {
      needsBodySyncRef.current = false;
      for (let i = 0; i < proxySpecs.length; i++) {
        const spec = proxySpecs[i];
        const rb = bodies.get(spec.key);
        const piece = physicsMapRef.current.get(spec.itemId)?.[spec.pieceIndex];
        if (!rb || !piece) continue;

        const isDrop = pendingDrops.has(spec.itemId);
        if (!doSync && !isDrop) continue;

        const restLift = spec.isWhole
          ? computeWholeBowlLift(spec.defId, piece.x, piece.z)
          : computeBowlLift(piece.x, piece.z);
        const localY =
          PAN_FLOOR_COLLIDER_TOP_Y +
          spec.radius +
          (isDrop ? piece.liftY : Math.max(restLift, piece.liftY));

        scratch.vec.set(piece.x, localY, piece.z);
        root.localToWorld(scratch.vec);
        _rapierVec.x = scratch.vec.x;
        _rapierVec.y = scratch.vec.y;
        _rapierVec.z = scratch.vec.z;
        rb.setTranslation(_rapierVec, true);

        _rapierVel.x = piece.vx;
        _rapierVel.y = isDrop ? piece.vy : 0;
        _rapierVel.z = piece.vz;
        rb.setLinvel(_rapierVel, true);
        rb.wakeUp();
      }
      if (pendingDrops.size > 0) {
        settleAccumRef.current = 0;
        for (const dropId of Array.from(pendingDrops)) {
          if (bodies.has(`${dropId}:0`)) {
            pendingDrops.delete(dropId);
          }
        }
      }
    }

    // Guided kinematic spoon stir wake blend (soft velocity coupling, zero explosive spoon collider)
    const st = spoonStateRef.current;
    const spoonEngaged = st.autoActive || st.dragging;
    const spoonInFood = st.presence > 0.25 && spoonEngaged;
    if (spoonInFood) {
      const spoonSpeed = Math.hypot(st.svx, st.svz);
      for (let i = 0; i < proxySpecs.length; i++) {
        const spec = proxySpecs[i];
        const rb = bodies.get(spec.key);
        if (!rb) continue;

        const t = rb.translation();
        scratch.vec.set(t.x, t.y, t.z);
        root.worldToLocal(scratch.vec);
        const heightAboveFloor =
          scratch.vec.y - (PAN_FLOOR_COLLIDER_TOP_Y + spec.radius);
        if (heightAboveFloor > 0.085) continue;

        const dx = scratch.vec.x - st.sx;
        const dz = scratch.vec.z - st.sz;
        const dist = Math.hypot(dx, dz);
        if (dist < WAKE_RADIUS) {
          const v = rb.linvel();
          const falloff = 1 - dist / WAKE_RADIUS;
          const invMass = 1 / spec.mass;
          const nx = dist > 0.0001 ? dx / dist : 1;
          const nz = dist > 0.0001 ? dz / dist : 0;

          const blend = Math.min(0.32, 0.22 * falloff * invMass);
          let nvx = v.x + (st.svx * 0.65 - v.x) * blend;
          let nvz = v.z + (st.svz * 0.65 - v.z) * blend;

          const corePush = dist < 0.06 ? (0.06 - dist) * 6.5 : 0;
          const partImpulse =
            (0.2 + Math.min(spoonSpeed, 1.3) * 0.35 + corePush) *
            falloff *
            invMass *
            0.09;
          nvx += nx * partImpulse;
          nvz += nz * partImpulse;

          const xzSpeed = Math.hypot(nvx, nvz);
          if (xzSpeed > 1.05) {
            const cap = 1.05 / xzSpeed;
            nvx *= cap;
            nvz *= cap;
          }
          _rapierVel.x = nvx;
          _rapierVel.y = v.y;
          _rapierVel.z = nvz;
          rb.setLinvel(_rapierVel, true);
        }
      }
    }
  });

  useFrame((_, rawDelta) => {
    if (!enabled || timeScale === 0 || !rapierActive) return;
    const root = rootGroupRef.current;
    if (!root) return;

    const dt = Math.min(Math.max(rawDelta, 0.001), 0.05);
    const bodies = proxyBodyMapRef.current;
    const { renderMetas: metas, vesselProp } = latestRef.current;
    const liveTempC = vesselProp
      ? vesselProp.temperatureC
      : useKitchenStore.getState().vessels.pan.temperatureC;

    let maxSpeed = 0;
    let maxVy = 0;
    let maxHeightAboveBowl = 0;

    for (let i = 0; i < proxySpecs.length; i++) {
      const spec = proxySpecs[i];
      const rb = bodies.get(spec.key);
      const piece = physicsMapRef.current.get(spec.itemId)?.[spec.pieceIndex];
      if (!rb || !piece) continue;

      const t = rb.translation();
      scratch.vec.set(t.x, t.y, t.z);
      root.worldToLocal(scratch.vec);

      const v = rb.linvel();
      let vx = v.x;
      let vy = v.y;
      let vz = v.z;

      const minLocalY = PAN_FLOOR_COLLIDER_TOP_Y + spec.radius;
      let clamped = false;
      if (scratch.vec.y < minLocalY) {
        scratch.vec.y = minLocalY;
        if (vy < 0) vy = 0;
        clamped = true;
      }

      const r = Math.hypot(scratch.vec.x, scratch.vec.z);
      const maxAirR = spec.isWhole ? spec.maxR + 0.022 : Math.min(spec.maxR + 0.045, 0.24);
      if (r > maxAirR && r > 0.0001) {
        const nx = scratch.vec.x / r;
        const nz = scratch.vec.z / r;
        scratch.vec.x = nx * maxAirR;
        scratch.vec.z = nz * maxAirR;
        const outVel = vx * nx + vz * nz;
        if (outVel > 0) {
          vx -= 1.2 * outVel * nx;
          vz -= 1.2 * outVel * nz;
        }
        clamped = true;
      }

      const speed = Math.hypot(vx, vy, vz);
      if (speed > 3.6) {
        const cap = 3.6 / speed;
        vx *= cap;
        vy *= cap;
        vz *= cap;
        clamped = true;
      }

      if (clamped) {
        _rapierVec.x = scratch.vec.x;
        _rapierVec.y = scratch.vec.y;
        _rapierVec.z = scratch.vec.z;
        root.localToWorld(scratch.vec);
        _rapierVec.x = scratch.vec.x;
        _rapierVec.y = scratch.vec.y;
        _rapierVec.z = scratch.vec.z;
        rb.setTranslation(_rapierVec, true);
        _rapierVel.x = vx;
        _rapierVel.y = vy;
        _rapierVel.z = vz;
        rb.setLinvel(_rapierVel, true);
        root.worldToLocal(scratch.vec);
      }

      piece.x = scratch.vec.x;
      piece.z = scratch.vec.z;
      piece.liftY = Math.max(0, scratch.vec.y - minLocalY);
      piece.vx = THREE.MathUtils.clamp(vx, -1.15, 1.15);
      piece.vy = vy;
      piece.vz = THREE.MathUtils.clamp(vz, -1.15, 1.15);

      const restLift = spec.isWhole
        ? computeWholeBowlLift(spec.defId, piece.x, piece.z)
        : computeBowlLift(piece.x, piece.z);
      const airAboveBowl = Math.max(0, piece.liftY - restLift);

      if (airAboveBowl > 0.018) {
        piece.airRotX += piece.vAirRotX * dt;
        piece.airRotZ += piece.vAirRotZ * dt;
        piece.rotY += piece.vRotY * dt;
      } else {
        piece.airRotX = Math.atan2(
          Math.sin(piece.airRotX),
          Math.cos(piece.airRotX)
        );
        piece.airRotZ = Math.atan2(
          Math.sin(piece.airRotZ),
          Math.cos(piece.airRotZ)
        );
        piece.airRotX = THREE.MathUtils.damp(piece.airRotX, 0, 14, dt);
        piece.airRotZ = THREE.MathUtils.damp(piece.airRotZ, 0, 14, dt);
        const airRotDamp = Math.exp(-dt * 10);
        piece.vAirRotX *= airRotDamp;
        piece.vAirRotZ *= airRotDamp;
        piece.vRotY *= airRotDamp;
      }

      const tgtTiltX = THREE.MathUtils.clamp(piece.vz * 0.65, -0.28, 0.28);
      const tgtTiltZ = THREE.MathUtils.clamp(-piece.vx * 0.65, -0.28, 0.28);
      piece.tiltX = THREE.MathUtils.damp(piece.tiltX, tgtTiltX, 11, dt);
      piece.tiltZ = THREE.MathUtils.damp(piece.tiltZ, tgtTiltZ, 11, dt);

      if (speed > maxSpeed) maxSpeed = speed;
      if (Math.abs(vy) > maxVy) maxVy = Math.abs(vy);
      if (airAboveBowl > maxHeightAboveBowl) maxHeightAboveBowl = airAboveBowl;
    }

    // Upload updated 3D matrices immediately on this same frame (zero allocation)
    for (let m = 0; m < metas.length; m++) {
      const meta = metas[m];
      if (meta.isSeasoning) continue;
      const pieces = physicsMapRef.current.get(meta.item.id);
      if (!pieces || pieces.length === 0) continue;

      if (meta.mode === 'instanced') {
        const batch = instancedRefs.current.get(meta.item.id);
        if (batch) {
          uploadInstancedMatrices(meta, batch, pieces);
          dirtyMatrixRef.current.delete(meta.item.id);
        }
      } else {
        const grp = wholeRefs.current.get(meta.item.id);
        if (grp) {
          const p = pieces[0];
          const bowlLift = computeWholeBowlLift(meta.item.defId, p.x, p.z);
          grp.position.set(p.x, p.baseY + Math.max(bowlLift, p.liftY), p.z);
          grp.rotation.order = 'YXZ';
          grp.rotation.set(
            p.tiltX + p.airRotX,
            p.rotY,
            p.tiltZ + p.airRotZ
          );
          if (meta.item.defId === 'butter') {
            grp.scale.setScalar(computeButterMeltScale(liveTempC));
          }
          dirtyMatrixRef.current.delete(meta.item.id);
        }
      }
    }

    const st = spoonStateRef.current;
    const spoonEngaged = st.autoActive || st.dragging;
    const isVerticallySettled =
      maxHeightAboveBowl < 0.012 &&
      (spoonEngaged ? maxVy < 0.06 : maxSpeed < 0.045);

    if (
      !pendingTossRef.current &&
      pendingDropIdsRef.current.size === 0 &&
      isVerticallySettled
    ) {
      settleAccumRef.current += dt;
      if (settleAccumRef.current >= 0.35) {
        settleAccumRef.current = 0;
        for (let m = 0; m < metas.length; m++) {
          const meta = metas[m];
          if (meta.isSeasoning) continue;
          const pieces = physicsMapRef.current.get(meta.item.id);
          if (!pieces) continue;
          for (let j = 0; j < pieces.length; j++) {
            pieces[j].liftY = 0;
            pieces[j].vy = 0;
            pieces[j].vx = 0;
            pieces[j].vz = 0;
            clampPieceInsideRadius(pieces[j], meta.maxR);
          }
          dirtyMatrixRef.current.add(meta.item.id);
        }
        needsBodySyncRef.current = true;
        onSettled();
      }
    } else {
      settleAccumRef.current = 0;
    }
  });

  return null;
};

function panVisualEqual(a: VesselState, b: VesselState): boolean {
  if (a === b) return true;
  if (
    a.hasBurntBits !== b.hasBurntBits ||
    Math.round(a.burntLevel * 20) !== Math.round(b.burntLevel * 20) ||
    Math.round(a.mixProgress * 40) !== Math.round(b.mixProgress * 40) ||
    a.items.length !== b.items.length
  ) {
    return false;
  }
  const hasActiveButter = a.items.some(
    (it) =>
      it.defId === 'butter' && it.stage !== 'golden' && it.stage !== 'burnt'
  );
  if (hasActiveButter) {
    const aCrossedMelt = a.temperatureC >= BUTTER_MELT_END_C;
    const bCrossedMelt = b.temperatureC >= BUTTER_MELT_END_C;
    if (aCrossedMelt !== bCrossedMelt) return false;
    if (Math.round(a.temperatureC) !== Math.round(b.temperatureC)) return false;
  }
  for (let i = 0; i < a.items.length; i++) {
    const ia = a.items[i];
    const ib = b.items[i];
    if (
      ia.id !== ib.id ||
      ia.defId !== ib.defId ||
      ia.cutStyle !== ib.cutStyle ||
      ia.stage !== ib.stage ||
      ia.grams !== ib.grams ||
      ia.form !== ib.form ||
      (ia.constituents?.length ?? 0) !== (ib.constituents?.length ?? 0)
    ) {
      return false;
    }
    if (isSoftAromaticDef(ia.defId)) {
      if (
        Math.round(ia.cookProgress * 20) !== Math.round(ib.cookProgress * 20) ||
        Math.round(ia.caramelizeProgress * 20) !==
          Math.round(ib.caramelizeProgress * 20)
      ) {
        return false;
      }
    }
    if (ia.defId === 'egg') {
      if (
        Math.round(ia.cookProgress * 20) !== Math.round(ib.cookProgress * 20) ||
        Math.round(ia.burnProgress * 20) !== Math.round(ib.burnProgress * 20)
      ) {
        return false;
      }
    }
  }
  return true;
}

export const SkilletStirSystem: React.FC<SkilletStirSystemProps> = ({
  vessel: vesselProp,
  stirPulse,
  enabled,
  onQuickClick,
  onAutoStirComplete,
}) => {
  const storePan = useStoreWithEqualityFn(
    useKitchenStore,
    (s) => s.vessels.pan,
    panVisualEqual
  );
  const timeScale = useKitchenStore((s) => s.timeScale);
  const basketHintKey = useKitchenStore((s) => {
    if (s.basket.length === 0) return '0';
    const active =
      s.basket.find((b) => b.id === s.activePrepId) ?? s.basket[0];
    return active ? `${s.basket.length}:${active.id}:${active.defId}` : '0';
  });

  const vessel = vesselProp ?? storePan;
  const emulsion = useMemo(() => computeVesselEmulsion(vessel), [vessel]);

  const rootGroupRef = useRef<THREE.Group>(null);
  const spoonPivotRef = useRef<THREE.Group>(null);
  const spoonYawRef = useRef<THREE.Group>(null);
  const sauceGroupRef = useRef<THREE.Group>(null);
  const sauceMatRef = useRef<THREE.MeshPhysicalMaterial>(null);

  const swirlTexture = useMemo(() => buildSwirlTexture(), []);
  useEffect(() => {
    return () => {
      swirlTexture.dispose();
    };
  }, [swirlTexture]);

  // Scratch math objects (zero allocations inside useFrame)
  const scratch = useMemo(
    () => ({
      obj: new THREE.Object3D(),
      vec: new THREE.Vector3(),
      ray: new THREE.Ray(),
      invMat: new THREE.Matrix4(),
      colorTarget: new THREE.Color('#d9a441'),
      tint: new THREE.Color(),
    }),
    []
  );

  // Track butter items that have already finished melting at >= 52C so cooling pan never pops them back
  const meltedButterIdsRef = useRef<Set<string>>(new Set());
  for (const item of vessel.items) {
    if (isMeltedButter(item, vessel.temperatureC)) {
      meltedButterIdsRef.current.add(item.id);
    }
  }

  // Build render metadata for all physical (non-pure-liquid) vessel items
  const renderMetas = useMemo<ItemRenderMeta[]>(() => {
    const out: ItemRenderMeta[] = [];
    for (const item of vessel.items) {
      if (isPureLiquid(item.defId)) continue;
      if (
        isMeltedButter(item, vessel.temperatureC) ||
        meltedButterIdsRef.current.has(item.id)
      ) {
        continue;
      }

      const isSeasoning =
        item.defId === 'kosher_salt' || item.defId === 'black_pepper';
      const isMulti =
        isSeasoning || item.defId === 'pasta' || item.cutStyle !== 'whole';
      const count = isMulti
        ? isSeasoning
          ? 16
          : item.defId === 'pasta'
            ? 8
            : PIECE_COUNTS[item.cutStyle]
        : 1;
      const isHeavyWhole =
        !isMulti &&
        (item.defId === 'chicken_breast' ||
          item.defId === 'yellow_onion' ||
          item.defId === 'tomato' ||
          item.defId === 'egg');
      const mass = !isMulti
        ? isHeavyWhole
          ? 2.4
          : 1.6
        : isSeasoning || item.cutStyle === 'minced'
          ? 0.65
          : 1.0;
      const maxR = !isMulti
        ? getWholeItemMaxR(item.defId, item.form)
        : isSeasoning
          ? 0.195
          : 0.182;
      const dissolveScale =
        item.defId === 'kosher_salt' && emulsion.hasSauceBase
          ? Math.max(0.45, 1 - emulsion.mixProgress * 0.52)
          : 1;

      out.push({
        item,
        mode: isMulti ? 'instanced' : 'whole',
        count,
        isSeasoning,
        isSoftAromatic: isSoftAromaticDef(item.defId),
        mass,
        maxR,
        glazeStrength: computeGlazeStrength(item, emulsion),
        slumpFactor: computeSlumpFactor(item, emulsion.mixProgress),
        dissolveScale,
      });
    }
    return out;
  }, [vessel.items, vessel.temperatureC, emulsion]);

  // Stabilize Rapier proxy specs so cook/mix progress ticks never recreate colliders
  const proxyStructureKey = renderMetas
    .filter((m) => !m.isSeasoning)
    .map(
      (m) =>
        `${m.item.id}:${m.item.defId}:${m.item.cutStyle}:${m.item.form ?? ''}:${m.count}`
    )
    .join('|');

  const proxySpecs = useMemo<RapierProxySpec[]>(() => {
    const specs: RapierProxySpec[] = [];
    for (const meta of renderMetas) {
      if (meta.isSeasoning) continue;
      const radius = getProxyBallRadius(meta);
      const perPieceMass = meta.mass / Math.max(1, meta.count);
      for (let i = 0; i < meta.count; i++) {
        specs.push({
          key: `${meta.item.id}:${i}`,
          itemId: meta.item.id,
          pieceIndex: i,
          radius,
          mass: perPieceMass,
          maxR: meta.maxR,
          isWhole: meta.mode === 'whole',
          defId: meta.item.defId,
        });
      }
    }
    return specs;
  }, [proxyStructureKey]);

  // Compute target sauce puddle radius based on fluid volume + smooth butter melt + mixProgress
  const targetSauceRadius = useMemo(() => {
    if (!emulsion.hasSauceBase) return 0.14;
    let fluidWeight = 0;
    for (const item of vessel.items) {
      if (item.defId === 'butter') {
        const meltT = THREE.MathUtils.clamp(
          (vessel.temperatureC - BUTTER_MELT_START_C) /
            (BUTTER_MELT_END_C - BUTTER_MELT_START_C),
          0,
          1
        );
        const alreadyMelted =
          item.stage === 'golden' ||
          item.stage === 'burnt' ||
          meltedButterIdsRef.current.has(item.id);
        const meltScale = alreadyMelted ? 1 : 0.25 + 0.75 * meltT;
        fluidWeight += item.grams * 2.2 * meltScale;
      } else if (item.defId === 'olive_oil') {
        fluidWeight += item.grams * 2.0;
      } else if (item.defId === 'chicken_stock' || item.defId === 'lemon') {
        fluidWeight += item.grams * 0.8;
      } else if (
        item.defId === 'tomato' &&
        (item.stage !== 'raw' || item.cookProgress >= 0.25)
      ) {
        fluidWeight += item.grams * (0.4 + emulsion.mixProgress * 0.6);
      } else if (
        item.defId === 'yellow_onion' &&
        (item.stage === 'caramelized' || item.caramelizeProgress >= 0.5)
      ) {
        fluidWeight += item.grams * (0.3 + emulsion.mixProgress * 0.55);
      }
    }
    const vol = Math.min(1, fluidWeight / 95);
    return THREE.MathUtils.clamp(
      0.145 + vol * 0.048 + emulsion.mixProgress * 0.022,
      0.14,
      0.215
    );
  }, [vessel.items, vessel.temperatureC, emulsion]);

  // Persistent physics state keyed by item.id so pieces NEVER snap back after stirring!
  const physicsMapRef = useRef<Map<string, PiecePhysics[]>>(new Map());
  const dirtyMatrixRef = useRef<Set<string>>(new Set());
  const instancedRefs = useRef<Map<string, THREE.InstancedMesh>>(new Map());
  const wholeRefs = useRef<Map<string, THREE.Group>>(new Map());

  // Rapier physics orchestration state & refs
  const [rapierActive, setRapierActive] = useState(false);
  const rapierActiveRef = useRef(false);
  rapierActiveRef.current = rapierActive;
  const rapierReadyRef = useRef(false);
  const proxyBodyMapRef = useRef<Map<string, RapierRigidBody>>(new Map());
  const knownItemIdsRef = useRef<Set<string>>(new Set());
  const knownFormByIdRef = useRef<Map<string, KitchenItem['form']>>(new Map());
  const hasMountedRef = useRef(false);
  const pendingDropIdsRef = useRef<Set<string>>(new Set());
  const pendingTossRef = useRef(false);
  const needsBodySyncRef = useRef(false);

  const registerProxyBody = useCallback(
    (key: string, rb: RapierRigidBody | null) => {
      if (rb) {
        proxyBodyMapRef.current.set(key, rb);
      } else {
        proxyBodyMapRef.current.delete(key);
      }
    },
    []
  );

  const handleRapierSettled = useCallback(() => {
    setRapierActive(false);
  }, []);

  // Keep latest props & emulsion accessible to useFrame without re-subscribing
  const latestRef = useRef({
    renderMetas,
    emulsion,
    targetSauceRadius,
    vesselProp,
    onAutoStirComplete,
  });
  latestRef.current = {
    renderMetas,
    emulsion,
    targetSauceRadius,
    vesselProp,
    onAutoStirComplete,
  };

  // Ensure physics entries exist synchronously before child layout effects run (never resets existing pieces)
  {
    const map = physicsMapRef.current;
    let wholeIdx = 0;
    for (const meta of renderMetas) {
      const existing = map.get(meta.item.id);
      if (!existing || existing.length !== meta.count) {
        const isNewDrop =
          hasMountedRef.current && !knownItemIdsRef.current.has(meta.item.id);
        const initialPieces = createInitialPieces(meta, wholeIdx, isNewDrop);
        if (meta.item.defId === 'egg' && meta.item.form === 'omelette' && initialPieces[0]) {
          initialPieces[0].x = 0;
          initialPieces[0].z = 0;
          initialPieces[0].rotY = THREE.MathUtils.clamp(
            Math.atan2(Math.sin(initialPieces[0].rotY), Math.cos(initialPieces[0].rotY)),
            -0.35,
            0.35
          );
        }
        map.set(meta.item.id, initialPieces);
        if (isNewDrop && !meta.isSeasoning) {
          pendingDropIdsRef.current.add(meta.item.id);
        }
      } else {
        const prevForm = knownFormByIdRef.current.get(meta.item.id);
        const transitionedToOmelette =
          meta.item.defId === 'egg' &&
          meta.item.form === 'omelette' &&
          prevForm !== 'omelette';

        for (let j = 0; j < existing.length; j++) {
          const piece = existing[j];
          if (transitionedToOmelette) {
            const dist = Math.hypot(piece.x, piece.z);
            if (dist > 0.015) {
              piece.x *= 0.015 / dist;
              piece.z *= 0.015 / dist;
            }
            piece.vx = 0;
            piece.vz = 0;
            const normRot = Math.atan2(Math.sin(piece.rotY), Math.cos(piece.rotY));
            piece.rotY = THREE.MathUtils.clamp(normRot, -0.35, 0.35);
            needsBodySyncRef.current = true;
          }
          const prevX = piece.x;
          const prevZ = piece.z;
          clampPieceInsideRadius(piece, meta.maxR);
          if (piece.x !== prevX || piece.z !== prevZ) {
            needsBodySyncRef.current = true;
          }
        }
      }
      if (meta.mode === 'whole') {
        wholeIdx += 1;
      }
      dirtyMatrixRef.current.add(meta.item.id);
    }
  }

  // Track mounted/dropped/removed items cleanly in an effect (StrictMode-safe)
  useEffect(() => {
    hasMountedRef.current = true;
    const activeIds = new Set(renderMetas.map((m) => m.item.id));
    const allVesselIds = new Set(vessel.items.map((it) => it.id));

    for (const meta of renderMetas) {
      knownItemIdsRef.current.add(meta.item.id);
      knownFormByIdRef.current.set(meta.item.id, meta.item.form);
    }
    for (const id of Array.from(knownItemIdsRef.current)) {
      if (!allVesselIds.has(id)) {
        knownItemIdsRef.current.delete(id);
      }
    }
    for (const id of Array.from(knownFormByIdRef.current.keys())) {
      if (!activeIds.has(id)) {
        knownFormByIdRef.current.delete(id);
      }
    }
    for (const id of Array.from(meltedButterIdsRef.current)) {
      if (!allVesselIds.has(id)) {
        meltedButterIdsRef.current.delete(id);
      }
    }

    const map = physicsMapRef.current;
    for (const id of Array.from(map.keys())) {
      if (!activeIds.has(id)) {
        map.delete(id);
        dirtyMatrixRef.current.delete(id);
        pendingDropIdsRef.current.delete(id);
      }
    }

    if (renderMetas.length === 0) {
      pendingTossRef.current = false;
      setRapierActive(false);
    } else if (pendingDropIdsRef.current.size > 0) {
      setRapierActive(true);
    }
  }, [renderMetas, vessel.items]);

  // Expose exact live piece layout & sauce orientation for 1:1 visual transfer onto the dinner plate
  useEffect(() => {
    registerSkilletSnapshotProvider(() => {
      const pieces: Record<string, SkilletPieceSnapshot[]> = {};
      for (const [id, list] of physicsMapRef.current.entries()) {
        pieces[id] = list.map((p) => ({
          x: p.x,
          z: p.z,
          rotY: p.rotY,
          tiltX: p.tiltX,
          tiltZ: p.tiltZ,
          baseY: p.baseY,
          scaleX: p.scaleX,
          scaleZ: p.scaleZ,
          shade: p.shade,
        }));
      }
      return {
        pieces,
        sauceRadius: latestRef.current.targetSauceRadius,
        sauceRotationY: sauceGroupRef.current?.rotation.y ?? 0,
      };
    });
    return () => registerSkilletSnapshotProvider(null);
  }, []);

  const uploadInstancedMatrices = useCallback(
    (
      meta: ItemRenderMeta,
      batch: THREE.InstancedMesh,
      pieces: PiecePhysics[]
    ) => {
      const { obj } = scratch;
      const pasta = meta.item.defId === 'pasta';
      const onionSlice =
        meta.item.defId === 'yellow_onion' && meta.item.cutStyle === 'sliced';
      const slumpY = meta.isSeasoning ? 1 : 1 - meta.slumpFactor * 0.32;
      const slumpXZ = meta.isSeasoning ? 1 : 1 + meta.slumpFactor * 0.08;
      const dScale = meta.dissolveScale;

      obj.rotation.order = 'YXZ';
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        const yDrop = meta.isSeasoning ? 0 : (1 - slumpY) * 0.009;
        const bowlLift = computeBowlLift(p.x, p.z);
        const effectiveLift = Math.max(bowlLift, p.liftY);
        obj.position.set(p.x, p.baseY - yDrop + effectiveLift, p.z);
        const basePitch = pasta || onionSlice ? Math.PI * 0.49 : 0;
        obj.rotation.set(
          basePitch + p.tiltX + p.airRotX,
          p.rotY,
          ((i % 3) - 1) * 0.06 + p.tiltZ + p.airRotZ
        );
        obj.scale.set(
          p.scaleX * slumpXZ * dScale,
          slumpY * dScale,
          p.scaleZ * slumpXZ * dScale
        );
        obj.updateMatrix();
        batch.setMatrixAt(i, obj.matrix);
      }
      batch.instanceMatrix.needsUpdate = true;
    },
    [scratch]
  );

  const registerMesh = useCallback(
    (id: string, mesh: THREE.InstancedMesh | null) => {
      if (mesh) {
        instancedRefs.current.set(id, mesh);
        dirtyMatrixRef.current.add(id);
      } else {
        instancedRefs.current.delete(id);
      }
    },
    []
  );

  const initColors = useCallback(
    (id: string, mesh: THREE.InstancedMesh) => {
      const pieces = physicsMapRef.current.get(id);
      const meta = latestRef.current.renderMetas.find((m) => m.item.id === id);
      if (!pieces || !meta) return;
      for (let i = 0; i < pieces.length; i++) {
        mesh.setColorAt(i, scratch.tint.setScalar(pieces[i].shade));
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      uploadInstancedMatrices(meta, mesh, pieces);
    },
    [scratch, uploadInstancedMatrices]
  );

  const registerGroup = useCallback(
    (id: string, group: THREE.Group | null) => {
      if (group) {
        wholeRefs.current.set(id, group);
        const pieces = physicsMapRef.current.get(id);
        const meta = latestRef.current.renderMetas.find(
          (m) => m.item.id === id
        );
        if (pieces && pieces[0] && meta) {
          const p = pieces[0];
          const bowlLift = computeWholeBowlLift(meta.item.defId, p.x, p.z);
          group.position.set(p.x, p.baseY + Math.max(bowlLift, p.liftY), p.z);
          group.rotation.order = 'YXZ';
          group.rotation.set(
            p.tiltX + p.airRotX,
            p.rotY,
            p.tiltZ + p.airRotZ
          );
          if (meta.item.defId === 'butter') {
            const liveTempC = latestRef.current.vesselProp
              ? latestRef.current.vesselProp.temperatureC
              : useKitchenStore.getState().vessels.pan.temperatureC;
            group.scale.setScalar(computeButterMeltScale(liveTempC));
          } else {
            group.scale.setScalar(1);
          }
        }
      } else {
        wholeRefs.current.delete(id);
      }
    },
    []
  );

  // Spoon motion, drag state, and swirl physics refs
  const spoonStateRef = useRef<SpoonState>({
    sx: 0.14,
    sz: 0.04,
    svx: 0,
    svz: 0,
    presence: 0,
    yaw: 0,
    autoActive: false,
    autoElapsed: 0,
    dragging: false,
    hovered: false,
    dragTargetX: 0,
    dragTargetZ: 0,
    dragStartX: 0,
    dragStartZ: 0,
    dragTotalTravel: 0,
    dragArcAccum: 0,
    lastManualStirMs: 0,
    swirlAngularVel: 0,
    sauceRadius: 0.16,
    sauceOpacity: 0,
    sauceGloss: 0.35,
  });

  const lastStirPulseRef = useRef(stirPulse);
  const lastStirSeqRef = useRef(useKitchenStore.getState().stirSeq);
  const lastTossSeqRef = useRef(useKitchenStore.getState().tossSeq);
  const lastPanStirCountRef = useRef(
    useKitchenStore.getState().vessels.pan.stirCount
  );

  useEffect(() => {
    if (stirPulse !== undefined && stirPulse !== lastStirPulseRef.current) {
      lastStirPulseRef.current = stirPulse;
      const st = spoonStateRef.current;
      if (!st.dragging) {
        if (!st.autoActive && st.presence < 0.05) {
          st.sx = 0.175;
          st.sz = 0.02;
          st.svx = 0;
          st.svz = 0;
        }
        st.autoActive = true;
        st.autoElapsed = 0;
      }
    }
  }, [stirPulse]);

  const computeSkilletHoverHint = useCallback((): {
    hint: string;
    cursor: string;
  } => {
    const k = useKitchenStore.getState();
    if (k.basket.length > 0) {
      const active =
        k.basket.find((b) => b.id === k.activePrepId) ?? k.basket[0] ?? null;
      const activeName = active
        ? INGREDIENTS[active.defId]?.name ?? 'prepped item'
        : 'prepped item';
      return {
        hint: `Click Skillet to drop ${activeName} in (or drag to stir)`,
        cursor: 'pointer',
      };
    }
    return {
      hint: 'Drag across skillet to stir • click to auto-stir • double-click to toss',
      cursor: 'grab',
    };
  }, []);

  const stopDragging = useCallback(() => {
    const st = spoonStateRef.current;
    if (!st.dragging) return;
    st.dragging = false;
    if (st.hovered) {
      const { hint, cursor } = computeSkilletHoverHint();
      document.body.style.cursor = cursor;
      if (useUiStore.getState().screen === 'creative') {
        useUiStore.getState().setHoverHint(hint);
      }
    } else {
      document.body.style.cursor = 'auto';
      useUiStore.getState().setHoverHint(null);
    }
  }, [computeSkilletHoverHint]);

  // End drag reliably if pointer is released outside the canvas or when disabled/empty
  useEffect(() => {
    const onWindowPointerUp = () => stopDragging();
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    window.addEventListener('lostpointercapture', onWindowPointerUp);
    return () => {
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
      window.removeEventListener('lostpointercapture', onWindowPointerUp);
      if (spoonStateRef.current.hovered || spoonStateRef.current.dragging) {
        document.body.style.cursor = 'auto';
      }
    };
  }, [stopDragging]);

  useEffect(() => {
    if (!enabled || vessel.items.length === 0) {
      const st = spoonStateRef.current;
      if (st.dragging || st.hovered) {
        st.dragging = false;
        st.hovered = false;
        document.body.style.cursor = 'auto';
        useUiStore.getState().setHoverHint(null);
      }
      return;
    }
    const st = spoonStateRef.current;
    if (st.hovered && useUiStore.getState().screen === 'creative') {
      const { hint, cursor } = computeSkilletHoverHint();
      document.body.style.cursor = st.dragging ? 'grabbing' : cursor;
      useUiStore.getState().setHoverHint(hint);
    }
  }, [enabled, vessel.items.length, basketHintKey, computeSkilletHoverHint]);

  const getLocalClampedPoint = useCallback(
    (
      worldPoint: THREE.Vector3,
      ray?: THREE.Ray
    ): [number, number] | null => {
      const root = rootGroupRef.current;
      if (!root) return null;

      let lx: number;
      let lz: number;
      let usedRay = false;

      // Project live ray onto skillet horizontal plane so captured pointer drags track smoothly outside INTERACT_RADIUS
      if (ray) {
        scratch.invMat.copy(root.matrixWorld).invert();
        scratch.ray.copy(ray).applyMatrix4(scratch.invMat);
        if (Math.abs(scratch.ray.direction.y) > 1e-4) {
          const t =
            (INTERACT_PLANE_Y - scratch.ray.origin.y) /
            scratch.ray.direction.y;
          if (t > 0) {
            lx = scratch.ray.origin.x + scratch.ray.direction.x * t;
            lz = scratch.ray.origin.z + scratch.ray.direction.z * t;
            usedRay = true;
          }
        }
      }

      if (!usedRay) {
        const local = root.worldToLocal(scratch.vec.copy(worldPoint));
        lx = local.x;
        lz = local.z;
      }

      const len = Math.hypot(lx!, lz!);
      if (len > SPOON_MAX_RADIUS) {
        const s = SPOON_MAX_RADIUS / len;
        lx = lx! * s;
        lz = lz! * s;
      }
      return [lx!, lz!];
    },
    [scratch]
  );

  const handlePlanePointerOver = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      if (!enabled || useUiStore.getState().screen !== 'creative') return;
      e.stopPropagation();
      const st = spoonStateRef.current;
      st.hovered = true;
      const { hint, cursor } = computeSkilletHoverHint();
      document.body.style.cursor = st.dragging ? 'grabbing' : cursor;
      useUiStore.getState().setHoverHint(hint);
    },
    [enabled, computeSkilletHoverHint]
  );

  const handlePlanePointerOut = useCallback((e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const st = spoonStateRef.current;
    st.hovered = false;
    if (!st.dragging) {
      document.body.style.cursor = 'auto';
      useUiStore.getState().setHoverHint(null);
    }
  }, []);

  const handlePlanePointerDown = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      if (!enabled || useUiStore.getState().screen !== 'creative') return;
      e.stopPropagation();
      (e.target as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
      const local = getLocalClampedPoint(e.point, e.ray);
      if (!local) return;
      const [lx, lz] = local;
      const st = spoonStateRef.current;
      st.autoActive = false;
      st.dragging = true;
      st.dragStartX = lx;
      st.dragStartZ = lz;
      st.dragTargetX = lx;
      st.dragTargetZ = lz;
      st.dragTotalTravel = 0;
      st.dragArcAccum = 0;
      // Place spoon right above cursor if entering from idle so it drops cleanly without throwing food
      if (st.presence < 0.08) {
        st.sx = lx;
        st.sz = lz;
        st.svx = 0;
        st.svz = 0;
      }
      document.body.style.cursor = 'grabbing';
    },
    [enabled, getLocalClampedPoint]
  );

  const handlePlanePointerMove = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      const st = spoonStateRef.current;
      if (!st.dragging) return;
      e.stopPropagation();
      const local = getLocalClampedPoint(e.point, e.ray);
      if (!local) return;
      st.dragTotalTravel += Math.hypot(
        local[0] - st.dragTargetX,
        local[1] - st.dragTargetZ
      );
      st.dragTargetX = local[0];
      st.dragTargetZ = local[1];
    },
    [getLocalClampedPoint]
  );

  const handlePlanePointerUp = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      try {
        (e.target as HTMLElement | null)?.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore if pointer capture was already released by the browser
      }
      const st = spoonStateRef.current;
      const wasClick = st.dragging && st.dragTotalTravel < 0.035;
      stopDragging();
      if (wasClick) {
        onQuickClick?.();
      }
    },
    [stopDragging, onQuickClick]
  );

  const handlePlanePointerCancel = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      try {
        (e.target as HTMLElement | null)?.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore if pointer capture was already released
      }
      stopDragging();
    },
    [stopDragging]
  );

  const handlePlaneDoubleClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      if (!enabled || useUiStore.getState().screen !== 'creative') return;
      e.stopPropagation();
      const k = useKitchenStore.getState();
      if (k.vessels.pan.items.length === 0) return;

      const st = spoonStateRef.current;
      st.autoActive = false;
      lastStirSeqRef.current = k.stirSeq;
      k.tossSkillet('pan');
    },
    [enabled]
  );

  useFrame((_, rawDelta) => {
    const dt = Math.min(Math.max(rawDelta, 0.001), 0.05);
    const st = spoonStateRef.current;
    const {
      renderMetas: metas,
      emulsion: emul,
      targetSauceRadius: tgtSauceR,
      vesselProp: vProp,
      onAutoStirComplete: autoCompleteCb,
    } = latestRef.current;

    const kitchenState = useKitchenStore.getState();
    const isPausedSim = kitchenState.timeScale === 0;
    const liveTempC = vProp ? vProp.temperatureC : kitchenState.vessels.pan.temperatureC;

    // Detect sauté toss trigger (double-click or imperative store tossSkillet())
    if (kitchenState.tossSeq !== lastTossSeqRef.current) {
      lastTossSeqRef.current = kitchenState.tossSeq;
      if (enabled && !isPausedSim && metas.length > 0) {
        st.autoActive = false;
        pendingTossRef.current = true;
        needsBodySyncRef.current = true;
        setRapierActive(true);

        // Also kick analytical/seasoning pieces (and fallback if Rapier WASM is still initializing)
        for (let m = 0; m < metas.length; m++) {
          const meta = metas[m];
          const pieces = physicsMapRef.current.get(meta.item.id);
          if (!pieces) continue;
          const runFallback = meta.isSeasoning || !rapierReadyRef.current;
          if (!runFallback) continue;
          for (let i = 0; i < pieces.length; i++) {
            const p = pieces[i];
            const r = Math.hypot(p.x, p.z);
            const nx = r > 0.002 ? p.x / r : Math.cos(p.seed * Math.PI * 2);
            const nz = r > 0.002 ? p.z / r : Math.sin(p.seed * Math.PI * 2);
            const tx = -nz;
            const tz = nx;
            p.liftY = Math.max(p.liftY, 0.005);
            p.vy = (meta.isSeasoning ? 1.48 : 1.52) + p.seed * 0.36;
            p.vx += -nx * (0.28 + r * 0.8) + tx * (0.2 + (p.seed - 0.5) * 0.2);
            p.vz += -nz * (0.28 + r * 0.8) + tz * (0.2 + (p.seed - 0.5) * 0.2);
            if (!meta.isSeasoning) {
              p.vAirRotX = (8 + p.seed * 4) * (p.seed > 0.5 ? 1 : -1);
              p.vAirRotZ = 4.5 * (i % 2 === 0 ? 1 : -1);
            }
          }
        }
      }
    }

    // Detect imperative auto-stir button/click events for the skillet without React prop re-renders
    const panStirCount = kitchenState.vessels.pan.stirCount;
    if (kitchenState.stirSeq !== lastStirSeqRef.current) {
      lastStirSeqRef.current = kitchenState.stirSeq;
      if (panStirCount > lastPanStirCountRef.current && !st.dragging) {
        if (!st.autoActive && st.presence < 0.05) {
          st.sx = 0.175;
          st.sz = 0.02;
          st.svx = 0;
          st.svz = 0;
        }
        st.autoActive = true;
        st.autoElapsed = 0;
      }
    }
    lastPanStirCountRef.current = panStirCount;

    // 1. Update Wooden Spoon trajectory (auto-stir sweep OR mouse-drag follow)
    const prevSx = st.sx;
    const prevSz = st.sz;
    const spoonEngaged = st.autoActive || st.dragging;

    if (st.autoActive) {
      st.autoElapsed += dt;
      const t = Math.min(1, st.autoElapsed / AUTO_STIR_DURATION);
      const theta = t * Math.PI * 3.5;
      // Smooth circular + gentle figure-8 sweep (r ≈ 0.11–0.155 inside curved brass bowl)
      const r = 0.125 + 0.022 * Math.sin(theta * 2);
      let tx = Math.cos(theta) * r + Math.sin(theta * 2) * 0.016;
      let tz = Math.sin(theta) * r * 0.94 + Math.cos(theta * 2) * 0.014;
      const tLen = Math.hypot(tx, tz);
      if (tLen > 0.158) {
        tx *= 0.158 / tLen;
        tz *= 0.158 / tLen;
      }
      const follow = 1 - Math.exp(-dt * 16);
      st.sx = THREE.MathUtils.lerp(st.sx, tx, follow);
      st.sz = THREE.MathUtils.lerp(st.sz, tz, follow);

      if (st.autoElapsed >= AUTO_STIR_DURATION) {
        st.autoActive = false;
        autoCompleteCb?.();
      }
    } else if (st.dragging) {
      const follow = 1 - Math.exp(-dt * 24);
      st.sx = THREE.MathUtils.lerp(st.sx, st.dragTargetX, follow);
      st.sz = THREE.MathUtils.lerp(st.sz, st.dragTargetZ, follow);

      const stepDist = Math.hypot(st.sx - prevSx, st.sz - prevSz);
      st.dragArcAccum += stepDist;
      const now = performance.now();
      if (
        st.dragArcAccum >= MANUAL_STIR_ARC_STEP &&
        now - st.lastManualStirMs >= MANUAL_STIR_THROTTLE_MS
      ) {
        st.dragArcAccum = Math.min(0.12, st.dragArcAccum - MANUAL_STIR_ARC_STEP);
        st.lastManualStirMs = now;
        useKitchenStore.getState().stirFrom3D(MANUAL_STIR_AMOUNT, 'pan');
      }
    }

    const rawVx = (st.sx - prevSx) / dt;
    const rawVz = (st.sz - prevSz) / dt;
    const velSmooth = 1 - Math.exp(-dt * 18);
    st.svx = THREE.MathUtils.lerp(st.svx, spoonEngaged ? rawVx : 0, velSmooth);
    st.svz = THREE.MathUtils.lerp(st.svz, spoonEngaged ? rawVz : 0, velSmooth);
    const spoonSpeed = Math.hypot(st.svx, st.svz);

    // Smooth presence enter/exit (drops into pan on stir, lifts smoothly out on idle)
    const targetPresence = spoonEngaged ? 1 : 0;
    const presRate = spoonEngaged ? 13 : 6.5;
    st.presence = THREE.MathUtils.damp(st.presence, targetPresence, presRate, dt);
    if (!spoonEngaged && st.presence < 0.008) {
      st.presence = 0;
    }

    if (spoonPivotRef.current) {
      const pivot = spoonPivotRef.current;
      if (st.presence <= 0.008) {
        pivot.visible = false;
      } else {
        pivot.visible = true;
        const pEase = 1 - Math.pow(1 - st.presence, 3);
        const bowlY = THREE.MathUtils.lerp(SPOON_LIFT_Y, SPOON_FLOOR_Y, pEase);
        const scalePop = THREE.MathUtils.lerp(
          0.62,
          1,
          THREE.MathUtils.smoothstep(st.presence, 0, 0.75)
        );
        pivot.position.set(st.sx, bowlY, st.sz);
        pivot.scale.setScalar(scalePop);

        // Natural ~24-deg invisible-chef tilt (handle leans front-right + subtle tangent trail)
        const velPitch = THREE.MathUtils.clamp(-st.svz * 0.13, -0.14, 0.14);
        const velRoll = THREE.MathUtils.clamp(st.svx * 0.13, -0.14, 0.14);
        pivot.rotation.set(0.35 + velPitch, 0, -0.24 + velRoll);

        if (spoonYawRef.current && spoonSpeed > 0.04) {
          const desiredYaw = Math.atan2(st.svx, st.svz);
          let delta = desiredYaw - st.yaw;
          while (delta > Math.PI) delta -= Math.PI * 2;
          while (delta < -Math.PI) delta += Math.PI * 2;
          st.yaw += delta * (1 - Math.exp(-dt * 8));
          spoonYawRef.current.rotation.y = st.yaw;
        }
      }
    }

    // 2. Update Pan Sauce / Emulsion Surface & Swirl Angular Momentum
    const spoonInFood = st.presence > 0.25 && spoonEngaged;
    if (spoonInFood && spoonSpeed > 0.015) {
      const angMom = st.sx * st.svz - st.sz * st.svx;
      const targetSwirl = THREE.MathUtils.clamp(angMom * 4.2, -6.5, 6.5);
      st.swirlAngularVel = THREE.MathUtils.damp(
        st.swirlAngularVel,
        targetSwirl,
        6.5,
        dt
      );
    } else {
      st.swirlAngularVel *= Math.exp(-dt * (1.8 + emul.viscosity * 3.0));
      if (Math.abs(st.swirlAngularVel) < 0.005) st.swirlAngularVel = 0;
    }

    const targetOpacity = emul.hasSauceBase ? emul.sauceOpacity : 0;
    st.sauceOpacity = THREE.MathUtils.damp(
      st.sauceOpacity,
      targetOpacity,
      5.5,
      dt
    );
    st.sauceRadius = THREE.MathUtils.damp(st.sauceRadius, tgtSauceR, 4.5, dt);
    st.sauceGloss = THREE.MathUtils.damp(
      st.sauceGloss,
      emul.sauceGloss,
      5.0,
      dt
    );

    if (sauceGroupRef.current && sauceMatRef.current) {
      const visible = st.sauceOpacity > 0.008;
      sauceGroupRef.current.visible = visible;
      if (visible) {
        sauceGroupRef.current.scale.set(st.sauceRadius, 1, st.sauceRadius);
        sauceGroupRef.current.rotation.y += st.swirlAngularVel * dt * 0.55;
        scratch.colorTarget.set(emul.sauceColor);
        sauceMatRef.current.color.lerp(
          scratch.colorTarget,
          1 - Math.exp(-dt * 6)
        );
        sauceMatRef.current.opacity = st.sauceOpacity;
        sauceMatRef.current.clearcoat = st.sauceGloss;
        sauceMatRef.current.roughness = THREE.MathUtils.lerp(
          0.32,
          0.08,
          st.sauceGloss
        );
      }
    }

    // 3. Step Per-Piece 2D Wake, Viscous Swirl, & Analytical Seasoning / Fallback Physics
    const rapierDrivingSolids =
      enabled && !isPausedSim && rapierReadyRef.current && rapierActiveRef.current;

    const visc = emul.viscosity;
    const linearDamp = Math.exp(-dt * (3.4 + visc * 4.2));
    const rotDamp = Math.exp(-dt * (4.0 + visc * 3.6));
    const airRotDamp = Math.exp(-dt * 10);
    const swirlFactor = 0.3 + (1 - visc) * 0.24;

    let anyItemMoving = false;

    for (let m = 0; m < metas.length; m++) {
      const meta = metas[m];
      // When Rapier is driving non-seasoning solids, SkilletRapierController updates & uploads them
      if (rapierDrivingSolids && !meta.isSeasoning) continue;

      const pieces = physicsMapRef.current.get(meta.item.id);
      if (!pieces || pieces.length === 0) continue;

      const invMass = 1 / meta.mass;
      const wakeCouplingBase = 1 - Math.exp(-dt * 12 * invMass);
      const swirlCoupling = 1 - Math.exp(-dt * 2.8 * invMass);
      let maxMotion = 0;

      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];

        if (!isPausedSim) {
          // Ballistic vertical gravity for seasoning drops/tosses & pre-WASM fallback
          if (p.liftY > 0 || p.vy !== 0) {
            p.vy -= 9.81 * dt;
            p.liftY += p.vy * dt;
            if (p.liftY <= 0) {
              p.liftY = 0;
              if (p.vy < -0.55) {
                p.vy = -p.vy * 0.18;
              } else {
                p.vy = 0;
              }
            }
          }

          if (p.liftY > 0.018 && !meta.isSeasoning) {
            p.airRotX += p.vAirRotX * dt;
            p.airRotZ += p.vAirRotZ * dt;
          } else if (
            p.airRotX !== 0 ||
            p.airRotZ !== 0 ||
            p.vAirRotX !== 0 ||
            p.vAirRotZ !== 0
          ) {
            p.airRotX = Math.atan2(Math.sin(p.airRotX), Math.cos(p.airRotX));
            p.airRotZ = Math.atan2(Math.sin(p.airRotZ), Math.cos(p.airRotZ));
            p.airRotX = THREE.MathUtils.damp(p.airRotX, 0, 14, dt);
            p.airRotZ = THREE.MathUtils.damp(p.airRotZ, 0, 14, dt);
            p.vAirRotX *= airRotDamp;
            p.vAirRotZ *= airRotDamp;
            if (Math.abs(p.airRotX) < 0.001) {
              p.airRotX = 0;
              p.vAirRotX = 0;
            }
            if (Math.abs(p.airRotZ) < 0.001) {
              p.airRotZ = 0;
              p.vAirRotZ = 0;
            }
          }

          // A. Spoon bowl wake push + outward radial parting
          if (spoonInFood) {
            const dx = p.x - st.sx;
            const dz = p.z - st.sz;
            const dist = Math.hypot(dx, dz);
            if (dist < WAKE_RADIUS) {
              const falloff = 1 - dist / WAKE_RADIUS;
              const nx =
                dist > 0.0001 ? dx / dist : Math.cos(p.seed * Math.PI * 2);
              const nz =
                dist > 0.0001 ? dz / dist : Math.sin(p.seed * Math.PI * 2);

              const wakeWeight = wakeCouplingBase * falloff * 0.72;
              p.vx += (st.svx * 0.65 - p.vx) * wakeWeight;
              p.vz += (st.svz * 0.65 - p.vz) * wakeWeight;

              // Radial outward parting impulse so pieces cleanly part around the bowl
              const corePush = dist < 0.065 ? (0.065 - dist) * 14.5 : 0;
              const partAccel =
                (0.36 + Math.min(spoonSpeed, 1.5) * 0.48 + corePush) *
                falloff *
                invMass;
              p.vx += nx * partAccel * dt * 8.2;
              p.vz += nz * partAccel * dt * 8.2;

              // Tumble spin torque around vertical axis
              const torque =
                (st.svx * nz - st.svz * nx) * falloff * 5.2 * invMass;
              p.vRotY += torque * dt * 6.0;
            }
          }

          // B. Global viscous circular swirl from spoon angular momentum
          if (Math.abs(st.swirlAngularVel) > 0.01) {
            const r = Math.hypot(p.x, p.z);
            if (r > 0.012) {
              const tx = -p.z / r;
              const tz = p.x / r;
              const targetSwirlSpeed =
                st.swirlAngularVel * Math.min(r, 0.22) * swirlFactor;
              p.vx += (tx * targetSwirlSpeed - p.vx * 0.12) * swirlCoupling;
              p.vz += (tz * targetSwirlSpeed - p.vz * 0.12) * swirlCoupling;
              p.vRotY += st.swirlAngularVel * 0.18 * dt;
            }
          }

          // C. Viscous damping & speed safety clamp
          p.vx *= linearDamp;
          p.vz *= linearDamp;
          p.vRotY *= rotDamp;

          const speed = Math.hypot(p.vx, p.vz);
          if (speed > 1.15) {
            const cap = 1.15 / speed;
            p.vx *= cap;
            p.vz *= cap;
          }
          if (
            speed < 0.0005 &&
            !spoonInFood &&
            Math.abs(st.swirlAngularVel) < 0.01
          ) {
            p.vx = 0;
            p.vz = 0;
          }
          if (Math.abs(p.vRotY) < 0.002 && !spoonInFood) {
            p.vRotY = 0;
          }

          // D. Integrate XZ position & yaw
          p.x += p.vx * dt;
          p.z += p.vz * dt;
          p.rotY += p.vRotY * dt;

          // E. Soft circular rim containment
          const rNext = Math.hypot(p.x, p.z);
          const softMargin = meta.maxR - 0.022;
          if (rNext > softMargin && rNext > 0.0001) {
            const nx = p.x / rNext;
            const nz = p.z / rNext;
            const pen = rNext - softMargin;
            p.vx -= nx * pen * 16 * dt;
            p.vz -= nz * pen * 16 * dt;
            if (rNext > meta.maxR) {
              p.x = nx * meta.maxR;
              p.z = nz * meta.maxR;
              const outVel = p.vx * nx + p.vz * nz;
              if (outVel > 0) {
                p.vx -= 1.25 * outVel * nx;
                p.vz -= 1.25 * outVel * nz;
              }
            }
          }

          // F. Dynamic tumble tilt while moving, relaxing smoothly at rest
          const tgtTiltX = THREE.MathUtils.clamp(p.vz * 0.85, -0.35, 0.35);
          const tgtTiltZ = THREE.MathUtils.clamp(-p.vx * 0.85, -0.35, 0.35);
          p.tiltX = THREE.MathUtils.damp(p.tiltX, tgtTiltX, 11, dt);
          p.tiltZ = THREE.MathUtils.damp(p.tiltZ, tgtTiltZ, 11, dt);
          if (Math.abs(p.tiltX) < 0.0008 && speed === 0) p.tiltX = 0;
          if (Math.abs(p.tiltZ) < 0.0008 && speed === 0) p.tiltZ = 0;

          const pieceMotion = Math.max(
            speed,
            Math.abs(p.vy),
            p.liftY,
            Math.abs(p.vRotY) * 0.04,
            Math.abs(p.tiltX) * 0.1,
            Math.abs(p.tiltZ) * 0.1,
            Math.abs(p.airRotX) * 0.1,
            Math.abs(p.airRotZ) * 0.1
          );
          if (pieceMotion > maxMotion) maxMotion = pieceMotion;
        }
      }

      if (maxMotion > 0.001) {
        dirtyMatrixRef.current.add(meta.item.id);
        anyItemMoving = true;
      }
    }

    // 3b. Cross-item & same-item solid separation in settled 2D solver (zero allocations)
    if (!rapierDrivingSolids && !isPausedSim && metas.length > 0) {
      const minOverlap = anyItemMoving || spoonInFood ? 0.001 : 0.003;
      const pushGain = anyItemMoving || spoonInFood ? 0.25 : 0.2;
      for (let iter = 0; iter < 2; iter++) {
        for (let mA = 0; mA < metas.length; mA++) {
          const metaA = metas[mA];
          if (metaA.isSeasoning) continue;
          const piecesA = physicsMapRef.current.get(metaA.item.id);
          if (!piecesA || piecesA.length === 0) continue;
          const radA = getPieceSeparationRadius(metaA, liveTempC);
          if (radA <= 0) continue;
          const invMassA = 1 / metaA.mass;

          for (let mB = mA; mB < metas.length; mB++) {
            const metaB = metas[mB];
            if (metaB.isSeasoning) continue;
            const piecesB = physicsMapRef.current.get(metaB.item.id);
            if (!piecesB || piecesB.length === 0) continue;
            const radB = getPieceSeparationRadius(metaB, liveTempC);
            if (radB <= 0) continue;

            const minSep = radA + radB;
            const minSepSq = minSep * minSep;
            const invMassB = 1 / metaB.mass;
            const invMassSum = invMassA + invMassB;
            const wA = invMassA / invMassSum;
            const wB = invMassB / invMassSum;
            const sameItem = mA === mB;

            for (let i = 0; i < piecesA.length; i++) {
              const a = piecesA[i];
              const jStart = sameItem ? i + 1 : 0;
              for (let j = jStart; j < piecesB.length; j++) {
                const b = piecesB[j];
                const dx = b.x - a.x;
                const dz = b.z - a.z;
                const dSq = dx * dx + dz * dz;
                if (dSq < minSepSq) {
                  let d = Math.sqrt(dSq);
                  let nx: number;
                  let nz: number;
                  if (d > 0.0001) {
                    nx = dx / d;
                    nz = dz / d;
                  } else {
                    const ang =
                      (a.seed + b.seed) * Math.PI * 2 + i * 1.1 + j * 0.7;
                    nx = Math.cos(ang);
                    nz = Math.sin(ang);
                    d = 0;
                  }
                  const overlap = minSep - d;
                  if (overlap > minOverlap) {
                    const prevAx = a.x;
                    const prevAz = a.z;
                    const prevBx = b.x;
                    const prevBz = b.z;

                    const push = Math.min(overlap * pushGain, 0.014);
                    a.x -= nx * push * wA;
                    a.z -= nz * push * wA;
                    b.x += nx * push * wB;
                    b.z += nz * push * wB;

                    clampPieceInsideRadius(a, metaA.maxR);
                    clampPieceInsideRadius(b, metaB.maxR);

                    if (
                      Math.hypot(a.x - prevAx, a.z - prevAz) > 0.0004
                    ) {
                      dirtyMatrixRef.current.add(metaA.item.id);
                    }
                    if (
                      Math.hypot(b.x - prevBx, b.z - prevBz) > 0.0004
                    ) {
                      dirtyMatrixRef.current.add(metaB.item.id);
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    // 4. Upload matrices ONLY when dirty flag is set (or moving)
    for (let m = 0; m < metas.length; m++) {
      const meta = metas[m];
      if (rapierDrivingSolids && !meta.isSeasoning) continue;

      const isDirty = dirtyMatrixRef.current.has(meta.item.id);
      if (meta.mode === 'whole' && meta.item.defId === 'butter') {
        const grp = wholeRefs.current.get(meta.item.id);
        if (grp) {
          const targetScale = computeButterMeltScale(liveTempC);
          if (Math.abs(grp.scale.x - targetScale) > 0.0005) {
            grp.scale.setScalar(targetScale);
          }
        }
      }

      if (!isDirty) continue;

      const pieces = physicsMapRef.current.get(meta.item.id);
      if (!pieces || pieces.length === 0) continue;

      if (meta.mode === 'instanced') {
        const batch = instancedRefs.current.get(meta.item.id);
        if (batch) {
          uploadInstancedMatrices(meta, batch, pieces);
          dirtyMatrixRef.current.delete(meta.item.id);
        }
      } else {
        const grp = wholeRefs.current.get(meta.item.id);
        if (grp) {
          const p = pieces[0];
          const bowlLift = computeWholeBowlLift(meta.item.defId, p.x, p.z);
          grp.position.set(p.x, p.baseY + Math.max(bowlLift, p.liftY), p.z);
          grp.rotation.order = 'YXZ';
          grp.rotation.set(
            p.tiltX + p.airRotX,
            p.rotY,
            p.tiltZ + p.airRotZ
          );
          if (meta.item.defId === 'butter') {
            grp.scale.setScalar(computeButterMeltScale(liveTempC));
          }
          dirtyMatrixRef.current.delete(meta.item.id);
        }
      }
    }
  });

  return (
    <group ref={rootGroupRef}>
      {/* Lightweight Rapier 3D Drop & Sauté Toss World (paused when disabled, timeScale === 0, or settled) */}
      <Suspense fallback={null}>
        <Physics
          gravity={[0, -9.81, 0]}
          paused={!enabled || timeScale === 0 || !rapierActive}
          timeStep={1 / 60}
          numSolverIterations={4}
          maxCcdSubsteps={2}
          colliders={false}
        >
          <SkilletBowlCollider />
          {proxySpecs.map((spec) => (
            <SkilletProxyBody
              key={spec.key}
              spec={spec}
              registerBody={registerProxyBody}
              physicsMapRef={physicsMapRef}
            />
          ))}
          <SkilletRapierController
            enabled={enabled}
            rapierActive={rapierActive}
            timeScale={timeScale}
            proxySpecs={proxySpecs}
            proxyBodyMapRef={proxyBodyMapRef}
            pendingDropIdsRef={pendingDropIdsRef}
            pendingTossRef={pendingTossRef}
            needsBodySyncRef={needsBodySyncRef}
            rapierReadyRef={rapierReadyRef}
            rootGroupRef={rootGroupRef}
            physicsMapRef={physicsMapRef}
            instancedRefs={instancedRefs}
            wholeRefs={wholeRefs}
            dirtyMatrixRef={dirtyMatrixRef}
            spoonStateRef={spoonStateRef}
            latestRef={latestRef}
            uploadInstancedMatrices={uploadInstancedMatrices}
            scratch={scratch}
            onSettled={handleRapierSettled}
          />
        </Physics>
      </Suspense>

      {/* Unified Evolving Pan Sauce / Emulsion Surface (scales & spins flat in XZ) */}
      <group ref={sauceGroupRef} position={[0, SAUCE_Y, 0]} visible={false}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <circleGeometry args={[1, 36]} />
          <meshPhysicalMaterial
            ref={sauceMatRef}
            color={emulsion.sauceColor}
            map={swirlTexture}
            roughness={0.14}
            metalness={0}
            clearcoat={emulsion.sauceGloss}
            clearcoatRoughness={0.12}
            transparent
            opacity={0}
            depthWrite={false}
          />
        </mesh>
      </group>

      {/* Live Physics Food Items inside Skillet */}
      {renderMetas.map((meta) =>
        meta.mode === 'instanced' ? (
          <InstancedSkilletItem
            key={meta.item.id}
            meta={meta}
            emulsion={emulsion}
            registerMesh={registerMesh}
            initColors={initColors}
          />
        ) : (
          <WholeSkilletItem
            key={meta.item.id}
            meta={meta}
            emulsion={emulsion}
            registerGroup={registerGroup}
          />
        )
      )}

      {/* Fixed Right-Side-Up Floating Wooden Spoon (NO BALL HAND!) */}
      <group ref={spoonPivotRef} visible={false}>
        <group ref={spoonYawRef}>
          {/*
            wooden_spoon.gltf bounds: min Z = -0.194 (thin handle), max Z = +0.084 (cupped bowl).
            Rotating +PI/2 around X puts the cupped bowl DOWN (-Y) and handle UP (+Y).
            Shifting +0.21 along Y places the bowl tip right at pivot y = 0.
          */}
          <RealisticModel
            model="wooden_spoon"
            fitBox={[0.095, 0.032, 0.42]}
            position={[0, 0.21, -0.016]}
            rotation={[+Math.PI / 2, 0, 0]}
            fallback={<ProceduralWoodenSpoon />}
          />
        </group>
      </group>

      {/* Invisible Interactive Circular Drag & Toss Plane over Skillet */}
      {enabled && vessel.items.length > 0 && (
        <mesh
          position={[0, INTERACT_PLANE_Y, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          onPointerOver={handlePlanePointerOver}
          onPointerOut={handlePlanePointerOut}
          onPointerDown={handlePlanePointerDown}
          onPointerMove={handlePlanePointerMove}
          onPointerUp={handlePlanePointerUp}
          onPointerCancel={handlePlanePointerCancel}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={handlePlaneDoubleClick}
        >
          <circleGeometry args={[INTERACT_RADIUS, 32]} />
          <meshBasicMaterial
            transparent
            opacity={0}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
    </group>
  );
};
