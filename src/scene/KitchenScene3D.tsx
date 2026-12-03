import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Environment, Lightformer } from '@react-three/drei';
import {
  Bloom,
  EffectComposer,
  N8AO,
  ToneMapping,
  Vignette,
} from '@react-three/postprocessing';
import { EffectComposer as EffectComposerImpl, ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { useStoreWithEqualityFn } from 'zustand/traditional';
import {
  createFillLight,
  createMaterial,
  createRoundedBox,
  createSkyGradient,
  createSunLight,
  MaterialPreset,
} from '../vendor/VisualKit.js';
import {
  EmitterShape,
  ParticleAppearance,
  ParticleBlending,
  ParticleSystem,
} from '../vendor/VfxKit.js';
import { FeedbackController } from '../vendor/GameFeel.js';
import { KitchenItem, StationId } from '../sim/types';
import { computeVesselEmulsion, getHeatIntensity } from '../sim/engine';
import { INGREDIENTS } from '../sim/ingredients';
import { kitchenAudio } from '../audio/kitchenAudio';
import { useKitchenStore } from '../store/useKitchenStore';
import { LightingMood, useUiStore } from '../store/useUiStore';
import { FoodMesh3D } from './FoodMesh3D';
import { ChefBladeGeometry } from './ChefBlade';
import { RealisticModel } from './RealisticModels';
import { createBistroKitchenMaterials } from './KitchenMaterials';
import { BistroRange3D } from './BistroRange3D';
import { SkilletStirSystem } from './SkilletStirSystem';
import { PlatedDish3D } from './PlatedDish3D';
import { StoveCondiments3D, StoveCondimentId } from './StoveCondiments3D';

import { PantryBasket, PrepIngredient } from './IngredientStations';

export type { LightingMood };

export interface SceneStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  entities: number;
  tick: number;
}

export interface KitchenScene3DProps {
  onCaptureReady?: (fn: () => string) => void;
  onStatsUpdate?: (stats: SceneStats) => void;
}

function computeVesselSizzle(
  vessel: { items: KitchenItem[]; temperatureC: number },
  weight = 1
): number {
  if (vessel.items.length === 0 || vessel.temperatureC < 85) return 0;
  const tempRatio = THREE.MathUtils.clamp((vessel.temperatureC - 85) / (245 - 85), 0, 1);
  return tempRatio * weight;
}

function itemsVisualEqual(a: KitchenItem[], b: KitchenItem[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].id !== b[i].id ||
      a[i].defId !== b[i].defId ||
      a[i].cutStyle !== b[i].cutStyle ||
      a[i].stage !== b[i].stage
    ) {
      return false;
    }
  }
  return true;
}

interface OvenItemLayoutEntry {
  item: KitchenItem;
  position: [number, number, number];
  scale: number;
  liquidIndex?: number;
  maxLiquidRadius?: number;
}

function isOvenLiquidPuddle(item: KitchenItem): boolean {
  return (
    item.defId === 'olive_oil' ||
    item.defId === 'chicken_stock' ||
    item.defId === 'lemon' ||
    (item.defId === 'butter' && item.stage !== 'raw')
  );
}

/**
 * Arranges baking-dish contents inside the 0.56 x 0.36m dish: liquids pool at the
 * center with layered y-offsets and clamped radii, seasonings sprinkle over top,
 * and solid items form a centered 2D grid.
 */
function computeOvenItemLayout(ovenItems: KitchenItem[]): OvenItemLayoutEntry[] {
  const solids = ovenItems.filter(
    (item) =>
      !isOvenLiquidPuddle(item) &&
      item.defId !== 'kosher_salt' &&
      item.defId !== 'black_pepper'
  );
  const solidCount = solids.length;
  const cols =
    solidCount <= 3
      ? Math.max(1, solidCount)
      : solidCount === 4
        ? 2
        : Math.min(4, Math.ceil(Math.sqrt(solidCount * 1.45)));
  const rows = Math.max(1, Math.ceil(solidCount / cols));
  const maxSpanX = 0.3;
  const maxSpanZ = 0.14;
  const stepX = cols > 1 ? Math.min(0.115, maxSpanX / (cols - 1)) : 0;
  const stepZ = rows > 1 ? Math.min(0.09, maxSpanZ / (rows - 1)) : 0;
  const solidScale =
    solidCount <= 2
      ? 0.72
      : solidCount <= 4
        ? 0.62
        : Math.max(0.42, 0.56 - (solidCount - 5) * 0.03);

  let liquidIdx = 0;
  let solidIdx = 0;

  return ovenItems.map((item) => {
    if (isOvenLiquidPuddle(item)) {
      const entry: OvenItemLayoutEntry = {
        item,
        position: [0, 0.095, 0],
        scale: 1,
        liquidIndex: liquidIdx,
        maxLiquidRadius: 0.14,
      };
      liquidIdx += 1;
      return entry;
    }

    if (item.defId === 'kosher_salt' || item.defId === 'black_pepper') {
      return {
        item,
        position: [0, 0.1, 0],
        scale: 0.55,
      };
    }

    const row = Math.floor(solidIdx / cols);
    const col = solidIdx % cols;
    const itemsInRow = row === rows - 1 ? solidCount - row * cols : cols;
    const gx = (col - (itemsInRow - 1) * 0.5) * stepX;
    const gz = (row - (rows - 1) * 0.5) * stepZ;
    solidIdx += 1;

    return {
      item,
      position: [gx, 0.097, gz],
      scale: solidScale,
    };
  });
}

const CAMERA_PRESETS: Record<
  StationId,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  pantry: { pos: [-2.75, 1.56, 1.74], target: [-2.75, 1.14, -0.22] },
  prep: { pos: [-0.95, 2.04, 1.15], target: [-0.95, 0.94, 0.02] },
  stove: { pos: [0.74, 1.76, 1.44], target: [0.72, 1.03, -0.12] },
  oven: { pos: [0.95, 0.78, 1.48], target: [0.95, 0.58, -0.08] },
  plating: { pos: [2.85, 1.66, 0.98], target: [2.85, 0.94, 0.02] },
  recipe_book: { pos: [0.15, 2.25, 3.35], target: [0.35, 1.15, -0.2] },
};

// Elevated bird's-eye POV looking directly down into the open Sage Stockpot
const STOVE_POT_CAMERA = {
  pos: [1.14, 2.08, 0.36] as [number, number, number],
  target: [1.18, 0.98, -0.28] as [number, number, number],
};

const HOME_CAMERA = {
  pos: [-0.15, 2.15, 3.65] as [number, number, number],
  target: [0.1, 1.15, -0.25] as [number, number, number],
};

interface InteractivePropProps {
  label: string;
  position?: [number, number, number];
  hoverScale?: number;
  interactive?: boolean;
  onHoverHint?: (hint: string | null) => void;
  onActivate?: () => void;
  children: React.ReactNode;
}

const InteractiveProp: React.FC<InteractivePropProps> = ({
  label,
  position = [0, 0, 0],
  hoverScale = 1.09,
  interactive = true,
  onHoverHint,
  onActivate,
  children,
}) => {
  const [hovered, setHovered] = useState(false);
  const pop = useRef(0);
  const groupRef = useRef<THREE.Group>(null);

  useFrame((_, rawDelta) => {
    if (!groupRef.current) return;
    const target = hovered && interactive ? hoverScale : 1;
    if (!pop.current && groupRef.current.scale.x === target) return;
    const dt = Math.min(rawDelta, 0.1);
    const scale = THREE.MathUtils.damp(groupRef.current.scale.x, target + 0.12 * pop.current, 14, dt);
    groupRef.current.scale.setScalar(Math.abs(scale - target) < 0.0001 ? target : scale);
    pop.current = Math.max(0, pop.current - dt * 5);
  });

  useEffect(() => {
    if (!interactive && hovered) {
      setHovered(false);
      document.body.style.cursor = 'auto';
    }
  }, [interactive, hovered]);

  useEffect(() => {
    return () => {
      if (hovered) {
        document.body.style.cursor = 'auto';
      }
    };
  }, [hovered]);

  const handleOver = (e: ThreeEvent<PointerEvent>) => {
    if (!interactive) return;
    e.stopPropagation();
    setHovered(true);
    document.body.style.cursor = 'pointer';
    onHoverHint?.(label);
  };

  const handleOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (hovered) {
      setHovered(false);
      document.body.style.cursor = 'auto';
      onHoverHint?.(null);
    }
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (!interactive) return;
    e.stopPropagation();
    pop.current = 1;
    onActivate?.();
  };

  return (
    <group
      ref={groupRef}
      position={position}
      onPointerOver={handleOver}
      onPointerOut={handleOut}
      onClick={handleClick}
    >
      {children}
      {hovered && (
        <mesh position={[0, 0.008, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.09, 0.125, 20]} />
          <meshBasicMaterial color="#ffd66b" transparent opacity={0.85} side={THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  );
};

function applyBoxWorldUvs(
  geometry: THREE.BufferGeometry,
  uvScale: number,
  rotateGrainAlongX: boolean
): void {
  const pos = geometry.attributes.position;
  const nor = geometry.attributes.normal;
  const uv = geometry.attributes.uv;
  if (!pos || !nor || !uv) return;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    let u = 0;
    let v = 0;
    if (ay >= ax && ay >= az) {
      // Top/bottom face: if texture grain runs along V, map X->V and Z->U so planks run left-to-right!
      u = (rotateGrainAlongX ? z : x) * uvScale;
      v = (rotateGrainAlongX ? x : z) * uvScale;
    } else if (az >= ax && az >= ay) {
      u = (rotateGrainAlongX ? y : x) * uvScale;
      v = (rotateGrainAlongX ? x : y) * uvScale;
    } else {
      u = (rotateGrainAlongX ? y : z) * uvScale;
      v = (rotateGrainAlongX ? z : y) * uvScale;
    }
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
}

// Shared placeholder material so createRoundedBox builds geometry without allocating a default material
const ROUNDED_BLOCK_TEMP_MATERIAL = new THREE.MeshBasicMaterial();

const RoundedBlock: React.FC<{
  width: number;
  height: number;
  depth: number;
  radius?: number;
  preset?: string;
  color?: THREE.ColorRepresentation;
  material?: THREE.Material;
  uvScale?: number;
  rotateGrainAlongX?: boolean;
  position?: [number, number, number];
  rotation?: [number, number, number];
  castShadow?: boolean;
  receiveShadow?: boolean;
}> = ({
  width,
  height,
  depth,
  radius = 0.04,
  preset = MaterialPreset.WOOD,
  color = 0xffffff,
  material,
  uvScale,
  rotateGrainAlongX = false,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  castShadow = true,
  receiveShadow = true,
}) => {
  // Keep geometry independent of material/mood so toggling mood never rebuilds meshes
  const geometry = useMemo(() => {
    const m = createRoundedBox({
      width,
      height,
      depth,
      radius,
      segments: 2,
      material: ROUNDED_BLOCK_TEMP_MATERIAL,
    });
    if (typeof uvScale === 'number' && uvScale > 0) {
      applyBoxWorldUvs(m.geometry, uvScale, rotateGrainAlongX);
    }
    return m.geometry;
  }, [width, height, depth, radius, uvScale, rotateGrainAlongX]);

  const ownedMaterial = useMemo(() => {
    if (material) return null;
    return createMaterial(preset, { color });
  }, [material, preset, color]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  useEffect(() => {
    return () => {
      ownedMaterial?.dispose();
    };
  }, [ownedMaterial]);

  return (
    <mesh
      geometry={geometry}
      material={material ?? ownedMaterial ?? ROUNDED_BLOCK_TEMP_MATERIAL}
      position={position}
      rotation={rotation}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
    />
  );
};

function CuttingBoard() {
  return (
    <RealisticModel
      model="wooden_cutting_board"
      fitBox={[0.76, 0.055, 0.52]}
      position={[0, 0.002, 0]}
      fallback={
        <RoundedBlock
          width={0.76}
          height={0.055}
          depth={0.54}
          radius={0.022}
          preset={MaterialPreset.WOOD}
          color={0xc99660}
          position={[0, 0.028, 0]}
        />
      }
    />
  );
}

const MOOD_LIGHTING: Record<
  LightingMood,
  {
    sunDirection: [number, number, number];
    sunColor: number;
    sunIntensity: number;
    skySunColor: number;
    zenith: number;
    horizon: number;
    ground: number;
    fillSky: number;
    fillGround: number;
    fillIntensity: number;
    interiorColor: string;
    interiorIntensity: number;
    envIntensity: number;
    envBg: string;
    envTopColor: string;
    envTopIntensity: number;
    envKeyColor: string;
    envKeyIntensity: number;
    envKeyPos: [number, number, number];
    envFrontColor: string;
    envFrontIntensity: number;
    envBounceColor: string;
    envBounceIntensity: number;
  }
> = {
  morning: {
    sunDirection: [-0.35, 0.38, -0.85],
    sunColor: 0xfff5e4,
    sunIntensity: 2.15,
    skySunColor: 0xfff8df,
    zenith: 0x6eaee6,
    horizon: 0xfff0d9,
    ground: 0xead7c3,
    fillSky: 0xdbeeff,
    fillGround: 0x8a6d56,
    fillIntensity: 0.78,
    interiorColor: '#fff7e8',
    interiorIntensity: 1.35,
    envIntensity: 0.78,
    envBg: '#c8ddf0',
    envTopColor: '#e8f4ff',
    envTopIntensity: 1.8,
    envKeyColor: '#fff4e0',
    envKeyIntensity: 2.5,
    envKeyPos: [-3.5, 2.8, -5],
    envFrontColor: '#fff7eb',
    envFrontIntensity: 1.1,
    envBounceColor: '#c7976f',
    envBounceIntensity: 0.65,
  },
  golden_hour: {
    sunDirection: [0.45, 0.22, -0.86],
    sunColor: 0xffbe7b,
    sunIntensity: 2.35,
    skySunColor: 0xffcf77,
    zenith: 0x4b4276,
    horizon: 0xffa66b,
    ground: 0xb3745b,
    fillSky: 0xffd1a9,
    fillGround: 0x5c3e32,
    fillIntensity: 0.68,
    interiorColor: '#ffd09c',
    interiorIntensity: 1.5,
    envIntensity: 0.72,
    envBg: '#7b6075',
    envTopColor: '#a89bd4',
    envTopIntensity: 1.15,
    envKeyColor: '#ffb86c',
    envKeyIntensity: 3.1,
    envKeyPos: [4.0, 2.0, -5],
    envFrontColor: '#ffd5a8',
    envFrontIntensity: 1.35,
    envBounceColor: '#a65e40',
    envBounceIntensity: 0.85,
  },
};

const KitchenWorldInner: React.FC<KitchenScene3DProps> = ({
  onCaptureReady,
  onStatsUpdate,
}) => {
  // Narrow structural & UI selectors; continuous values live in useFrame via getState()
  const screen = useUiStore((s) => s.screen);
  const mood = useUiStore((s) => s.mood);
  const dockOpen = useUiStore((s) => s.dockOpen);
  const spiceRackOpen = useUiStore((s) => s.spiceRackOpen);

  const rawStation = useKitchenStore((s) => s.station);
  const activeStoveVessel = useKitchenStore((s) => s.activeStoveVessel);
  const basket = useKitchenStore((s) => s.basket);
  const activePrepId = useKitchenStore((s) => s.activePrepId);
  const panItems = useStoreWithEqualityFn(
    useKitchenStore,
    (s) => s.vessels.pan.items,
    itemsVisualEqual
  );
  const potItems = useStoreWithEqualityFn(
    useKitchenStore,
    (s) => s.vessels.pot.items,
    itemsVisualEqual
  );
  const ovenItems = useStoreWithEqualityFn(
    useKitchenStore,
    (s) => s.vessels.oven.items,
    itemsVisualEqual
  );
  const potMixStep = useKitchenStore((s) =>
    Math.round(s.vessels.pot.mixProgress * 10)
  );
  const potHasBurnt = useKitchenStore((s) => s.vessels.pot.hasBurntBits);
  const condimentAnimRequest = useKitchenStore((s) => s.condimentAnimRequest);

  const isHomeOverview = screen === 'home';
  const isCreative = screen === 'creative';
  const station: StationId = screen === 'recipe_book' ? 'recipe_book' : rawStation;
  const activePrepItem = useMemo(
    () => basket.find((b) => b.id === activePrepId) ?? basket[0] ?? null,
    [basket, activePrepId]
  );

  const onHoverHint = useCallback((hint: string | null) => {
    if (useUiStore.getState().screen === 'creative') {
      useUiStore.getState().setHoverHint(hint);
    } else if (hint === null) {
      useUiStore.getState().setHoverHint(null);
    }
  }, []);

  const onClickPantryItem = useCallback((defId: string) => {
    if (useUiStore.getState().screen !== 'creative') return;
    useKitchenStore.getState().toggleBasketItem(defId);
  }, []);

  const onRemoveBasketItem = useCallback((itemId: string) => {
    if (useUiStore.getState().screen !== 'creative') return;
    useKitchenStore.getState().discardBasketItem(itemId);
  }, []);

  const onClickCuttingBoard = useCallback(() => {
    if (useUiStore.getState().screen !== 'creative') return;
    const k = useKitchenStore.getState();
    if (k.station !== 'prep') {
      k.setStation('prep');
      return;
    }
    const active = k.basket.find((b) => b.id === k.activePrepId) ?? k.basket[0] ?? null;
    if (!active) {
      useUiStore.getState().showToast('Basket is empty — click 3D ingredients in the Pantry first!');
      k.setStation('pantry');
      return;
    }
    const def = INGREDIENTS[active.defId];
    if (!def || def.allowedCuts.length <= 1) {
      useUiStore.getState().showToast(`${def?.name} doesn't need chopping — click the Skillet to drop it in!`);
      return;
    }
    if (chopAnimRef.current > 0) return;
    const idx = def.allowedCuts.indexOf(active.cutStyle);
    const nextCut = def.allowedCuts[(idx + 1) % def.allowedCuts.length];
    k.chopItem(active.id, nextCut);
    useUiStore.getState().showToast(`Chopped ${def.name}: ${nextCut}`);
  }, []);

  const onClickSkillet = useCallback(() => {
    if (useUiStore.getState().screen !== 'creative') return;
    const k = useKitchenStore.getState();
    k.setActiveStoveVessel('pan');
    if (k.station !== 'stove') {
      k.setStation('stove');
      return;
    }
    const active = k.basket.find((b) => b.id === k.activePrepId) ?? k.basket[0] ?? null;
    if (active) {
      k.sendToVessel(active.id, 'pan');
    } else if (k.vessels.pan.items.length > 0) {
      k.stir('pan');
    } else {
      useUiStore.getState().showToast('Skillet is empty — grab ingredients in the Pantry or click Olive Oil / Spices!');
    }
  }, []);

  const onClickPot = useCallback(() => {
    const ui = useUiStore.getState();
    if (ui.screen !== 'creative') return;
    const k = useKitchenStore.getState();
    const active = k.basket.find((b) => b.id === k.activePrepId) ?? k.basket[0] ?? null;

    if (k.station !== 'stove') {
      if (active && (k.station === 'prep' || k.station === 'pantry')) {
        k.sendToVessel(active.id, 'pot');
        return;
      }
      k.setActiveStoveVessel('pot');
      k.setStation('stove');
      return;
    }

    if (k.activeStoveVessel !== 'pot') {
      k.setActiveStoveVessel('pot');
      if (active) {
        k.sendToVessel(active.id, 'pot');
      } else {
        ui.showToast('Selected Sage Stockpot');
      }
      return;
    }

    if (active) {
      k.sendToVessel(active.id, 'pot');
    } else if (k.vessels.pot.items.length > 0) {
      k.stir('pot');
    } else {
      ui.showToast('Sage Stockpot is empty — grab ingredients or pour stock here!');
    }
  }, []);

  const onClickBurnerKnob = useCallback((vessel: 'pan' | 'pot') => {
    if (useUiStore.getState().screen !== 'creative') return;
    useKitchenStore.getState().cycleBurnerKnob(vessel);
  }, []);

  const onClickOven = useCallback(() => {
    if (useUiStore.getState().screen !== 'creative') return;
    const k = useKitchenStore.getState();
    if (k.station !== 'oven') {
      k.setStation('oven');
      return;
    }
    const active = k.basket.find((b) => b.id === k.activePrepId) ?? k.basket[0] ?? null;
    if (active) {
      k.sendToVessel(active.id, 'baking_dish');
      return;
    }
    k.cycleOvenTemp();
  }, []);

  const onClickPlate = useCallback(() => {
    if (useUiStore.getState().screen !== 'creative') return;
    const k = useKitchenStore.getState();
    if (k.vessels.pan.items.length > 0) {
      k.plateFromVessel('pan');
    } else if (k.vessels.pot.items.length > 0) {
      k.plateFromVessel('pot');
    } else if (k.vessels.oven.items.length > 0) {
      k.plateFromVessel('baking_dish');
    } else {
      k.setStation('plating');
    }
  }, []);

  const onToggleSpiceRack = useCallback(() => {
    if (useUiStore.getState().screen !== 'creative') return;
    const k = useKitchenStore.getState();
    if (k.station !== 'stove') {
      k.setStation('stove');
      useUiStore.getState().setSpiceRackOpen(true);
      return;
    }
    kitchenAudio.playDialClick();
    useUiStore.getState().toggleSpiceRack();
  }, []);

  const onRequestStoveCondiment = useCallback((defId: StoveCondimentId) => {
    if (useUiStore.getState().screen !== 'creative') return;
    useKitchenStore.getState().requestStoveCondiment(defId);
  }, []);

  const onCondimentStreamChange = useCallback((color: string | null) => {
    const k = useKitchenStore.getState();
    if (color) k.startPour('pan', color);
    else k.endPour();
  }, []);

  const onCondimentCommit = useCallback((defId: StoveCondimentId) => {
    useKitchenStore.getState().commitStoveCondiment(defId);
  }, []);

  const { camera, gl, scene, size } = useThree();
  const compactPrep = size.width <= 900 && (station === 'prep' || station === 'pantry') && !isHomeOverview;
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    if (compactPrep && dockOpen) {
      camera.setViewOffset(size.width, size.height, 0, size.height * 0.18, size.width, size.height);
    } else {
      camera.clearViewOffset();
    }
  }, [camera, compactPrep, dockOpen, size.width, size.height]);
  const lookAtCurrent = useRef(new THREE.Vector3(-0.72, 0.94, 0.02));
  const targetPos = useRef(new THREE.Vector3());
  const targetLook = useRef(new THREE.Vector3());

  const knifeGroupRef = useRef<THREE.Group>(null);
  const preCutGroupRef = useRef<THREE.Group>(null);
  const postCutGroupRef = useRef<THREE.Group>(null);
  const cutPopRef = useRef(0);
  const lastContactTime = useRef(-Infinity);
  const contactPulseRef = useRef(useKitchenStore.getState().chopSeq);
  const chopItemId = useRef<string | undefined>(undefined);
  const chopAnimRef = useRef(0);
  const lastChopSeqRef = useRef(useKitchenStore.getState().chopSeq);
  const lastStirSeqRef = useRef(useKitchenStore.getState().stirSeq);
  const lastFeelSeqRef = useRef(useKitchenStore.getState().feelSeq);

  const panHeatMeshRef = useRef<THREE.Mesh>(null);
  const panHeatMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const potHeatMeshRef = useRef<THREE.Mesh>(null);
  const potHeatMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const panCharMeshRef = useRef<THREE.Mesh>(null);
  const panCharMatRef = useRef<THREE.MeshStandardMaterial>(null);

  const composerRef = useRef<EffectComposerImpl>(null);
  const feedbackRef = useRef<FeedbackController | null>(null);
  const statsAccumRef = useRef({ frames: 0, elapsed: 0, tick: 0 });
  const homeAngleRef = useRef(0);
  const [, setContactShadowTick] = useState(0);

  // Re-bake ContactShadows once after initial GLTF models finish mounting
  useEffect(() => {
    const timer = window.setTimeout(() => setContactShadowTick((n) => n + 1), 650);
    return () => window.clearTimeout(timer);
  }, []);

  // GameFeel FeedbackController
  useEffect(() => {
    const fb = new FeedbackController({ intensity: 0.7 });
    feedbackRef.current = fb;
    return () => {
      fb.dispose();
      feedbackRef.current = null;
    };
  }, []);

  // Register screenshot capture callback (renders through EffectComposer so AgX + AO are preserved)
  useEffect(() => {
    onCaptureReady?.(() => {
      try {
        if (composerRef.current) {
          const prevAutoClear = gl.autoClear;
          gl.autoClear = true;
          composerRef.current.render(0);
          gl.autoClear = prevAutoClear;
        } else {
          gl.render(scene, camera);
        }
        return gl.domElement.toDataURL('image/jpeg', 0.85);
      } catch {
        return '';
      }
    });
  }, [gl, scene, camera, onCaptureReady]);

  const lighting = MOOD_LIGHTING[mood];

  // Lighting powered by OpenGame VisualKit (sun direction aligned with skyDome disc)
  const sunLight = useMemo(() => {
    const sunTarget = { x: 0.1, y: 0.9, z: -0.1 };
    const dir = new THREE.Vector3(...lighting.sunDirection).normalize();
    const light = createSunLight({
      color: lighting.sunColor,
      intensity: lighting.sunIntensity,
      position: {
        x: sunTarget.x + dir.x * 10,
        y: sunTarget.y + dir.y * 10,
        z: sunTarget.z + dir.z * 10,
      },
      target: sunTarget,
      radius: 3.6,
      mapSize: 2048,
    });
    light.shadow.camera.left = -3.8;
    light.shadow.camera.right = 3.8;
    light.shadow.camera.top = 2.4;
    light.shadow.camera.bottom = -2.2;
    light.shadow.camera.near = 2.0;
    light.shadow.camera.far = 18.0;
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.normalBias = 0.012;
    light.shadow.bias = -0.00015;
    return light;
  }, [lighting]);

  const fillLight = useMemo(
    () =>
      createFillLight({
        skyColor: lighting.fillSky,
        groundColor: lighting.fillGround,
        intensity: lighting.fillIntensity,
      }),
    [lighting]
  );

  const skyDome = useMemo(() => {
    const dome = createSkyGradient({
      radius: 60,
      sunDirection: lighting.sunDirection,
      zenith: lighting.zenith,
      horizon: lighting.horizon,
      ground: lighting.ground,
      sunColor: lighting.skySunColor,
      cloudCoverage: 0.42,
    });
    // The sky shader writes far-plane depth. Draw it behind the opaque
    // kitchen so covered pixels skip the procedural cloud shader.
    dome.renderOrder = 1000;
    (dome.material as THREE.ShaderMaterial).depthTest = true;
    return dome;
  }, [lighting]);

  // Warm French Bistro CC0 PBR material suite (Poly Haven + ambientCG)
  const bistroMats = useMemo(() => createBistroKitchenMaterials(mood), [mood]);

  const mats = useMemo(() => {
    return {
      castIron: createMaterial(MaterialPreset.GUNMETAL, {
        color: 0x2e2c30,
        roughness: 0.46,
      }),
      copper: createMaterial(MaterialPreset.METAL, {
        color: 0xd97d54,
        roughness: 0.24,
      }),
      sageEnamel: createMaterial(MaterialPreset.PAINTED_METAL, {
        color: 0x7bc5a3,
      }),
      creamCeramic: createMaterial(MaterialPreset.PLASTIC, {
        color: 0xfffaf2,
        roughness: 0.26,
        clearcoat: 0.85,
      }),
      terracotta: createMaterial(MaterialPreset.STONE, {
        color: 0xc96243,
        roughness: 0.65,
      }),
      woodHandle: createMaterial(MaterialPreset.WOOD, {
        color: 0xa66e46,
      }),
      steelBlade: createMaterial(MaterialPreset.METAL, {
        color: 0xdde5ee,
        roughness: 0.18,
      }),
    };
  }, []);

  // Pooled GPU ParticleSystems from OpenGame VfxKit.js
  const particlePools = useRef<Record<'steam' | 'smoke' | 'caramel' | 'pour', ParticleSystem> | null>(null);
  useEffect(() => {
    const steam = new ParticleSystem({
      maxParticles: 90,
      lifetime: [0.9, 1.8],
      size: [0.09, 0.22],
      sizeOverLife: [0.45, 1.4],
      opacityOverLife: [0.48, 0.0],
      colorStart: ['#ffffff', '#fff8ee'],
      colorEnd: ['#fff3e0'],
      speed: [0.18, 0.36],
      direction: [
        [-0.25, 0.25],
        [0.85, 1.2],
        [-0.25, 0.25],
      ],
      turbulence: { intensity: 0.12, frequency: 1.5, speed: 1.2 },
      emitterShape: EmitterShape.DISK,
      emitterRadius: [0.05, 0.24],
      appearance: ParticleAppearance.GRADIENT,
      blending: ParticleBlending.NORMAL,
      autoStart: false,
      name: 'kitchen_steam',
    });

    const caramel = new ParticleSystem({
      maxParticles: 60,
      lifetime: [0.6, 1.1],
      size: [0.035, 0.07],
      sizeOverLife: [1.0, 0.2],
      opacityOverLife: [0.9, 0.0],
      colorStart: ['#ffd66b', '#f28f3b'],
      colorEnd: ['#d9482a'],
      speed: [0.22, 0.5],
      direction: [
        [-0.4, 0.4],
        [0.9, 1.3],
        [-0.4, 0.4],
      ],
      emitterShape: EmitterShape.DISK,
      emitterRadius: [0.04, 0.22],
      appearance: ParticleAppearance.GRADIENT,
      blending: ParticleBlending.ADDITIVE,
      autoStart: false,
      name: 'kitchen_caramel',
    });

    const smoke = new ParticleSystem({
      maxParticles: 80,
      lifetime: [1.0, 2.0],
      size: [0.14, 0.32],
      sizeOverLife: [0.6, 1.7],
      opacityOverLife: [0.65, 0.0],
      colorStart: ['#3a3335', '#231e20'],
      colorEnd: ['#5b5255'],
      speed: [0.28, 0.55],
      direction: [
        [-0.3, 0.3],
        [1.0, 1.4],
        [-0.3, 0.3],
      ],
      turbulence: { intensity: 0.2, frequency: 2.0, speed: 1.5 },
      emitterShape: EmitterShape.DISK,
      emitterRadius: [0.05, 0.24],
      appearance: ParticleAppearance.GRADIENT,
      blending: ParticleBlending.NORMAL,
      autoStart: false,
      name: 'kitchen_smoke',
    });

    const pour = new ParticleSystem({
      maxParticles: 70,
      lifetime: [0.32, 0.52],
      size: [0.025, 0.048],
      sizeOverLife: [1.0, 0.7],
      opacityOverLife: [0.95, 0.2],
      colorStart: ['#ffd66b', '#fffdf5'],
      speed: [0.55, 0.9],
      direction: [
        [-0.12, 0.12],
        [-1.0, -0.85],
        [-0.12, 0.12],
      ],
      gravity: [0, -2.5, 0],
      emitterShape: EmitterShape.DISK,
      emitterRadius: [0.01, 0.08],
      appearance: ParticleAppearance.CIRCULAR,
      blending: ParticleBlending.NORMAL,
      autoStart: false,
      name: 'kitchen_pour',
    });

    const pools = { steam, caramel, smoke, pour };
    particlePools.current = pools;
    for (const pool of Object.values(pools)) scene.add(pool.object3D);
    return () => {
      particlePools.current = null;
      for (const pool of Object.values(pools)) pool.dispose();
    };
  }, [scene]);

  useEffect(() => () => {
    Object.values(mats).forEach(material => material.dispose());
  }, [mats]);

  useEffect(() => () => {
    bistroMats.dispose();
    skyDome.geometry.dispose();
    (skyDome.material as THREE.Material).dispose();
    sunLight.dispose();
  }, [bistroMats, skyDome, sunLight]);

  const emitTimers = useRef({ steam: 0, smoke: 0, pour: 0 });

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1);
    skyDome.userData.update?.(dt);
    const uiState = useUiStore.getState();
    const liveScreen = uiState.screen;

    // 0. Step cooking simulation once per frame inside store
    if (liveScreen === 'creative') {
      useKitchenStore.getState().tickCooking(dt);
    }

    const kState = useKitchenStore.getState();
    const { pan, pot, oven } = kState.vessels;
    const { chopSeq, stirSeq, feelSeq, pourState, beforeCut } = kState;
    const liveStation: StationId =
      liveScreen === 'recipe_book' ? 'recipe_book' : kState.station;
    const liveHomeOverview = liveScreen === 'home';
    const currentActivePrep =
      kState.basket.find((b) => b.id === kState.activePrepId) ??
      kState.basket[0] ??
      null;

    // Sync Web Audio sizzle intensity from actual vessel temperature (>=85°C..245°C) & contents
    const targetSizzle =
      liveScreen !== 'creative' || kState.timeScale === 0
        ? 0
        : Math.min(
            1,
            Math.max(
              computeVesselSizzle(pan, 1),
              computeVesselSizzle(pot, 0.6)
            )
          );
    kitchenAudio.setSizzle(targetSizzle);

    // Trigger imperative camera-feel & chop animation sequences
    if (chopSeq !== lastChopSeqRef.current) {
      lastChopSeqRef.current = chopSeq;
      chopAnimRef.current =
        beforeCut && currentActivePrep?.cutStyle !== 'whole' ? 1 : 0;
      chopItemId.current = beforeCut?.id;
      if (chopAnimRef.current === 0) {
        contactPulseRef.current = chopSeq;
      }
      feedbackRef.current?.trigger({
        strength: 0.024,
        duration: 0.12,
        fovKick: 0.5,
      });
    }
    if (stirSeq !== lastStirSeqRef.current) {
      lastStirSeqRef.current = stirSeq;
      feedbackRef.current?.trigger({
        strength: 0.014,
        duration: 0.14,
        fovKick: 0.25,
      });
    }
    if (feelSeq !== lastFeelSeqRef.current) {
      lastFeelSeqRef.current = feelSeq;
      feedbackRef.current?.trigger({
        strength: 0.02,
        duration: 0.15,
        fovKick: 0.5,
      });
    }

    // 1. Smooth camera snap (or gentle cinematic drift on Home page)
    if (liveHomeOverview) {
      homeAngleRef.current += dt * 0.18;
      targetPos.current.set(
        HOME_CAMERA.pos[0] + Math.sin(homeAngleRef.current) * 0.45,
        HOME_CAMERA.pos[1],
        HOME_CAMERA.pos[2]
      );
      targetLook.current.set(...HOME_CAMERA.target);
    } else {
      const preset =
        liveStation === 'stove' && kState.activeStoveVessel === 'pot'
          ? STOVE_POT_CAMERA
          : CAMERA_PRESETS[liveStation];
      const dockShiftX =
        uiState.dockOpen && !compactPrep && liveStation !== 'recipe_book'
          ? 0.24
          : 0;
      targetPos.current.set(preset.pos[0] + dockShiftX, preset.pos[1], preset.pos[2]);
      targetLook.current.set(preset.target[0] + dockShiftX, preset.target[1], preset.target[2]);
      if (compactPrep) {
        const distance = targetPos.current.distanceTo(targetLook.current);
        const fitDistance = Math.max(distance, 2.12 * size.height / size.width, uiState.dockOpen ? 2.5 : 0);
        targetPos.current.sub(targetLook.current).multiplyScalar(fitDistance / distance).add(targetLook.current);
      }
    }

    const damp = 1 - Math.exp(-dt * 9.5);
    camera.position.lerp(targetPos.current, damp);
    lookAtCurrent.current.lerp(targetLook.current, damp);

    const pulse = feedbackRef.current?.update(dt);
    if (pulse && pulse.offset.lengthSq() > 0) {
      camera.position.add(pulse.offset);
    }
    camera.lookAt(lookAtCurrent.current);

    // Imperative burner heat rings & pan char overlay (zero React re-renders)
    const panGlow = getHeatIntensity(pan);
    if (panHeatMeshRef.current && panHeatMatRef.current) {
      panHeatMeshRef.current.visible = panGlow > 0;
      if (panGlow > 0) {
        panHeatMatRef.current.emissiveIntensity = panGlow * 1.8;
      }
    }
    const potGlow = getHeatIntensity(pot);
    if (potHeatMeshRef.current && potHeatMatRef.current) {
      potHeatMeshRef.current.visible = potGlow > 0;
      if (potGlow > 0) {
        potHeatMatRef.current.emissiveIntensity = potGlow * 1.8;
      }
    }
    if (panCharMeshRef.current && panCharMatRef.current) {
      panCharMeshRef.current.visible = pan.hasBurntBits;
      if (pan.hasBurntBits) {
        panCharMatRef.current.opacity = Math.min(0.86, 0.45 + pan.burntLevel * 0.4);
      }
    }

    // 2. Chef's Knife & Hand on Prep Board (zero setState inside useFrame)
    if (knifeGroupRef.current) {
      const knife = knifeGroupRef.current;
      if (
        chopAnimRef.current &&
        (liveStation !== 'prep' || currentActivePrep?.id !== chopItemId.current)
      ) {
        chopAnimRef.current = 0;
        contactPulseRef.current = chopSeq;
        if (preCutGroupRef.current) preCutGroupRef.current.visible = false;
        if (postCutGroupRef.current) postCutGroupRef.current.visible = true;
      }
      const prev = 1 - chopAnimRef.current;
      chopAnimRef.current = Math.max(0, chopAnimRef.current - dt / 1.25);
      const t = 1 - chopAnimRef.current;
      const smooth = THREE.MathUtils.smoothstep;
      const grip = smooth(t, 0, 0.19) * (1 - smooth(t, 0.81, 1));
      const stroke = THREE.MathUtils.clamp((t - 0.19) / 0.62, 0, 1) * 3;
      const phase = stroke % 1;
      // A quick downstroke, a brief contact, then a slower rocking lift.
      const lift = 1 - smooth(phase, 0, 0.34) + smooth(phase, 0.42, 1);
      if (
        chopItemId.current === currentActivePrep?.id &&
        liveStation === 'prep'
      ) {
        for (let k = 0; k < 3; k++) {
          const contact = 0.19 + (0.62 * (k + 0.34)) / 3;
          if (prev < contact && t >= contact) {
            kitchenAudio.playChop();
            if (k === 0) {
              contactPulseRef.current = chopSeq;
              lastContactTime.current = performance.now();
              if (preCutGroupRef.current) preCutGroupRef.current.visible = false;
              if (postCutGroupRef.current) {
                postCutGroupRef.current.visible = true;
                cutPopRef.current = 1;
              }
            } else {
              cutPopRef.current = Math.max(cutPopRef.current, 0.65);
            }
          }
        }
      }
      const mix = THREE.MathUtils.lerp;
      const follow = 1 - Math.exp(-dt * 34);
      knife.position.x = mix(knife.position.x, mix(-0.66, -1.03 + stroke * 0.05, grip), follow);
      knife.position.y = mix(knife.position.y, mix(0.975, 1.002 + lift * 0.22, grip), follow);
      knife.position.z = mix(knife.position.z, mix(0.14, 0.08 - lift * 0.023, grip), follow);
      knife.rotation.set(-0.28 * lift * grip, mix(-0.35, 0.09, grip), (1 - grip) * Math.PI * 0.48);
    }

    if (postCutGroupRef.current && cutPopRef.current > 0) {
      cutPopRef.current = Math.max(0, cutPopRef.current - dt / 0.26);
      const p = 1 - cutPopRef.current;
      const burst = Math.sin(p * Math.PI);
      postCutGroupRef.current.scale.set(
        1 + 0.16 * burst,
        1 - 0.12 * burst,
        1 + 0.16 * burst
      );
      if (cutPopRef.current === 0) {
        postCutGroupRef.current.scale.setScalar(1);
      }
    }

    const vfx = particlePools.current;
    if (!vfx) return;

    // 3. Pooled GPU VFX (aligned to front-left brass skillet & back-right enamel stockpot)
    emitTimers.current.steam += dt;
    emitTimers.current.smoke += dt;
    emitTimers.current.pour += dt;

    if (emitTimers.current.steam >= 0.16) {
      emitTimers.current.steam = 0;
      if (pan.items.length > 0 && pan.temperatureC >= 75) {
        vfx.steam.emit(pan.temperatureC > 150 ? 2 : 1, { position: [0.71, 0.99, 0.04] });
        if (pan.items.some((i) => i.stage === 'caramelized')) {
          vfx.caramel.emit(2, { position: [0.71, 0.97, 0.04] });
        }
      }
      if (pot.items.length > 0 && pot.temperatureC >= 75) {
        vfx.steam.emit(pot.temperatureC > 130 ? 2 : 1, { position: [1.2, 1.08, -0.3] });
        if (pot.items.some((i) => i.stage === 'caramelized')) {
          vfx.caramel.emit(2, { position: [1.2, 1.06, -0.3] });
        }
      }
    }

    if (emitTimers.current.smoke >= 0.12) {
      emitTimers.current.smoke = 0;
      if (pan.hasBurntBits && pan.temperatureC >= 90) {
        vfx.smoke.emit(2, { position: [0.71, 1.01, 0.04] });
      }
      if (pot.hasBurntBits && pot.temperatureC >= 90) {
        vfx.smoke.emit(2, { position: [1.2, 1.1, -0.3] });
      }
    }

    if (pourState && emitTimers.current.pour >= 0.04) {
      emitTimers.current.pour = 0;
      const origin: [number, number, number] =
        pourState.target === 'pan'
          ? [0.71, 1.32, 0.04]
          : pourState.target === 'pot'
            ? [1.2, 1.38, -0.3]
            : pourState.target === 'oven'
              ? [0.95, 0.78, -0.04]
              : [2.85, 1.32, 0.02];
      vfx.pour.emit(3, { position: origin, colorStart: pourState.color });
    }

    if (vfx.steam.activeCount) vfx.steam.update(dt, camera);
    if (vfx.caramel.activeCount) vfx.caramel.update(dt, camera);
    if (vfx.smoke.activeCount) vfx.smoke.update(dt, camera);
    if (vfx.pour.activeCount) vfx.pour.update(dt, camera);

    // 5. Renderer telemetry
    statsAccumRef.current.frames += 1;
    statsAccumRef.current.elapsed += rawDelta;
    statsAccumRef.current.tick += 1;
    if (statsAccumRef.current.elapsed >= 0.5) {
      const fps = Math.round(
        statsAccumRef.current.frames / statsAccumRef.current.elapsed
      );
      onStatsUpdate?.({
        fps,
        drawCalls: gl.info.render.calls,
        triangles: gl.info.render.triangles,
        entities:
          pan.items.length +
          pot.items.length +
          oven.items.length +
          kState.platedItems.length +
          (currentActivePrep ? 1 : 0),
        tick: statsAccumRef.current.tick,
      });
      statsAccumRef.current.frames = 0;
      statsAccumRef.current.elapsed = 0;
    }
  });

  const potEmulsion = useMemo(() => {
    const pot = useKitchenStore.getState().vessels.pot;
    return computeVesselEmulsion({ ...pot, items: potItems });
  }, [potItems, potMixStep, potHasBurnt]);
  const potOpen =
    potItems.length > 0 || (station === 'stove' && activeStoveVessel === 'pot');

  const { chopSeq: renderChopSeq, beforeCut: renderBeforeCut } =
    useKitchenStore.getState();

  const prepBoardHint =
    station !== 'prep'
      ? 'Click to jump to Prep Cutting Board'
      : !activePrepItem
        ? 'Empty cutting board — click Pantry items to add'
        : (INGREDIENTS[activePrepItem.defId]?.allowedCuts.length ?? 0) > 1
          ? 'Click board or knife to slice'
          : `${INGREDIENTS[activePrepItem.defId]?.name ?? 'Item'} doesn't need cutting — send it to Stove or Oven`;

  const ovenLayout = useMemo(
    () => computeOvenItemLayout(ovenItems),
    [ovenItems]
  );

  return (
    <>
      {/* Mood-matched procedural IBL without external HDR network fetches */}
      <Environment
        resolution={256}
        frames={1}
        environmentIntensity={lighting.envIntensity}
      >
        <color attach="background" args={[lighting.envBg]} />
        <Lightformer
          form="rect"
          intensity={lighting.envTopIntensity}
          color={lighting.envTopColor}
          scale={[10, 6, 1]}
          position={[0, 5, 0]}
          rotation={[Math.PI / 2, 0, 0]}
        />
        <Lightformer
          form="rect"
          intensity={lighting.envKeyIntensity}
          color={lighting.envKeyColor}
          scale={[5, 3.2, 1]}
          position={lighting.envKeyPos}
          target={[0, 1, 0]}
        />
        <Lightformer
          form="rect"
          intensity={lighting.envFrontIntensity}
          color={lighting.envFrontColor}
          scale={[8, 4, 1]}
          position={[0, 2.2, 5.5]}
          target={[0, 1, 0]}
        />
        <Lightformer
          form="rect"
          intensity={lighting.envBounceIntensity}
          color={lighting.envBounceColor}
          scale={[10, 8, 1]}
          position={[0, -3.5, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
        />
      </Environment>

      {/* Shared countertop contact shadow pass (replaces 4 radial blob textures) */}
      <ContactShadows
        position={[0, 0.902, -0.15]}
        scale={[7.6, 1.4]}
        near={0.003}
        far={0.55}
        frames={1}
        opacity={0.38}
        blur={2.2}
        resolution={512}
        color="#3a241a"
      />

      <primitive object={skyDome} />
      <primitive object={sunLight} />
      <primitive object={sunLight.target} />
      <primitive object={fillLight} />

      <pointLight
        position={[0.5, 2.5, 1.6]}
        intensity={lighting.interiorIntensity}
        color={lighting.interiorColor}
        distance={10}
      />

      {/* ==================== WARM FRENCH BISTRO KITCHEN ARCHITECTURE ==================== */}
      <mesh position={[0, 0, 0.5]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[12, 8]} />
        <primitive object={bistroMats.floor} attach="material" />
      </mesh>

      <mesh position={[0, 1.48, -0.78]} receiveShadow>
        <boxGeometry args={[8.6, 1.24, 0.08]} />
        <primitive object={bistroMats.backsplash} attach="material" />
      </mesh>
      <mesh position={[-3.3, 2.55, -0.82]} receiveShadow>
        <boxGeometry args={[2.6, 1.6, 0.14]} />
        <primitive object={bistroMats.plasterWall} attach="material" />
      </mesh>
      <mesh position={[3.3, 2.55, -0.82]} receiveShadow>
        <boxGeometry args={[2.6, 1.6, 0.14]} />
        <primitive object={bistroMats.plasterWall} attach="material" />
      </mesh>
      <mesh position={[0, 3.1, -0.82]} receiveShadow>
        <boxGeometry args={[4.4, 0.5, 0.14]} />
        <primitive object={bistroMats.plasterWall} attach="material" />
      </mesh>

      {/* Window Frame & Real CC0 Potted Windowsill Plants */}
      <group position={[0, 2.48, -0.8]}>
        <RoundedBlock width={4.0} height={0.09} depth={0.18} material={bistroMats.countertop} uvScale={1.2} rotateGrainAlongX position={[0, -0.38, 0]} />
        <RoundedBlock width={4.0} height={0.09} depth={0.18} material={bistroMats.countertop} uvScale={1.2} rotateGrainAlongX position={[0, 0.42, 0]} />
        <RoundedBlock width={0.09} height={0.85} depth={0.18} material={bistroMats.countertop} uvScale={1.2} position={[-1.96, 0.02, 0]} />
        <RoundedBlock width={0.09} height={0.85} depth={0.18} material={bistroMats.countertop} uvScale={1.2} position={[1.96, 0.02, 0]} />
        <RoundedBlock width={0.06} height={0.82} depth={0.12} material={bistroMats.countertop} uvScale={1.2} position={[0, 0.02, 0]} />
        {[-1.35, 1.35].map((x, idx) => (
          <group key={idx} position={[x, -0.335, 0.04]} rotation={[0, idx === 0 ? 0.55 : -1.1, 0]}>
            <RealisticModel
              model="potted_plant_04"
              targetHeight={0.3}
              hideNodes={['potted_plant_04_ground']}
              fallback={
                <>
                  <mesh position={[0, 0.07, 0]} castShadow>
                    <cylinderGeometry args={[0.09, 0.07, 0.14, 10]} />
                    <primitive object={mats.terracotta} attach="material" />
                  </mesh>
                  <mesh position={[0, 0.18, 0]} castShadow>
                    <dodecahedronGeometry args={[0.11, 0]} />
                    <meshStandardMaterial color="#589b63" roughness={0.8} />
                  </mesh>
                </>
              }
            />
          </group>
        ))}
      </group>

      {/* Varnished Oak Butcher-Block Countertops (flush against BistroRange3D at x = 0.433..1.467) */}
      <RoundedBlock
        width={4.54}
        height={0.1}
        depth={1.18}
        radius={0.03}
        material={bistroMats.countertop}
        uvScale={1.5}
        rotateGrainAlongX
        position={[-1.83, 0.85, -0.15]}
      />
      <RoundedBlock
        width={2.56}
        height={0.1}
        depth={1.18}
        radius={0.03}
        material={bistroMats.countertop}
        uvScale={1.5}
        rotateGrainAlongX
        position={[2.75, 0.85, -0.15]}
      />

      {/* Sage Bistro Painted Wood Lower Cabinets & Brushed Brass Knobs */}
      <RoundedBlock
        width={4.48}
        height={0.8}
        depth={1.08}
        radius={0.03}
        material={bistroMats.cabinet}
        uvScale={0.95}
        position={[-1.85, 0.4, -0.18]}
      />
      <RoundedBlock
        width={2.52}
        height={0.8}
        depth={1.08}
        radius={0.03}
        material={bistroMats.cabinet}
        uvScale={0.95}
        position={[2.76, 0.4, -0.18]}
      />
      {[-3.1, -1.9, -0.75, 2.25, 3.25].map((x, i) => (
        <mesh key={i} position={[x, 0.62, 0.38]} castShadow>
          <sphereGeometry args={[0.032, 12, 12]} />
          <primitive object={bistroMats.brass} attach="material" />
        </mesh>
      ))}

      {/* ==================== STATION 1: DIRECT-CLICK 3D PANTRY (x = -2.75, discrete basket items only) ==================== */}
      <group position={[-2.75, 0.9, -0.25]}>
        <PantryBasket
          items={basket}
          onRemoveItem={isCreative ? onRemoveBasketItem : undefined}
          onHint={onHoverHint}
        />
        {/* Curated Single Shelf & Produce Riser (oils, stock, lemons & spices moved to Stove!) */}
        <RoundedBlock width={1.36} height={0.06} depth={0.44} material={bistroMats.countertop} uvScale={1.4} rotateGrainAlongX position={[0, 0.42, -0.16]} />
        <RoundedBlock width={0.72} height={0.12} depth={0.42} color={0xb87e4b} position={[-0.36, 0.06, 0.14]} />

        {/* COUNTER CRATE: Yellow Onion (Poly Haven CC0), Roma Tomato, Garlic */}
        <InteractiveProp
          label={
            basket.some((b) => b.defId === 'yellow_onion')
              ? 'Click to remove Yellow Onion from basket'
              : 'Click to grab Yellow Onion (+1)'
          }
          position={[-0.58, 0.13, 0.14]}
          interactive={isCreative}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem('yellow_onion')}
        >
          <RealisticModel
            model="yellow_onion"
            targetHeight={0.2}
            fallback={
              <>
                <mesh position={[0, 0.08, 0]} scale={[1.05, 0.92, 1.05]} castShadow>
                  <dodecahedronGeometry args={[0.095, 1]} />
                  <meshPhysicalMaterial color="#d9a45b" roughness={0.55} />
                </mesh>
                <mesh position={[0, 0.18, 0]} castShadow>
                  <coneGeometry args={[0.025, 0.06, 6]} />
                  <meshStandardMaterial color="#8a9a5b" roughness={0.75} />
                </mesh>
              </>
            }
          />
        </InteractiveProp>

        <InteractiveProp
          label={
            basket.some((b) => b.defId === 'tomato')
              ? 'Click to remove Roma Tomato from basket'
              : 'Click to grab Roma Tomato (+1)'
          }
          position={[-0.35, 0.13, 0.18]}
          interactive={isCreative}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem('tomato')}
        >
          <mesh position={[0, 0.08, 0]} scale={[0.92, 1.1, 0.92]} castShadow>
            <dodecahedronGeometry args={[0.088, 1]} />
            <meshPhysicalMaterial color="#e64937" roughness={0.28} clearcoat={0.65} />
          </mesh>
          <mesh position={[0, 0.17, 0]} castShadow>
            <coneGeometry args={[0.036, 0.03, 5]} />
            <meshStandardMaterial color="#3f7d3a" roughness={0.7} />
          </mesh>
        </InteractiveProp>

        <InteractiveProp
          label={
            basket.some((b) => b.defId === 'garlic')
              ? 'Click to remove Garlic Clove from basket'
              : 'Click to grab Garlic Clove (+1)'
          }
          position={[-0.13, 0.13, 0.12]}
          interactive={isCreative}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem('garlic')}
        >
          <mesh position={[-0.03, 0.06, 0]} scale={[0.85, 1.2, 0.85]} castShadow>
            <dodecahedronGeometry args={[0.055, 1]} />
            <meshPhysicalMaterial color="#f6f1e0" roughness={0.5} />
          </mesh>
          <mesh position={[0.03, 0.06, 0.02]} scale={[0.85, 1.2, 0.85]} castShadow>
            <dodecahedronGeometry args={[0.055, 1]} />
            <meshPhysicalMaterial color="#f6f1e0" roughness={0.5} />
          </mesh>
        </InteractiveProp>

        {/* COUNTER RIGHT: Chicken Breast Tray & Unsalted Butter Dish */}
        <InteractiveProp
          label={
            basket.some((b) => b.defId === 'chicken_breast')
              ? 'Click to remove Chicken Breast from basket'
              : 'Click to grab Chicken Breast (+1)'
          }
          position={[0.2, 0.01, 0.22]}
          interactive={isCreative}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem('chicken_breast')}
        >
          <mesh position={[0, 0.015, 0]} receiveShadow>
            <boxGeometry args={[0.28, 0.022, 0.19]} />
            <primitive object={mats.creamCeramic} attach="material" />
          </mesh>
          <mesh position={[0, 0.055, 0]} scale={[1.35, 0.5, 0.88]} castShadow>
            <dodecahedronGeometry args={[0.082, 1]} />
            <meshPhysicalMaterial color="#f4c2c2" roughness={0.42} clearcoat={0.2} />
          </mesh>
        </InteractiveProp>

        <InteractiveProp
          label={
            basket.some((b) => b.defId === 'butter')
              ? 'Click to remove Unsalted Butter from basket'
              : 'Click to grab Unsalted Butter (+1 tbsp)'
          }
          position={[0.52, 0.01, 0.22]}
          interactive={isCreative}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem('butter')}
        >
          <mesh position={[0, 0.012, 0]} receiveShadow>
            <boxGeometry args={[0.21, 0.02, 0.14]} />
            <primitive object={mats.creamCeramic} attach="material" />
          </mesh>
          <mesh position={[0, 0.055, 0]} castShadow>
            <boxGeometry args={[0.145, 0.068, 0.088]} />
            <meshPhysicalMaterial color="#fce883" roughness={0.32} clearcoat={0.35} />
          </mesh>
        </InteractiveProp>

        {/* PANTRY SHELF: Artisan Pasta Jar & Carved Wood Farm Egg Bowl */}
        <InteractiveProp
          label={
            basket.some((b) => b.defId === 'pasta')
              ? 'Click to remove Artisan Pasta from basket'
              : 'Click to grab Artisan Pasta (+1 cup)'
          }
          position={[-0.3, 0.45, -0.14]}
          interactive={isCreative}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem('pasta')}
        >
          <mesh position={[0, 0.13, 0]} castShadow>
            <cylinderGeometry args={[0.088, 0.088, 0.26, 14]} />
            <meshPhysicalMaterial color="#f5df96" roughness={0.22} clearcoat={0.7} />
          </mesh>
          <mesh position={[0, 0.27, 0]} castShadow>
            <cylinderGeometry args={[0.074, 0.074, 0.036, 14]} />
            <primitive object={mats.woodHandle} attach="material" />
          </mesh>
        </InteractiveProp>

        <InteractiveProp
          label={
            basket.some((b) => b.defId === 'egg')
              ? 'Click to remove Farm Egg from basket'
              : 'Click to grab Farm Egg (+1)'
          }
          position={[0.24, 0.45, -0.14]}
          interactive={isCreative}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem('egg')}
        >
          <RealisticModel
            model="wooden_bowl_01"
            targetHeight={0.1}
            rotation={[0, 0.35, 0]}
            fallback={
              <mesh position={[0, 0.06, 0]} castShadow>
                <cylinderGeometry args={[0.14, 0.09, 0.12, 14]} />
                <primitive object={mats.creamCeramic} attach="material" />
              </mesh>
            }
          />
          <mesh position={[-0.045, 0.082, -0.015]} rotation={[0.15, 0.3, -0.2]} scale={[1, 1.25, 1]} castShadow>
            <dodecahedronGeometry args={[0.046, 1]} />
            <meshPhysicalMaterial color="#f6e7d4" roughness={0.42} />
          </mesh>
          <mesh position={[0.042, 0.082, 0.01]} rotation={[-0.12, -0.4, 0.24]} scale={[1, 1.25, 1]} castShadow>
            <dodecahedronGeometry args={[0.046, 1]} />
            <meshPhysicalMaterial color="#f0d9be" roughness={0.44} />
          </mesh>
          <mesh position={[0.0, 0.086, 0.048]} rotation={[0.25, 0.2, 0.1]} scale={[1, 1.25, 1]} castShadow>
            <dodecahedronGeometry args={[0.045, 1]} />
            <meshPhysicalMaterial color="#f8ecdd" roughness={0.4} />
          </mesh>
        </InteractiveProp>
      </group>

      {/* ==================== STATION 2: CLICKABLE PREP CUTTING BOARD (x = -0.95) ==================== */}
      <InteractiveProp
        label={prepBoardHint}
        position={[-0.95, 0.9, 0.02]}
        hoverScale={1.03}
        interactive={isCreative}
        onHoverHint={onHoverHint}
        onActivate={onClickCuttingBoard}
      >
        <CuttingBoard />
      </InteractiveProp>
      <group position={[-0.95, 0.9, 0.02]}>
        {station !== 'pantry' && basket.map((item, index) => {
          const active = item.id === activePrepItem?.id;
          const waitingForBlade =
            active &&
            renderBeforeCut?.id === item.id &&
            item.cutStyle !== 'whole' &&
            contactPulseRef.current !== renderChopSeq &&
            station === 'prep';
          const handlePick = () => {
            if (!isCreative) return;
            if (active || station !== 'prep') onClickCuttingBoard();
            if (!active) useKitchenStore.getState().setActivePrepId(item.id);
          };

          return (
            <React.Fragment key={item.id}>
              {waitingForBlade && renderBeforeCut && (
                <group
                  ref={preCutGroupRef}
                  position={[0, 0.058, 0]}
                  visible
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePick();
                  }}
                >
                  <mesh position={[0, 0.07, 0]}>
                    <boxGeometry args={[0.24, 0.17, 0.24]} />
                    <meshBasicMaterial visible={false} />
                  </mesh>
                  <FoodMesh3D item={renderBeforeCut} />
                </group>
              )}
              <group
                ref={active ? postCutGroupRef : undefined}
                visible={!waitingForBlade}
              >
                <PrepIngredient
                  item={item}
                  active={active}
                  index={index}
                  count={basket.length}
                  onHint={onHoverHint}
                  cutContactTime={-Infinity}
                  onPick={handlePick}
                />
              </group>
            </React.Fragment>
          );
        })}
      </group>

      {/* Clean Floating Chef's Knife (no floating ball hand) */}
      <group
        ref={knifeGroupRef}
        position={[-0.66, 0.96, 0.14]}
        rotation={[0, 0, Math.PI * 0.48]}
        onPointerOver={(e) => {
          if (!isCreative) return;
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
          onHoverHint(prepBoardHint);
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'auto';
          onHoverHint(null);
        }}
        onClick={(e) => {
          if (!isCreative) return;
          e.stopPropagation();
          onClickCuttingBoard();
        }}
      >
        <mesh position={[0, 0, 0.14]} castShadow>
          <boxGeometry args={[0.038, 0.042, 0.16]} />
          <primitive object={mats.woodHandle} attach="material" />
        </mesh>
        <mesh position={[0, -0.008, -0.07]} castShadow>
          <ChefBladeGeometry />
          <primitive object={mats.steelBlade} attach="material" />
        </mesh>
      </group>

      {/* ==================== STATION 3 & 4: BISTRO RANGE + HAMMERED BRASS SKILLET + OVEN (x = 0.95) ==================== */}
      <group position={[0.95, 0, -0.14]}>
        <BistroRange3D
          onClickBurnerKnob={onClickBurnerKnob}
          onClickOven={onClickOven}
          onHoverHint={onHoverHint}
          fallback={
            <RoundedBlock
              width={1.04}
              height={0.9}
              depth={1.12}
              radius={0.03}
              preset={MaterialPreset.PLASTIC}
              color={0xfff7ec}
              position={[0, 0.45, 0]}
            />
          }
        />

        {/* Subtle glowing heat ring tucked neatly beneath the front-left brass skillet */}
        <mesh
          ref={panHeatMeshRef}
          position={[-0.24, 0.903, 0.18]}
          rotation={[-Math.PI / 2, 0, 0]}
          visible={false}
        >
          <torusGeometry args={[0.155, 0.008, 8, 28]} />
          <meshStandardMaterial
            ref={panHeatMatRef}
            color="#ff6a2b"
            emissive="#ff4500"
            emissiveIntensity={0}
          />
        </mesh>

        {/* Subtle glowing heat ring tucked neatly beneath the back-right stockpot */}
        <mesh
          ref={potHeatMeshRef}
          position={[0.25, 0.903, -0.16]}
          rotation={[-Math.PI / 2, 0, 0]}
          visible={false}
        >
          <torusGeometry args={[0.135, 0.008, 8, 28]} />
          <meshStandardMaterial
            ref={potHeatMatRef}
            color="#ff6a2b"
            emissive="#ff4500"
            emissiveIntensity={0}
          />
        </mesh>

        {/* Realistic CC0 Poly Haven Enamel Stockpot ("Sage Stockpot") resting on back-right burner */}
        <group position={[0.25, 0.905, -0.16]}>
          <group
            onPointerOver={(e) => {
              if (!isCreative) return;
              e.stopPropagation();
              document.body.style.cursor = 'pointer';
              const k = useKitchenStore.getState();
              const hasPrep = k.basket.length > 0;
              onHoverHint(
                k.station !== 'stove'
                  ? hasPrep && (k.station === 'prep' || k.station === 'pantry')
                    ? 'Click Sage Stockpot to drop active item in & simmer'
                    : 'Click Sage Stockpot to cook at the Stove'
                  : hasPrep
                    ? 'Click Sage Stockpot to drop active prepped item in'
                    : k.vessels.pot.items.length > 0
                      ? 'Click Sage Stockpot to stir'
                      : 'Sage Stockpot — grab ingredients or pour stock here'
              );
            }}
            onPointerOut={(e) => {
              e.stopPropagation();
              document.body.style.cursor = 'auto';
              onHoverHint(null);
            }}
            onClick={(e) => {
              e.stopPropagation();
              onClickPot();
            }}
          >
            <RealisticModel
              model="pot_enamel_01"
              uniformScale={1.51}
              hideNodes={potOpen ? ['pot_enamel_01_lid'] : undefined}
              rotation={[0, -0.4, 0]}
            />

            {/* Simmering contents & broth surface inside Sage Stockpot */}
            {potOpen && potItems.length > 0 && (
              <group position={[0, 0.032, 0]}>
                {potHasBurnt && (
                  <mesh position={[0, 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
                    <circleGeometry args={[0.105, 20]} />
                    <meshStandardMaterial
                      color="#1c1412"
                      roughness={0.98}
                      transparent
                      opacity={0.65}
                    />
                  </mesh>
                )}
                {potEmulsion.hasSauceBase && (
                  <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
                    <circleGeometry args={[0.112, 24]} />
                    <meshPhysicalMaterial
                      color={potEmulsion.sauceColor}
                      roughness={0.14}
                      clearcoat={potEmulsion.sauceGloss}
                      transparent
                      opacity={Math.max(0.45, potEmulsion.sauceOpacity)}
                    />
                  </mesh>
                )}
                {potItems.map((item, idx) => {
                  const isLiquidOrMelted =
                    item.defId === 'olive_oil' ||
                    item.defId === 'chicken_stock' ||
                    item.defId === 'lemon' ||
                    (item.defId === 'butter' && item.stage !== 'raw');
                  if (isLiquidOrMelted && potEmulsion.hasSauceBase) {
                    return null;
                  }
                  const solids = potItems.filter(
                    (x) =>
                      x.defId !== 'olive_oil' &&
                      x.defId !== 'chicken_stock' &&
                      x.defId !== 'lemon' &&
                      !(x.defId === 'butter' && x.stage !== 'raw')
                  );
                  const solidIdx = solids.findIndex((s) => s.id === item.id);
                  const totalSolids = Math.max(1, solids.length);
                  const angle = (solidIdx / totalSolids) * Math.PI * 2;
                  const dist =
                    totalSolids === 1 || item.defId === 'pasta' || item.cutStyle !== 'whole'
                      ? 0
                      : 0.032;
                  const potGlazeStrength =
                    potEmulsion.mixProgress > 0.05
                      ? Math.min(
                          0.42,
                          potEmulsion.mixProgress * (potEmulsion.hasSauceBase ? 0.42 : 0.14)
                        )
                      : 0;
                  const potSlump = Math.min(0.75, potEmulsion.mixProgress * 0.55);
                  return (
                    <FoodMesh3D
                      key={item.id}
                      item={item}
                      position={[
                        Math.cos(angle) * dist,
                        0.008 + (idx % 3) * 0.008,
                        Math.sin(angle) * dist,
                      ]}
                      scale={item.defId === 'pasta' ? 0.35 : 0.42}
                      glazeColor={potEmulsion.sauceColor}
                      glazeStrength={potGlazeStrength}
                      slump={potSlump}
                      inVessel
                    />
                  );
                })}
              </group>
            )}
          </group>
        </group>

        {/* ---- HAMMERED BRASS SKILLET + INTERACTIVE STIRRING & EMULSION PHYSICS ---- */}
        <group position={[-0.24, 0.905, 0.18]}>
          <group
            onPointerOver={(e) => {
              if (!isCreative) return;
              e.stopPropagation();
              document.body.style.cursor = 'pointer';
              const k = useKitchenStore.getState();
              onHoverHint(
                k.station !== 'stove'
                  ? 'Click Skillet to cook at the Stove'
                  : k.basket.length > 0
                    ? 'Click Skillet to drop active prepped item in'
                    : k.vessels.pan.items.length > 0
                      ? 'Drag inside skillet to stir, or click to auto-stir'
                      : 'Hammered Brass Skillet — grab ingredients first'
              );
            }}
            onPointerOut={(e) => {
              e.stopPropagation();
              document.body.style.cursor = 'auto';
              onHoverHint(null);
            }}
            onClick={(e) => {
              e.stopPropagation();
              onClickSkillet();
            }}
          >
            <RealisticModel
              model="brass_pan_01"
              preservePivot
              uniformScale={3.25}
              rotation={[0, Math.PI * 0.82, 0]}
              fallback={
                <>
                  <mesh position={[0, 0.02, 0]} castShadow receiveShadow>
                    <cylinderGeometry args={[0.31, 0.28, 0.036, 24]} />
                    <primitive object={mats.copper} attach="material" />
                  </mesh>
                  <mesh position={[0, 0.068, 0]} castShadow receiveShadow>
                    <cylinderGeometry args={[0.33, 0.31, 0.085, 24, 1, true]} />
                    <primitive object={mats.castIron} attach="material" />
                  </mesh>
                  <mesh position={[-0.24, 0.09, 0.42]} rotation={[0.16, -0.5, 0]} castShadow>
                    <cylinderGeometry args={[0.022, 0.028, 0.36, 10]} />
                    <primitive object={mats.woodHandle} attach="material" />
                  </mesh>
                </>
              }
            />
          </group>

          {/* Subtle matte char overlay on pan floor if food has burned */}
          <mesh
            ref={panCharMeshRef}
            position={[0, 0.036, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            receiveShadow
            visible={false}
          >
            <circleGeometry args={[0.205, 24]} />
            <meshStandardMaterial
              ref={panCharMatRef}
              color="#1c1412"
              roughness={0.98}
              transparent
              opacity={0.45}
            />
          </mesh>

          {/* Physics-driven food pieces, evolving pan sauce emulsion, and right-side-up floating wooden spoon */}
          <SkilletStirSystem
            enabled={station === 'stove' && isCreative}
            onQuickClick={onClickSkillet}
          />
        </group>

        {/* ---- STOVETOP CONDIMENT CADDY (Olive Oil, Chicken Stock, Lemons) & OPENABLE WALL SPICE RACK ---- */}
        <StoveCondiments3D
          stationActive={station === 'stove' && isCreative}
          spiceRackOpen={spiceRackOpen}
          animRequest={condimentAnimRequest}
          woodMaterial={bistroMats.countertop}
          brassMaterial={bistroMats.brass}
          creamCeramicMaterial={mats.creamCeramic}
          woodHandleMaterial={mats.woodHandle}
          onToggleSpiceRack={onToggleSpiceRack}
          onRequestAddCondiment={onRequestStoveCondiment}
          onCondimentStreamChange={onCondimentStreamChange}
          onCondimentCommit={onCondimentCommit}
          onHoverHint={onHoverHint}
        />

        {/* ---- TERRACOTTA BAKING DISH ON THE ELECTRIC STOVE'S UPPER WIRE RACK ---- */}
        <InteractiveProp
          label={
            station !== 'oven'
              ? 'Click Oven to inspect & bake'
              : basket.length > 0
                ? 'Click Baking Dish to add active prepped item'
                : 'Click Oven to cycle temperature (300–450°F)'
          }
          position={[0, 0.568, 0.08]}
          hoverScale={1.03}
          interactive={isCreative}
          onHoverHint={onHoverHint}
          onActivate={onClickOven}
        >
          <RoundedBlock
            width={0.56}
            height={0.095}
            depth={0.36}
            radius={0.022}
            preset={MaterialPreset.STONE}
            color={0xc96243}
            position={[0, 0.048, 0]}
          />
          {ovenLayout.map((entry) => (
            <FoodMesh3D
              key={entry.item.id}
              item={entry.item}
              position={entry.position}
              scale={entry.scale}
              liquidIndex={entry.liquidIndex}
              maxLiquidRadius={entry.maxLiquidRadius}
              inVessel
            />
          ))}
        </InteractiveProp>
      </group>

      {/* ==================== STATION 5: CLICKABLE PLATING COUNTER (x = 2.85) ==================== */}
      <InteractiveProp
        label={
          panItems.length + potItems.length + ovenItems.length > 0
            ? 'Click Dinner Plate to plate cooked food!'
            : 'Click to view Plating & Chef Critique'
        }
        position={[2.85, 0.9, 0.02]}
        hoverScale={1.04}
        interactive={isCreative}
        onHoverHint={onHoverHint}
        onActivate={onClickPlate}
      >
        <mesh position={[0, 0.01, 0]} receiveShadow>
          <cylinderGeometry args={[0.46, 0.47, 0.018, 28]} />
          <meshStandardMaterial color="#d2a472" roughness={0.82} />
        </mesh>
        <mesh position={[0, 0.032, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.38, 0.28, 0.036, 28]} />
          <primitive object={mats.creamCeramic} attach="material" />
        </mesh>
        <mesh position={[0, 0.052, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.375, 0.008, 8, 28]} />
          <primitive object={mats.terracotta} attach="material" />
        </mesh>
        {/* 1:1 transferred dish matching the skillet's exact marbled emulsion & swirled pieces */}
        <PlatedDish3D />
      </InteractiveProp>

      <EffectComposer ref={composerRef} multisampling={4}>
        <N8AO aoRadius={0.45} distanceFalloff={0.85} intensity={1.35} />
        <Bloom mipmapBlur luminanceThreshold={1.05} intensity={0.35} />
        <Vignette darkness={0.32} offset={0.32} />
        <ToneMapping mode={ToneMappingMode.AGX} />
      </EffectComposer>
    </>
  );
};

export const KitchenScene3D: React.FC<KitchenScene3DProps> = (props) => {
  return (
    <Canvas
      shadows
      dpr={[1, 1.75]}
      camera={{ position: [-0.15, 2.15, 3.65], fov: 46, near: 0.08, far: 120 }}
      gl={{
        antialias: true,
        preserveDrawingBuffer: false,
        toneMapping: THREE.NoToneMapping,
        toneMappingExposure: 0.96,
        outputColorSpace: THREE.SRGBColorSpace,
      }}
      style={{ width: '100%', height: '100%', display: 'block' }}
    >
      <KitchenWorldInner {...props} />
    </Canvas>
  );
};
