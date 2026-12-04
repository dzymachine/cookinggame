import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { computeVesselEmulsion, createVessel, getItemVisualColor } from '../sim/engine';
import { KitchenItem, VesselEmulsion } from '../sim/types';
import { SkilletPieceSnapshot } from '../store/skilletSnapshot';
import { computePlatedSauceRadius, useKitchenStore } from '../store/useKitchenStore';
import { FoodMesh3D, PIECE_COUNTS, PieceGeometry, seededOffset } from './FoodMesh3D';
import {
  buildSwirlTexture,
  computeGlazeStrength,
  computeSlumpFactor,
  isMeltedButter,
  isPureLiquid,
} from './SkilletStirSystem';

/**
 * Dinner plate inner well sits at local y = 0.050 (rim torus at y = 0.052, r = 0.375).
 * Skillet floor sits at local y = 0.040 (SAUCE_Y = 0.040).
 * Shifting skillet coordinates by +0.012m lands the exact skillet dish flush on the plate.
 */
const PLATE_Y_OFFSET = 0.012;
const PLATE_SAUCE_Y = 0.052;
const PLATE_MAX_RADIUS = 0.22;

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function buildFallbackPieces(
  item: KitchenItem,
  mode: 'instanced' | 'whole',
  count: number,
  isSeasoning: boolean,
  wholeIndex: number
): SkilletPieceSnapshot[] {
  if (mode === 'whole') {
    const angle = wholeIndex * 2.39996 + hashSeed(item.id) * 0.8;
    const dist = wholeIndex === 0 ? 0.03 : Math.min(0.11, 0.08 + wholeIndex * 0.025);
    return [
      {
        x: Math.cos(angle) * dist,
        z: Math.sin(angle) * dist,
        rotY: hashSeed(`${item.id}_rot`) * Math.PI * 2,
        tiltX: 0,
        tiltZ: 0,
        baseY: 0.042,
        scaleX: 1,
        scaleZ: 1,
        shade: 1,
      },
    ];
  }

  const pasta = item.defId === 'pasta';
  const spread = isSeasoning ? 0.175 : 0.165;
  const pieces: SkilletPieceSnapshot[] = [];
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
      rotY: i * 1.37 + hashSeed(`${item.id}_${i}`) * 0.6,
      tiltX: 0,
      tiltZ: 0,
      baseY: height + (i % 3) * 0.0035,
      scaleX: 0.86 + (i % 5) * 0.06,
      scaleZ: 0.92 + (i % 4) * 0.06,
      shade: 0.84 + (i % 6) * 0.032,
    });
  }
  return pieces;
}

function pushAroundHeroCenterpiece(
  pieces: SkilletPieceSnapshot[],
  itemId: string,
  minRadius: number,
  maxRadius: number
): SkilletPieceSnapshot[] {
  return pieces.map((p, idx) => {
    const r = Math.hypot(p.x, p.z);
    if (r >= minRadius) return p;
    const fallbackAngle = idx * 2.39996 + hashSeed(`${itemId}_ring_${idx}`) * Math.PI * 2;
    const nx = r > 0.002 ? p.x / r : Math.cos(fallbackAngle);
    const nz = r > 0.002 ? p.z / r : Math.sin(fallbackAngle);
    const radialT = hashSeed(`${itemId}_rad_${idx}`);
    const targetR = THREE.MathUtils.lerp(minRadius, maxRadius, radialT);
    return {
      ...p,
      x: nx * targetR,
      z: nz * targetR,
    };
  });
}

interface PlatedItemMeta {
  item: KitchenItem;
  mode: 'instanced' | 'whole';
  count: number;
  isSeasoning: boolean;
  glazeStrength: number;
  slumpFactor: number;
  dissolveScale: number;
  pieces: SkilletPieceSnapshot[];
}

interface PlatedInstancedItemProps {
  meta: PlatedItemMeta;
  emulsion: VesselEmulsion;
}

const PlatedInstancedItem: React.FC<PlatedInstancedItemProps> = ({ meta, emulsion }) => {
  const { item, count, isSeasoning, glazeStrength, slumpFactor, dissolveScale, pieces } = meta;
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

    const obj = new THREE.Object3D();
    const tint = new THREE.Color();
    const pasta = item.defId === 'pasta';
    const onionSlice = item.defId === 'yellow_onion' && item.cutStyle === 'sliced';
    const slumpY = isSeasoning ? 1 : 1 - slumpFactor * 0.32;
    const slumpXZ = isSeasoning ? 1 : 1 + slumpFactor * 0.08;

    obj.rotation.order = 'YXZ';
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      const rDist = Math.hypot(p.x, p.z);
      const clampScale = rDist > PLATE_MAX_RADIUS ? PLATE_MAX_RADIUS / rDist : 1;
      const x = p.x * clampScale;
      const z = p.z * clampScale;
      const yDrop = isSeasoning ? 0 : (1 - slumpY) * 0.009;

      obj.position.set(x, p.baseY - yDrop + PLATE_Y_OFFSET, z);
      const basePitch = pasta || onionSlice ? Math.PI * 0.49 : 0;
      obj.rotation.set(
        basePitch + p.tiltX,
        p.rotY,
        ((i % 3) - 1) * 0.06 + p.tiltZ
      );
      obj.scale.set(
        p.scaleX * slumpXZ * dissolveScale,
        slumpY * dissolveScale,
        p.scaleZ * slumpXZ * dissolveScale
      );
      obj.updateMatrix();
      batch.setMatrixAt(i, obj.matrix);
      batch.setColorAt(i, tint.setScalar(p.shade));
    }
    batch.instanceMatrix.needsUpdate = true;
    if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
  }, [item.defId, item.cutStyle, isSeasoning, slumpFactor, dissolveScale, pieces]);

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

interface PlatedWholeItemProps {
  meta: PlatedItemMeta;
  emulsion: VesselEmulsion;
  vesselTempC: number;
}

const PlatedWholeItem: React.FC<PlatedWholeItemProps> = ({ meta, emulsion, vesselTempC }) => {
  const { item, glazeStrength, slumpFactor, pieces } = meta;
  const p = pieces[0];
  const rDist = Math.hypot(p.x, p.z);
  const clampScale = rDist > PLATE_MAX_RADIUS - 0.04 ? (PLATE_MAX_RADIUS - 0.04) / rDist : 1;
  const x = p.x * clampScale;
  const z = p.z * clampScale;

  const butterMeltShrink =
    item.defId === 'butter'
      ? Math.max(0.45, 1 - Math.max(0, (vesselTempC - 24) / 16) * 0.55)
      : 1;

  return (
    <group position={[x, p.baseY + PLATE_Y_OFFSET, z]} rotation={[p.tiltX, p.rotY, p.tiltZ]}>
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

/**
 * Renders the plated dish on the ceramic Dinner Plate using the exact same
 * marbled emulsion sauce puddle, glaze/slump shading, and saved skillet piece
 * positions so the plated dish matches the brass skillet 1:1.
 */
export const PlatedDish3D: React.FC = () => {
  const platedItems = useKitchenStore((s) => s.platedItems);
  const platedHadBurntBits = useKitchenStore((s) => s.platedHadBurntBits);
  const platedEmulsion = useKitchenStore((s) => s.platedEmulsion);
  const platedPieceSnapshots = useKitchenStore((s) => s.platedPieceSnapshots);

  const swirlTexture = useMemo(() => buildSwirlTexture(), []);
  useEffect(() => {
    return () => {
      swirlTexture.dispose();
    };
  }, [swirlTexture]);

  const vesselTempC = platedEmulsion?.vesselTempC ?? 90;

  const emulsion = useMemo<VesselEmulsion>(() => {
    const virtualVessel = createVessel('pan', 'plate', 'Plate');
    virtualVessel.items = platedItems;
    virtualVessel.mixProgress = platedEmulsion?.mixProgress ?? 0;
    virtualVessel.hasBurntBits = platedHadBurntBits;
    virtualVessel.burntLevel = platedHadBurntBits ? 0.5 : 0;
    virtualVessel.temperatureC = vesselTempC;
    return computeVesselEmulsion(virtualVessel);
  }, [platedItems, platedEmulsion?.mixProgress, platedHadBurntBits, vesselTempC]);

  const heroEggItem = useMemo(() => {
    return (
      platedItems.find((it) => it.defId === 'egg' && it.form === 'omelette') ??
      platedItems.find((it) => it.defId === 'egg' && it.form === 'scrambled') ??
      null
    );
  }, [platedItems]);

  const absorbedConstituentIds = useMemo(() => {
    const ids = new Set<string>();
    for (const it of platedItems) {
      if (it.constituents) {
        for (const c of it.constituents) {
          ids.add(c.id);
        }
      }
    }
    return ids;
  }, [platedItems]);

  const sauceRadius = useMemo(() => {
    const minHeroRadius = heroEggItem ? 0.175 : 0.14;
    if (!emulsion.hasSauceBase) {
      return platedEmulsion?.sauceRadius && platedEmulsion.sauceRadius > 0
        ? THREE.MathUtils.clamp(platedEmulsion.sauceRadius, minHeroRadius, 0.23)
        : minHeroRadius;
    }
    const computed = computePlatedSauceRadius(
      platedItems,
      emulsion.mixProgress,
      vesselTempC
    );
    return THREE.MathUtils.clamp(
      Math.max(platedEmulsion?.sauceRadius ?? 0, computed),
      minHeroRadius,
      0.23
    );
  }, [platedEmulsion?.sauceRadius, emulsion, platedItems, vesselTempC, heroEggItem]);

  const renderMetas = useMemo<PlatedItemMeta[]>(() => {
    const out: PlatedItemMeta[] = [];
    let wholeIdx = heroEggItem ? 1 : 0;
    for (const item of platedItems) {
      if (isPureLiquid(item.defId)) continue;
      if (isMeltedButter(item, vesselTempC)) continue;
      if (absorbedConstituentIds.has(item.id)) continue;

      const isSeasoning = item.defId === 'kosher_salt' || item.defId === 'black_pepper';
      const isHeroCenterpiece = heroEggItem !== null && item.id === heroEggItem.id;
      const isMulti =
        !isHeroCenterpiece &&
        (isSeasoning || item.defId === 'pasta' || item.cutStyle !== 'whole');
      const count = isMulti
        ? isSeasoning
          ? 16
          : item.defId === 'pasta'
            ? 8
            : PIECE_COUNTS[item.cutStyle]
        : 1;
      const mode: 'instanced' | 'whole' = isMulti ? 'instanced' : 'whole';

      const saved = platedPieceSnapshots[item.id];
      let pieces: SkilletPieceSnapshot[];
      if (isHeroCenterpiece) {
        pieces = [
          {
            x: 0,
            z: 0,
            rotY:
              item.form === 'omelette'
                ? 0.12
                : saved?.[0]?.rotY ?? hashSeed(`${item.id}_rot`) * Math.PI * 2,
            tiltX: 0,
            tiltZ: 0,
            baseY: 0.042,
            scaleX: 1,
            scaleZ: 1,
            shade: 1,
          },
        ];
      } else {
        const basePieces =
          saved && saved.length === count
            ? saved
            : buildFallbackPieces(item, mode, count, isSeasoning, wholeIdx);
        pieces = heroEggItem
          ? pushAroundHeroCenterpiece(
              basePieces,
              item.id,
              isSeasoning ? 0.145 : 0.165,
              0.205
            )
          : basePieces;
        if (mode === 'whole') {
          wholeIdx += 1;
        }
      }

      const dissolveScale =
        item.defId === 'kosher_salt' && emulsion.hasSauceBase
          ? Math.max(0.45, 1 - emulsion.mixProgress * 0.52)
          : 1;

      out.push({
        item,
        mode,
        count,
        isSeasoning,
        glazeStrength: computeGlazeStrength(item, emulsion),
        slumpFactor: computeSlumpFactor(item, emulsion.mixProgress),
        dissolveScale,
        pieces,
      });
    }
    return out;
  }, [
    platedItems,
    platedPieceSnapshots,
    vesselTempC,
    emulsion,
    heroEggItem,
    absorbedConstituentIds,
  ]);

  if (platedItems.length === 0) return null;

  const sauceRotationY = platedEmulsion?.sauceRotationY ?? 0;

  return (
    <group>
      {/* Matching Marbled Pan-Sauce / Emulsion Puddle */}
      {emulsion.hasSauceBase && (
        <group
          position={[0, PLATE_SAUCE_Y, 0]}
          rotation={[0, sauceRotationY, 0]}
          scale={[sauceRadius, 1, sauceRadius]}
        >
          <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <circleGeometry args={[1, 36]} />
            <meshPhysicalMaterial
              color={emulsion.sauceColor}
              map={swirlTexture}
              roughness={THREE.MathUtils.lerp(0.32, 0.08, emulsion.sauceGloss)}
              metalness={0}
              clearcoat={emulsion.sauceGloss}
              clearcoatRoughness={0.12}
              transparent
              opacity={emulsion.sauceOpacity}
              depthWrite={false}
            />
          </mesh>
        </group>
      )}

      {/* Exact Transferred Food Pieces & Seasoning Specks */}
      {renderMetas.map((meta) =>
        meta.mode === 'instanced' ? (
          <PlatedInstancedItem key={meta.item.id} meta={meta} emulsion={emulsion} />
        ) : (
          <PlatedWholeItem
            key={meta.item.id}
            meta={meta}
            emulsion={emulsion}
            vesselTempC={vesselTempC}
          />
        )
      )}
    </group>
  );
};
