import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  createContactShadow,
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
import { KitchenItem, StationId, VesselState } from '../sim/types';
import { getHeatIntensity } from '../sim/engine';
import { FoodMesh3D } from './FoodMesh3D';
import { ChefBladeGeometry } from './ChefBlade';
import { RealisticModel } from './RealisticModels';
import { createBistroKitchenMaterials } from './KitchenMaterials';
import { BistroRange3D } from './BistroRange3D';
import { SkilletStirSystem } from './SkilletStirSystem';

import { PantryBasket, PrepIngredient } from './IngredientStations';

export type LightingMood = 'morning' | 'golden_hour';

export interface SceneStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  entities: number;
  tick: number;
}

export interface KitchenScene3DProps {
  station: StationId;
  mood: LightingMood;
  activePrepItem: KitchenItem | null;
  basket: KitchenItem[];
  onSelectPrep: (id: string) => void;
  beforeCut: KitchenItem | null;
  onBladeContact: () => void;
  pan: VesselState;
  oven: VesselState;
  platedItems: KitchenItem[];
  platedEmulsion?: { sauceColor: string; mixProgress: number; hasSauceBase: boolean } | null;
  chopPulse: number;
  stirPulse: number;
  pourActiveColor: string | null;
  pourTargetStation: 'pan' | 'pot' | 'oven' | 'plating' | null;
  feelPulse: number;
  isHomeOverview?: boolean;
  dockOpen?: boolean;
  onCaptureReady: (captureFn: () => string) => void;
  onStatsUpdate?: (stats: SceneStats) => void;
  onHoverHint?: (hint: string | null) => void;
  onClickPantryItem?: (defId: string) => void;
  onClickCuttingBoard?: () => void;
  onClickSkillet?: () => void;
  onManualStir?: (amount: number) => void;
  onClickBurnerKnob?: (vessel: 'pan' | 'pot') => void;
  onClickOven?: () => void;
  onClickPlate?: () => void;
}

const CAMERA_PRESETS: Record<
  StationId,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  pantry: { pos: [-2.75, 1.66, 1.88], target: [-2.75, 1.24, -0.25] },
  prep: { pos: [-0.95, 2.04, 1.15], target: [-0.95, 0.94, 0.02] },
  stove: { pos: [0.82, 1.84, 1.18], target: [0.78, 0.94, -0.02] },
  oven: { pos: [0.95, 0.78, 1.48], target: [0.95, 0.58, -0.08] },
  plating: { pos: [2.85, 1.66, 0.98], target: [2.85, 0.94, 0.02] },
  recipe_book: { pos: [0.15, 2.25, 3.35], target: [0.35, 1.15, -0.2] },
};

const HOME_CAMERA = {
  pos: [-0.15, 2.15, 3.65] as [number, number, number],
  target: [0.1, 1.15, -0.25] as [number, number, number],
};

interface InteractivePropProps {
  label: string;
  position?: [number, number, number];
  hoverScale?: number;
  onHoverHint?: (hint: string | null) => void;
  onActivate?: () => void;
  children: React.ReactNode;
}

const InteractiveProp: React.FC<InteractivePropProps> = ({
  label,
  position = [0, 0, 0],
  hoverScale = 1.09,
  onHoverHint,
  onActivate,
  children,
}) => {
  const [hovered, setHovered] = useState(false);
  const pop = useRef(0);
  const groupRef = useRef<THREE.Group>(null);

  useFrame((_, rawDelta) => {
    if (!groupRef.current) return;
    const target = hovered ? hoverScale : 1;
    if (!pop.current && groupRef.current.scale.x === target) return;
    const dt = Math.min(rawDelta, 0.1);
    const scale = THREE.MathUtils.damp(groupRef.current.scale.x, target + 0.12 * pop.current, 14, dt);
    groupRef.current.scale.setScalar(Math.abs(scale - target) < 0.0001 ? target : scale);
    pop.current = Math.max(0, pop.current - dt * 5);
  });

  useEffect(() => {
    return () => {
      if (hovered) {
        document.body.style.cursor = 'auto';
      }
    };
  }, [hovered]);

  const handleOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHovered(true);
    document.body.style.cursor = 'pointer';
    onHoverHint?.(label);
  };

  const handleOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHovered(false);
    document.body.style.cursor = 'auto';
    onHoverHint?.(null);
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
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
  const mesh = useMemo(() => {
    const m = createRoundedBox({
      width,
      height,
      depth,
      radius,
      segments: 2,
      preset,
      color,
      material,
      castShadow,
      receiveShadow,
    });
    if (typeof uvScale === 'number' && uvScale > 0) {
      applyBoxWorldUvs(m.geometry, uvScale, rotateGrainAlongX);
    }
    return m;
  }, [
    width,
    height,
    depth,
    radius,
    preset,
    color,
    material,
    uvScale,
    rotateGrainAlongX,
    castShadow,
    receiveShadow,
  ]);

  useEffect(() => {
    return () => {
      mesh.geometry.dispose();
      if (!material) {
        (mesh.material as THREE.Material).dispose();
      }
    };
  }, [mesh, material]);

  return <primitive object={mesh} position={position} rotation={rotation} />;
};

function CuttingBoard() {
  const board = useMemo(() => {
    // Fine longitudinal fibres and slight colour variation between maple strips.
    const width = 384;
    const height = 256;
    const pixels = new Uint8Array(width * height * 4);
    const strips = [1, 0.95, 1.04, 0.98, 0.92, 1.02, 0.96, 1.03];
    for (let y = 0; y < height; y++) {
      const strip = Math.floor(y / 32);
      for (let x = 0; x < width; x++) {
        const bend = Math.sin(x / 55 + strip) + 0.6 * Math.sin(x / 23 + strip * 1.6);
        const fibre = Math.sin(y * 2.3 + bend) * Math.sin(y * 0.73 + strip);
        const band = Math.sin(y * 0.34 + bend);
        const tone = strips[strip] + 0.034 * fibre + 0.03 * band - (y % 32 === 0 ? 0.05 : 0);
        const i = (y * width + x) * 4;
        pixels[i] = 204 * tone;
        pixels[i + 1] = 153 * tone;
        pixels[i + 2] = 99 * tone;
        pixels[i + 3] = 255;
      }
    }
    const map = new THREE.DataTexture(pixels, width, height);
    map.colorSpace = THREE.SRGBColorSpace;
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    const material = createMaterial(MaterialPreset.WOOD, { map, roughness: 0.65 });
    return createRoundedBox({ width: 0.76, height: 0.055, depth: 0.54, radius: 0.022, segments: 2, material });
  }, []);
  useEffect(() => () => {
    const material = board.material as THREE.MeshStandardMaterial;
    material.map?.dispose();
    material.dispose();
    board.geometry.dispose();
  }, [board]);
  return (
    <RealisticModel
      model="wooden_cutting_board"
      fitBox={[0.76, 0.055, 0.52]}
      position={[0, 0.002, 0]}
      fallback={<primitive object={board} position={[0, 0.028, 0]} />}
    />
  );
}

const ContactShadowDisk: React.FC<{
  radius?: number;
  opacity?: number;
  position: [number, number, number];
}> = ({ radius = 0.45, opacity = 0.32, position }) => {
  const disk = useMemo(
    () => createContactShadow({ radius, opacity, color: '#3a241a' }),
    [radius, opacity]
  );
  useEffect(() => {
    return () => {
      disk.geometry.dispose();
      const mat = disk.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    };
  }, [disk]);
  return <primitive object={disk} position={position} />;
};

const KitchenWorldInner: React.FC<KitchenScene3DProps> = ({
  station,
  mood,
  activePrepItem,
  basket, onSelectPrep, beforeCut, onBladeContact,
  pan,
  oven,
  platedItems,
  platedEmulsion = null,
  chopPulse,
  stirPulse,
  pourActiveColor,
  pourTargetStation,
  feelPulse,
  isHomeOverview = false,
  dockOpen = true,
  onCaptureReady,
  onStatsUpdate,
  onHoverHint,
  onClickPantryItem,
  onClickCuttingBoard,
  onClickSkillet,
  onManualStir,
  onClickBurnerKnob,
  onClickOven,
  onClickPlate,
}) => {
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
  const lastContactTime = useRef(-Infinity);
  const [contactPulse, setContactPulse] = useState(chopPulse);
  const chopItemId = useRef<string | undefined>(undefined);
  const chopAnimRef = useRef(0);
  const lastChopPulseRef = useRef(chopPulse);
  const lastStirPulseRef = useRef(stirPulse);

  const lastFeelPulseRef = useRef(feelPulse);
  const feedbackRef = useRef<FeedbackController | null>(null);
  const statsAccumRef = useRef({ frames: 0, elapsed: 0, tick: 0 });
  const homeAngleRef = useRef(0);

  // Environment IBL via RoomEnvironment + PMREMGenerator
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const roomEnv = new RoomEnvironment();
    const environment = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = environment.texture;
    scene.environmentIntensity = 0.78;
    roomEnv.dispose();
    pmrem.dispose();
    return () => {
      scene.environment = null;
      environment.dispose();
    };
  }, [gl, scene]);

  // GameFeel FeedbackController
  useEffect(() => {
    const fb = new FeedbackController({ intensity: 0.7 });
    feedbackRef.current = fb;
    return () => {
      fb.dispose();
      feedbackRef.current = null;
    };
  }, []);

  // Register screenshot capture callback
  useEffect(() => {
    onCaptureReady(() => {
      try {
        gl.render(scene, camera);
        return gl.domElement.toDataURL('image/jpeg', 0.85);
      } catch {
        return '';
      }
    });
  }, [gl, scene, camera, onCaptureReady]);

  // Lighting powered by OpenGame VisualKit
  const sunLight = useMemo(() => {
    const light = createSunLight({
        color: mood === 'morning' ? 0xfff5e4 : 0xffbe7b,
        intensity: mood === 'morning' ? 2.05 : 2.2,
        position:
          mood === 'morning'
            ? { x: -4.5, y: 6.2, z: 3.8 }
            : { x: 5.5, y: 4.0, z: 3.2 },
        target: { x: 0.4, y: 0.9, z: 0 },
        radius: 4.6,
        mapSize: 1024,
    });
    light.shadow.normalBias = 0.008;
    return light;
  }, [mood]);

  const fillLight = useMemo(
    () =>
      createFillLight({
        skyColor: mood === 'morning' ? 0xdbeeff : 0xffd1a9,
        groundColor: mood === 'morning' ? 0x8a6d56 : 0x5c3e32,
        intensity: mood === 'morning' ? 0.72 : 0.58,
      }),
    [mood]
  );

  const skyDome = useMemo(() => {
    const dome = createSkyGradient({
        radius: 60,
        sunDirection:
          mood === 'morning' ? [-0.35, 0.35, -0.85] : [0.45, 0.14, -0.88],
        zenith: mood === 'morning' ? 0x6eaee6 : 0x4b4276,
        horizon: mood === 'morning' ? 0xfff0d9 : 0xffa66b,
        ground: mood === 'morning' ? 0xead7c3 : 0xb3745b,
        sunColor: mood === 'morning' ? 0xfff8df : 0xffcf77,
        cloudCoverage: 0.42,
    });
    // The sky shader writes far-plane depth. Draw it behind the opaque
    // kitchen so covered pixels skip the procedural cloud shader.
    dome.renderOrder = 1000;
    (dome.material as THREE.ShaderMaterial).depthTest = true;
    return dome;
  }, [mood]);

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

  useEffect(() => {
    if (chopPulse !== lastChopPulseRef.current) {
      lastChopPulseRef.current = chopPulse;
      chopAnimRef.current = beforeCut && activePrepItem?.cutStyle !== 'whole' ? 1 : 0;
      chopItemId.current = beforeCut?.id;
      feedbackRef.current?.trigger({
        strength: 0.024,
        duration: 0.12,
        fovKick: 0.5,
      });
    }
  }, [chopPulse, beforeCut, activePrepItem]);

  useEffect(() => {
    if (stirPulse !== lastStirPulseRef.current) {
      lastStirPulseRef.current = stirPulse;
      feedbackRef.current?.trigger({
        strength: 0.014,
        duration: 0.14,
        fovKick: 0.25,
      });
    }
  }, [stirPulse]);

  useEffect(() => {
    if (feelPulse !== lastFeelPulseRef.current) {
      lastFeelPulseRef.current = feelPulse;
      feedbackRef.current?.trigger({
        strength: 0.02,
        duration: 0.15,
        fovKick: 0.5,
      });
    }
  }, [feelPulse]);

  const emitTimers = useRef({ steam: 0, smoke: 0, pour: 0 });

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1);

    // 1. Smooth camera snap (or gentle cinematic drift on Home page)
    if (isHomeOverview) {
      homeAngleRef.current += dt * 0.18;
      targetPos.current.set(
        HOME_CAMERA.pos[0] + Math.sin(homeAngleRef.current) * 0.45,
        HOME_CAMERA.pos[1],
        HOME_CAMERA.pos[2]
      );
      targetLook.current.set(...HOME_CAMERA.target);
    } else {
      const preset = CAMERA_PRESETS[station];
      const dockShiftX = dockOpen && !compactPrep && station !== 'recipe_book' ? 0.24 : 0;
      targetPos.current.set(preset.pos[0] + dockShiftX, preset.pos[1], preset.pos[2]);
      targetLook.current.set(preset.target[0] + dockShiftX, preset.target[1], preset.target[2]);
      if (compactPrep) {
        const distance = targetPos.current.distanceTo(targetLook.current);
        const fitDistance = Math.max(distance, 2.12 * size.height / size.width, dockOpen ? 2.5 : 0);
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

    // 2. Chef's Knife & Hand on Prep Board
    if (knifeGroupRef.current) {
      const knife = knifeGroupRef.current;
      if (chopAnimRef.current && (station !== 'prep' || activePrepItem?.id !== chopItemId.current)) {
        chopAnimRef.current = 0;
        setContactPulse(chopPulse);
      }
      const prev = 1 - chopAnimRef.current;
      chopAnimRef.current = Math.max(0, chopAnimRef.current - rawDelta / 1.25);
      const t = 1 - chopAnimRef.current;
      const smooth = THREE.MathUtils.smoothstep;
      const grip = smooth(t, 0, 0.19) * (1 - smooth(t, 0.81, 1));
      const stroke = THREE.MathUtils.clamp((t - 0.19) / 0.62, 0, 1) * 3;
      const phase = stroke % 1;
      // A quick downstroke, a brief contact, then a slower rocking lift.
      const lift = 1 - smooth(phase, 0, 0.34) + smooth(phase, 0.42, 1);
      const contact = 0.19 + 0.62 * 0.34 / 3;
      if (prev < contact && t >= contact && chopItemId.current === activePrepItem?.id && station === 'prep') {
        setContactPulse(chopPulse);
        lastContactTime.current = performance.now();
        onBladeContact();
      }
      const mix = THREE.MathUtils.lerp;
      const follow = 1 - Math.exp(-rawDelta * 34);
      knife.position.x = mix(knife.position.x, mix(-0.66, -1.03 + stroke * 0.05, grip), follow);
      knife.position.y = mix(knife.position.y, mix(0.975, 1.002 + lift * 0.22, grip), follow);
      knife.position.z = mix(knife.position.z, mix(0.14, 0.08 - lift * 0.023, grip), follow);
      knife.rotation.set(-0.28 * lift * grip, mix(-0.35, 0.09, grip), (1 - grip) * Math.PI * 0.48);
    }

    const vfx = particlePools.current;
    if (!vfx) return;

    // 3. Pooled GPU VFX (aligned to front-left brass skillet & back-right enamel pot)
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
    }

    if (emitTimers.current.smoke >= 0.12) {
      emitTimers.current.smoke = 0;
      if (pan.hasBurntBits && pan.temperatureC >= 90) {
        vfx.smoke.emit(2, { position: [0.71, 1.01, 0.04] });
      }
    }

    if (pourActiveColor && pourTargetStation && emitTimers.current.pour >= 0.04) {
      emitTimers.current.pour = 0;
      const origin: [number, number, number] =
        pourTargetStation === 'pan'
          ? [0.71, 1.32, 0.04]
          : pourTargetStation === 'pot'
            ? [1.2, 1.38, -0.3]
            : pourTargetStation === 'oven'
              ? [0.95, 0.78, -0.04]
              : [2.85, 1.32, 0.02];
      vfx.pour.emit(3, { position: origin, colorStart: pourActiveColor });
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
          oven.items.length +
          platedItems.length +
          (activePrepItem ? 1 : 0),
        tick: statsAccumRef.current.tick,
      });
      statsAccumRef.current.frames = 0;
      statsAccumRef.current.elapsed = 0;
    }
  });

  const panHeatGlow = getHeatIntensity(pan);
  const platedGlazeStrength =
    platedEmulsion && platedEmulsion.mixProgress > 0.05
      ? Math.min(0.42, platedEmulsion.mixProgress * (platedEmulsion.hasSauceBase ? 0.42 : 0.14))
      : 0;
  const platedSlump =
    platedEmulsion ? Math.min(0.75, platedEmulsion.mixProgress * 0.55) : 0;

  return (
    <>
      <primitive object={skyDome} />
      <primitive object={sunLight} />
      <primitive object={sunLight.target} />
      <primitive object={fillLight} />

      <pointLight
        position={[0.5, 2.5, 1.6]}
        intensity={mood === 'morning' ? 0.9 : 1.15}
        color={mood === 'morning' ? '#fff7e8' : '#ffd09c'}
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

      {/* ==================== STATION 1: DIRECT-CLICK 3D PANTRY (x = -2.75) ==================== */}
      <group position={[-2.75, 0.9, -0.25]}>
        <PantryBasket items={station === 'pantry' ? basket : []} />
        {/* Shelves & Crate */}
        <RoundedBlock width={1.45} height={0.06} depth={0.44} color={0xc99361} position={[0, 0.42, -0.16]} />
        <RoundedBlock width={1.45} height={0.06} depth={0.44} color={0xc99361} position={[0, 0.88, -0.16]} />
        <RoundedBlock width={0.68} height={0.12} depth={0.42} color={0xb87e4b} position={[-0.36, 0.06, 0.14]} />

        {/* COUNTER CRATE: Yellow Onion (Poly Haven CC0), Roma Tomato, Garlic */}
        <InteractiveProp
          label="Click to grab Yellow Onion (+1)"
          position={[-0.56, 0.13, 0.14]}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem?.('yellow_onion')}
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
          label="Click to grab Roma Tomato (+1)"
          position={[-0.35, 0.13, 0.18]}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem?.('tomato')}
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
          label="Click to grab Garlic Clove (+1)"
          position={[-0.14, 0.13, 0.12]}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem?.('garlic')}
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

        {/* COUNTER RIGHT: Chicken Breast Tray, Butter Dish, Olive Oil Cruet */}
        <InteractiveProp
          label="Click to grab Chicken Breast (+1)"
          position={[0.14, 0.01, 0.24]}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem?.('chicken_breast')}
        >
          <mesh position={[0, 0.015, 0]} receiveShadow>
            <boxGeometry args={[0.26, 0.022, 0.18]} />
            <primitive object={mats.creamCeramic} attach="material" />
          </mesh>
          <mesh position={[0, 0.055, 0]} scale={[1.3, 0.5, 0.85]} castShadow>
            <dodecahedronGeometry args={[0.08, 1]} />
            <meshPhysicalMaterial color="#f4c2c2" roughness={0.42} clearcoat={0.2} />
          </mesh>
        </InteractiveProp>

        <InteractiveProp
          label="Click to grab Unsalted Butter (+1 tbsp)"
          position={[0.42, 0.01, 0.24]}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem?.('butter')}
        >
          <mesh position={[0, 0.012, 0]} receiveShadow>
            <boxGeometry args={[0.2, 0.02, 0.14]} />
            <primitive object={mats.creamCeramic} attach="material" />
          </mesh>
          <mesh position={[0, 0.055, 0]} castShadow>
            <boxGeometry args={[0.14, 0.068, 0.085]} />
            <meshPhysicalMaterial color="#fce883" roughness={0.32} clearcoat={0.35} />
          </mesh>
        </InteractiveProp>

        <InteractiveProp
          label="Olive Oil (pour directly at Stove or Plate)"
          position={[0.62, 0.002, 0.04]}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem?.('olive_oil')}
        >
          <RealisticModel
            model="wine_bottles_01"
            onlyNodes={['wine_bottles_01_alsace']}
            hideMaterials={['wine_bottles_01_clearwater']}
            targetHeight={0.37}
            tintColor="#a8be3e"
            tintStrength={0.28}
            fallback={
              <>
                <mesh position={[0, 0.14, 0]} castShadow>
                  <cylinderGeometry args={[0.055, 0.075, 0.26, 12]} />
                  <meshPhysicalMaterial color="#6d8f3a" roughness={0.14} clearcoat={0.9} transparent opacity={0.88} />
                </mesh>
                <mesh position={[0, 0.31, 0]} castShadow>
                  <cylinderGeometry args={[0.02, 0.036, 0.11, 10]} />
                  <meshPhysicalMaterial color="#6d8f3a" roughness={0.14} clearcoat={0.9} />
                </mesh>
              </>
            }
          />
        </InteractiveProp>

        {/* MIDDLE SHELF: Pasta Jar, Chicken Stock Pitcher, Kosher Salt Crock, Pepper Mill */}
        <InteractiveProp
          label="Click to grab Artisan Pasta (+1 cup)"
          position={[-0.48, 0.45, -0.14]}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem?.('pasta')}
        >
          <mesh position={[0, 0.13, 0]} castShadow>
            <cylinderGeometry args={[0.085, 0.085, 0.26, 12]} />
            <meshPhysicalMaterial color="#f5df96" roughness={0.22} clearcoat={0.7} />
          </mesh>
          <mesh position={[0, 0.27, 0]} castShadow>
            <cylinderGeometry args={[0.072, 0.072, 0.035, 12]} />
            <primitive object={mats.woodHandle} attach="material" />
          </mesh>
        </InteractiveProp>

        <InteractiveProp
          label="Chicken Stock (pour directly at Stove)"
          position={[-0.14, 0.45, -0.14]}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem?.('chicken_stock')}
        >
          <RealisticModel
            model="jug_01"
            targetHeight={0.25}
            rotation={[0, -0.4, 0]}
            fallback={
              <mesh position={[0, 0.12, 0]} castShadow>
                <cylinderGeometry args={[0.078, 0.082, 0.24, 12]} />
                <meshPhysicalMaterial color="#e6a947" roughness={0.2} clearcoat={0.75} />
              </mesh>
            }
          />
        </InteractiveProp>

        <InteractiveProp
          label="Kosher Salt (hold-sprinkle at Stove or Plate)"
          position={[0.21, 0.45, -0.14]}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem?.('kosher_salt')}
        >
          <RealisticModel
            model="ceramic_pot"
            targetHeight={0.145}
            rotation={[0, 0.2, 0]}
            fallback={
              <mesh position={[0, 0.08, 0]} castShadow>
                <cylinderGeometry args={[0.068, 0.078, 0.16, 12]} />
                <primitive object={mats.creamCeramic} attach="material" />
              </mesh>
            }
          />
        </InteractiveProp>

        <InteractiveProp
          label="Black Pepper (hold-sprinkle at Stove or Plate)"
          position={[0.5, 0.45, -0.14]}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem?.('black_pepper')}
        >
          <mesh position={[0, 0.12, 0]} castShadow>
            <cylinderGeometry args={[0.04, 0.052, 0.24, 10]} />
            <primitive object={mats.woodHandle} attach="material" />
          </mesh>
          <mesh position={[0, 0.25, 0]} castShadow>
            <sphereGeometry args={[0.042, 10, 10]} />
            <primitive object={mats.woodHandle} attach="material" />
          </mesh>
        </InteractiveProp>

        {/* TOP SHELF: Carved Wood Farm Egg Bowl & Fresh Lemon Bowl */}
        <InteractiveProp
          label="Click to grab Farm Egg (+1)"
          position={[-0.28, 0.91, -0.14]}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem?.('egg')}
        >
          <RealisticModel
            model="wooden_bowl_01"
            targetHeight={0.095}
            rotation={[0, 0.35, 0]}
            fallback={
              <mesh position={[0, 0.06, 0]} castShadow>
                <cylinderGeometry args={[0.14, 0.09, 0.12, 14]} />
                <primitive object={mats.creamCeramic} attach="material" />
              </mesh>
            }
          />
          <mesh position={[-0.045, 0.078, -0.015]} rotation={[0.15, 0.3, -0.2]} scale={[1, 1.25, 1]} castShadow>
            <dodecahedronGeometry args={[0.046, 1]} />
            <meshPhysicalMaterial color="#f6e7d4" roughness={0.42} />
          </mesh>
          <mesh position={[0.042, 0.078, 0.01]} rotation={[-0.12, -0.4, 0.24]} scale={[1, 1.25, 1]} castShadow>
            <dodecahedronGeometry args={[0.046, 1]} />
            <meshPhysicalMaterial color="#f0d9be" roughness={0.44} />
          </mesh>
          <mesh position={[0.0, 0.082, 0.048]} rotation={[0.25, 0.2, 0.1]} scale={[1, 1.25, 1]} castShadow>
            <dodecahedronGeometry args={[0.045, 1]} />
            <meshPhysicalMaterial color="#f8ecdd" roughness={0.4} />
          </mesh>
        </InteractiveProp>

        <InteractiveProp
          label="Fresh Lemon Juice (pour at Stove or Plate)"
          position={[0.26, 0.91, -0.14]}
          onHoverHint={onHoverHint}
          onActivate={() => onClickPantryItem?.('lemon')}
        >
          <RealisticModel
            model="wooden_bowl_01"
            targetHeight={0.095}
            rotation={[0, -1.25, 0]}
            fallback={
              <mesh position={[0, 0.06, 0]} castShadow>
                <cylinderGeometry args={[0.13, 0.085, 0.11, 14]} />
                <primitive object={mats.sageEnamel} attach="material" />
              </mesh>
            }
          />
          <RealisticModel
            model="lemon"
            targetHeight={0.115}
            position={[-0.04, 0.036, -0.01]}
            rotation={[0.22, 0.35, 0.28]}
            fallback={
              <mesh position={[-0.03, 0.1, 0]} scale={[1.25, 0.9, 0.9]} castShadow>
                <dodecahedronGeometry args={[0.065, 1]} />
                <meshStandardMaterial color="#f7e868" roughness={0.4} />
              </mesh>
            }
          />
          <RealisticModel
            model="lemon"
            targetHeight={0.11}
            position={[0.042, 0.038, 0.022]}
            rotation={[-0.18, 1.4, -0.32]}
            fallback={
              <mesh position={[0.04, 0.1, 0.03]} scale={[1.25, 0.9, 0.9]} castShadow>
                <dodecahedronGeometry args={[0.06, 1]} />
                <meshStandardMaterial color="#f7e868" roughness={0.4} />
              </mesh>
            }
          />
        </InteractiveProp>
      </group>

      {/* ==================== STATION 2: CLICKABLE PREP CUTTING BOARD (x = -0.95) ==================== */}
      <InteractiveProp
        label={
          station === 'prep'
            ? activePrepItem
              ? 'Click board or knife to cycle cut style'
              : 'Empty cutting board — click Pantry items to add'
            : 'Click to jump to Prep Cutting Board'
        }
        position={[-0.95, 0.9, 0.02]}
        hoverScale={1.03}
        onHoverHint={onHoverHint}
        onActivate={onClickCuttingBoard}
      >
        <ContactShadowDisk radius={0.46} opacity={0.25} position={[0, 0.005, 0]} />
        <CuttingBoard />
      </InteractiveProp>
      <group position={[-0.95, 0.9, 0.02]}>
        {station !== 'pantry' && basket.map((item, index) => {
          const active = item.id === activePrepItem?.id;
          const waitingForBlade = active && beforeCut?.id === item.id && item.cutStyle !== 'whole'
            && contactPulse !== chopPulse && station === 'prep';
          return <PrepIngredient key={item.id} item={waitingForBlade ? beforeCut : item}
            active={active} index={index} count={basket.length} onHint={onHoverHint}
            cutContactTime={active && beforeCut?.id === item.id && contactPulse === chopPulse ? lastContactTime.current : -Infinity}
            onPick={() => {
              if (isHomeOverview) return;
              if (active || station !== 'prep') onClickCuttingBoard?.();
              if (!active) onSelectPrep(item.id);
            }} />;
        })}
      </group>

      {/* Clean Floating Chef's Knife (no floating ball hand) */}
      <group
        ref={knifeGroupRef}
        position={[-0.66, 0.96, 0.14]}
        onClick={(e) => {
          e.stopPropagation();
          onClickCuttingBoard?.();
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
          station={station}
          pan={pan}
          oven={oven}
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
        {panHeatGlow > 0 && (
          <mesh position={[-0.24, 0.903, 0.18]} rotation={[-Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.155, 0.008, 8, 28]} />
            <meshStandardMaterial
              color="#ff6a2b"
              emissive="#ff4500"
              emissiveIntensity={panHeatGlow * 1.8}
            />
          </mesh>
        )}

        {/* Realistic CC0 Poly Haven Enamel Stockpot resting on back-right burner */}
        <group position={[0.25, 0.905, -0.16]}>
          <ContactShadowDisk radius={0.24} opacity={0.28} position={[0, 0.003, 0]} />
          <RealisticModel
            model="pot_enamel_01"
            targetHeight={0.27}
            rotation={[0, -0.4, 0]}
          />
        </group>

        {/* ---- HAMMERED BRASS SKILLET + INTERACTIVE STIRRING & EMULSION PHYSICS ---- */}
        <group position={[-0.24, 0.905, 0.18]}>
          <ContactShadowDisk radius={0.34} opacity={0.34} position={[0, 0.003, 0]} />
          <group
            onPointerOver={(e) => {
              e.stopPropagation();
              document.body.style.cursor = 'pointer';
              onHoverHint?.(
                station !== 'stove'
                  ? 'Click Skillet to cook at the Stove'
                  : basket.length > 0
                    ? 'Click Skillet to drop active prepped item in'
                    : pan.items.length > 0
                      ? 'Drag inside skillet to stir, or click to auto-stir'
                      : 'Hammered Brass Skillet — grab ingredients first'
              );
            }}
            onPointerOut={(e) => {
              e.stopPropagation();
              document.body.style.cursor = 'auto';
              onHoverHint?.(null);
            }}
            onClick={(e) => {
              e.stopPropagation();
              onClickSkillet?.();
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
          {pan.hasBurntBits && (
            <mesh position={[0, 0.036, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
              <circleGeometry args={[0.205, 24]} />
              <meshStandardMaterial
                color="#1c1412"
                roughness={0.98}
                transparent
                opacity={Math.min(0.86, 0.45 + pan.burntLevel * 0.4)}
              />
            </mesh>
          )}

          {/* Physics-driven food pieces, evolving pan sauce emulsion, and right-side-up floating wooden spoon */}
          <SkilletStirSystem
            vessel={pan}
            stirPulse={stirPulse}
            enabled={station === 'stove' && !isHomeOverview}
            onManualStir={onManualStir}
            onQuickClick={onClickSkillet}
            onHoverHint={onHoverHint}
          />
        </group>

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
          {oven.items.map((item, idx) => (
            <FoodMesh3D
              key={item.id}
              item={item}
              position={[(idx - (oven.items.length - 1) * 0.5) * 0.12, 0.095, 0]}
              scale={0.72}
              inVessel
            />
          ))}
        </InteractiveProp>
      </group>

      {/* ==================== STATION 5: CLICKABLE PLATING COUNTER (x = 2.85) ==================== */}
      <InteractiveProp
        label={
          pan.items.length + oven.items.length > 0
            ? 'Click Dinner Plate to plate cooked food!'
            : 'Click to view Plating & Chef Critique'
        }
        position={[2.85, 0.9, 0.02]}
        hoverScale={1.04}
        onHoverHint={onHoverHint}
        onActivate={onClickPlate}
      >
        <ContactShadowDisk radius={0.48} opacity={0.28} position={[0, 0.005, 0]} />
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
        {/* Glossy plated pan-sauce emulsion puddle when dish was stirred/combined */}
        {platedItems.length > 0 &&
          platedEmulsion &&
          platedEmulsion.hasSauceBase &&
          platedEmulsion.mixProgress > 0.12 && (
            <mesh position={[0, 0.051, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
              <circleGeometry args={[0.21 + platedEmulsion.mixProgress * 0.05, 28]} />
              <meshPhysicalMaterial
                color={platedEmulsion.sauceColor}
                roughness={0.14}
                clearcoat={0.85}
                transparent
                opacity={Math.min(0.84, 0.32 + platedEmulsion.mixProgress * 0.48)}
              />
            </mesh>
          )}
        {platedItems.map((item, idx) => {
          const isBase =
            item.defId === 'butter' ||
            item.defId === 'olive_oil' ||
            item.defId === 'chicken_stock' ||
            item.defId === 'lemon';
          // Once fats/liquids have emulsified into the unified pan sauce puddle above,
          // don't draw a second concentric puddle circle underneath it.
          if (
            isBase &&
            platedEmulsion &&
            platedEmulsion.hasSauceBase &&
            platedEmulsion.mixProgress > 0.12
          ) {
            return null;
          }
          const solids = platedItems.filter(
            (x) =>
              x.defId !== 'butter' &&
              x.defId !== 'olive_oil' &&
              x.defId !== 'chicken_stock' &&
              x.defId !== 'lemon'
          );
          const solidIdx = solids.findIndex((s) => s.id === item.id);
          const totalSolids = Math.max(1, solids.length);
          const angle = (solidIdx / totalSolids) * Math.PI * 2;
          const dist = isBase || totalSolids === 1 ? 0 : 0.09;
          return (
            <FoodMesh3D
              key={item.id}
              item={item}
              position={[
                Math.cos(angle) * dist,
                isBase ? 0.05 : 0.062 + (idx % 4) * 0.006,
                Math.sin(angle) * dist,
              ]}
              scale={isBase ? 0.72 : 0.92}
              glazeColor={platedEmulsion?.sauceColor}
              glazeStrength={platedGlazeStrength}
              slump={platedSlump}
              inVessel
            />
          );
        })}
      </InteractiveProp>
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
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 0.96,
        outputColorSpace: THREE.SRGBColorSpace,
      }}
      style={{ width: '100%', height: '100%', display: 'block' }}
    >
      <KitchenWorldInner {...props} />
    </Canvas>
  );
};
