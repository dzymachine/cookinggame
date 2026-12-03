import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { ThreeEvent, useFrame } from '@react-three/fiber';
import { RealisticModel } from './RealisticModels';

export type StoveCondimentId =
  | 'olive_oil'
  | 'chicken_stock'
  | 'lemon'
  | 'kosher_salt'
  | 'black_pepper';

export interface CondimentAnimRequest {
  id: number;
  defId: StoveCondimentId;
}

export interface StoveCondiments3DProps {
  stationActive: boolean; // true when player is at the stove station in creative mode
  spiceRackOpen: boolean;
  animRequest: CondimentAnimRequest | null;
  woodMaterial: THREE.Material;
  brassMaterial: THREE.Material;
  creamCeramicMaterial: THREE.Material;
  woodHandleMaterial: THREE.Material;
  onToggleSpiceRack: () => void;
  onRequestAddCondiment: (defId: StoveCondimentId) => void;
  onCondimentStreamChange: (color: string | null) => void;
  onCondimentCommit: (defId: StoveCondimentId) => void;
  onHoverHint?: (hint: string | null) => void;
}

const ANIM_DURATION = 1.05;

const STREAM_COLORS: Record<StoveCondimentId, string> = {
  olive_oil: '#c5d148',
  chicken_stock: '#d9a441',
  lemon: '#f7e868',
  kosher_salt: '#f8fafc',
  black_pepper: '#3a3532',
};

const ALL_CONDIMENTS: StoveCondimentId[] = [
  'olive_oil',
  'chicken_stock',
  'lemon',
  'kosher_salt',
  'black_pepper',
];

// Coordinates local to the Stove group ([0.95, 0, -0.14]):
// Skillet bowl center is [-0.24, 0.905, 0.18].
const REST_POS: Record<StoveCondimentId, [number, number, number]> = {
  olive_oil: [-0.81, 0.916, -0.26],
  chicken_stock: [-0.64, 0.916, -0.12],
  lemon: [-0.79, 0.916, 0.1], // bowl center; animated lemon lifts from [+0.042, +0.038, +0.022]
  kosher_salt: [-0.33, 1.078, -0.51],
  black_pepper: [-0.09, 1.078, -0.51],
};

const LEMON_BOWL_LOCAL_REST: [number, number, number] = [0.042, 0.038, 0.022];

const POUR_TARGET: Record<StoveCondimentId, [number, number, number]> = {
  olive_oil: [-0.43, 1.32, 0.18],
  chicken_stock: [-0.42, 1.25, 0.18],
  lemon: [-0.24, 1.24, 0.18],
  kosher_salt: [-0.24, 1.27, 0.18],
  black_pepper: [-0.24, 1.27, 0.18],
};

const RACK_POS: [number, number, number] = [-0.21, 1.25, -0.55];

function easeOutCubic(t: number): number {
  const k = 1 - Math.max(0, Math.min(1, t));
  return 1 - k * k * k;
}

function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export const StoveCondiments3D: React.FC<StoveCondiments3DProps> = ({
  stationActive,
  spiceRackOpen,
  animRequest,
  woodMaterial,
  brassMaterial,
  creamCeramicMaterial,
  woodHandleMaterial,
  onToggleSpiceRack,
  onRequestAddCondiment,
  onCondimentStreamChange,
  onCondimentCommit,
  onHoverHint,
}) => {
  const oliveRef = useRef<THREE.Group>(null);
  const stockRef = useRef<THREE.Group>(null);
  const lemonHeroRef = useRef<THREE.Group>(null);
  const saltRef = useRef<THREE.Group>(null);
  const pepperRef = useRef<THREE.Group>(null);
  const pepperKnobRef = useRef<THREE.Group>(null);

  const leftDoorRef = useRef<THREE.Group>(null);
  const rightDoorRef = useRef<THREE.Group>(null);

  const [hoveredItem, setHoveredItem] = useState<string | null>(null);

  // Clean glass pane material for the bistro spice cabinet doors (disposed on unmount)
  const rackGlassMat = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: '#f5fbfc',
        roughness: 0.08,
        metalness: 0,
        transparent: true,
        opacity: 0.24,
        clearcoat: 0.9,
        depthWrite: false,
      }),
    []
  );

  const darkWoodMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#6b4226',
        roughness: 0.52,
        metalness: 0.04,
      }),
    []
  );

  const glassJarMat = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: '#eef5f4',
        roughness: 0.14,
        transparent: true,
        opacity: 0.48,
        clearcoat: 0.8,
        depthWrite: false,
      }),
    []
  );

  const corkMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#b88b5a',
        roughness: 0.85,
      }),
    []
  );

  useEffect(() => {
    return () => {
      rackGlassMat.dispose();
      darkWoodMat.dispose();
      glassJarMat.dispose();
      corkMat.dispose();
    };
  }, [rackGlassMat, darkWoodMat, glassJarMat, corkMat]);

  useEffect(() => {
    return () => {
      if (hoveredItem) {
        document.body.style.cursor = 'auto';
      }
    };
  }, [hoveredItem]);

  // Per-item independent animation slots so rapid clicks NEVER leave any bottle frozen mid-air!
  interface SlotAnim {
    running: boolean;
    elapsed: number;
    committed: boolean;
  }
  const animSlotsRef = useRef<Record<StoveCondimentId, SlotAnim>>({
    olive_oil: { running: false, elapsed: 0, committed: false },
    chicken_stock: { running: false, elapsed: 0, committed: false },
    lemon: { running: false, elapsed: 0, committed: false },
    kosher_salt: { running: false, elapsed: 0, committed: false },
    black_pepper: { running: false, elapsed: 0, committed: false },
  });
  const lastRequestIdRef = useRef(-1);
  const currentStreamColorRef = useRef<string | null>(null);

  const callbacksRef = useRef({
    onCondimentStreamChange,
    onCondimentCommit,
  });
  callbacksRef.current = { onCondimentStreamChange, onCondimentCommit };

  useEffect(() => {
    if (!animRequest || animRequest.id === lastRequestIdRef.current) return;
    lastRequestIdRef.current = animRequest.id;
    const slot = animSlotsRef.current[animRequest.defId];
    if (slot.running && !slot.committed) {
      callbacksRef.current.onCondimentCommit(animRequest.defId);
    }
    slot.running = true;
    slot.elapsed = 0;
    slot.committed = false;
  }, [animRequest]);

  // Helper to reset a condiment transform to its resting pose
  const resetPose = (id: StoveCondimentId) => {
    if (id === 'olive_oil' && oliveRef.current) {
      oliveRef.current.position.set(...REST_POS.olive_oil);
      oliveRef.current.rotation.set(0, 0, 0);
      oliveRef.current.scale.setScalar(1);
    } else if (id === 'chicken_stock' && stockRef.current) {
      stockRef.current.position.set(...REST_POS.chicken_stock);
      stockRef.current.rotation.set(0, -0.35, 0);
      stockRef.current.scale.setScalar(1);
    } else if (id === 'lemon' && lemonHeroRef.current) {
      lemonHeroRef.current.position.set(...LEMON_BOWL_LOCAL_REST);
      lemonHeroRef.current.rotation.set(-0.18, 1.4, -0.32);
      lemonHeroRef.current.scale.setScalar(1);
    } else if (id === 'kosher_salt' && saltRef.current) {
      saltRef.current.position.set(...REST_POS.kosher_salt);
      saltRef.current.rotation.set(0, 0.2, 0);
      saltRef.current.scale.setScalar(1);
    } else if (id === 'black_pepper' && pepperRef.current) {
      pepperRef.current.position.set(...REST_POS.black_pepper);
      pepperRef.current.rotation.set(0, 0, 0);
      pepperRef.current.scale.setScalar(1);
      if (pepperKnobRef.current) pepperKnobRef.current.rotation.y = 0;
    }
  };

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.15);
    const ease = 1 - Math.exp(-Math.min(rawDelta, 0.05) * 11);

    // 1. Animate Spice Rack hinged French bistro doors
    const targetOpen = spiceRackOpen ? 1.72 : 0;
    if (leftDoorRef.current) {
      leftDoorRef.current.rotation.y = THREE.MathUtils.lerp(
        leftDoorRef.current.rotation.y,
        -targetOpen,
        ease
      );
    }
    if (rightDoorRef.current) {
      rightDoorRef.current.rotation.y = THREE.MathUtils.lerp(
        rightDoorRef.current.rotation.y,
        targetOpen,
        ease
      );
    }

    const slots = animSlotsRef.current;

    // 2. Subtle hover pop on resting condiments (only when not currently animating)
    const hoverScaleFor = (id: StoveCondimentId) =>
      hoveredItem === id && !slots[id].running ? 1.07 : 1;

    if (oliveRef.current && !slots.olive_oil.running) {
      const s = THREE.MathUtils.lerp(oliveRef.current.scale.x, hoverScaleFor('olive_oil'), ease);
      oliveRef.current.scale.setScalar(s);
    }
    if (stockRef.current && !slots.chicken_stock.running) {
      const s = THREE.MathUtils.lerp(stockRef.current.scale.x, hoverScaleFor('chicken_stock'), ease);
      stockRef.current.scale.setScalar(s);
    }
    if (saltRef.current && !slots.kosher_salt.running) {
      const s = THREE.MathUtils.lerp(saltRef.current.scale.x, hoverScaleFor('kosher_salt'), ease);
      saltRef.current.scale.setScalar(s);
    }
    if (pepperRef.current && !slots.black_pepper.running) {
      const s = THREE.MathUtils.lerp(pepperRef.current.scale.x, hoverScaleFor('black_pepper'), ease);
      pepperRef.current.scale.setScalar(s);
    }

    // 3. Independently step every active condiment add-to-skillet animation
    let desiredStreamColor: string | null = null;

    for (const id of ALL_CONDIMENTS) {
      const slot = slots[id];
      if (!slot.running) continue;

      slot.elapsed += dt;
      const u = Math.min(1, slot.elapsed / ANIM_DURATION);

      if (u >= 0.28 && u < 0.72) {
        desiredStreamColor = STREAM_COLORS[id];
      }
      if (u >= 0.52 && !slot.committed) {
        slot.committed = true;
        callbacksRef.current.onCondimentCommit(id);
      }

      if (u >= 1) {
        slot.running = false;
        resetPose(id);
        continue;
      }

      // Travel factor: 0 at rest -> 1 over skillet -> 0 back at rest
      let travel = 0;
      let arcLift = 0;
      if (u < 0.28) {
        const p = u / 0.28;
        travel = easeOutCubic(p);
        arcLift = Math.sin(p * Math.PI) * 0.14;
      } else if (u < 0.72) {
        travel = 1;
        arcLift = 0;
      } else {
        const p = (u - 0.72) / 0.28;
        travel = 1 - easeInOutCubic(p);
        arcLift = Math.sin(p * Math.PI) * 0.1;
      }

      const actionT = u < 0.28 ? 0 : u > 0.72 ? 1 : (u - 0.28) / 0.44;
      const actionEnv =
        u < 0.28 || u > 0.72 ? 0 : Math.sin(actionT * Math.PI);

      if (id === 'olive_oil' && oliveRef.current) {
        const rest = REST_POS.olive_oil;
        const tgt = POUR_TARGET.olive_oil;
        const swirlX = Math.sin(actionT * Math.PI * 2) * 0.025 * actionEnv;
        const swirlZ = Math.cos(actionT * Math.PI * 2) * 0.02 * actionEnv;
        oliveRef.current.position.set(
          THREE.MathUtils.lerp(rest[0], tgt[0], travel) + swirlX,
          THREE.MathUtils.lerp(rest[1], tgt[1], travel) + arcLift,
          THREE.MathUtils.lerp(rest[2], tgt[2], travel) + swirlZ
        );
        // Pour neck angled cleanly downward (~114 deg) toward skillet center
        oliveRef.current.rotation.set(0.12 * actionEnv, 0, -2.0 * actionEnv);
        oliveRef.current.scale.setScalar(1);
      } else if (id === 'chicken_stock' && stockRef.current) {
        const rest = REST_POS.chicken_stock;
        const tgt = POUR_TARGET.chicken_stock;
        stockRef.current.position.set(
          THREE.MathUtils.lerp(rest[0], tgt[0], travel),
          THREE.MathUtils.lerp(rest[1], tgt[1], travel) + arcLift,
          THREE.MathUtils.lerp(rest[2], tgt[2], travel)
        );
        // Aim pitcher spout (+X) cleanly over skillet and tip downward
        stockRef.current.rotation.set(
          0,
          THREE.MathUtils.lerp(-0.35, 0, travel),
          -1.18 * actionEnv
        );
        stockRef.current.scale.setScalar(1);
      } else if (id === 'lemon' && lemonHeroRef.current) {
        const bowlOrigin = REST_POS.lemon;
        const rest = LEMON_BOWL_LOCAL_REST;
        const tgtLocal: [number, number, number] = [
          POUR_TARGET.lemon[0] - bowlOrigin[0],
          POUR_TARGET.lemon[1] - bowlOrigin[1],
          POUR_TARGET.lemon[2] - bowlOrigin[2],
        ];
        const squeezePulse = Math.pow(Math.sin(actionT * Math.PI * 2), 2) * actionEnv;
        lemonHeroRef.current.position.set(
          THREE.MathUtils.lerp(rest[0], tgtLocal[0], travel),
          THREE.MathUtils.lerp(rest[1], tgtLocal[1], travel) + arcLift - squeezePulse * 0.022,
          THREE.MathUtils.lerp(rest[2], tgtLocal[2], travel)
        );
        lemonHeroRef.current.rotation.set(
          THREE.MathUtils.lerp(-0.18, 0.55, travel) + squeezePulse * 0.18,
          THREE.MathUtils.lerp(1.4, 0.25, travel),
          THREE.MathUtils.lerp(-0.32, 0.35, travel)
        );
        lemonHeroRef.current.scale.set(
          1 - squeezePulse * 0.16,
          1 + squeezePulse * 0.12,
          1 - squeezePulse * 0.16
        );
      } else if (id === 'kosher_salt' && saltRef.current) {
        const rest = REST_POS.kosher_salt;
        const tgt = POUR_TARGET.kosher_salt;
        const shakeWave = Math.sin(actionT * Math.PI * 6) * actionEnv;
        saltRef.current.position.set(
          THREE.MathUtils.lerp(rest[0], tgt[0], travel) + shakeWave * 0.018,
          THREE.MathUtils.lerp(rest[1], tgt[1], travel) + arcLift + shakeWave * 0.03,
          THREE.MathUtils.lerp(rest[2], tgt[2], travel)
        );
        saltRef.current.rotation.set(
          0.18 * actionEnv,
          THREE.MathUtils.lerp(0.2, 0, travel),
          -0.78 * actionEnv + shakeWave * 0.26
        );
        saltRef.current.scale.setScalar(1);
      } else if (id === 'black_pepper' && pepperRef.current) {
        const rest = REST_POS.black_pepper;
        const tgt = POUR_TARGET.black_pepper;
        const grindWave = Math.sin(actionT * Math.PI * 6) * actionEnv;
        pepperRef.current.position.set(
          THREE.MathUtils.lerp(rest[0], tgt[0], travel),
          THREE.MathUtils.lerp(rest[1], tgt[1], travel) + arcLift + Math.abs(grindWave) * 0.015,
          THREE.MathUtils.lerp(rest[2], tgt[2], travel)
        );
        pepperRef.current.rotation.set(0.26 * actionEnv, 0, -0.24 * actionEnv);
        pepperRef.current.scale.setScalar(1);
        if (pepperKnobRef.current) {
          pepperKnobRef.current.rotation.y = grindWave * 1.25;
        }
      }
    }

    if (desiredStreamColor !== currentStreamColorRef.current) {
      currentStreamColorRef.current = desiredStreamColor;
      callbacksRef.current.onCondimentStreamChange(desiredStreamColor);
    }
  });

  const makeHoverHandlers = (id: string, label: string) => ({
    onPointerOver: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      setHoveredItem(id);
      document.body.style.cursor = 'pointer';
      onHoverHint?.(label);
    },
    onPointerOut: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      setHoveredItem((cur) => (cur === id ? null : cur));
      document.body.style.cursor = 'auto';
      onHoverHint?.(null);
    },
  });

  const handleClickCondiment = (defId: StoveCondimentId) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onRequestAddCondiment(defId);
  };

  const handleClickSpiceRack = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onToggleSpiceRack();
  };

  return (
    <group>
      {/* ==================== COUNTERTOP CONDIMENT CADDY (Left of Range) ==================== */}
      <mesh position={[-0.73, 0.908, -0.09]} castShadow receiveShadow>
        <boxGeometry args={[0.42, 0.016, 0.56]} />
        <primitive object={darkWoodMat} attach="material" />
      </mesh>
      {/* Subtle brass rim accents along caddy ends */}
      <mesh position={[-0.73, 0.919, -0.365]} castShadow>
        <boxGeometry args={[0.4, 0.008, 0.01]} />
        <primitive object={brassMaterial} attach="material" />
      </mesh>
      <mesh position={[-0.73, 0.919, 0.185]} castShadow>
        <boxGeometry args={[0.4, 0.008, 0.01]} />
        <primitive object={brassMaterial} attach="material" />
      </mesh>

      {/* 1. OLIVE OIL BOTTLE (Click to pour +1 tbsp into skillet) */}
      <group
        ref={oliveRef}
        position={REST_POS.olive_oil}
        {...makeHoverHandlers(
          'olive_oil',
          stationActive
            ? 'Click Olive Oil to pour (+1 tbsp) into skillet'
            : 'Click Olive Oil to cook at the Stove'
        )}
        onClick={handleClickCondiment('olive_oil')}
      >
        <RealisticModel
          model="wine_bottles_01"
          onlyNodes={['wine_bottles_01_alsace']}
          hideMaterials={['wine_bottles_01_clearwater']}
          targetHeight={0.33}
          tintColor="#a8be3e"
          tintStrength={0.28}
          fallback={
            <>
              <mesh position={[0, 0.12, 0]} castShadow>
                <cylinderGeometry args={[0.045, 0.06, 0.22, 12]} />
                <meshPhysicalMaterial color="#6d8f3a" roughness={0.14} clearcoat={0.9} transparent opacity={0.88} />
              </mesh>
              <mesh position={[0, 0.27, 0]} castShadow>
                <cylinderGeometry args={[0.018, 0.03, 0.1, 10]} />
                <meshPhysicalMaterial color="#6d8f3a" roughness={0.14} clearcoat={0.9} />
              </mesh>
            </>
          }
        />
      </group>

      {/* 2. CHICKEN STOCK PITCHER (Click to pour +0.5 cup into skillet) */}
      <group
        ref={stockRef}
        position={REST_POS.chicken_stock}
        rotation={[0, -0.35, 0]}
        {...makeHoverHandlers(
          'chicken_stock',
          stationActive
            ? 'Click Chicken Stock pitcher to pour (+0.5 cup) into skillet'
            : 'Click Chicken Stock to cook at the Stove'
        )}
        onClick={handleClickCondiment('chicken_stock')}
      >
        <RealisticModel
          model="jug_01"
          targetHeight={0.22}
          fallback={
            <mesh position={[0, 0.11, 0]} castShadow>
              <cylinderGeometry args={[0.068, 0.074, 0.22, 12]} />
              <meshPhysicalMaterial color="#e6a947" roughness={0.2} clearcoat={0.75} />
            </mesh>
          }
        />
      </group>

      {/* 3. FRESH LEMON BOWL (Click to lift & squeeze +1 tbsp lemon juice into skillet) */}
      <group
        position={REST_POS.lemon}
        {...makeHoverHandlers(
          'lemon',
          stationActive
            ? 'Click Fresh Lemons to squeeze (+1 tbsp) into skillet'
            : 'Click Fresh Lemons to cook at the Stove'
        )}
        onClick={handleClickCondiment('lemon')}
      >
        <RealisticModel
          model="wooden_bowl_01"
          targetHeight={0.08}
          rotation={[0, -1.1, 0]}
          fallback={
            <mesh position={[0, 0.04, 0]} castShadow>
              <cylinderGeometry args={[0.11, 0.075, 0.08, 14]} />
              <primitive object={woodHandleMaterial} attach="material" />
            </mesh>
          }
        />
        {/* Resting second lemon */}
        <RealisticModel
          model="lemon"
          targetHeight={0.095}
          position={[-0.035, 0.03, -0.01]}
          rotation={[0.22, 0.35, 0.28]}
          fallback={
            <mesh position={[-0.03, 0.075, 0]} scale={[1.2, 0.9, 0.9]} castShadow>
              <dodecahedronGeometry args={[0.055, 1]} />
              <meshStandardMaterial color="#f7e868" roughness={0.4} />
            </mesh>
          }
        />
        {/* Hero animated lemon that lifts out & squeezes over skillet */}
        <group
          ref={lemonHeroRef}
          position={LEMON_BOWL_LOCAL_REST}
          rotation={[-0.18, 1.4, -0.32]}
        >
          <RealisticModel
            model="lemon"
            targetHeight={0.098}
            fallback={
              <mesh scale={[1.2, 0.9, 0.9]} castShadow>
                <dodecahedronGeometry args={[0.055, 1]} />
                <meshStandardMaterial color="#f7e868" roughness={0.4} />
              </mesh>
            }
          />
        </group>
      </group>

      {/* ==================== WALL-MOUNTED OPENABLE BISTRO SPICE RACK ==================== */}
      <group position={RACK_POS}>
        {/* Cabinet Back Panel, Sides, Top, Bottom & Middle Tier Shelf */}
        <mesh
          position={[0, 0, -0.068]}
          receiveShadow
          castShadow
          {...makeHoverHandlers(
            'spice_rack',
            spiceRackOpen
              ? 'Spice Rack open — click Salt or Pepper, or click frame to close'
              : 'Click Spice Rack to open & browse spices'
          )}
          onClick={handleClickSpiceRack}
        >
          <boxGeometry args={[0.56, 0.4, 0.018]} />
          <primitive object={darkWoodMat} attach="material" />
        </mesh>
        {/* Top crown molding */}
        <mesh
          position={[0, 0.205, 0.005]}
          castShadow
          receiveShadow
          {...makeHoverHandlers(
            'spice_rack',
            spiceRackOpen ? 'Click to close Spice Rack' : 'Click Spice Rack to open'
          )}
          onClick={handleClickSpiceRack}
        >
          <boxGeometry args={[0.6, 0.026, 0.165]} />
          <primitive object={woodMaterial} attach="material" />
        </mesh>
        {/* Brass "SPICES" nameplate bar on crown */}
        <mesh position={[0, 0.205, 0.09]} castShadow>
          <boxGeometry args={[0.16, 0.018, 0.006]} />
          <primitive object={brassMaterial} attach="material" />
        </mesh>
        {/* Bottom shelf (holds active spices: Salt & Pepper) */}
        <mesh position={[0, -0.185, 0.0]} castShadow receiveShadow>
          <boxGeometry args={[0.56, 0.022, 0.15]} />
          <primitive object={woodMaterial} attach="material" />
        </mesh>
        {/* Upper tier shelf (future spices expansion row!) */}
        <mesh position={[0, 0.01, -0.008]} castShadow receiveShadow>
          <boxGeometry args={[0.52, 0.018, 0.125]} />
          <primitive object={woodMaterial} attach="material" />
        </mesh>
        {/* Brass guard rail on upper shelf */}
        <mesh position={[0, 0.045, 0.048]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.004, 0.004, 0.51, 8]} />
          <primitive object={brassMaterial} attach="material" />
        </mesh>
        {/* Left & Right cabinet walls */}
        <mesh position={[-0.27, 0, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.022, 0.39, 0.15]} />
          <primitive object={woodMaterial} attach="material" />
        </mesh>
        <mesh position={[0.27, 0, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.022, 0.39, 0.15]} />
          <primitive object={woodMaterial} attach="material" />
        </mesh>

        {/* Upper Tier Decorative Empty Glass Vials (ready for future spices!) */}
        {[-0.175, -0.06, 0.06, 0.175].map((x, idx) => (
          <group
            key={idx}
            position={[x, 0.02, -0.005]}
            {...makeHoverHandlers(
              'spice_rack',
              'Empty spice jar slot — more spices coming soon!'
            )}
            onClick={handleClickSpiceRack}
          >
            <mesh position={[0, 0.052, 0]}>
              <cylinderGeometry args={[0.026, 0.028, 0.104, 12]} />
              <primitive object={glassJarMat} attach="material" />
            </mesh>
            <mesh position={[0, 0.112, 0]} castShadow>
              <cylinderGeometry args={[0.02, 0.018, 0.024, 10]} />
              <primitive object={corkMat} attach="material" />
            </mesh>
          </group>
        ))}

        {/* LEFT HINGED BISTRO GLASS DOOR */}
        <group
          ref={leftDoorRef}
          position={[-0.268, 0, 0.076]}
          {...makeHoverHandlers(
            'spice_rack',
            spiceRackOpen ? 'Click door to close Spice Rack' : 'Click Spice Rack to open'
          )}
          onClick={handleClickSpiceRack}
        >
          {/* Door outer frame rails (width 0.266) */}
          <mesh position={[0.133, 0.178, 0]} castShadow>
            <boxGeometry args={[0.266, 0.022, 0.016]} />
            <primitive object={woodMaterial} attach="material" />
          </mesh>
          <mesh position={[0.133, -0.178, 0]} castShadow>
            <boxGeometry args={[0.266, 0.022, 0.016]} />
            <primitive object={woodMaterial} attach="material" />
          </mesh>
          <mesh position={[0.011, 0, 0]} castShadow>
            <boxGeometry args={[0.022, 0.378, 0.016]} />
            <primitive object={woodMaterial} attach="material" />
          </mesh>
          <mesh position={[0.255, 0, 0]} castShadow>
            <boxGeometry args={[0.022, 0.378, 0.016]} />
            <primitive object={woodMaterial} attach="material" />
          </mesh>
          {/* Clear glass pane */}
          <mesh position={[0.133, 0, 0]}>
            <planeGeometry args={[0.225, 0.335]} />
            <primitive object={rackGlassMat} attach="material" />
          </mesh>
          {/* Brushed brass knob */}
          <mesh position={[0.242, -0.02, 0.018]} castShadow>
            <sphereGeometry args={[0.012, 10, 10]} />
            <primitive object={brassMaterial} attach="material" />
          </mesh>
        </group>

        {/* RIGHT HINGED BISTRO GLASS DOOR */}
        <group
          ref={rightDoorRef}
          position={[0.268, 0, 0.076]}
          {...makeHoverHandlers(
            'spice_rack',
            spiceRackOpen ? 'Click door to close Spice Rack' : 'Click Spice Rack to open'
          )}
          onClick={handleClickSpiceRack}
        >
          <mesh position={[-0.133, 0.178, 0]} castShadow>
            <boxGeometry args={[0.266, 0.022, 0.016]} />
            <primitive object={woodMaterial} attach="material" />
          </mesh>
          <mesh position={[-0.133, -0.178, 0]} castShadow>
            <boxGeometry args={[0.266, 0.022, 0.016]} />
            <primitive object={woodMaterial} attach="material" />
          </mesh>
          <mesh position={[-0.011, 0, 0]} castShadow>
            <boxGeometry args={[0.022, 0.378, 0.016]} />
            <primitive object={woodMaterial} attach="material" />
          </mesh>
          <mesh position={[-0.255, 0, 0]} castShadow>
            <boxGeometry args={[0.022, 0.378, 0.016]} />
            <primitive object={woodMaterial} attach="material" />
          </mesh>
          <mesh position={[-0.133, 0, 0]}>
            <planeGeometry args={[0.225, 0.335]} />
            <primitive object={rackGlassMat} attach="material" />
          </mesh>
          <mesh position={[-0.242, -0.02, 0.018]} castShadow>
            <sphereGeometry args={[0.012, 10, 10]} />
            <primitive object={brassMaterial} attach="material" />
          </mesh>
        </group>
      </group>

      {/* 4. KOSHER SALT STONEWARE CROCK (Inside Spice Rack -> glides out & shakes over skillet!) */}
      <group
        ref={saltRef}
        position={REST_POS.kosher_salt}
        rotation={[0, 0.2, 0]}
        {...makeHoverHandlers(
          'kosher_salt',
          spiceRackOpen
            ? 'Click Kosher Salt to sprinkle (+0.5 tsp) into skillet'
            : 'Click Spice Rack to open and grab Kosher Salt'
        )}
        onClick={(e) => {
          e.stopPropagation();
          if (!spiceRackOpen) {
            onToggleSpiceRack();
          } else {
            onRequestAddCondiment('kosher_salt');
          }
        }}
      >
        <RealisticModel
          model="ceramic_pot"
          targetHeight={0.11}
          fallback={
            <mesh position={[0, 0.055, 0]} castShadow>
              <cylinderGeometry args={[0.048, 0.054, 0.11, 12]} />
              <primitive object={creamCeramicMaterial} attach="material" />
            </mesh>
          }
        />
      </group>

      {/* 5. BLACK PEPPER WOODEN MILL (Inside Spice Rack -> glides out & grinds over skillet!) */}
      <group
        ref={pepperRef}
        position={REST_POS.black_pepper}
        {...makeHoverHandlers(
          'black_pepper',
          spiceRackOpen
            ? 'Click Black Pepper mill to grind (+0.5 tsp) into skillet'
            : 'Click Spice Rack to open and grab Black Pepper'
        )}
        onClick={(e) => {
          e.stopPropagation();
          if (!spiceRackOpen) {
            onToggleSpiceRack();
          } else {
            onRequestAddCondiment('black_pepper');
          }
        }}
      >
        {/* Turned walnut pepper mill base & waist */}
        <mesh position={[0, 0.025, 0]} castShadow>
          <cylinderGeometry args={[0.028, 0.034, 0.05, 14]} />
          <primitive object={darkWoodMat} attach="material" />
        </mesh>
        <mesh position={[0, 0.082, 0]} castShadow>
          <cylinderGeometry args={[0.022, 0.028, 0.068, 14]} />
          <primitive object={darkWoodMat} attach="material" />
        </mesh>
        {/* Brass collar ring */}
        <mesh position={[0, 0.118, 0]} castShadow>
          <cylinderGeometry args={[0.024, 0.024, 0.008, 14]} />
          <primitive object={brassMaterial} attach="material" />
        </mesh>
        {/* Rotating top grinder head & brass finial nut */}
        <group ref={pepperKnobRef} position={[0, 0.145, 0]}>
          <mesh castShadow>
            <sphereGeometry args={[0.027, 14, 12]} />
            <primitive object={darkWoodMat} attach="material" />
          </mesh>
          <mesh position={[0, 0.03, 0]} castShadow>
            <cylinderGeometry args={[0.007, 0.009, 0.012, 10]} />
            <primitive object={brassMaterial} attach="material" />
          </mesh>
        </group>
      </group>
    </group>
  );
};
