import React, { useMemo } from 'react';
import { getItemVisualColor } from '../sim/engine';
import { KitchenItem } from '../sim/types';

interface FoodMesh3DProps {
  item: KitchenItem;
  position?: [number, number, number];
  scale?: number;
  inVessel?: boolean;
}

function seededOffset(seed: string, idx: number, spread: number): [number, number, number] {
  let h = 2166136261;
  const str = `${seed}_${idx}`;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const r1 = ((h >>> 0) % 1000) / 1000;
  const r2 = (((h >>> 8) ^ idx * 31) % 1000) / 1000;
  const angle = r1 * Math.PI * 2;
  const dist = Math.sqrt(Math.abs(r2)) * spread;
  return [Math.cos(angle) * dist, 0, Math.sin(angle) * dist];
}

export const FoodMesh3D: React.FC<FoodMesh3DProps> = ({
  item,
  position = [0, 0, 0],
  scale = 1,
  inVessel = false,
}) => {
  const color = getItemVisualColor(item);
  const isTranslucent = item.stage === 'translucent';
  const isCaramel = item.stage === 'caramelized';
  const isBurnt = item.stage === 'burnt';
  const isMelted = item.stage === 'melted' || item.stage === 'golden';

  const roughness = isBurnt
    ? 0.96
    : isCaramel
      ? 0.2
      : isTranslucent
        ? 0.28
        : 0.55;

  const clearcoat = isCaramel ? 0.85 : isTranslucent ? 0.5 : 0.15;

  const pieceOffsets = useMemo(() => {
    const count =
      item.cutStyle === 'minced'
        ? 18
        : item.cutStyle === 'diced'
          ? 12
          : item.cutStyle === 'julienned'
            ? 10
            : item.cutStyle === 'sliced'
              ? 6
              : item.cutStyle === 'chunky'
                ? 6
                : 1;
    const spread = inVessel ? 0.24 : 0.18;
    return Array.from({ length: count }, (_, idx) => {
      const [x, , z] = seededOffset(item.id, idx, spread);
      return { x, z, rotY: (idx * 1.37) % (Math.PI * 2) };
    });
  }, [item.id, item.cutStyle, inVessel]);

  const seasoningSpecs = useMemo(
    () =>
      Array.from({ length: 16 }, (_, idx) =>
        seededOffset(item.id + '_sp', idx, inVessel ? 0.26 : 0.16)
      ),
    [item.id, inVessel]
  );

  // 1. LIQUIDS (Olive oil, chicken stock, lemon juice)
  if (item.defId === 'olive_oil' || item.defId === 'chicken_stock' || item.defId === 'lemon') {
    const radius = inVessel ? 0.31 : 0.14;
    const opacity = item.defId === 'olive_oil' ? 0.55 : item.defId === 'lemon' ? 0.48 : 0.72;
    return (
      <group position={position} scale={scale}>
        <mesh position={[0, 0.006, 0]} receiveShadow>
          <cylinderGeometry args={[radius, radius * 0.96, 0.008, 20]} />
          <meshPhysicalMaterial
            color={color}
            roughness={0.1}
            metalness={0}
            clearcoat={0.95}
            transparent
            opacity={opacity}
          />
        </mesh>
      </group>
    );
  }

  // 2. SEASONINGS (Salt & Pepper speckles)
  if (item.defId === 'kosher_salt' || item.defId === 'black_pepper') {
    return (
      <group position={position} scale={scale}>
        {seasoningSpecs.map(([x, , z], i) => (
          <mesh key={i} position={[x, 0.048, z]}>
            <octahedronGeometry args={[0.011, 0]} />
            <meshStandardMaterial color={color} roughness={0.6} />
          </mesh>
        ))}
      </group>
    );
  }

  // 3. BUTTER (Square pat -> gleaming melted butter glaze underneath solids)
  if (item.defId === 'butter') {
    if (inVessel && (isMelted || isBurnt)) {
      return (
        <group position={position} scale={scale}>
          <mesh position={[0, 0.005, 0]} receiveShadow>
            <cylinderGeometry args={[0.29, 0.3, 0.007, 20]} />
            <meshPhysicalMaterial
              color={color}
              roughness={isBurnt ? 0.85 : 0.12}
              clearcoat={isBurnt ? 0.1 : 0.95}
              transparent
              opacity={0.68}
            />
          </mesh>
        </group>
      );
    }
    return (
      <group position={position} scale={scale}>
        <mesh position={[0, 0.055, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.16, 0.1, 0.12]} />
          <meshPhysicalMaterial color={color} roughness={0.35} clearcoat={0.35} />
        </mesh>
      </group>
    );
  }

  // 4. EGG (Cute sunny-side-up in vessel, or whole speckled farm egg)
  if (item.defId === 'egg') {
    if (inVessel) {
      return (
        <group position={position} scale={scale}>
          <mesh position={[0, 0.018, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.17, 0.19, 0.022, 16]} />
            <meshPhysicalMaterial
              color={isBurnt ? '#2e2217' : '#fffdf5'}
              roughness={0.25}
              clearcoat={0.5}
            />
          </mesh>
          <mesh position={[0.02, 0.042, -0.01]} castShadow>
            <sphereGeometry args={[0.068, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6]} />
            <meshPhysicalMaterial
              color={isBurnt ? '#3d2a14' : '#ffb923'}
              roughness={0.18}
              clearcoat={0.85}
            />
          </mesh>
        </group>
      );
    }
    return (
      <group position={position} scale={scale}>
        <mesh position={[0, 0.09, 0]} scale={[1, 1.28, 1]} castShadow receiveShadow>
          <dodecahedronGeometry args={[0.085, 1]} />
          <meshPhysicalMaterial color="#f6e7d4" roughness={0.45} clearcoat={0.2} />
        </mesh>
      </group>
    );
  }

  // 5. PASTA (Cluster of ridged golden penne tubes)
  if (item.defId === 'pasta') {
    return (
      <group position={position} scale={scale}>
        {pieceOffsets.slice(0, 10).map((p, i) => (
          <mesh
            key={i}
            position={[p.x * 0.9, 0.032 + (i % 2) * 0.014, p.z * 0.9]}
            rotation={[Math.PI * 0.48, p.rotY, 0.2]}
            castShadow
            receiveShadow
          >
            <cylinderGeometry args={[0.022, 0.022, 0.11, 8]} />
            <meshPhysicalMaterial color={color} roughness={roughness} clearcoat={clearcoat} />
          </mesh>
        ))}
      </group>
    );
  }

  // 6. CHICKEN BREAST (Sculpted whole fillet or diced/sliced medallions)
  if (item.defId === 'chicken_breast') {
    if (item.cutStyle === 'whole') {
      return (
        <group position={position} scale={scale}>
          <mesh
            position={[0, 0.055, 0]}
            scale={[1.45, 0.58, 0.92]}
            castShadow
            receiveShadow
          >
            <dodecahedronGeometry args={[0.13, 1]} />
            <meshPhysicalMaterial
              color={color}
              roughness={roughness}
              clearcoat={clearcoat}
            />
          </mesh>
          {(item.stage === 'seared' || item.stage === 'cooked_through') && (
            <group position={[0, 0.105, 0]}>
              {[-0.06, 0, 0.06].map((x, idx) => (
                <mesh key={idx} position={[x, 0, 0]} rotation={[0, 0.3, 0]}>
                  <boxGeometry args={[0.015, 0.01, 0.15]} />
                  <meshStandardMaterial color="#7a441f" roughness={0.8} />
                </mesh>
              ))}
            </group>
          )}
        </group>
      );
    }
    return (
      <group position={position} scale={scale}>
        {pieceOffsets.map((p, i) => (
          <mesh
            key={i}
            position={[p.x, 0.038, p.z]}
            rotation={[0, p.rotY, 0]}
            castShadow
            receiveShadow
          >
            <boxGeometry
              args={
                item.cutStyle === 'sliced'
                  ? [0.14, 0.032, 0.045]
                  : item.cutStyle === 'chunky'
                    ? [0.085, 0.065, 0.08]
                    : [0.055, 0.048, 0.055]
              }
            />
            <meshPhysicalMaterial
              color={color}
              roughness={roughness}
              clearcoat={clearcoat}
            />
          </mesh>
        ))}
      </group>
    );
  }

  // 7. YELLOW ONION (Cute layered bulb OR distinct cut shapes!)
  if (item.defId === 'yellow_onion') {
    if (item.cutStyle === 'whole') {
      return (
        <group position={position} scale={scale}>
          <mesh position={[0, 0.11, 0]} scale={[1.05, 0.92, 1.05]} castShadow receiveShadow>
            <dodecahedronGeometry args={[0.125, 1]} />
            <meshPhysicalMaterial
              color={item.stage === 'raw' ? '#d9a45b' : color}
              roughness={0.58}
            />
          </mesh>
          {/* Cute top stem tuft */}
          <mesh position={[0, 0.22, 0]} castShadow>
            <coneGeometry args={[0.032, 0.08, 6]} />
            <meshStandardMaterial color="#8a9a5b" roughness={0.75} />
          </mesh>
        </group>
      );
    }

    return (
      <group position={position} scale={scale}>
        {pieceOffsets.map((p, i) => (
          <mesh
            key={i}
            position={[p.x, 0.028 + (i % 3) * 0.008, p.z]}
            rotation={[0, p.rotY, item.cutStyle === 'julienned' ? 0.12 : 0]}
            castShadow
            receiveShadow
          >
            {item.cutStyle === 'julienned' ? (
              <boxGeometry args={[0.14, 0.016, 0.022]} />
            ) : item.cutStyle === 'minced' ? (
              <boxGeometry args={[0.028, 0.018, 0.028]} />
            ) : item.cutStyle === 'sliced' ? (
              <torusGeometry args={[0.065, 0.014, 6, 14]} />
            ) : item.cutStyle === 'chunky' ? (
              <dodecahedronGeometry args={[0.056, 0]} />
            ) : (
              <boxGeometry args={[0.048, 0.028, 0.048]} />
            )}
            <meshPhysicalMaterial
              color={color}
              roughness={roughness}
              clearcoat={clearcoat}
              transparent={isTranslucent}
              opacity={isTranslucent ? 0.78 : 1}
            />
          </mesh>
        ))}
      </group>
    );
  }

  // 8. ROMA TOMATO (Plump crimson berry + green star calyx OR diced/sliced!)
  if (item.defId === 'tomato') {
    if (item.cutStyle === 'whole') {
      return (
        <group position={position} scale={scale}>
          <mesh position={[0, 0.1, 0]} scale={[0.92, 1.12, 0.92]} castShadow receiveShadow>
            <dodecahedronGeometry args={[0.105, 1]} />
            <meshPhysicalMaterial color={color} roughness={0.28} clearcoat={0.65} />
          </mesh>
          <mesh position={[0, 0.21, 0]} castShadow>
            <coneGeometry args={[0.045, 0.035, 5]} />
            <meshStandardMaterial color="#3f7d3a" roughness={0.7} />
          </mesh>
        </group>
      );
    }
    return (
      <group position={position} scale={scale}>
        {pieceOffsets.map((p, i) => (
          <mesh
            key={i}
            position={[p.x, 0.026 + (i % 2) * 0.008, p.z]}
            rotation={[0, p.rotY, 0]}
            castShadow
            receiveShadow
          >
            {item.cutStyle === 'sliced' ? (
              <cylinderGeometry args={[0.068, 0.068, 0.02, 12]} />
            ) : item.cutStyle === 'chunky' ? (
              <dodecahedronGeometry args={[0.052, 0]} />
            ) : (
              <boxGeometry args={[0.046, 0.03, 0.046]} />
            )}
            <meshPhysicalMaterial color={color} roughness={roughness} clearcoat={0.5} />
          </mesh>
        ))}
      </group>
    );
  }

  // 9. GARLIC (Cluster of ivory cloves OR tiny minced bits / thin slices)
  return (
    <group position={position} scale={scale}>
      {item.cutStyle === 'whole' ? (
        <group>
          {[
            [-0.04, 0, 0.02],
            [0.04, 0, 0.02],
            [0, 0, -0.04],
          ].map(([x, , z], i) => (
            <mesh
              key={i}
              position={[x, 0.055, z]}
              scale={[0.85, 1.25, 0.85]}
              castShadow
              receiveShadow
            >
              <dodecahedronGeometry args={[0.05, 1]} />
              <meshPhysicalMaterial color={color} roughness={roughness} />
            </mesh>
          ))}
        </group>
      ) : (
        pieceOffsets.map((p, i) => (
          <mesh
            key={i}
            position={[p.x * 0.85, 0.018, p.z * 0.85]}
            rotation={[0, p.rotY, 0]}
            castShadow
          >
            {item.cutStyle === 'sliced' ? (
              <cylinderGeometry args={[0.028, 0.028, 0.008, 8]} />
            ) : (
              <boxGeometry args={[0.02, 0.015, 0.02]} />
            )}
            <meshPhysicalMaterial
              color={color}
              roughness={roughness}
              clearcoat={clearcoat}
            />
          </mesh>
        ))
      )}
    </group>
  );
};
