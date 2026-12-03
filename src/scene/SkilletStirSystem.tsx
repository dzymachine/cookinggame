import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { ThreeEvent, useFrame } from '@react-three/fiber';
import { useStoreWithEqualityFn } from 'zustand/traditional';
import { computeVesselEmulsion, getItemVisualColor } from '../sim/engine';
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
  vx: number;
  vz: number;
  rotY: number;
  vRotY: number;
  tiltX: number;
  tiltZ: number;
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

const SAUCE_Y = 0.04;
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

export function isPureLiquid(defId: string): boolean {
  return defId === 'olive_oil' || defId === 'chicken_stock' || defId === 'lemon';
}

export function isMeltedButter(item: KitchenItem, vesselTempC: number): boolean {
  return item.defId === 'butter' && (item.stage !== 'raw' || vesselTempC >= 36);
}

export function isSoftAromaticDef(defId: string): boolean {
  return defId === 'yellow_onion' || defId === 'tomato' || defId === 'garlic';
}

export function computeSlumpFactor(item: KitchenItem, mixProgress: number): number {
  if (!isSoftAromaticDef(item.defId)) return 0;
  const cookFactor = Math.min(
    1,
    item.cookProgress * 0.72 + (item.stage === 'caramelized' ? 0.35 : 0)
  );
  return Math.max(0, Math.min(1, mixProgress * 0.55 + cookFactor * 0.45));
}

export function computeGlazeStrength(item: KitchenItem, emulsion: VesselEmulsion): number {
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

function createInitialPieces(meta: ItemRenderMeta, wholeIndex: number): PiecePhysics[] {
  const { item, mode, count, isSeasoning, maxR } = meta;
  const pieces: PiecePhysics[] = [];
  const pasta = item.defId === 'pasta';

  if (mode === 'whole') {
    const angle = wholeIndex * 2.39996 + hashSeed(item.id) * 0.8;
    const dist = wholeIndex === 0 ? 0.03 : Math.min(maxR * 0.65, 0.085 + wholeIndex * 0.03);
    pieces.push({
      x: Math.cos(angle) * dist,
      z: Math.sin(angle) * dist,
      vx: 0,
      vz: 0,
      rotY: hashSeed(`${item.id}_rot`) * Math.PI * 2,
      vRotY: 0,
      tiltX: 0,
      tiltZ: 0,
      baseY: 0.042,
      scaleX: 1,
      scaleZ: 1,
      shade: 1,
      seed: hashSeed(`${item.id}_0`),
    });
    return pieces;
  }

  const spread = isSeasoning ? 0.175 : Math.min(maxR - 0.015, 0.165);
  for (let i = 0; i < count; i++) {
    const [sx, , sz] = seededOffset(item.id, i, spread);
    const height = isSeasoning
      ? 0.056
      : pasta
        ? 0.058
        : item.cutStyle === 'chunky'
          ? 0.064
          : item.cutStyle === 'minced'
            ? 0.049
            : 0.056;
    pieces.push({
      x: sx,
      z: sz,
      vx: 0,
      vz: 0,
      rotY: i * 1.37 + hashSeed(`${item.id}_${i}`) * 0.6,
      vRotY: 0,
      tiltX: 0,
      tiltZ: 0,
      baseY: height + (i % 3) * 0.0035,
      scaleX: 0.86 + (i % 5) * 0.06,
      scaleZ: 0.92 + (i % 4) * 0.06,
      shade: 0.84 + (i % 6) * 0.032,
      seed: hashSeed(`${item.id}_seed_${i}`),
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
      const edgeR = 0.97 + Math.sin(angle * 5) * 0.014 + Math.cos(angle * 3) * 0.01;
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
  const clearcoat = isSeasoning || isBurnt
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
  vesselTempC: number;
  registerGroup: (id: string, group: THREE.Group | null) => void;
}

const WholeSkilletItem: React.FC<WholeSkilletItemProps> = ({
  meta,
  emulsion,
  vesselTempC,
  registerGroup,
}) => {
  const { item, glazeStrength, slumpFactor } = meta;
  const groupRef = useRef<THREE.Group>(null);

  useLayoutEffect(() => {
    registerGroup(item.id, groupRef.current);
    return () => {
      registerGroup(item.id, null);
    };
  }, [item.id, registerGroup]);

  // Raw butter softens smoothly as the pan warms toward 36C melting point
  const butterMeltShrink =
    item.defId === 'butter'
      ? Math.max(0.45, 1 - Math.max(0, (vesselTempC - 24) / 16) * 0.55)
      : 1;

  return (
    <group ref={groupRef}>
      <FoodMesh3D
        item={item}
        scale={butterMeltShrink}
        inVessel
        glazeColor={emulsion.sauceColor}
        glazeStrength={glazeStrength}
        slump={slumpFactor}
      />
    </group>
  );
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
  const hasRawButter = a.items.some((it) => it.defId === 'butter' && it.stage === 'raw');
  if (hasRawButter) {
    const aCrossedMelt = a.temperatureC >= 36;
    const bCrossedMelt = b.temperatureC >= 36;
    if (aCrossedMelt !== bCrossedMelt) return false;
    if (Math.round(a.temperatureC * 0.5) !== Math.round(b.temperatureC * 0.5)) return false;
  }
  for (let i = 0; i < a.items.length; i++) {
    const ia = a.items[i];
    const ib = b.items[i];
    if (
      ia.id !== ib.id ||
      ia.defId !== ib.defId ||
      ia.cutStyle !== ib.cutStyle ||
      ia.stage !== ib.stage ||
      ia.grams !== ib.grams
    ) {
      return false;
    }
    if (isSoftAromaticDef(ia.defId)) {
      if (
        Math.round(ia.cookProgress * 20) !== Math.round(ib.cookProgress * 20) ||
        Math.round(ia.caramelizeProgress * 20) !== Math.round(ib.caramelizeProgress * 20)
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
      colorTarget: new THREE.Color('#d9a441'),
      tint: new THREE.Color(),
    }),
    []
  );

  // Build render metadata for all physical (non-pure-liquid) vessel items
  const renderMetas = useMemo<ItemRenderMeta[]>(() => {
    const out: ItemRenderMeta[] = [];
    for (const item of vessel.items) {
      if (isPureLiquid(item.defId)) continue;
      if (isMeltedButter(item, vessel.temperatureC)) continue;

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
      const maxR = !isMulti ? (isHeavyWhole ? 0.13 : 0.155) : isSeasoning ? 0.195 : 0.182;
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

  // Compute target sauce puddle radius based on fluid volume + mixProgress
  const targetSauceRadius = useMemo(() => {
    if (!emulsion.hasSauceBase) return 0.14;
    let fluidWeight = 0;
    for (const item of vessel.items) {
      if (item.defId === 'butter') {
        const meltScale = item.stage === 'raw' && vessel.temperatureC < 36 ? 0.35 : 1;
        fluidWeight += item.grams * 2.2 * meltScale;
      } else if (item.defId === 'olive_oil') {
        fluidWeight += item.grams * 2.0;
      } else if (item.defId === 'chicken_stock' || item.defId === 'lemon') {
        fluidWeight += item.grams * 0.8;
      } else if (item.defId === 'tomato' && (item.stage !== 'raw' || item.cookProgress >= 0.25)) {
        fluidWeight += item.grams * (0.4 + emulsion.mixProgress * 0.6);
      } else if (
        item.defId === 'yellow_onion' &&
        (item.stage === 'caramelized' || item.caramelizeProgress >= 0.5)
      ) {
        fluidWeight += item.grams * (0.3 + emulsion.mixProgress * 0.55);
      }
    }
    const vol = Math.min(1, fluidWeight / 95);
    return THREE.MathUtils.clamp(0.145 + vol * 0.048 + emulsion.mixProgress * 0.022, 0.14, 0.215);
  }, [vessel.items, vessel.temperatureC, emulsion]);

  // Persistent physics state keyed by item.id so pieces NEVER snap back after stirring!
  const physicsMapRef = useRef<Map<string, PiecePhysics[]>>(new Map());
  const dirtyMatrixRef = useRef<Set<string>>(new Set());
  const instancedRefs = useRef<Map<string, THREE.InstancedMesh>>(new Map());
  const wholeRefs = useRef<Map<string, THREE.Group>>(new Map());

  // Keep latest props & emulsion accessible to useFrame without re-subscribing
  const latestRef = useRef({
    renderMetas,
    emulsion,
    targetSauceRadius,
    onAutoStirComplete,
  });
  latestRef.current = {
    renderMetas,
    emulsion,
    targetSauceRadius,
    onAutoStirComplete,
  };

  // Ensure physics entries exist synchronously before child layout effects run (never resets existing pieces)
  {
    const map = physicsMapRef.current;
    let wholeIdx = 0;
    for (const meta of renderMetas) {
      const existing = map.get(meta.item.id);
      if (!existing || existing.length !== meta.count) {
        map.set(meta.item.id, createInitialPieces(meta, wholeIdx));
      }
      if (meta.mode === 'whole') {
        wholeIdx += 1;
      }
      dirtyMatrixRef.current.add(meta.item.id);
    }
  }

  // Prune removed item entries cleanly in an effect (StrictMode-safe)
  useEffect(() => {
    const activeIds = new Set(renderMetas.map((m) => m.item.id));
    const map = physicsMapRef.current;
    for (const id of Array.from(map.keys())) {
      if (!activeIds.has(id)) {
        map.delete(id);
        dirtyMatrixRef.current.delete(id);
      }
    }
  }, [renderMetas]);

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
    (meta: ItemRenderMeta, batch: THREE.InstancedMesh, pieces: PiecePhysics[]) => {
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
        const rDist = Math.hypot(p.x, p.z);
        const bowlLift = Math.max(0, rDist - 0.12) * 0.16;
        obj.position.set(p.x, p.baseY - yDrop + bowlLift, p.z);
        const basePitch = pasta || onionSlice ? Math.PI * 0.49 : 0;
        obj.rotation.set(
          basePitch + p.tiltX,
          p.rotY,
          ((i % 3) - 1) * 0.06 + p.tiltZ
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

  const registerGroup = useCallback((id: string, group: THREE.Group | null) => {
    if (group) {
      wholeRefs.current.set(id, group);
      const pieces = physicsMapRef.current.get(id);
      if (pieces && pieces[0]) {
        group.position.set(pieces[0].x, pieces[0].baseY, pieces[0].z);
        group.rotation.set(pieces[0].tiltX, pieces[0].rotY, pieces[0].tiltZ);
      }
    } else {
      wholeRefs.current.delete(id);
    }
  }, []);

  // Spoon motion, drag state, and swirl physics refs
  const spoonStateRef = useRef({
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
  const lastPanStirCountRef = useRef(useKitchenStore.getState().vessels.pan.stirCount);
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

  const stopDragging = useCallback(() => {
    const st = spoonStateRef.current;
    if (!st.dragging) return;
    st.dragging = false;
    document.body.style.cursor = st.hovered ? 'grab' : 'auto';
  }, []);

  // End drag reliably if pointer is released outside the skillet or when disabled/empty
  useEffect(() => {
    const onWindowPointerUp = () => stopDragging();
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    return () => {
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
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
    }
  }, [enabled, vessel.items.length]);

  const getLocalClampedPoint = useCallback(
    (worldPoint: THREE.Vector3): [number, number] | null => {
      const root = rootGroupRef.current;
      if (!root) return null;
      const local = root.worldToLocal(scratch.vec.copy(worldPoint));
      let lx = local.x;
      let lz = local.z;
      const len = Math.hypot(lx, lz);
      if (len > SPOON_MAX_RADIUS) {
        const s = SPOON_MAX_RADIUS / len;
        lx *= s;
        lz *= s;
      }
      return [lx, lz];
    },
    [scratch]
  );

  const handlePlanePointerOver = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      if (!enabled || useUiStore.getState().screen !== 'creative') return;
      e.stopPropagation();
      const st = spoonStateRef.current;
      st.hovered = true;
      document.body.style.cursor = st.dragging ? 'grabbing' : 'grab';
      useUiStore.getState().setHoverHint('Drag across skillet to stir with wooden spoon');
    },
    [enabled]
  );

  const handlePlanePointerOut = useCallback((e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const st = spoonStateRef.current;
    st.hovered = false;
    if (st.dragging) {
      st.dragging = false;
    }
    document.body.style.cursor = 'auto';
    useUiStore.getState().setHoverHint(null);
  }, []);

  const handlePlanePointerDown = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      const local = getLocalClampedPoint(e.point);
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
    [getLocalClampedPoint]
  );

  const handlePlanePointerMove = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      const st = spoonStateRef.current;
      if (!st.dragging) return;
      e.stopPropagation();
      const local = getLocalClampedPoint(e.point);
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
      const st = spoonStateRef.current;
      const wasClick = st.dragging && st.dragTotalTravel < 0.035;
      stopDragging();
      if (wasClick) {
        onQuickClick?.();
      }
    },
    [stopDragging, onQuickClick]
  );

  useFrame((_, rawDelta) => {
    const dt = Math.min(Math.max(rawDelta, 0.001), 0.05);
    const st = spoonStateRef.current;
    const {
      renderMetas: metas,
      emulsion: emul,
      targetSauceRadius: tgtSauceR,
      onAutoStirComplete: autoCompleteCb,
    } = latestRef.current;

    // Detect imperative auto-stir button/click events for the skillet without React prop re-renders
    const kitchenState = useKitchenStore.getState();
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
        const scalePop = THREE.MathUtils.lerp(0.62, 1, THREE.MathUtils.smoothstep(st.presence, 0, 0.75));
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
      st.swirlAngularVel = THREE.MathUtils.damp(st.swirlAngularVel, targetSwirl, 6.5, dt);
    } else {
      st.swirlAngularVel *= Math.exp(-dt * (1.8 + emul.viscosity * 3.0));
      if (Math.abs(st.swirlAngularVel) < 0.005) st.swirlAngularVel = 0;
    }

    const targetOpacity = emul.hasSauceBase ? emul.sauceOpacity : 0;
    st.sauceOpacity = THREE.MathUtils.damp(st.sauceOpacity, targetOpacity, 5.5, dt);
    st.sauceRadius = THREE.MathUtils.damp(st.sauceRadius, tgtSauceR, 4.5, dt);
    st.sauceGloss = THREE.MathUtils.damp(st.sauceGloss, emul.sauceGloss, 5.0, dt);

    if (sauceGroupRef.current && sauceMatRef.current) {
      const visible = st.sauceOpacity > 0.008;
      sauceGroupRef.current.visible = visible;
      if (visible) {
        sauceGroupRef.current.scale.set(st.sauceRadius, 1, st.sauceRadius);
        sauceGroupRef.current.rotation.y += st.swirlAngularVel * dt * 0.55;
        scratch.colorTarget.set(emul.sauceColor);
        sauceMatRef.current.color.lerp(scratch.colorTarget, 1 - Math.exp(-dt * 6));
        sauceMatRef.current.opacity = st.sauceOpacity;
        sauceMatRef.current.clearcoat = st.sauceGloss;
        sauceMatRef.current.roughness = THREE.MathUtils.lerp(0.32, 0.08, st.sauceGloss);
      }
    }

    // 3. Step Per-Piece 2D Wake & Viscous Swirl Physics
    const visc = emul.viscosity;
    const linearDamp = Math.exp(-dt * (3.4 + visc * 4.2));
    const rotDamp = Math.exp(-dt * (4.0 + visc * 3.6));
    const swirlFactor = 0.3 + (1 - visc) * 0.24;

    for (const meta of metas) {
      const pieces = physicsMapRef.current.get(meta.item.id);
      if (!pieces || pieces.length === 0) continue;

      const invMass = 1 / meta.mass;
      const wakeCouplingBase = 1 - Math.exp(-dt * 12 * invMass);
      const swirlCoupling = 1 - Math.exp(-dt * 2.8 * invMass);
      let maxMotion = 0;

      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];

        // A. Spoon bowl wake push + outward radial parting
        if (spoonInFood) {
          const dx = p.x - st.sx;
          const dz = p.z - st.sz;
          const dist = Math.hypot(dx, dz);
          if (dist < WAKE_RADIUS) {
            const falloff = 1 - dist / WAKE_RADIUS;
            const nx = dist > 0.0001 ? dx / dist : Math.cos(p.seed * Math.PI * 2);
            const nz = dist > 0.0001 ? dz / dist : Math.sin(p.seed * Math.PI * 2);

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
            const torque = (st.svx * nz - st.svz * nx) * falloff * 5.2 * invMass;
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
        if (speed < 0.0005 && !spoonInFood && Math.abs(st.swirlAngularVel) < 0.01) {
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

        // E. Soft circular rim containment (r <= maxR <= 0.27)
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
          Math.abs(p.vRotY) * 0.04,
          Math.abs(p.tiltX) * 0.1,
          Math.abs(p.tiltZ) * 0.1
        );
        if (pieceMotion > maxMotion) maxMotion = pieceMotion;
      }

      // Light same-item piece de-clumping only while moving so pieces stay evenly mixed
      if (meta.mode === 'instanced' && !meta.isSeasoning && maxMotion > 0.015) {
        const minSep = meta.item.cutStyle === 'minced' ? 0.022 : 0.036;
        const minSepSq = minSep * minSep;
        for (let i = 0; i < pieces.length; i++) {
          const a = pieces[i];
          for (let j = i + 1; j < pieces.length; j++) {
            const b = pieces[j];
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const dSq = dx * dx + dz * dz;
            if (dSq > 0.000001 && dSq < minSepSq) {
              const d = Math.sqrt(dSq);
              const push = (minSep - d) * 0.22;
              const nx = dx / d;
              const nz = dz / d;
              a.x -= nx * push;
              a.z -= nz * push;
              b.x += nx * push;
              b.z += nz * push;
            }
          }
        }
      }

      // 4. Upload matrices ONLY when pieces have velocity > 0.001 or dirty flag is set
      const isDirty = dirtyMatrixRef.current.has(meta.item.id);
      if (maxMotion > 0.001 || isDirty) {
        if (meta.mode === 'instanced') {
          const batch = instancedRefs.current.get(meta.item.id);
          if (batch) {
            uploadInstancedMatrices(meta, batch, pieces);
            if (isDirty) dirtyMatrixRef.current.delete(meta.item.id);
          }
        } else {
          const grp = wholeRefs.current.get(meta.item.id);
          if (grp) {
            const p = pieces[0];
            grp.position.set(p.x, p.baseY, p.z);
            grp.rotation.set(p.tiltX, p.rotY, p.tiltZ);
            if (isDirty) dirtyMatrixRef.current.delete(meta.item.id);
          }
        }
      }
    }
  });

  return (
    <group ref={rootGroupRef}>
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
            vesselTempC={vessel.temperatureC}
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

      {/* Invisible Interactive Circular Drag Plane over Skillet */}
      {enabled && vessel.items.length > 0 && (
        <mesh
          position={[0, INTERACT_PLANE_Y, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          onPointerOver={handlePlanePointerOver}
          onPointerOut={handlePlanePointerOut}
          onPointerDown={handlePlanePointerDown}
          onPointerMove={handlePlanePointerMove}
          onPointerUp={handlePlanePointerUp}
          onClick={(e) => e.stopPropagation()}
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
