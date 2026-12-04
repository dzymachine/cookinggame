import React, { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { getItemVisualColor } from '../sim/engine';
import { KitchenItem } from '../sim/types';
import { RealisticModel } from './RealisticModels';

const OMELETTE_RX = 0.155;
const OMELETTE_RZ = 0.145;
const OMELETTE_Z_OFFSET = -OMELETTE_RZ * 0.44;

let cachedYolkSwirlMain: THREE.TubeGeometry | null = null;
let cachedYolkSwirlSide: THREE.TubeGeometry | null = null;
let cachedOmeletteBody: THREE.BufferGeometry | null = null;
let cachedOmeletteSeam: THREE.TubeGeometry | null = null;

function getYolkSwirlGeometries(): {
  main: THREE.TubeGeometry;
  side: THREE.TubeGeometry;
} {
  if (!cachedYolkSwirlMain) {
    const mainCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.016, 0, -0.008),
      new THREE.Vector3(-0.028, 0, 0.032),
      new THREE.Vector3(-0.088, 0, 0.026),
      new THREE.Vector3(-0.116, 0, -0.032),
      new THREE.Vector3(-0.082, 0, -0.092),
    ]);
    cachedYolkSwirlMain = new THREE.TubeGeometry(mainCurve, 22, 0.013, 6, false);
  }
  if (!cachedYolkSwirlSide) {
    const sideCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.038, 0, 0.01),
      new THREE.Vector3(0.084, 0, 0.048),
      new THREE.Vector3(0.118, 0, 0.016),
      new THREE.Vector3(0.102, 0, -0.042),
    ]);
    cachedYolkSwirlSide = new THREE.TubeGeometry(sideCurve, 16, 0.01, 6, false);
  }
  return { main: cachedYolkSwirlMain, side: cachedYolkSwirlSide };
}

function getOmeletteGeometries(): {
  body: THREE.BufferGeometry;
  seam: THREE.TubeGeometry;
} {
  if (!cachedOmeletteBody) {
    const uSteps = 32;
    const vSteps = 28;
    const stride = vSteps + 1;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let iu = 0; iu <= uSteps; iu++) {
      const uFrac = iu / uSteps;
      const alpha = THREE.MathUtils.lerp(0.06, Math.PI - 0.06, uFrac);
      const sinA = Math.sin(alpha);
      const x = -OMELETTE_RX * Math.cos(alpha);
      const zSpine = -0.012 * sinA;
      const zLip = OMELETTE_RZ * sinA;
      const halfH = 0.025 * Math.pow(Math.max(0, sinA), 0.72);
      const yMid = 0.004 + halfH * 0.68;

      for (let iv = 0; iv <= vSteps; iv++) {
        const vFrac = iv / vSteps;
        const phi = vFrac * Math.PI * 2;
        const s = Math.sin(phi);
        const c = Math.cos(phi);

        const yLocal = s >= 0 ? s * halfH * 1.25 : s * halfH * 0.68;
        const zNorm = 0.5 * (1 + c);
        const pinch = Math.pow(Math.max(0, c), 16) * 0.09;
        const zNormEff = Math.max(0, zNorm - pinch);
        const z = OMELETTE_Z_OFFSET + zSpine + (zLip - zSpine) * zNormEff;

        positions.push(x, yMid + yLocal, z);
        uvs.push(uFrac, vFrac);
      }
    }

    for (let iu = 0; iu < uSteps; iu++) {
      for (let iv = 0; iv < vSteps; iv++) {
        const v00 = iu * stride + iv;
        const v10 = (iu + 1) * stride + iv;
        const v11 = (iu + 1) * stride + (iv + 1);
        const v01 = iu * stride + (iv + 1);
        indices.push(v00, v10, v11, v00, v11, v01);
      }
    }

    // Close left and right rounded crescent tips cleanly with outward-facing triangles
    const tipSin = Math.sin(0.06);
    const tipHalfH = 0.025 * Math.pow(tipSin, 0.72);
    const tipY = 0.004 + tipHalfH * 0.68;
    const tipZ = OMELETTE_Z_OFFSET + (-0.012 * tipSin + OMELETTE_RZ * tipSin) * 0.5;

    const leftCenterIdx = positions.length / 3;
    positions.push(-OMELETTE_RX, tipY, tipZ);
    uvs.push(0, 0.5);
    for (let iv = 0; iv < vSteps; iv++) {
      indices.push(leftCenterIdx, iv, iv + 1);
    }

    const rightCenterIdx = positions.length / 3;
    positions.push(OMELETTE_RX, tipY, tipZ);
    uvs.push(1, 0.5);
    const lastRingOffset = uSteps * stride;
    for (let iv = 0; iv < vSteps; iv++) {
      indices.push(rightCenterIdx, lastRingOffset + iv + 1, lastRingOffset + iv);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    cachedOmeletteBody = geo;
  }

  if (!cachedOmeletteSeam) {
    const seamPoints: THREE.Vector3[] = [];
    const pts = 12;
    for (let i = 0; i <= pts; i++) {
      const alpha = THREE.MathUtils.lerp(0.13 * Math.PI, 0.87 * Math.PI, i / pts);
      const sinA = Math.sin(alpha);
      const x = -OMELETTE_RX * Math.cos(alpha);
      const halfH = 0.025 * Math.pow(Math.max(0, sinA), 0.72);
      const yMid = 0.004 + halfH * 0.68;
      const zSpine = -0.012 * sinA;
      const zLip = OMELETTE_RZ * sinA;
      const z = OMELETTE_Z_OFFSET + zSpine + (zLip - zSpine) * 0.912;
      seamPoints.push(new THREE.Vector3(x, yMid, z));
    }
    const seamCurve = new THREE.CatmullRomCurve3(seamPoints);
    cachedOmeletteSeam = new THREE.TubeGeometry(seamCurve, 24, 0.0042, 6, false);
  }

  return { body: cachedOmeletteBody, seam: cachedOmeletteSeam };
}

interface ScrambledCurdSpec {
  pos: [number, number, number];
  rot: [number, number, number];
  scale: [number, number, number];
  r: number;
  tintShift: number;
}

const SCRAMBLED_CURDS: ScrambledCurdSpec[] = [
  { pos: [-0.048, 0.031, 0.025], rot: [0.18, 0.4, -0.12], scale: [1.35, 0.68, 0.98], r: 0.044, tintShift: 0.0 },
  { pos: [0.042, 0.027, 0.034], rot: [-0.14, 1.1, 0.18], scale: [1.28, 0.62, 1.05], r: 0.042, tintShift: 0.06 },
  { pos: [0.005, 0.033, -0.028], rot: [0.22, 2.0, 0.08], scale: [1.4, 0.7, 0.92], r: 0.045, tintShift: -0.05 },
  { pos: [-0.086, 0.021, -0.024], rot: [-0.1, 0.9, -0.2], scale: [1.18, 0.56, 0.92], r: 0.036, tintShift: 0.08 },
  { pos: [0.088, 0.022, -0.018], rot: [0.12, 2.5, 0.15], scale: [1.22, 0.58, 0.88], r: 0.037, tintShift: -0.04 },
  { pos: [-0.012, 0.021, 0.082], rot: [0.08, 1.5, -0.1], scale: [1.25, 0.56, 0.95], r: 0.036, tintShift: 0.05 },
  { pos: [-0.055, 0.02, -0.078], rot: [-0.16, 0.2, 0.12], scale: [1.15, 0.54, 0.98], r: 0.035, tintShift: -0.06 },
  { pos: [0.064, 0.021, -0.068], rot: [0.14, 2.9, -0.14], scale: [1.12, 0.6, 0.9], r: 0.034, tintShift: 0.04 },
];

const OMELETTE_FLECK_COLORS: Record<string, (stage: KitchenItem['stage']) => string> = {
  yellow_onion: (s) =>
    s === 'burnt'
      ? '#332419'
      : s === 'caramelized'
        ? '#9c5624'
        : s === 'golden' || s === 'seared'
          ? '#e8bd58'
          : '#f4ebc4',
  tomato: (s) => (s === 'burnt' ? '#3a1b14' : s === 'caramelized' ? '#a62a1d' : '#df3b2a'),
  garlic: (s) => (s === 'burnt' ? '#2f2116' : s === 'golden' ? '#d49a3a' : '#f3ebd0'),
  chicken_breast: (s) =>
    s === 'burnt'
      ? '#362417'
      : s === 'seared' || s === 'cooked_through'
        ? '#d4934d'
        : '#f2d8c8',
  black_pepper: () => '#24201e',
};

interface OmeletteFleck {
  key: string;
  defId: string;
  pos: [number, number, number];
  rot: [number, number, number];
  scale: [number, number, number];
  radius: number;
  color: string;
}

function buildOmeletteFlecks(
  constituents: KitchenItem[] | undefined,
  isBurnt: boolean
): OmeletteFleck[] {
  if (!constituents || constituents.length === 0) return [];
  const seen = new Map<string, KitchenItem['stage']>();
  for (const c of constituents) {
    if (c.defId in OMELETTE_FLECK_COLORS && !seen.has(c.defId)) {
      seen.set(c.defId, c.stage);
    }
  }
  if (seen.size === 0) return [];

  const entries = Array.from(seen.entries());
  const flecks: OmeletteFleck[] = [];
  const perType = entries.length >= 4 ? 3 : 4;
  const totalSlots = entries.length * perType;

  let slot = 0;
  entries.forEach(([defId, stage], typeIdx) => {
    const rawColor = OMELETTE_FLECK_COLORS[defId](stage);
    const fleckColor =
      isBurnt && defId !== 'black_pepper'
        ? `#${new THREE.Color(rawColor).lerp(new THREE.Color('#2d2015'), 0.65).getHexString()}`
        : rawColor;

    for (let k = 0; k < perType; k++) {
      // Interleave constituent types evenly along the curved front crease seam
      const orderIdx = (k * entries.length + typeIdx) / Math.max(1, totalSlots - 1);
      const alpha = THREE.MathUtils.lerp(0.18 * Math.PI, 0.82 * Math.PI, orderIdx);
      const sinA = Math.sin(alpha);
      const x = -OMELETTE_RX * Math.cos(alpha);
      const halfH = 0.025 * Math.pow(Math.max(0, sinA), 0.72);
      const yMid = 0.004 + halfH * 0.68;
      const yJitter = ((slot % 3) - 1) * 0.0018;
      const zSpine = -0.012 * sinA;
      const zLip = OMELETTE_RZ * sinA;
      const zNorm = defId === 'black_pepper' ? 0.942 : 0.936;
      const z = OMELETTE_Z_OFFSET + zSpine + (zLip - zSpine) * zNorm;

      const radius =
        defId === 'black_pepper'
          ? 0.0055
          : defId === 'garlic'
            ? 0.0075
            : defId === 'chicken_breast'
              ? 0.0125
              : 0.01;
      const scale: [number, number, number] =
        defId === 'black_pepper'
          ? [1, 1, 1]
          : defId === 'chicken_breast'
            ? [1.22, 0.78, 0.95]
            : [1.12, 0.76, 0.92];

      flecks.push({
        key: `${defId}_${k}`,
        defId,
        pos: [x, yMid + yJitter, z],
        rot: [slot * 0.7, alpha, slot * 0.5],
        scale,
        radius,
        color: fleckColor,
      });
      slot += 1;
    }
  });

  return flecks;
}

function blendEggColor(
  hexA: string,
  hexB: string,
  t: number,
  glazeColor?: string,
  glazeStrength = 0
): string {
  const c = new THREE.Color(hexA).lerp(
    new THREE.Color(hexB),
    THREE.MathUtils.clamp(t, 0, 1)
  );
  if (glazeColor && glazeStrength > 0.001) {
    c.lerp(new THREE.Color(glazeColor), THREE.MathUtils.clamp(glazeStrength, 0, 1));
  }
  return `#${c.getHexString()}`;
}

export interface FoodMesh3DProps {
  item: KitchenItem;
  position?: [number, number, number];
  scale?: number;
  inVessel?: boolean;
  cutContactTime?: number;
  glazeColor?: string;
  glazeStrength?: number;
  slump?: number;
  liquidIndex?: number;
  maxLiquidRadius?: number;
}

export function seededOffset(seed: string, idx: number, spread: number): [number, number, number] {
  let h = 2166136261;
  const str = `${seed}_${idx}`;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const r1 = ((h >>> 0) % 1000) / 1000;
  const r2 = (((h >>> 8) ^ idx * 31) % 1000) / 1000;
  const angle = r1 * Math.PI * 2;
  const dist = Math.sqrt(Math.abs(r2)) * spread;
  return [Math.cos(angle) * dist, 0, Math.sin(angle) * dist];
}

export const PIECE_COUNTS = { whole: 1, minced: 18, diced: 12, julienned: 10, sliced: 6, chunky: 6 } as const;

export function PieceGeometry({ defId, cutStyle }: Pick<KitchenItem, 'defId' | 'cutStyle'>) {
  if (defId === 'pasta') return <cylinderGeometry args={[0.022, 0.022, 0.11, 10, 1, true]} />;
  if (defId === 'kosher_salt' || defId === 'black_pepper') return <octahedronGeometry args={[0.011]} />;
  if (defId === 'chicken_breast') {
    if (cutStyle === 'sliced') return <boxGeometry args={[0.14, 0.032, 0.045]} />;
    if (cutStyle === 'chunky') return <boxGeometry args={[0.085, 0.065, 0.08]} />;
    return <boxGeometry args={[0.055, 0.048, 0.055]} />;
  }
  if (defId === 'yellow_onion') {
    if (cutStyle === 'sliced') return <torusGeometry args={[0.065, 0.012, 6, 18, Math.PI * 1.4]} />;
    if (cutStyle === 'julienned') return <boxGeometry args={[0.14, 0.016, 0.022]} />;
    if (cutStyle === 'minced') return <boxGeometry args={[0.028, 0.018, 0.028]} />;
    if (cutStyle === 'chunky') return <dodecahedronGeometry args={[0.056, 0]} />;
    return <boxGeometry args={[0.048, 0.028, 0.048]} />;
  }
  if (defId === 'tomato') {
    if (cutStyle === 'sliced') return <cylinderGeometry args={[0.068, 0.068, 0.02, 16]} />;
    if (cutStyle === 'chunky') return <dodecahedronGeometry args={[0.052, 0]} />;
    return <boxGeometry args={[0.046, 0.03, 0.046]} />;
  }
  if (cutStyle === 'sliced') return <cylinderGeometry args={[0.028, 0.028, 0.008, 10]} />;
  return <boxGeometry args={[0.02, 0.015, 0.02]} />;
}

function FoodPieces({
  item,
  inVessel,
  seasoning,
  cutContactTime,
  slumpY,
  slumpXZ,
  children,
}: {
  item: KitchenItem;
  inVessel: boolean;
  seasoning: boolean;
  cutContactTime: number;
  slumpY: number;
  slumpXZ: number;
  children: React.ReactNode;
}) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const { id, defId, cutStyle } = item;
  const count = seasoning ? 16 : defId === 'pasta' ? 8 : PIECE_COUNTS[cutStyle];
  const layout = useRef<Float32Array>(new Float32Array(0));
  const stamp = useRef(-Infinity);
  const animating = useRef(false);
  // Move the centres of the pieces apart on impact, keeping their actual sizes.
  const spreadAtContact = (t: number) => {
    const batch = mesh.current;
    if (!batch) return;
    const progress = 1 - (1 - t) ** 3;
    const matrices = batch.instanceMatrix.array;
    for (let i = 0; i < count; i++) {
      const base = i * 16 + 12;
      const pos = i * 3;
      matrices[base] = layout.current[pos] * (0.46 + progress * 0.54);
      matrices[base + 1] = layout.current[pos + 1] + 4 * t * (1 - t) * (0.012 + i % 3 * 0.005);
      matrices[base + 2] = layout.current[pos + 2] * (0.46 + progress * 0.54);
    }
    batch.instanceMatrix.needsUpdate = true;
  };
  useFrame(() => {
    if (!animating.current) return;
    const t = Math.min(1, (performance.now() - stamp.current) / 260);
    spreadAtContact(t);
    animating.current = t < 1;
  });
  useLayoutEffect(() => {
    const batch = mesh.current;
    if (!batch) return;
    // Upload transforms once per arrangement. Changes in doneness update only the material.
    layout.current = new Float32Array(count * 3);
    const transform = new THREE.Object3D();
    const tint = new THREE.Color();
    const pasta = defId === 'pasta';
    const onionSlice = defId === 'yellow_onion' && cutStyle === 'sliced';
    const spread = seasoning ? (inVessel ? 0.26 : 0.16) : (inVessel ? 0.24 : 0.18);
    for (let i = 0; i < count; i++) {
      const [x, , z] = seededOffset(id, i, spread);
      const baseHeight = seasoning ? 0.048 : pasta ? 0.027 : cutStyle === 'minced' ? 0.013 : 0.026;
      const height = seasoning ? baseHeight : baseHeight * (0.65 + 0.35 * slumpY);
      transform.position.set(x, height + (i % 3) * 0.004 * slumpY, z);
      transform.position.toArray(layout.current, i * 3);
      transform.rotation.order = 'YXZ';
      transform.rotation.set(pasta || onionSlice ? Math.PI * 0.49 : 0, i * 1.37, (i % 3 - 1) * 0.07);
      const sy = seasoning ? 1 : slumpY;
      const sxz = seasoning ? 1 : slumpXZ;
      transform.scale.set((0.86 + (i % 5) * 0.06) * sxz, sy, (0.92 + (i % 4) * 0.06) * sxz);
      transform.updateMatrix();
      batch.setMatrixAt(i, transform.matrix);
      batch.setColorAt(i, tint.setScalar(0.83 + (i % 6) * 0.034));
    }
    batch.instanceMatrix.needsUpdate = true;
    if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    batch.computeBoundingSphere();
  }, [id, defId, cutStyle, inVessel, seasoning, count, slumpY, slumpXZ]);

  useLayoutEffect(() => {
    stamp.current = cutContactTime;
    const t = Math.min(1, (performance.now() - cutContactTime) / 260);
    animating.current = t < 1;
    spreadAtContact(t);
  }, [cutContactTime, count, cutStyle]);

  return <instancedMesh ref={mesh} args={[undefined, undefined, count]} castShadow={!seasoning} receiveShadow>
    <PieceGeometry defId={defId} cutStyle={cutStyle} />
    {children}
  </instancedMesh>;
}

export const FoodMesh3D: React.FC<FoodMesh3DProps> = ({
  item,
  position = [0, 0, 0],
  scale = 1,
  inVessel = false,
  cutContactTime = -Infinity,
  glazeColor,
  glazeStrength = 0,
  slump = 0,
  liquidIndex = 0,
  maxLiquidRadius,
}) => {
  const baseColor = getItemVisualColor(item);
  const isTranslucent = item.stage === 'translucent';
  const isCaramel = item.stage === 'caramelized';
  const isBurnt = item.stage === 'burnt';
  const isMelted = item.stage === 'melted' || item.stage === 'golden';
  const isSoftAromatic =
    item.defId === 'yellow_onion' ||
    item.defId === 'tomato' ||
    item.defId === 'garlic';

  const safeGlaze =
    glazeColor && !isBurnt ? Math.max(0, Math.min(1, glazeStrength)) : 0;
  const safeSlump = isSoftAromatic ? Math.max(0, Math.min(1, slump)) : 0;
  const slumpY = 1 - safeSlump * 0.32;
  const slumpXZ = 1 + safeSlump * 0.08;
  const wholeScale: [number, number, number] = [
    scale * slumpXZ,
    scale * slumpY,
    scale * slumpXZ,
  ];

  const color = useMemo(() => {
    if (!glazeColor || safeGlaze <= 0.001) return baseColor;
    const mixed = new THREE.Color(baseColor).lerp(
      new THREE.Color(glazeColor),
      safeGlaze
    );
    return `#${mixed.getHexString()}`;
  }, [baseColor, glazeColor, safeGlaze]);

  const liquidColor = useMemo(() => {
    if (!glazeColor || safeGlaze <= 0.001) return baseColor;
    const mixed = new THREE.Color(baseColor).lerp(
      new THREE.Color(glazeColor),
      Math.min(1, safeGlaze * 1.8)
    );
    return `#${mixed.getHexString()}`;
  }, [baseColor, glazeColor, safeGlaze]);

  const baseRoughness = isBurnt
    ? 0.96
    : isCaramel
      ? 0.2
      : isTranslucent
        ? 0.28
        : 0.55;
  const roughness =
    safeGlaze > 0.001 && !isBurnt
      ? Math.max(0.16, baseRoughness - safeGlaze * 0.62)
      : baseRoughness;

  const baseClearcoat = isCaramel ? 0.85 : isTranslucent ? 0.5 : 0.15;
  const clearcoat =
    safeGlaze > 0.001 && !isBurnt
      ? Math.min(0.85, Math.max(baseClearcoat, baseClearcoat + safeGlaze * 1.65))
      : baseClearcoat;

  // 1. LIQUIDS (Olive oil, chicken stock, lemon juice)
  if (item.defId === 'olive_oil' || item.defId === 'chicken_stock' || item.defId === 'lemon') {
    const baseRadius = inVessel ? 0.22 : 0.14;
    const clampedRadius =
      maxLiquidRadius !== undefined ? Math.min(baseRadius, maxLiquidRadius) : baseRadius;
    const radius = Math.max(0.05, clampedRadius - liquidIndex * 0.008);
    const yPos = 0.006 + liquidIndex * 0.003;
    const opacity = item.defId === 'olive_oil' ? 0.55 : item.defId === 'lemon' ? 0.48 : 0.72;
    return (
      <group position={position} scale={scale}>
        <mesh position={[0, yPos, 0]} receiveShadow>
          <cylinderGeometry args={[radius, radius * 0.96, 0.008, 20]} />
          <meshPhysicalMaterial
            color={liquidColor}
            roughness={0.1}
            metalness={0}
            clearcoat={0.95}
            transparent
            opacity={Math.min(0.9, opacity + safeGlaze * 0.25)}
            depthWrite={false}
          />
        </mesh>
      </group>
    );
  }

  const isSeasoning = item.defId === 'kosher_salt' || item.defId === 'black_pepper';
  if (isSeasoning || item.defId === 'pasta' || item.cutStyle !== 'whole') {
    return (
      <group position={position} scale={scale}>
        <FoodPieces
          item={item}
          inVessel={inVessel}
          seasoning={isSeasoning}
          cutContactTime={cutContactTime}
          slumpY={slumpY}
          slumpXZ={slumpXZ}
        >
          <meshPhysicalMaterial
            color={isSeasoning ? baseColor : color}
            roughness={isSeasoning ? 0.6 : roughness}
            clearcoat={isSeasoning ? 0 : clearcoat}
            transparent={isTranslucent}
            opacity={isTranslucent ? 0.78 : 1}
          />
        </FoodPieces>
      </group>
    );
  }

  // 3. BUTTER (Square pat -> gleaming melted butter glaze underneath solids)
  if (item.defId === 'butter') {
    if (inVessel && (isMelted || isBurnt)) {
      const clampedRadius =
        maxLiquidRadius !== undefined ? Math.min(0.22, maxLiquidRadius) : 0.22;
      const radius = Math.max(0.05, clampedRadius - liquidIndex * 0.008);
      const yPos = 0.005 + liquidIndex * 0.003;
      return (
        <group position={position} scale={scale}>
          <mesh position={[0, yPos, 0]} receiveShadow>
            <cylinderGeometry args={[radius, Math.min(0.23, radius + 0.008), 0.007, 20]} />
            <meshPhysicalMaterial
              color={liquidColor}
              roughness={isBurnt ? 0.85 : 0.12}
              clearcoat={isBurnt ? 0.1 : 0.95}
              transparent
              opacity={Math.min(0.9, 0.68 + safeGlaze * 0.25)}
              depthWrite={false}
            />
          </mesh>
        </group>
      );
    }
    return (
      <group position={position} scale={scale}>
        <mesh position={[0, 0.055, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.16, 0.1, 0.12]} />
          <meshPhysicalMaterial color={color} roughness={0.35} clearcoat={0.35} />
        </mesh>
      </group>
    );
  }

  // 4. EGG (DAG forms: intact -> yolk_broken -> whisked -> scrambled / omelette, or whole shell egg)
  if (item.defId === 'egg') {
    const form = item.form ?? 'intact';
    if (inVessel || form !== 'intact') {
      const isOvercooked = item.stage === 'overcooked';

      if (form === 'yolk_broken') {
        const swirls = getYolkSwirlGeometries();
        const whiteColor = isBurnt
          ? '#2e2217'
          : isOvercooked
            ? '#e8d4a2'
            : '#fffdf5';
        const yolkColor = blendEggColor(
          isBurnt ? '#3d2a14' : isOvercooked ? '#d4861e' : '#ffb923',
          '#ffca3a',
          0.12,
          glazeColor,
          safeGlaze * 0.25
        );
        return (
          <group position={position} scale={scale}>
            <mesh position={[0, 0.018, 0]} castShadow receiveShadow>
              <cylinderGeometry args={[0.17, 0.19, 0.022, 16]} />
              <meshPhysicalMaterial
                color={whiteColor}
                roughness={Math.min(0.25, roughness)}
                clearcoat={Math.max(0.5, clearcoat)}
              />
            </mesh>
            {/* Flattened and stretched broken yolk */}
            <mesh
              position={[0.015, 0.03, -0.008]}
              rotation={[0, 0.35, 0]}
              scale={[1.55, 0.32, 1.35]}
              castShadow
              receiveShadow
            >
              <sphereGeometry args={[0.068, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.6]} />
              <meshPhysicalMaterial
                color={yolkColor}
                roughness={isBurnt ? 0.9 : 0.16}
                clearcoat={isBurnt ? 0 : 0.9}
              />
            </mesh>
            {/* Organic golden swirl streaks across the egg white */}
            <mesh
              geometry={swirls.main}
              position={[0, 0.0305, 0]}
              scale={[1, 0.22, 1]}
              receiveShadow
            >
              <meshPhysicalMaterial
                color={yolkColor}
                roughness={isBurnt ? 0.9 : 0.16}
                clearcoat={isBurnt ? 0 : 0.88}
              />
            </mesh>
            <mesh
              geometry={swirls.side}
              position={[0, 0.0305, 0]}
              scale={[1, 0.22, 1]}
              receiveShadow
            >
              <meshPhysicalMaterial
                color={yolkColor}
                roughness={isBurnt ? 0.9 : 0.16}
                clearcoat={isBurnt ? 0 : 0.88}
              />
            </mesh>
            <mesh
              position={[-0.062, 0.0305, 0.072]}
              rotation={[0, -0.5, 0]}
              scale={[1.35, 0.2, 0.85]}
            >
              <sphereGeometry args={[0.014, 8, 6]} />
              <meshPhysicalMaterial
                color={yolkColor}
                roughness={isBurnt ? 0.9 : 0.16}
                clearcoat={isBurnt ? 0 : 0.88}
              />
            </mesh>
            <mesh
              position={[0.095, 0.0305, -0.062]}
              rotation={[0, 0.8, 0]}
              scale={[1.2, 0.2, 0.8]}
            >
              <sphereGeometry args={[0.012, 8, 6]} />
              <meshPhysicalMaterial
                color={yolkColor}
                roughness={isBurnt ? 0.9 : 0.16}
                clearcoat={isBurnt ? 0 : 0.88}
              />
            </mesh>
          </group>
        );
      }

      if (form === 'whisked') {
        const poolRadius =
          maxLiquidRadius !== undefined ? Math.min(0.185, maxLiquidRadius) : 0.185;
        const cookTintT = THREE.MathUtils.clamp((item.cookProgress - 0.15) / 0.95, 0, 1);
        const poolColor = isBurnt
          ? '#3a2b18'
          : isOvercooked
            ? blendEggColor('#e2aa30', '#c48324', Math.min(1, item.burnProgress + 0.35), glazeColor, safeGlaze * 0.4)
            : blendEggColor('#f6c744', '#e8b532', cookTintT, glazeColor, safeGlaze * 0.45);
        const meniscusColor = isBurnt
          ? '#2f2214'
          : blendEggColor(poolColor, '#fff0b3', 0.18);

        return (
          <group position={position} scale={scale}>
            <mesh position={[0, 0.012, 0]} receiveShadow>
              <cylinderGeometry args={[poolRadius * 0.97, poolRadius, 0.013, 28]} />
              <meshPhysicalMaterial
                color={poolColor}
                roughness={isBurnt ? 0.9 : 0.13}
                metalness={0}
                clearcoat={isBurnt ? 0.05 : 0.9}
                clearcoatRoughness={0.08}
                transparent
                opacity={isBurnt ? 0.96 : 0.94}
              />
            </mesh>
            {/* Subtle rounded outer meniscus lip */}
            <mesh
              position={[0, 0.0165, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              scale={[1, 1, 0.58]}
              receiveShadow
            >
              <torusGeometry args={[poolRadius - 0.006, 0.0048, 8, 32]} />
              <meshPhysicalMaterial
                color={meniscusColor}
                roughness={isBurnt ? 0.9 : 0.1}
                clearcoat={isBurnt ? 0.05 : 0.9}
                clearcoatRoughness={0.06}
                transparent
                opacity={isBurnt ? 0.85 : 0.72}
                depthWrite={false}
              />
            </mesh>
          </group>
        );
      }

      if (form === 'scrambled') {
        const baseCurdHex = isBurnt
          ? '#3a2b18'
          : isOvercooked
            ? '#c68628'
            : item.stage === 'cooked_through'
              ? '#edb630'
              : item.stage === 'seared'
                ? '#f5ca48'
                : '#fae17a';
        const curdRoughness = isBurnt ? 0.94 : isOvercooked ? 0.62 : 0.34;
        const curdClearcoat = isBurnt ? 0 : isOvercooked ? 0.12 : 0.52;

        return (
          <group position={position} scale={scale}>
            {SCRAMBLED_CURDS.map((curd, idx) => {
              const targetHex = curd.tintShift >= 0 ? '#fff1a8' : '#d69722';
              const curdColor = isBurnt
                ? '#3a2b18'
                : blendEggColor(
                    baseCurdHex,
                    targetHex,
                    Math.abs(curd.tintShift),
                    glazeColor,
                    safeGlaze * 0.35
                  );
              return (
                <mesh
                  key={idx}
                  position={curd.pos}
                  rotation={curd.rot}
                  scale={curd.scale}
                  castShadow
                  receiveShadow
                >
                  <dodecahedronGeometry args={[curd.r, 1]} />
                  <meshPhysicalMaterial
                    color={curdColor}
                    roughness={curdRoughness}
                    clearcoat={curdClearcoat}
                    clearcoatRoughness={0.25}
                  />
                </mesh>
              );
            })}
          </group>
        );
      }

      if (form === 'omelette') {
        const omeletteGeos = getOmeletteGeometries();
        const flecks = buildOmeletteFlecks(item.constituents, isBurnt);

        let omeletteColor: string;
        if (isBurnt) {
          omeletteColor = '#3a2b18';
        } else if (isOvercooked) {
          const brownT = THREE.MathUtils.clamp(
            Math.max((item.cookProgress - 1.35) / 0.6, item.burnProgress),
            0,
            1
          );
          omeletteColor = blendEggColor(
            '#c88428',
            '#8c4b18',
            brownT,
            glazeColor,
            safeGlaze * 0.25
          );
        } else if (item.stage === 'cooked_through') {
          const goldT = THREE.MathUtils.clamp((item.cookProgress - 0.85) / 0.5, 0, 1);
          omeletteColor = blendEggColor(
            '#ecc03c',
            '#d99824',
            goldT,
            glazeColor,
            safeGlaze * 0.3
          );
        } else if (item.stage === 'seared') {
          const searT = THREE.MathUtils.clamp((item.cookProgress - 0.3) / 0.55, 0, 1);
          omeletteColor = blendEggColor(
            '#f7e286',
            '#eec442',
            searT,
            glazeColor,
            safeGlaze * 0.3
          );
        } else {
          omeletteColor = blendEggColor(
            '#f8e696',
            '#f5d86c',
            0.2,
            glazeColor,
            safeGlaze * 0.25
          );
        }

        const seamColor = isBurnt
          ? '#261b10'
          : `#${new THREE.Color(omeletteColor).lerp(new THREE.Color('#7a4814'), 0.28).getHexString()}`;
        const omRoughness = isBurnt ? 0.94 : isOvercooked ? 0.62 : 0.42;
        const omClearcoat = isBurnt ? 0 : isOvercooked ? 0.12 : 0.32;

        return (
          <group position={position} scale={scale}>
            <mesh geometry={omeletteGeos.body} castShadow receiveShadow>
              <meshPhysicalMaterial
                color={omeletteColor}
                roughness={omRoughness}
                clearcoat={omClearcoat}
                clearcoatRoughness={0.28}
              />
            </mesh>
            {/* Subtle recessed crease seam accent */}
            <mesh geometry={omeletteGeos.seam} receiveShadow>
              <meshStandardMaterial color={seamColor} roughness={0.68} />
            </mesh>
            {/* Colorful filling flecks peeking out of the folded seam */}
            {flecks.map((f) => (
              <mesh
                key={f.key}
                position={f.pos}
                rotation={f.rot}
                scale={f.scale}
                castShadow
              >
                {f.defId === 'black_pepper' ? (
                  <octahedronGeometry args={[f.radius]} />
                ) : (
                  <dodecahedronGeometry args={[f.radius, 0]} />
                )}
                <meshStandardMaterial
                  color={f.color}
                  roughness={f.defId === 'tomato' ? 0.35 : 0.55}
                />
              </mesh>
            ))}
          </group>
        );
      }

      // Default: 'intact' sunny-side-up white disc + round yolk dome
      return (
        <group position={position} scale={scale}>
          <mesh position={[0, 0.018, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.17, 0.19, 0.022, 16]} />
            <meshPhysicalMaterial
              color={isBurnt ? '#2e2217' : isOvercooked ? '#e8d4a2' : '#fffdf5'}
              roughness={Math.min(0.25, roughness)}
              clearcoat={Math.max(0.5, clearcoat)}
            />
          </mesh>
          <mesh position={[0.02, 0.042, -0.01]} castShadow>
            <sphereGeometry args={[0.068, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6]} />
            <meshPhysicalMaterial
              color={isBurnt ? '#3d2a14' : isOvercooked ? '#d98a1e' : '#ffb923'}
              roughness={0.18}
              clearcoat={0.85}
            />
          </mesh>
        </group>
      );
    }
    return (
      <group position={position} scale={scale}>
        <mesh position={[0, 0.09, 0]} scale={[1, 1.28, 1]} castShadow receiveShadow>
          <dodecahedronGeometry args={[0.085, 1]} />
          <meshPhysicalMaterial color="#f6e7d4" roughness={0.45} clearcoat={0.2} />
        </mesh>
      </group>
    );
  }

  // 6. CHICKEN BREAST (Sculpted whole fillet or diced/sliced medallions)
  if (item.defId === 'chicken_breast') {
    return (
      <group position={position} scale={scale}>
        <mesh
          position={[0, 0.055, 0]}
          scale={[1.45, 0.58, 0.92]}
          castShadow
          receiveShadow
        >
          <dodecahedronGeometry args={[0.13, 1]} />
          <meshPhysicalMaterial
            color={color}
            roughness={roughness}
            clearcoat={clearcoat}
          />
        </mesh>
        {(item.stage === 'seared' || item.stage === 'cooked_through') && (
          <group position={[0, 0.105, 0]}>
            {[-0.06, 0, 0.06].map((x, idx) => (
              <mesh key={idx} position={[x, 0, 0]} rotation={[0, 0.3, 0]}>
                <boxGeometry args={[0.015, 0.01, 0.15]} />
                <meshStandardMaterial color="#7a441f" roughness={0.8} />
              </mesh>
            ))}
          </group>
        )}
      </group>
    );
  }

  // 7. YELLOW ONION (Realistic CC0 Poly Haven photogrammetry hero with cook tinting)
  if (item.defId === 'yellow_onion') {
    const baseTintStrength =
      item.stage === 'burnt'
        ? 0.85
        : item.stage === 'caramelized'
          ? 0.6
          : item.stage === 'raw'
            ? 0
            : 0.28;
    const tintStrength = isBurnt
      ? 0.85
      : Math.min(0.85, Math.max(baseTintStrength, safeGlaze * 1.15));
    const fallbackOnion = (
      <>
        <mesh position={[0, 0.11, 0]} scale={[1.05, 0.92, 1.05]} castShadow receiveShadow>
          <dodecahedronGeometry args={[0.125, 1]} />
          <meshPhysicalMaterial
            color={item.stage === 'raw' && safeGlaze <= 0.001 ? '#d9a45b' : color}
            roughness={roughness}
            clearcoat={clearcoat}
          />
        </mesh>
        <mesh position={[0, 0.22, 0]} castShadow>
          <coneGeometry args={[0.032, 0.08, 6]} />
          <meshStandardMaterial color="#8a9a5b" roughness={0.75} />
        </mesh>
      </>
    );
    return (
      <group position={position} scale={wholeScale}>
        <RealisticModel
          model="yellow_onion"
          targetHeight={0.21}
          tintColor={color}
          tintStrength={tintStrength}
          roughnessOverride={
            item.stage === 'raw' && safeGlaze <= 0.001 ? undefined : roughness
          }
          fallback={fallbackOnion}
        />
      </group>
    );
  }

  // 8. ROMA TOMATO (Plump crimson berry + green star calyx OR diced/sliced!)
  if (item.defId === 'tomato') {
    return (
      <group position={position} scale={wholeScale}>
        <mesh position={[0, 0.1, 0]} scale={[0.92, 1.12, 0.92]} castShadow receiveShadow>
          <dodecahedronGeometry args={[0.105, 1]} />
          <meshPhysicalMaterial
            color={color}
            roughness={Math.min(0.28, roughness)}
            clearcoat={Math.max(0.65, clearcoat)}
          />
        </mesh>
        <mesh position={[0, 0.21, 0]} castShadow>
          <coneGeometry args={[0.045, 0.035, 5]} />
          <meshStandardMaterial color="#3f7d3a" roughness={0.7} />
        </mesh>
      </group>
    );
  }

  return (
    <group position={position} scale={wholeScale}>
      {[[-0.04, 0.02], [0.04, 0.02], [0, -0.04]].map(([x, z], i) => (
        <mesh key={i} position={[x, 0.055, z]} scale={[0.85, 1.25, 0.85]} castShadow receiveShadow>
          <dodecahedronGeometry args={[0.05, 1]} />
          <meshPhysicalMaterial
            color={color}
            roughness={roughness}
            clearcoat={clearcoat}
          />
        </mesh>
      ))}
    </group>
  );
};
