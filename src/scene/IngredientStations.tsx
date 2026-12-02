import { useLayoutEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { FoodMesh3D } from './FoodMesh3D';
import { KitchenItem } from '../sim/types';
import { INGREDIENTS } from '../sim/ingredients';

type Point = [number, number, number];

// Shelf positions in pantry-local coordinates.
const shelf: Record<string, Point> = {
  yellow_onion: [-0.56, 0.13, 0.14], tomato: [-0.35, 0.13, 0.18],
  garlic: [-0.14, 0.13, 0.12], chicken_breast: [0.14, 0.01, 0.24],
  butter: [0.42, 0.01, 0.24], pasta: [-0.44, 0.45, -0.14], egg: [-0.26, 0.91, -0.14],
};

function BasketItem({ item, index }: { item: KitchenItem; index: number }) {
  const group = useRef<THREE.Group>(null);
  const elapsed = useRef(0);
  const start = shelf[item.defId] ?? [0, 0.4, 0];
  const slot = index % 10;
  const x = (slot % 5 - 2) * 0.084 + 0.12;
  const z = 0.49 + Math.floor(slot / 5) * 0.09;
  const y = 0.035 + Math.min(3, Math.floor(index / 10)) * 0.043;
  useFrame((_, dt) => {
    if (!group.current || elapsed.current >= 1) return;
    const t = elapsed.current = Math.min(1, elapsed.current + dt / 0.62);
    const ease = t * t * (3 - 2 * t);
    group.current.position.set(
      THREE.MathUtils.lerp(start[0], x, ease),
      THREE.MathUtils.lerp(start[1], y, ease) + 0.92 * t * (1 - t),
      THREE.MathUtils.lerp(start[2], z, ease),
    );
    group.current.rotation.y = ease * (slot % 3 - 1) * 0.75;
    group.current.scale.setScalar(1 - ease * 0.53);
  });
  return <group ref={group} position={start}><FoodMesh3D item={item} /></group>;
}

// All of the basket slats share one unit box and one material.
function BasketFrame() {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current!;
    const piece = new THREE.Object3D();
    const tint = new THREE.Color();
    let index = 0;
    function addSlat(position: Point, size: Point, color: string) {
      piece.position.set(...position);
      piece.scale.set(...size);
      piece.updateMatrix();
      mesh.setMatrixAt(index, piece.matrix);
      mesh.setColorAt(index, tint.set(color));
      index += 1;
    }
    addSlat([0, 0.015, 0], [0.51, 0.03, 0.25], '#ab7343');
    for (const y of [0.042, 0.08, 0.118]) {
      for (const z of [-0.125, 0.125]) addSlat([0, y, z], [0.53, 0.023, 0.014], '#d1a067');
      for (const x of [-0.252, 0.252]) addSlat([x, y, 0], [0.016, 0.023, 0.25], '#bb8956');
    }
    for (const x of [-0.246, 0.246]) {
      for (const z of [-0.12, 0.12]) addSlat([x, 0.067, z], [0.025, 0.135, 0.024], '#996437');
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, []);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, 17]} position={[0.12, 0, 0.535]} receiveShadow>
      <boxGeometry />
      <meshStandardMaterial roughness={0.79} />
    </instancedMesh>
  );
}

export function PantryBasket({ items }: { items: KitchenItem[] }) {
  return <>
    <BasketFrame />
    {items.map((item, index) => <BasketItem key={item.id} item={item} index={index} />)}
  </>;
}

export function PrepIngredient({ item, active, index, count, cutContactTime, onPick, onHint }: {
  item: KitchenItem; active: boolean; index: number; count: number;
  cutContactTime: number; onPick: () => void; onHint?: (hint: string | null) => void;
}) {
  const group = useRef<THREE.Group>(null);
  const columns = Math.max(1, Math.ceil(count / 8));
  const column = Math.floor(index / 8);
  const side = index % 2 ? 1 : -1;
  const x = active ? 0 : side * (0.39 + (column + 0.5) * 0.3 / columns);
  const z = active ? 0 : -0.32 + Math.floor(index % 8 / 2) * 0.20;
  const size = active ? 1 : Math.min(0.62, 0.75 / columns);
  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    const ease = 1 - Math.exp(-dt * 14);
    g.position.x += (x - g.position.x) * ease;
    g.position.z += (z - g.position.z) * ease;
    const lift = Math.min(0.09, Math.abs(x - g.position.x) * 0.35);
    g.position.y += ((active ? 0.058 : 0.008) + lift - g.position.y) * ease;
    g.scale.setScalar(THREE.MathUtils.lerp(g.scale.x, size, ease));
  });
  return <group ref={group} onClick={e => { e.stopPropagation(); onPick(); }}
    onPointerOver={e => { e.stopPropagation(); onHint?.(active ? 'Click to change cut' : 'Select ' + INGREDIENTS[item.defId].name); }}
    onPointerOut={() => onHint?.(null)}>
    <mesh position={[0, 0.07, 0]}>
      <boxGeometry args={[0.24, 0.17, 0.24]} /><meshBasicMaterial visible={false} />
    </mesh>
    <FoodMesh3D item={item} cutContactTime={cutContactTime} />
  </group>;
}
