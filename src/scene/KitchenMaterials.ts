import * as THREE from 'three';

export interface BistroKitchenMaterials {
  backsplash: THREE.MeshStandardMaterial;
  countertop: THREE.MeshStandardMaterial;
  cabinet: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  floor: THREE.MeshStandardMaterial;
  plasterWall: THREE.MeshStandardMaterial;
  dispose: () => void;
}

function loadRepeatingTex(
  loader: THREE.TextureLoader,
  url: string,
  repeat: [number, number],
  isColor: boolean,
  textures: THREE.Texture[]
): THREE.Texture {
  const tex = loader.load(url);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = 8;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  textures.push(tex);
  return tex;
}

/**
 * Loads the 100% CC0 "Warm French Bistro" PBR texture suite
 * (Poly Haven: kitchen_wood, patterned_terracotta_tiling, beige_wall_001;
 *  ambientCG: Tiles010, PaintedWood009A, Metal048A).
 */
export function createBistroKitchenMaterials(
  mood: 'morning' | 'golden_hour'
): BistroKitchenMaterials {
  const loader = new THREE.TextureLoader();
  const textures: THREE.Texture[] = [];
  const warmTint = mood === 'morning' ? '#ffffff' : '#ffe8d2';

  // 1. Classic white ceramic subway tile backsplash (ambientCG Tiles010)
  // Backsplash box is 8.6m x 1.24m; 9.0 x 1.3 keeps 1:1 texture aspect (~24cm x 15cm tiles)
  const tileColor = loadRepeatingTex(loader, '/textures/Tiles010/Tiles010_1K-JPG_Color.jpg', [9.0, 1.3], true, textures);
  const tileNormal = loadRepeatingTex(loader, '/textures/Tiles010/Tiles010_1K-JPG_NormalGL.jpg', [9.0, 1.3], false, textures);
  const tileRough = loadRepeatingTex(loader, '/textures/Tiles010/Tiles010_1K-JPG_Roughness.jpg', [9.0, 1.3], false, textures);
  const tileAo = loadRepeatingTex(loader, '/textures/Tiles010/Tiles010_1K-JPG_AmbientOcclusion.jpg', [9.0, 1.3], false, textures);
  const backsplash = new THREE.MeshStandardMaterial({
    color: mood === 'morning' ? '#fffcf7' : '#fae8d4',
    map: tileColor,
    normalMap: tileNormal,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: tileRough,
    aoMap: tileAo,
    aoMapIntensity: 0.55,
    roughness: 0.62,
    metalness: 0,
  });

  // 2. Varnished oak butcher-block countertop (Poly Haven kitchen_wood)
  // Uses world-projected UVs on RoundedBlock (1.0 repeat = 1 texture unit)
  const woodDiff = loadRepeatingTex(loader, '/textures/kitchen_wood/diffuse.jpg', [1, 1], true, textures);
  const woodNor = loadRepeatingTex(loader, '/textures/kitchen_wood/nor_gl.jpg', [1, 1], false, textures);
  const woodArm = loadRepeatingTex(loader, '/textures/kitchen_wood/arm.jpg', [1, 1], false, textures);
  const countertop = new THREE.MeshStandardMaterial({
    color: mood === 'morning' ? '#f8ecdc' : '#f3dbb8',
    map: woodDiff,
    normalMap: woodNor,
    normalScale: new THREE.Vector2(0.65, 0.65),
    aoMap: woodArm,
    aoMapIntensity: 0.5,
    roughnessMap: woodArm,
    roughness: 0.72,
    metalness: 0,
  });

  // 3. Sage/bistro green painted wood cabinetry (ambientCG PaintedWood009A)
  // Uses world-projected UVs on RoundedBlock
  const cabColor = loadRepeatingTex(loader, '/textures/PaintedWood009A/PaintedWood009A_1K-JPG_Color.jpg', [1, 1], true, textures);
  const cabNor = loadRepeatingTex(loader, '/textures/PaintedWood009A/PaintedWood009A_1K-JPG_NormalGL.jpg', [1, 1], false, textures);
  const cabRough = loadRepeatingTex(loader, '/textures/PaintedWood009A/PaintedWood009A_1K-JPG_Roughness.jpg', [1, 1], false, textures);
  const cabAo = loadRepeatingTex(loader, '/textures/PaintedWood009A/PaintedWood009A_1K-JPG_AmbientOcclusion.jpg', [1, 1], false, textures);
  const cabinet = new THREE.MeshStandardMaterial({
    color: mood === 'morning' ? '#bfd2c4' : '#b7c7b2',
    map: cabColor,
    normalMap: cabNor,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: cabRough,
    aoMap: cabAo,
    aoMapIntensity: 0.45,
    roughness: 0.75,
    metalness: 0,
  });

  // 4. Brushed warm brass hardware & knobs (ambientCG Metal048A)
  const brassColor = loadRepeatingTex(loader, '/textures/Metal048A/Metal048A_1K-JPG_Color.jpg', [1, 1], true, textures);
  const brassNor = loadRepeatingTex(loader, '/textures/Metal048A/Metal048A_1K-JPG_NormalGL.jpg', [1, 1], false, textures);
  const brassRough = loadRepeatingTex(loader, '/textures/Metal048A/Metal048A_1K-JPG_Roughness.jpg', [1, 1], false, textures);
  const brassMetal = loadRepeatingTex(loader, '/textures/Metal048A/Metal048A_1K-JPG_Metalness.jpg', [1, 1], false, textures);
  const brass = new THREE.MeshStandardMaterial({
    color: '#f4d182',
    map: brassColor,
    normalMap: brassNor,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: brassRough,
    metalnessMap: brassMetal,
    roughness: 0.32,
    metalness: 0.92,
  });

  // 5. French octagon terracotta tiling floor (Poly Haven patterned_terracotta_tiling)
  // Floor plane is 12m x 8m; 4.5 x 3.0 gives realistic ~38cm terracotta octagon tiles
  const floorDiff = loadRepeatingTex(loader, '/textures/patterned_terracotta_tiling/diffuse.jpg', [4.5, 3.0], true, textures);
  const floorNor = loadRepeatingTex(loader, '/textures/patterned_terracotta_tiling/nor_gl.jpg', [4.5, 3.0], false, textures);
  const floorArm = loadRepeatingTex(loader, '/textures/patterned_terracotta_tiling/arm.jpg', [4.5, 3.0], false, textures);
  const floor = new THREE.MeshStandardMaterial({
    color: warmTint,
    map: floorDiff,
    normalMap: floorNor,
    normalScale: new THREE.Vector2(0.75, 0.75),
    aoMap: floorArm,
    aoMapIntensity: 0.55,
    roughnessMap: floorArm,
    roughness: 0.82,
    metalness: 0,
  });

  // 6. Warm plaster upper walls (Poly Haven beige_wall_001)
  const wallDiff = loadRepeatingTex(loader, '/textures/beige_wall_001/diffuse.jpg', [2.2, 1.6], true, textures);
  const wallNor = loadRepeatingTex(loader, '/textures/beige_wall_001/nor_gl.jpg', [2.2, 1.6], false, textures);
  const wallArm = loadRepeatingTex(loader, '/textures/beige_wall_001/arm.jpg', [2.2, 1.6], false, textures);
  const plasterWall = new THREE.MeshStandardMaterial({
    color: mood === 'morning' ? '#fff7ed' : '#f7dec4',
    map: wallDiff,
    normalMap: wallNor,
    normalScale: new THREE.Vector2(0.45, 0.45),
    aoMap: wallArm,
    aoMapIntensity: 0.35,
    roughnessMap: wallArm,
    roughness: 0.94,
    metalness: 0,
  });

  const materials = [backsplash, countertop, cabinet, brass, floor, plasterWall];

  return {
    backsplash,
    countertop,
    cabinet,
    brass,
    floor,
    plasterWall,
    dispose: () => {
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}
