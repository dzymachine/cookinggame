import React, { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  createContactShadow,
  createFillLight,
  createMaterial,
  createRoundedBox,
  createSkyGradient,
  createSunLight,
  createSurfaceMaterial,
  MaterialPreset,
  SurfacePattern,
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
  pan: VesselState;
  pot: VesselState;
  oven: VesselState;
  platedItems: KitchenItem[];
  chopPulse: number;
  stirPulse: number;
  pourActiveColor: string | null;
  pourTargetStation: 'pan' | 'pot' | 'oven' | 'plating' | null;
  feelPulse: number;
  onCaptureReady: (captureFn: () => string) => void;
  onStatsUpdate?: (stats: SceneStats) => void;
}

const CAMERA_PRESETS: Record<
  StationId,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  pantry: { pos: [-2.45, 1.72, 1.78], target: [-2.45, 1.24, -0.32] },
  prep: { pos: [-0.68, 1.72, 1.06], target: [-0.72, 0.94, 0.02] },
  stove: { pos: [1.18, 1.92, 1.32], target: [1.12, 0.96, -0.06] },
  oven: { pos: [1.16, 0.68, 1.56], target: [1.12, 0.42, -0.15] },
  plating: { pos: [3.08, 1.66, 0.98], target: [3.05, 0.94, 0.02] },
  recipe_book: { pos: [0.15, 2.25, 3.35], target: [0.35, 1.15, -0.2] },
};

const RoundedBlock: React.FC<{
  width: number;
  height: number;
  depth: number;
  radius?: number;
  preset?: string;
  color: THREE.ColorRepresentation;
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
  color,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  castShadow = true,
  receiveShadow = true,
}) => {
  const mesh = useMemo(
    () =>
      createRoundedBox({
        width,
        height,
        depth,
        radius,
        segments: 2,
        preset,
        color,
        castShadow,
        receiveShadow,
      }),
    [width, height, depth, radius, preset, color, castShadow, receiveShadow]
  );

  useEffect(() => {
    return () => {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    };
  }, [mesh]);

  return <primitive object={mesh} position={position} rotation={rotation} />;
};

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
  pan,
  pot,
  oven,
  platedItems,
  chopPulse,
  stirPulse,
  pourActiveColor,
  pourTargetStation,
  feelPulse,
  onCaptureReady,
  onStatsUpdate,
}) => {
  const { camera, gl, scene } = useThree();
  const lookAtCurrent = useRef(new THREE.Vector3(-0.95, 0.94, 0.02));
  const targetPos = useRef(new THREE.Vector3());
  const targetLook = useRef(new THREE.Vector3());

  const knifeGroupRef = useRef<THREE.Group>(null);
  const knifeHandRef = useRef<THREE.Group>(null);
  const chopAnimRef = useRef(0);
  const lastChopPulseRef = useRef(chopPulse);

  const spoonGroupRef = useRef<THREE.Group>(null);
  const stirAnimRef = useRef(0);
  const lastStirPulseRef = useRef(stirPulse);

  const lastFeelPulseRef = useRef(feelPulse);
  const feedbackRef = useRef<FeedbackController | null>(null);
  const statsAccumRef = useRef({ frames: 0, elapsed: 0, tick: 0 });

  // Environment IBL via RoomEnvironment + PMREMGenerator (VisualKit craft rule #1)
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const roomEnv = new RoomEnvironment();
    const envTex = pmrem.fromScene(roomEnv, 0.04).texture;
    scene.environment = envTex;
    roomEnv.dispose();
    pmrem.dispose();
    return () => {
      scene.environment = null;
      envTex.dispose();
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
  const sunLight = useMemo(
    () =>
      createSunLight({
        color: mood === 'morning' ? 0xfff5e4 : 0xffbe7b,
        intensity: mood === 'morning' ? 2.3 : 2.6,
        position: mood === 'morning' ? { x: -4.5, y: 6.2, z: 3.8 } : { x: 5.5, y: 4.0, z: 3.2 },
        target: { x: 0.4, y: 0.9, z: 0 },
        radius: 6.5,
        mapSize: 1024,
      }),
    [mood]
  );

  const fillLight = useMemo(
    () =>
      createFillLight({
        skyColor: mood === 'morning' ? 0xdbeeff : 0xffd1a9,
        groundColor: mood === 'morning' ? 0x8a6d56 : 0x5c3e32,
        intensity: mood === 'morning' ? 0.72 : 0.58,
      }),
    [mood]
  );

  const skyDome = useMemo(
    () =>
      createSkyGradient({
        radius: 60,
        sunDirection: mood === 'morning' ? [-0.35, 0.35, -0.85] : [0.45, 0.14, -0.88],
        zenith: mood === 'morning' ? 0x6eaee6 : 0x4b4276,
        horizon: mood === 'morning' ? 0xfff0d9 : 0xffa66b,
        ground: mood === 'morning' ? 0xead7c3 : 0xb3745b,
        sunColor: mood === 'morning' ? 0xfff8df : 0xffcf77,
        cloudCoverage: 0.42,
      }),
    [mood]
  );

  // Real normal-mapped ceramic subway tile backsplash via VisualKit SurfacePattern.BLOCKWORK!
  const backsplashMat = useMemo(
    () =>
      createSurfaceMaterial({
        pattern: SurfacePattern.BLOCKWORK,
        baseColor: mood === 'morning' ? 0xfff9f2 : 0xfae6d2,
        accentColor: mood === 'morning' ? 0xe7d6c6 : 0xd2b39c,
        repeat: [12, 4.5],
        normalScale: 0.55,
        size: 512,
      }),
    [mood]
  );

  // Reusable PBR materials from VisualKit MaterialPreset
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
      brass: createMaterial(MaterialPreset.METAL, {
        color: 0xe3b95c,
        roughness: 0.25,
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
      glass: createMaterial(MaterialPreset.GLASS, {
        color: 0xdcf4ff,
        opacity: 0.38,
        transparent: true,
      }),
      skin: createMaterial(MaterialPreset.PLASTIC, {
        color: 0xf6cbb0,
        roughness: 0.65,
        clearcoat: 0.1,
      }),
      sleeve: createMaterial(MaterialPreset.CLOTH, {
        color: 0xf7f2eb,
      }),
      steelBlade: createMaterial(MaterialPreset.METAL, {
        color: 0xdde5ee,
        roughness: 0.18,
      }),
    };
  }, []);

  // Pooled GPU ParticleSystems from OpenGame VfxKit.js!
  const vfx = useMemo(() => {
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

    return { steam, caramel, smoke, pour };
  }, []);

  useEffect(() => {
    return () => {
      vfx.steam.dispose();
      vfx.caramel.dispose();
      vfx.smoke.dispose();
      vfx.pour.dispose();
      backsplashMat.dispose();
      Object.values(mats).forEach((m) => m.dispose());
    };
  }, [vfx, backsplashMat, mats]);

  // Trigger chop / stir / feel animations when props pulse
  useEffect(() => {
    if (chopPulse !== lastChopPulseRef.current) {
      lastChopPulseRef.current = chopPulse;
      chopAnimRef.current = 1.0;
      feedbackRef.current?.trigger({ strength: 0.024, duration: 0.12, fovKick: 0.5 });
    }
  }, [chopPulse]);

  useEffect(() => {
    if (stirPulse !== lastStirPulseRef.current) {
      lastStirPulseRef.current = stirPulse;
      stirAnimRef.current = 1.0;
      feedbackRef.current?.trigger({ strength: 0.015, duration: 0.14, fovKick: 0.3 });
    }
  }, [stirPulse]);

  useEffect(() => {
    if (feelPulse !== lastFeelPulseRef.current) {
      lastFeelPulseRef.current = feelPulse;
      feedbackRef.current?.trigger({ strength: 0.02, duration: 0.15, fovKick: 0.5 });
    }
  }, [feelPulse]);

  const emitTimers = useRef({ steam: 0, smoke: 0, pour: 0 });

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 1 / 30);

    // 1. Smooth damped first-person camera snap between stations
    const preset = CAMERA_PRESETS[station];
    targetPos.current.set(...preset.pos);
    targetLook.current.set(...preset.target);

    const damp = 1 - Math.exp(-dt * 9.5);
    camera.position.lerp(targetPos.current, damp);
    lookAtCurrent.current.lerp(targetLook.current, damp);

    // Apply subtle GameFeel impulse
    const pulse = feedbackRef.current?.update(dt);
    if (pulse && pulse.offset.lengthSq() > 0) {
      camera.position.add(pulse.offset);
    }
    camera.lookAt(lookAtCurrent.current);

    // 2. Animate Chef's Knife & Hand on Prep Board
    if (knifeGroupRef.current) {
      if (chopAnimRef.current > 0) {
        chopAnimRef.current = Math.max(0, chopAnimRef.current - dt * 1.9);
        const phase = (1 - chopAnimRef.current) * Math.PI * 6; // 3 crisp chops!
        const dip = Math.abs(Math.sin(phase));
        knifeGroupRef.current.position.set(
          -0.95 + Math.sin(phase * 0.5) * 0.04,
          1.12 + dip * 0.16,
          0.06
        );
        knifeGroupRef.current.rotation.set(-0.22 - dip * 0.28, 0.2, 0);
        if (knifeHandRef.current) knifeHandRef.current.visible = true;
      } else {
        // Resting neatly beside the cutting board
        knifeGroupRef.current.position.lerp(
          new THREE.Vector3(-0.66, 0.96, 0.14),
          1 - Math.exp(-dt * 8)
        );
        knifeGroupRef.current.rotation.set(0, -0.35, Math.PI * 0.48);
        if (knifeHandRef.current) knifeHandRef.current.visible = false;
      }
    }

    // 3. Animate Chef's Wooden Spoon stirring the Skillet
    if (spoonGroupRef.current) {
      if (stirAnimRef.current > 0) {
        stirAnimRef.current = Math.max(0, stirAnimRef.current - dt * 1.1);
        const theta = (1 - stirAnimRef.current) * Math.PI * 4;
        spoonGroupRef.current.visible = true;
        spoonGroupRef.current.position.set(
          0.52 + Math.cos(theta) * 0.14,
          1.15,
          -0.04 + Math.sin(theta) * 0.14
        );
        spoonGroupRef.current.rotation.set(0.35, -theta, 0.15);
      } else {
        spoonGroupRef.current.visible = false;
      }
    }

    // 4. Emit VfxKit steam / caramel glow / char smoke / pour stream
    emitTimers.current.steam += dt;
    emitTimers.current.smoke += dt;
    emitTimers.current.pour += dt;

    if (emitTimers.current.steam >= 0.16) {
      emitTimers.current.steam = 0;
      if (pan.items.length > 0 && pan.temperatureC >= 75) {
        vfx.steam.emit(pan.temperatureC > 150 ? 2 : 1, [0.52, 1.06, -0.04]);
        if (pan.items.some((i) => i.stage === 'caramelized')) {
          vfx.caramel.emit(2, [0.52, 1.04, -0.04]);
        }
      }
      if (pot.items.length > 0 && pot.temperatureC >= 75) {
        vfx.steam.emit(2, [1.42, 1.24, -0.14]);
      }
    }

    if (emitTimers.current.smoke >= 0.12) {
      emitTimers.current.smoke = 0;
      if (pan.hasBurntBits && pan.temperatureC >= 90) {
        vfx.smoke.emit(2, [0.52, 1.08, -0.04]);
      }
      if (pot.hasBurntBits && pot.temperatureC >= 90) {
        vfx.smoke.emit(2, [1.42, 1.26, -0.14]);
      }
    }

    if (pourActiveColor && pourTargetStation && emitTimers.current.pour >= 0.04) {
      emitTimers.current.pour = 0;
      const origin: [number, number, number] =
        pourTargetStation === 'pan'
          ? [0.52, 1.38, -0.04]
          : pourTargetStation === 'pot'
            ? [1.42, 1.52, -0.14]
            : pourTargetStation === 'oven'
              ? [0.95, 0.65, -0.05]
              : [2.85, 1.32, 0.02];
      vfx.pour.emit(3, origin);
    }

    vfx.steam.update(dt, camera);
    vfx.caramel.update(dt, camera);
    vfx.smoke.update(dt, camera);
    vfx.pour.update(dt, camera);

    // 5. Report real renderer telemetry for window.__omGame.getStats()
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
          platedItems.length +
          (activePrepItem ? 1 : 0),
        tick: statsAccumRef.current.tick,
      });
      statsAccumRef.current.frames = 0;
      statsAccumRef.current.elapsed = 0;
    }
  });

  const panHeatGlow = getHeatIntensity(pan);
  const potHeatGlow = getHeatIntensity(pot);
  const ovenGlow = oven.ovenTemp > 0 ? 0.35 + (oven.ovenTemp - 250) / 300 : 0;

  return (
    <>
      <primitive object={skyDome} />
      <primitive object={sunLight} />
      <primitive object={sunLight.target} />
      <primitive object={fillLight} />

      {/* Warm kitchen bounce point light */}
      <pointLight
        position={[0.5, 2.5, 1.6]}
        intensity={mood === 'morning' ? 0.9 : 1.15}
        color={mood === 'morning' ? '#fff7e8' : '#ffd09c'}
        distance={10}
      />

      {/* OpenGame VfxKit pooled GPU particles */}
      <primitive object={vfx.steam.object3D} />
      <primitive object={vfx.caramel.object3D} />
      <primitive object={vfx.smoke.object3D} />
      <primitive object={vfx.pour.object3D} />

      {/* ==================== KITCHEN ARCHITECTURE ==================== */}
      {/* Cozy tiled floor */}
      <mesh position={[0, 0, 0.5]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[12, 8]} />
        <meshStandardMaterial color="#e8d6c3" roughness={0.85} />
      </mesh>

      {/* Main sunlit walls (left/right of arched window) + VisualKit normal-mapped ceramic backsplash */}
      <mesh position={[0, 1.48, -0.78]} receiveShadow>
        <boxGeometry args={[8.6, 1.24, 0.08]} />
        <primitive object={backsplashMat} attach="material" />
      </mesh>
      <mesh position={[-3.3, 2.55, -0.82]} receiveShadow>
        <boxGeometry args={[2.6, 1.6, 0.14]} />
        <meshStandardMaterial color="#fff3e4" roughness={0.9} />
      </mesh>
      <mesh position={[3.3, 2.55, -0.82]} receiveShadow>
        <boxGeometry args={[2.6, 1.6, 0.14]} />
        <meshStandardMaterial color="#fff3e4" roughness={0.9} />
      </mesh>
      <mesh position={[0, 3.1, -0.82]} receiveShadow>
        <boxGeometry args={[4.4, 0.5, 0.14]} />
        <meshStandardMaterial color="#fff3e4" roughness={0.9} />
      </mesh>

      {/* Cozy Wooden Window Frame looking out onto VisualKit SkyGradient */}
      <group position={[0, 2.48, -0.8]}>
        <RoundedBlock width={4.0} height={0.09} depth={0.18} color={0xd9a87c} position={[0, -0.38, 0]} />
        <RoundedBlock width={4.0} height={0.09} depth={0.18} color={0xd9a87c} position={[0, 0.42, 0]} />
        <RoundedBlock width={0.09} height={0.85} depth={0.18} color={0xd9a87c} position={[-1.96, 0.02, 0]} />
        <RoundedBlock width={0.09} height={0.85} depth={0.18} color={0xd9a87c} position={[1.96, 0.02, 0]} />
        <RoundedBlock width={0.06} height={0.82} depth={0.12} color={0xd9a87c} position={[0, 0.02, 0]} />
        {/* Cute windowsill terracotta herb pots */}
        {[-1.35, 1.35].map((x, idx) => (
          <group key={idx} position={[x, -0.25, 0.05]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.09, 0.07, 0.14, 10]} />
              <primitive object={mats.terracotta} attach="material" />
            </mesh>
            <mesh position={[0, 0.11, 0]} castShadow>
              <dodecahedronGeometry args={[0.11, 0]} />
              <meshStandardMaterial color="#589b63" roughness={0.8} />
            </mesh>
          </group>
        ))}
      </group>

      {/* Main Butcher-Block Countertop (left & right of stove range) */}
      <RoundedBlock
        width={4.3}
        height={0.1}
        depth={1.18}
        radius={0.03}
        preset={MaterialPreset.WOOD}
        color={0xdeb485}
        position={[-1.95, 0.85, -0.15]}
      />
      <RoundedBlock
        width={2.15}
        height={0.1}
        depth={1.18}
        radius={0.03}
        preset={MaterialPreset.WOOD}
        color={0xdeb485}
        position={[2.95, 0.85, -0.15]}
      />

      {/* Sage-Mint Lower Cabinets with Brass Knobs */}
      <RoundedBlock
        width={4.2}
        height={0.8}
        depth={1.08}
        radius={0.03}
        preset={MaterialPreset.PAINTED_METAL}
        color={0x95cfb4}
        position={[-1.95, 0.4, -0.18]}
      />
      <RoundedBlock
        width={2.05}
        height={0.8}
        depth={1.08}
        radius={0.03}
        preset={MaterialPreset.PAINTED_METAL}
        color={0x95cfb4}
        position={[2.95, 0.4, -0.18]}
      />
      {[-3.1, -1.9, -0.8, 2.5, 3.3].map((x, i) => (
        <mesh key={i} position={[x, 0.62, 0.38]} castShadow>
          <sphereGeometry args={[0.032, 10, 10]} />
          <primitive object={mats.brass} attach="material" />
        </mesh>
      ))}

      {/* ==================== STATION 1: COZY PANTRY SHELF (x = -2.75) ==================== */}
      <group position={[-2.75, 0.9, -0.25]}>
        {/* Wooden pantry shelves */}
        <RoundedBlock width={1.35} height={0.06} depth={0.44} color={0xc99361} position={[0, 0.42, -0.16]} />
        <RoundedBlock width={1.35} height={0.06} depth={0.44} color={0xc99361} position={[0, 0.88, -0.16]} />
        {/* Wooden produce crate on counter */}
        <RoundedBlock width={0.62} height={0.18} depth={0.4} color={0xb87e4b} position={[-0.22, 0.09, 0.08]} />
        {/* Low-poly pantry onions & tomatoes inside crate */}
        <mesh position={[-0.36, 0.22, 0.08]} castShadow>
          <dodecahedronGeometry args={[0.09, 1]} />
          <meshStandardMaterial color="#d9a45b" roughness={0.6} />
        </mesh>
        <mesh position={[-0.18, 0.22, 0.14]} castShadow>
          <dodecahedronGeometry args={[0.085, 1]} />
          <meshStandardMaterial color="#e64937" roughness={0.35} />
        </mesh>
        <mesh position={[-0.08, 0.21, 0.02]} castShadow>
          <dodecahedronGeometry args={[0.07, 1]} />
          <meshStandardMaterial color="#f6f1e0" roughness={0.5} />
        </mesh>
        {/* Olive Oil Green Glass Cruet */}
        <group position={[0.32, 0.16, 0.06]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.06, 0.08, 0.28, 12]} />
            <meshPhysicalMaterial color="#6d8f3a" roughness={0.14} clearcoat={0.9} transparent opacity={0.88} />
          </mesh>
          <mesh position={[0, 0.19, 0]} castShadow>
            <cylinderGeometry args={[0.022, 0.04, 0.12, 10]} />
            <meshPhysicalMaterial color="#6d8f3a" roughness={0.14} clearcoat={0.9} />
          </mesh>
          <mesh position={[0, 0.26, 0]}>
            <cylinderGeometry args={[0.02, 0.018, 0.04, 8]} />
            <primitive object={mats.woodHandle} attach="material" />
          </mesh>
        </group>
        {/* Shelf jars (pasta, stock, salt, pepper) */}
        <mesh position={[-0.38, 0.58, -0.14]} castShadow>
          <cylinderGeometry args={[0.08, 0.08, 0.26, 12]} />
          <meshPhysicalMaterial color="#f5df96" roughness={0.22} clearcoat={0.7} />
        </mesh>
        <mesh position={[-0.08, 0.56, -0.14]} castShadow>
          <cylinderGeometry args={[0.075, 0.075, 0.22, 12]} />
          <meshPhysicalMaterial color="#e6a947" roughness={0.22} clearcoat={0.7} />
        </mesh>
        <mesh position={[0.22, 0.54, -0.14]} castShadow>
          <cylinderGeometry args={[0.065, 0.075, 0.16, 10]} />
          <primitive object={mats.creamCeramic} attach="material" />
        </mesh>
        <mesh position={[0.42, 0.57, -0.14]} castShadow>
          <cylinderGeometry args={[0.042, 0.052, 0.22, 10]} />
          <primitive object={mats.woodHandle} attach="material" />
        </mesh>
        {/* Top shelf bowls & lemon basket */}
        <mesh position={[-0.25, 0.99, -0.14]} castShadow>
          <cylinderGeometry args={[0.14, 0.09, 0.14, 14]} />
          <primitive object={mats.creamCeramic} attach="material" />
        </mesh>
        <mesh position={[0.22, 0.98, -0.14]} castShadow>
          <dodecahedronGeometry args={[0.08, 1]} />
          <meshStandardMaterial color="#f7e868" roughness={0.45} />
        </mesh>
      </group>

      {/* ==================== STATION 2: PREP CUTTING BOARD (x = -0.95) ==================== */}
      <group position={[-0.95, 0.9, 0.02]}>
        <ContactShadowDisk radius={0.46} opacity={0.25} position={[0, 0.005, 0]} />
        <RoundedBlock
          width={0.76}
          height={0.055}
          depth={0.54}
          radius={0.022}
          preset={MaterialPreset.WOOD}
          color={0xc98b52}
          position={[0, 0.028, 0]}
        />
        {/* Active ingredient being prepped */}
        {activePrepItem && (
          <FoodMesh3D item={activePrepItem} position={[0, 0.058, 0]} scale={1.15} />
        )}
      </group>

      {/* Animated Low-Poly Chef's Knife & Cute Stylized Hand */}
      <group ref={knifeGroupRef} position={[-0.66, 0.96, 0.14]}>
        {/* Knife Handle */}
        <mesh position={[0, 0, 0.14]} castShadow>
          <boxGeometry args={[0.038, 0.042, 0.16]} />
          <primitive object={mats.woodHandle} attach="material" />
        </mesh>
        {/* Steel Chef's Blade */}
        <mesh position={[0, -0.008, -0.07]} castShadow>
          <boxGeometry args={[0.008, 0.075, 0.28]} />
          <primitive object={mats.steelBlade} attach="material" />
        </mesh>
        {/* Cute Stylized Chef Hand gripping handle during chop */}
        <group ref={knifeHandRef} position={[0.01, 0.04, 0.16]} visible={false}>
          <mesh castShadow>
            <dodecahedronGeometry args={[0.065, 1]} />
            <primitive object={mats.skin} attach="material" />
          </mesh>
          <mesh position={[0, 0.03, 0.14]} rotation={[Math.PI * 0.4, 0, 0]} castShadow>
            <cylinderGeometry args={[0.06, 0.07, 0.22, 10]} />
            <primitive object={mats.sleeve} attach="material" />
          </mesh>
        </group>
      </group>

      {/* ==================== STATION 3 & 4: STOVE RANGE + BUILT-IN OVEN (x = 0.95) ==================== */}
      <group position={[0.95, 0, -0.14]}>
        {/* Hollow Framed Cream Stove/Oven Cabinet (open front cavity for Oven Window!) */}
        {/* Back panel */}
        <RoundedBlock width={1.72} height={0.9} depth={0.46} radius={0.03} preset={MaterialPreset.PLASTIC} color={0xfff7ec} position={[0, 0.45, -0.35]} />
        {/* Left & Right framing pillars */}
        <RoundedBlock width={0.28} height={0.9} depth={1.16} radius={0.03} preset={MaterialPreset.PLASTIC} color={0xfff7ec} position={[-0.72, 0.45, 0]} />
        <RoundedBlock width={0.28} height={0.9} depth={1.16} radius={0.03} preset={MaterialPreset.PLASTIC} color={0xfff7ec} position={[0.72, 0.45, 0]} />
        {/* Top control console fascia */}
        <RoundedBlock width={1.72} height={0.2} depth={1.16} radius={0.03} preset={MaterialPreset.PLASTIC} color={0xfff7ec} position={[0, 0.8, 0]} />
        {/* Bottom oven plinth */}
        <RoundedBlock width={1.72} height={0.14} depth={1.16} radius={0.03} preset={MaterialPreset.PLASTIC} color={0xfff7ec} position={[0, 0.07, 0]} />
        {/* Dark Enamel Stovetop Plate */}
        <RoundedBlock
          width={1.62}
          height={0.03}
          depth={1.04}
          radius={0.01}
          preset={MaterialPreset.GUNMETAL}
          color={0x37343c}
          position={[0, 0.915, 0]}
        />

        {/* Stove Front Control Dials */}
        {[-0.52, -0.22, 0.22, 0.52].map((x, idx) => (
          <mesh
            key={idx}
            position={[x, 0.82, 0.6]}
            rotation={[Math.PI / 2, 0, 0]}
            castShadow
          >
            <cylinderGeometry args={[0.042, 0.048, 0.05, 12]} />
            <primitive object={mats.brass} attach="material" />
          </mesh>
        ))}

        {/* LEFT BURNER RING (Skillet) */}
        <mesh position={[-0.43, 0.935, 0.1]} rotation={[-Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.24, 0.018, 8, 24]} />
          <meshStandardMaterial
            color={panHeatGlow > 0 ? '#ff6a2b' : '#4a464f'}
            emissive="#ff4500"
            emissiveIntensity={panHeatGlow * 1.9}
          />
        </mesh>

        {/* RIGHT BURNER RING (Stockpot) */}
        <mesh position={[0.47, 0.935, 0.0]} rotation={[-Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.22, 0.018, 8, 24]} />
          <meshStandardMaterial
            color={potHeatGlow > 0 ? '#ff6a2b' : '#4a464f'}
            emissive="#ff4500"
            emissiveIntensity={potHeatGlow * 1.9}
          />
        </mesh>

        {/* ---- CAST-IRON COPPER SKILLET (world x = 0.52, z = -0.04) ---- */}
        <group position={[-0.43, 0.95, 0.1]}>
          <ContactShadowDisk radius={0.39} opacity={0.35} position={[0, 0.002, 0]} />
          {/* Copper outer base */}
          <mesh position={[0, 0.02, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.37, 0.34, 0.04, 24]} />
            <primitive object={mats.copper} attach="material" />
          </mesh>
          {/* Cast-iron rim & pan wall */}
          <mesh position={[0, 0.075, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.4, 0.37, 0.095, 24, 1, true]} />
            <primitive object={mats.castIron} attach="material" />
          </mesh>
          {/* Inner cooking surface (darkens/chars if hasBurntBits!) */}
          <mesh position={[0, 0.042, 0]} receiveShadow>
            <cylinderGeometry args={[0.365, 0.365, 0.01, 24]} />
            <meshStandardMaterial
              color={pan.hasBurntBits ? '#191312' : '#2f2d33'}
              roughness={pan.hasBurntBits ? 0.98 : 0.42}
            />
          </mesh>
          {/* Skillet Wooden Handle (angled gently left so it stays clear of camera) */}
          <mesh position={[-0.26, 0.1, 0.48]} rotation={[0.16, -0.5, 0]} castShadow>
            <cylinderGeometry args={[0.026, 0.032, 0.4, 10]} />
            <primitive object={mats.woodHandle} attach="material" />
          </mesh>
          {/* Ingredients cooking inside the skillet (fats/liquids flat underneath, solids on top!) */}
          {pan.items.map((item, idx) => {
            const isBase =
              item.defId === 'butter' ||
              item.defId === 'olive_oil' ||
              item.defId === 'chicken_stock' ||
              item.defId === 'lemon';
            return (
              <FoodMesh3D
                key={item.id}
                item={item}
                position={[0, isBase ? 0.046 : 0.056 + (idx % 4) * 0.006, 0]}
                inVessel
              />
            );
          })}
        </group>

        {/* ---- SAGE-MINT ENAMELED STOCKPOT (world x = 1.42, z = -0.14) ---- */}
        <group position={[0.47, 0.95, 0.0]}>
          <ContactShadowDisk radius={0.34} opacity={0.35} position={[0, 0.002, 0]} />
          {/* Pot Body */}
          <mesh position={[0, 0.15, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.31, 0.29, 0.3, 22, 1, true]} />
            <primitive object={mats.sageEnamel} attach="material" />
          </mesh>
          {/* Pot Base */}
          <mesh position={[0, 0.015, 0]} receiveShadow>
            <cylinderGeometry args={[0.29, 0.29, 0.03, 22]} />
            <primitive object={mats.sageEnamel} attach="material" />
          </mesh>
          {/* Brass Rim & Side Loop Handles */}
          <mesh position={[0, 0.3, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.31, 0.014, 8, 24]} />
            <primitive object={mats.brass} attach="material" />
          </mesh>
          {[-0.33, 0.33].map((hx, idx) => (
            <mesh key={idx} position={[hx, 0.24, 0]} rotation={[0, Math.PI / 2, 0]} castShadow>
              <torusGeometry args={[0.055, 0.014, 8, 12]} />
              <primitive object={mats.brass} attach="material" />
            </mesh>
          ))}
          {/* Ingredients simmering inside the stockpot */}
          {pot.items.map((item, idx) => (
            <FoodMesh3D
              key={item.id}
              item={item}
              position={[0, 0.05 + idx * 0.012, 0]}
              scale={0.86}
              inVessel
            />
          ))}
        </group>

        {/* ---- BUILT-IN OVEN WINDOW & TERRACOTTA BAKING DISH ---- */}
        <group position={[0, 0.42, 0.58]}>
          {/* Dark Oven Interior Cavity */}
          <mesh position={[0, 0, -0.32]}>
            <boxGeometry args={[1.18, 0.56, 0.62]} />
            <meshStandardMaterial
              color={oven.ovenTemp > 0 ? '#5c3522' : '#2c2930'}
              emissive="#ff7a29"
              emissiveIntensity={ovenGlow * 0.65}
              side={THREE.BackSide}
            />
          </mesh>
          {/* Interior warm oven bulb */}
          {oven.ovenTemp > 0 && (
            <pointLight
              position={[0, 0.16, -0.24]}
              color="#ff9944"
              intensity={1.5}
              distance={2.2}
            />
          )}
          {/* Wire Baking Rack */}
          <mesh position={[0, -0.1, -0.28]}>
            <boxGeometry args={[1.12, 0.016, 0.5]} />
            <primitive object={mats.steelBlade} attach="material" />
          </mesh>
          {/* Terracotta Ceramic Baking Dish inside Oven */}
          <group position={[0, -0.07, -0.26]}>
            <RoundedBlock
              width={0.68}
              height={0.11}
              depth={0.42}
              radius={0.025}
              preset={MaterialPreset.STONE}
              color={0xc96243}
              position={[0, 0.04, 0]}
            />
            {oven.items.map((item, idx) => (
              <FoodMesh3D
                key={item.id}
                item={item}
                position={[(idx - (oven.items.length - 1) * 0.5) * 0.14, 0.095, 0]}
                scale={0.78}
                inVessel
              />
            ))}
          </group>
          {/* Glass Door Window */}
          <mesh position={[0, 0, 0.015]}>
            <planeGeometry args={[1.1, 0.48]} />
            <primitive object={mats.glass} attach="material" />
          </mesh>
          {/* Brass Oven Door Handle */}
          <mesh position={[0, 0.29, 0.07]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.018, 0.018, 0.88, 10]} />
            <primitive object={mats.brass} attach="material" />
          </mesh>
        </group>
      </group>

      {/* Animated Wooden Spoon & Hand Stirring the Skillet */}
      <group ref={spoonGroupRef} visible={false}>
        <mesh position={[0, 0.12, 0]} castShadow>
          <cylinderGeometry args={[0.018, 0.022, 0.42, 8]} />
          <primitive object={mats.woodHandle} attach="material" />
        </mesh>
        <mesh position={[0, -0.09, 0]} scale={[1.1, 0.4, 1.5]} castShadow>
          <sphereGeometry args={[0.055, 10, 8]} />
          <primitive object={mats.woodHandle} attach="material" />
        </mesh>
        <mesh position={[0, 0.3, 0]} castShadow>
          <dodecahedronGeometry args={[0.06, 1]} />
          <primitive object={mats.skin} attach="material" />
        </mesh>
      </group>

      {/* ==================== STATION 5: PLATING COUNTER (x = 2.85) ==================== */}
      <group position={[2.85, 0.9, 0.02]}>
        <ContactShadowDisk radius={0.48} opacity={0.28} position={[0, 0.005, 0]} />
        {/* Woven wooden charger mat */}
        <mesh position={[0, 0.01, 0]} receiveShadow>
          <cylinderGeometry args={[0.46, 0.47, 0.018, 28]} />
          <meshStandardMaterial color="#d2a472" roughness={0.82} />
        </mesh>
        {/* Hand-thrown Cream Stoneware Dinner Plate */}
        <mesh position={[0, 0.032, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.38, 0.28, 0.036, 28]} />
          <primitive object={mats.creamCeramic} attach="material" />
        </mesh>
        {/* Terracotta Painted Rim Accent */}
        <mesh position={[0, 0.052, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.375, 0.008, 8, 28]} />
          <primitive object={mats.terracotta} attach="material" />
        </mesh>
        {/* Plated 3D Ingredients nicely composed on the plate! */}
        {platedItems.map((item, idx) => {
          const isBase =
            item.defId === 'butter' ||
            item.defId === 'olive_oil' ||
            item.defId === 'chicken_stock' ||
            item.defId === 'lemon';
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
              inVessel
            />
          );
        })}
      </group>
    </>
  );
};

export const KitchenScene3D: React.FC<KitchenScene3DProps> = (props) => {
  return (
    <Canvas
      shadows
      dpr={[1, 3]}
      camera={{ position: [-0.95, 1.78, 1.05], fov: 46, near: 0.08, far: 120 }}
      gl={{
        antialias: true,
        preserveDrawingBuffer: true,
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.08,
        outputColorSpace: THREE.SRGBColorSpace,
      }}
      style={{ width: '100%', height: '100%', display: 'block' }}
    >
      <KitchenWorldInner {...props} />
    </Canvas>
  );
};
