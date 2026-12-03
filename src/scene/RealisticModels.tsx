import React, { Suspense, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';

export const POLY_HAVEN_MODELS = {
  yellow_onion: '/models/yellow_onion/yellow_onion.gltf',
  lemon: '/models/lemon/lemon.gltf',
  wooden_cutting_board: '/models/wooden_cutting_board/wooden_cutting_board.gltf',
  wooden_spoon: '/models/wooden_spoon/wooden_spoon.gltf',
  pot_enamel_01: '/models/pot_enamel_01/pot_enamel_01.gltf',
  electric_stove: '/models/electric_stove/electric_stove.gltf',
  brass_pan_01: '/models/brass_pan_01/brass_pan_01.gltf',
  potted_plant_04: '/models/potted_plant_04/potted_plant_04.gltf',
  wine_bottles_01: '/models/wine_bottles_01/wine_bottles_01.gltf',
  jug_01: '/models/jug_01/jug_01.gltf',
  ceramic_pot: '/models/ceramic_pot/ceramic_pot.gltf',
  wooden_bowl_01: '/models/wooden_bowl_01/wooden_bowl_01.gltf',
} as const;

export type PolyHavenModelKey = keyof typeof POLY_HAVEN_MODELS;

let modelsPreloaded = false;

/**
 * Lazily preloads all local CC0 Poly Haven photogrammetry models
 * when entering Creative mode instead of blocking initial Login/Home load.
 */
export function preloadKitchenModels(): void {
  if (modelsPreloaded) return;
  modelsPreloaded = true;
  Object.values(POLY_HAVEN_MODELS).forEach((url) => {
    useGLTF.preload(url);
  });
}

const _tintWhite = new THREE.Color('#ffffff');
const _tintTarget = new THREE.Color();
const _tintMixed = new THREE.Color();

interface ModelErrorBoundaryProps {
  fallback: React.ReactNode;
  children: React.ReactNode;
}

interface ModelErrorBoundaryState {
  hasError: boolean;
}

class ModelErrorBoundary extends React.Component<
  ModelErrorBoundaryProps,
  ModelErrorBoundaryState
> {
  constructor(props: ModelErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ModelErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

interface NormalizedGltfProps {
  model: PolyHavenModelKey;
  targetHeight?: number;
  fitBox?: [number, number, number];
  uniformScale?: number;
  preservePivot?: boolean;
  hideNodes?: string[];
  onlyNodes?: string[];
  hideMaterials?: string[];
  position?: [number, number, number];
  rotation?: [number, number, number];
  tintColor?: string;
  tintStrength?: number;
  roughnessOverride?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

const NormalizedGltfInner: React.FC<NormalizedGltfProps> = ({
  model,
  targetHeight,
  fitBox,
  uniformScale,
  preservePivot = false,
  hideNodes,
  onlyNodes,
  hideMaterials,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  tintColor,
  tintStrength = 0,
  roughnessOverride,
  castShadow = true,
  receiveShadow = true,
}) => {
  const { scene } = useGLTF(POLY_HAVEN_MODELS[model]);
  const hideKey = hideNodes?.join(',') ?? '';
  const onlyKey = onlyNodes?.join(',') ?? '';
  const hideMatKey = hideMaterials?.join(',') ?? '';

  // Clone scene & materials once per mount so per-item cook tints never mutate shared cache
  const { cloned, offset, scaleVec, clonedMaterials } = useMemo(() => {
    const clone = scene.clone(true);
    const mats: THREE.MeshStandardMaterial[] = [];
    const hideSet = new Set(hideKey ? hideKey.split(',') : []);
    const onlySet = new Set(onlyKey ? onlyKey.split(',') : []);
    const hideMatSet = new Set(hideMatKey ? hideMatKey.split(',') : []);

    // If onlyNodes is specified, remove sibling top-level nodes before measuring Box3
    if (onlySet.size > 0) {
      const toRemove: THREE.Object3D[] = [];
      for (const child of clone.children) {
        if (!onlySet.has(child.name)) {
          toRemove.push(child);
        }
      }
      for (const rem of toRemove) {
        rem.removeFromParent();
      }
    }

    const cloneMaterial = (m: THREE.Material): THREE.Material => {
      const c = m.clone();
      if ((c as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        const std = c as THREE.MeshStandardMaterial;
        // Poly Haven GLTFs pack AO in the R channel of *_arm_1k.jpg without an explicit occlusionTexture.
        if (!std.aoMap && std.roughnessMap) {
          std.aoMap = std.roughnessMap;
          std.aoMapIntensity = 0.85;
        }
        mats.push(std);
      }
      return c;
    };

    const hiddenNodes: THREE.Object3D[] = [];
    clone.traverse((node) => {
      if (hideSet.has(node.name)) {
        hiddenNodes.push(node);
        return;
      }
      if ((node as THREE.Mesh).isMesh) {
        const mesh = node as THREE.Mesh;
        const matName = !Array.isArray(mesh.material) ? mesh.material?.name : '';
        if (matName && hideMatSet.has(matName)) {
          hiddenNodes.push(mesh);
          return;
        }
        mesh.castShadow = castShadow;
        mesh.receiveShadow = receiveShadow;
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map(cloneMaterial);
        } else if (mesh.material) {
          mesh.material = cloneMaterial(mesh.material);
        }
      }
    });
    for (const h of hiddenNodes) {
      h.removeFromParent();
    }

    clone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const sx =
      typeof uniformScale === 'number'
        ? uniformScale
        : fitBox
          ? fitBox[0] / Math.max(0.001, size.x)
          : targetHeight
            ? targetHeight / Math.max(0.001, size.y)
            : 1;
    const sy =
      typeof uniformScale === 'number'
        ? uniformScale
        : fitBox
          ? fitBox[1] / Math.max(0.001, size.y)
          : targetHeight
            ? targetHeight / Math.max(0.001, size.y)
            : 1;
    const sz =
      typeof uniformScale === 'number'
        ? uniformScale
        : fitBox
          ? fitBox[2] / Math.max(0.001, size.z)
          : targetHeight
            ? targetHeight / Math.max(0.001, size.y)
            : 1;

    const localOffset: [number, number, number] = preservePivot
      ? [0, -box.min.y * sy, 0]
      : [-center.x * sx, -box.min.y * sy, -center.z * sz];

    return {
      cloned: clone,
      offset: localOffset,
      scaleVec: [sx, sy, sz] as [number, number, number],
      clonedMaterials: mats,
    };
  }, [
    scene,
    targetHeight,
    uniformScale,
    preservePivot,
    hideKey,
    onlyKey,
    hideMatKey,
    fitBox?.[0],
    fitBox?.[1],
    fitBox?.[2],
    castShadow,
    receiveShadow,
  ]);

  useEffect(() => {
    const clampedStrength = Math.max(0, Math.min(1, tintStrength));
    if (tintColor) {
      _tintTarget.set(tintColor);
      _tintMixed.copy(_tintWhite).lerp(_tintTarget, clampedStrength);
    } else {
      _tintMixed.copy(_tintWhite);
    }

    for (const mat of clonedMaterials) {
      mat.color.copy(_tintMixed);
      if (typeof roughnessOverride === 'number') {
        mat.roughness = roughnessOverride;
      }
    }
  }, [clonedMaterials, tintColor, tintStrength, roughnessOverride]);

  useEffect(() => {
    return () => {
      for (const mat of clonedMaterials) {
        mat.dispose();
      }
    };
  }, [clonedMaterials]);

  return (
    <group position={position} rotation={rotation}>
      <primitive object={cloned} position={offset} scale={scaleVec} />
    </group>
  );
};

export interface RealisticModelProps extends NormalizedGltfProps {
  fallback?: React.ReactNode;
}

export const RealisticModel: React.FC<RealisticModelProps> = ({
  fallback = null,
  ...props
}) => {
  return (
    <ModelErrorBoundary fallback={fallback}>
      <Suspense fallback={fallback}>
        <NormalizedGltfInner {...props} />
      </Suspense>
    </ModelErrorBoundary>
  );
};
