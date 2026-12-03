import React, { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { getItemVisualColor } from '../sim/engine';
import { KitchenItem } from '../sim/types';
import { RealisticModel } from './RealisticModels';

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

  // 4. EGG (Cute sunny-side-up in vessel, or whole speckled farm egg)
  if (item.defId === 'egg') {
    if (inVessel) {
      return (
        <group position={position} scale={scale}>
          <mesh position={[0, 0.018, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.17, 0.19, 0.022, 16]} />
            <meshPhysicalMaterial
              color={isBurnt ? '#2e2217' : '#fffdf5'}
              roughness={Math.min(0.25, roughness)}
              clearcoat={Math.max(0.5, clearcoat)}
            />
          </mesh>
          <mesh position={[0.02, 0.042, -0.01]} castShadow>
            <sphereGeometry args={[0.068, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6]} />
            <meshPhysicalMaterial
              color={isBurnt ? '#3d2a14' : '#ffb923'}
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
