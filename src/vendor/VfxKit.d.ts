import * as THREE from 'three';

export const EmitterShape: Readonly<{
  POINT: 'point';
  BOX: 'box';
  SPHERE: 'sphere';
  CONE: 'cone';
  DISK: 'disk';
  EDGE: 'edge';
}>;

export const ParticleBlending: Readonly<{
  NORMAL: 'normal';
  ADDITIVE: 'additive';
  MULTIPLY: 'multiply';
}>;

export const ParticleAppearance: Readonly<{
  DEFAULT: 'default';
  GRADIENT: 'gradient';
  CIRCULAR: 'circular';
  RING: 'ring';
}>;

export class ParticleSystem {
  mesh: THREE.InstancedMesh;
  object3D: THREE.Object3D;
  activeCount: number;
  constructor(config?: Record<string, unknown>);
  emit(count?: number, origin?: THREE.Vector3 | number[]): void;
  update(dt: number, camera?: THREE.Camera): void;
  clear(): void;
  dispose(): void;
}
