import * as THREE from 'three';

export class FeedbackController {
  reducedMotion: boolean;
  constructor(options?: {
    enabled?: boolean;
    haptics?: boolean;
    intensity?: number;
    reducedMotion?: boolean;
  });
  trigger(options?: {
    strength?: number;
    duration?: number;
    fovKick?: number;
    vibrationMs?: number;
  }): boolean;
  update(delta: number): { offset: THREE.Vector3; fovKick: number };
  clear(): void;
  setSuspended(value: boolean): void;
  dispose(): void;
}
