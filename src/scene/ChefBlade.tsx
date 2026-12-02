import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

export function ChefBladeGeometry() {
  const blade = useMemo(() => {
    // Profile in side view, from the heel along the edge to the tip and back along the spine.
    const profile = new THREE.Shape();
    profile.moveTo(-0.138, -0.037);
    profile.quadraticCurveTo(0.072, -0.041, 0.14, 0.024);
    profile.quadraticCurveTo(0.087, 0.04, -0.138, 0.036);
    profile.closePath();
    const geometry = new THREE.ExtrudeGeometry(profile, {
      depth: 0.003, bevelEnabled: true, bevelThickness: 0.001,
      bevelSize: 0.001, bevelSegments: 1, curveSegments: 8,
    });
    geometry.translate(0, 0, -0.0015);
    geometry.rotateY(Math.PI / 2);
    return geometry;
  }, []);
  useEffect(() => () => blade.dispose(), [blade]);
  return <primitive object={blade} attach="geometry" />;
}
