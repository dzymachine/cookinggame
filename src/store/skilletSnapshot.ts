export interface SkilletPieceSnapshot {
  x: number;
  z: number;
  rotY: number;
  tiltX: number;
  tiltZ: number;
  baseY: number;
  scaleX: number;
  scaleZ: number;
  shade: number;
}

export interface SkilletVisualSnapshot {
  pieces: Record<string, SkilletPieceSnapshot[]>;
  sauceRadius: number;
  sauceRotationY: number;
}

type SnapshotProvider = () => SkilletVisualSnapshot;

let activeProvider: SnapshotProvider | null = null;

export function registerSkilletSnapshotProvider(
  provider: SnapshotProvider | null
): void {
  activeProvider = provider;
}

export function captureSkilletVisualSnapshot(): SkilletVisualSnapshot {
  if (!activeProvider) {
    return { pieces: {}, sauceRadius: 0.18, sauceRotationY: 0 };
  }
  return activeProvider();
}
