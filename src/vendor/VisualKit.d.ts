import * as THREE from 'three';

export const MaterialPreset: Readonly<{
  METAL: 'metal';
  PAINTED_METAL: 'painted_metal';
  GUNMETAL: 'gunmetal';
  PLASTIC: 'plastic';
  RUBBER: 'rubber';
  CLOTH: 'cloth';
  LEATHER: 'leather';
  WOOD: 'wood';
  STONE: 'stone';
  CONCRETE: 'concrete';
  TARMAC: 'tarmac';
  GRASS: 'grass';
  SAND: 'sand';
  GLASS: 'glass';
  EMISSIVE: 'emissive';
}>;

export const SurfacePattern: Readonly<{
  CONCRETE: 'concrete';
  STEEL_PLATE: 'steel_plate';
  BLOCKWORK: 'blockwork';
  PAINTED_PANEL: 'painted_panel';
}>;

export function createMaterial(
  preset: string,
  overrides?: Record<string, unknown>
): THREE.MeshPhysicalMaterial;

export function createRoundedBox(options?: {
  width?: number;
  height?: number;
  depth?: number;
  segments?: number;
  radius?: number;
  preset?: string;
  color?: THREE.ColorRepresentation;
  material?: THREE.Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
}): THREE.Mesh;

export function createSunLight(options?: {
  color?: THREE.ColorRepresentation;
  intensity?: number;
  position?: { x: number; y: number; z: number };
  target?: { x: number; y: number; z: number };
  radius?: number;
  mapSize?: number;
  castShadow?: boolean;
  syncEnvironment?: boolean;
}): THREE.DirectionalLight;

export function createFillLight(options?: {
  skyColor?: THREE.ColorRepresentation;
  groundColor?: THREE.ColorRepresentation;
  intensity?: number;
}): THREE.HemisphereLight;

export function createContactShadow(options?: {
  radius?: number;
  resolution?: number;
  color?: string;
  opacity?: number;
}): THREE.Mesh;

export function createSkyGradient(options?: {
  radius?: number;
  sunDirection?: number[];
  zenith?: THREE.ColorRepresentation;
  horizon?: THREE.ColorRepresentation;
  ground?: THREE.ColorRepresentation;
  sunColor?: THREE.ColorRepresentation;
  cloudColor?: THREE.ColorRepresentation;
  cloudShadow?: THREE.ColorRepresentation;
  cloudCoverage?: number;
  cloudOpacity?: number;
}): THREE.Mesh;

export function createSurfaceMaterial(options?: {
  pattern?: string;
  baseColor?: THREE.ColorRepresentation;
  accentColor?: THREE.ColorRepresentation;
  repeat?: number | [number, number];
  normalScale?: number;
  seed?: number;
  size?: number;
}): THREE.MeshStandardMaterial;
