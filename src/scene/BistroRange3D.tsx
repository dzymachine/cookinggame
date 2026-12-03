import React, { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { ThreeEvent, useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { HEAT_ORDER, OVEN_TEMPS } from '../sim/engine';
import { StationId, VesselState } from '../sim/types';
import { POLY_HAVEN_MODELS } from './RealisticModels';

interface BistroRange3DProps {
  station: StationId;
  pan: VesselState;
  oven: VesselState;
  onClickBurnerKnob?: (vessel: 'pan' | 'pot') => void;
  onClickOven?: () => void;
  onHoverHint?: (hint: string | null) => void;
  fallback?: React.ReactNode;
}

class RangeErrorBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { fallback: React.ReactNode; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

const BistroRangeInner: React.FC<Omit<BistroRange3DProps, 'fallback'>> = ({
  station,
  pan,
  oven,
  onClickBurnerKnob,
  onClickOven,
  onHoverHint,
}) => {
  const { scene } = useGLTF(POLY_HAVEN_MODELS.electric_stove);

  const dial1Ref = useRef<THREE.Object3D | null>(null);
  const dial4Ref = useRef<THREE.Object3D | null>(null);
  const doorRef = useRef<THREE.Object3D | null>(null);
  const baseDoorRotX = useRef(0);

  const { cloned, offset, scale, materials } = useMemo(() => {
    const clone = scene.clone(true);
    const clonedMats: THREE.Material[] = [];

    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (mesh.material) {
          const mat = (mesh.material as THREE.Material).clone();
          if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
            const std = mat as THREE.MeshStandardMaterial;
            if (std.name === 'electric_stove_glass') {
              std.transparent = true;
              std.opacity = 0.34;
              std.roughness = 0.08;
            } else {
              // Subtle warm bistro ivory tint over crisp white enamel
              std.color.multiply(new THREE.Color('#fff9f0'));
            }
          }
          mesh.material = mat;
          clonedMats.push(mat);
        }
      }
    });

    const box = new THREE.Box3().setFromObject(clone);

    // Proportions keep the 4 stovetop burners near-circular (sx/sz ≈ 1.11)
    // and match counter height (0.859 * 1.05 = 0.902m) and depth (0.61 * 1.86 = 1.135m)
    const sx = 2.06;
    const sy = 1.05;
    const sz = 1.86;

    // Counter-scale dial holders along X so rotating knobs stay perfectly circular
    for (let i = 1; i <= 6; i++) {
      const dial = clone.getObjectByName(`dial_${i}`);
      if (dial && dial.parent) {
        const holder = new THREE.Group();
        holder.name = `dial_holder_${i}`;
        holder.position.copy(dial.position);
        holder.scale.set(sy / sx, 1, 1);
        dial.parent.add(holder);
        dial.position.set(0, 0, 0);
        holder.add(dial);
      }
    }

    return {
      cloned: clone,
      // Center X on 0, sit flush on floor (y=0), back against backsplash (z=-0.58)
      offset: [0, -box.min.y * sy, -0.02] as [number, number, number],
      scale: [sx, sy, sz] as [number, number, number],
      materials: clonedMats,
    };
  }, [scene]);

  useEffect(() => {
    dial1Ref.current = cloned.getObjectByName('dial_1') ?? null;
    dial4Ref.current = cloned.getObjectByName('dial_4') ?? null;
    doorRef.current = cloned.getObjectByName('door_top') ?? null;
    if (doorRef.current) {
      baseDoorRotX.current = doorRef.current.rotation.x;
    }
    return () => {
      materials.forEach((m) => m.dispose());
    };
  }, [cloned, materials]);

  // Smoothly animate stove knobs & ajar oven door
  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1);
    const ease = 1 - Math.exp(-dt * 10);

    if (dial1Ref.current) {
      const idx = HEAT_ORDER.indexOf(pan.heatLevel);
      const targetAngle = -(idx / (HEAT_ORDER.length - 1)) * 2.5;
      dial1Ref.current.rotation.z = THREE.MathUtils.lerp(
        dial1Ref.current.rotation.z,
        targetAngle,
        ease
      );
    }

    if (dial4Ref.current) {
      const idx = OVEN_TEMPS.indexOf(oven.ovenTemp);
      const targetAngle = -(idx / (OVEN_TEMPS.length - 1)) * 2.3;
      dial4Ref.current.rotation.z = THREE.MathUtils.lerp(
        dial4Ref.current.rotation.z,
        targetAngle,
        ease
      );
    }

    if (doorRef.current) {
      const targetDoor =
        baseDoorRotX.current + (station === 'oven' ? 0.28 : 0);
      doorRef.current.rotation.x = THREE.MathUtils.lerp(
        doorRef.current.rotation.x,
        targetDoor,
        ease
      );
    }
  });

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    const name = e.object?.name || '';
    if (name === 'dial_1' || name === 'dial_2' || name === 'dial_3') {
      e.stopPropagation();
      document.body.style.cursor = 'pointer';
      onHoverHint?.(
        `Click stove knob to cycle Skillet heat (currently ${pan.heatLevel.replace('_', '-')})`
      );
    } else if (
      name === 'dial_4' ||
      name === 'dial_5' ||
      name === 'dial_6' ||
      name === 'door_top' ||
      name === 'handle_bottom_attachment'
    ) {
      e.stopPropagation();
      document.body.style.cursor = 'pointer';
      onHoverHint?.(
        station === 'oven'
          ? `Click Oven to cycle temp (currently ${oven.ovenTemp === 0 ? 'Off' : `${oven.ovenTemp}°F`})`
          : 'Click Oven door or knob to inspect & bake'
      );
    }
  };

  const handlePointerOut = () => {
    document.body.style.cursor = 'auto';
    onHoverHint?.(null);
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    const name = e.object?.name || '';
    if (name === 'dial_1' || name === 'dial_2' || name === 'dial_3') {
      e.stopPropagation();
      onClickBurnerKnob?.('pan');
    } else if (
      name === 'dial_4' ||
      name === 'dial_5' ||
      name === 'dial_6' ||
      name === 'door_top' ||
      name === 'handle_bottom_attachment'
    ) {
      e.stopPropagation();
      onClickOven?.();
    }
  };

  return (
    <group
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
      onClick={handleClick}
    >
      <primitive
        object={cloned}
        position={offset}
        scale={scale}
      />
      {/* Warm interior oven glow when oven is heated */}
      {oven.ovenTemp > 0 && (
        <pointLight
          position={[0, 0.56, 0.14]}
          color="#ff943b"
          intensity={2.2}
          distance={2.6}
        />
      )}
    </group>
  );
};

export const BistroRange3D: React.FC<BistroRange3DProps> = ({
  fallback = null,
  ...props
}) => {
  return (
    <RangeErrorBoundary fallback={fallback}>
      <Suspense fallback={fallback}>
        <BistroRangeInner {...props} />
      </Suspense>
    </RangeErrorBoundary>
  );
};
