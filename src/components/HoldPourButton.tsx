import React, { useEffect, useRef, useState } from 'react';
import { Droplets, Sparkles } from 'lucide-react';
import { INGREDIENTS } from '../sim/ingredients';
import { kitchenAudio } from '../audio/kitchenAudio';

interface HoldPourButtonProps {
  defId: string;
  onPourStart: (color: string) => void;
  onPourCommit: (defId: string, amount: number) => void;
  onPourEnd: () => void;
}

export const HoldPourButton: React.FC<HoldPourButtonProps> = ({
  defId,
  onPourStart,
  onPourCommit,
  onPourEnd,
}) => {
  const def = INGREDIENTS[defId];
  const [holding, setHolding] = useState(false);
  const [accumulated, setAccumulated] = useState(0);
  const accRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  const stopHolding = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (accRef.current > 0) {
      onPourCommit(defId, Number(accRef.current.toFixed(2)));
    }
    accRef.current = 0;
    setAccumulated(0);
    setHolding(false);
    onPourEnd();
  };

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
    };
  }, []);

  if (!def) return null;

  const rate = def.pourRateUnitsPerSec ?? 0.8;

  const startHolding = (e: React.PointerEvent) => {
    e.preventDefault();
    if (holding) return;
    setHolding(true);
    const minTap = Number((rate * 0.25).toFixed(2));
    accRef.current = minTap;
    setAccumulated(minTap);
    onPourStart(def.baseColor);
    kitchenAudio.playPourTick();

    timerRef.current = window.setInterval(() => {
      accRef.current += rate * 0.08;
      setAccumulated(Number(accRef.current.toFixed(2)));
      if (Math.random() < 0.45) {
        kitchenAudio.playPourTick();
      }
    }, 80);
  };

  const isSprinkle = def.unitType === 'sprinkle';

  return (
    <button
      type="button"
      className={`pour-btn ${holding ? 'is-pouring' : ''}`}
      onPointerDown={startHolding}
      onPointerUp={stopHolding}
      onPointerLeave={() => {
        if (holding) stopHolding();
      }}
      onPointerCancel={() => {
        if (holding) stopHolding();
      }}
      title={`Hold to ${isSprinkle ? 'sprinkle' : 'pour'} ${def.name}`}
    >
      <span
        className="swatch-dot"
        style={{ backgroundColor: def.baseColor }}
      />
      {isSprinkle ? <Sparkles size={13} /> : <Droplets size={13} />}
      <span className="pour-btn-label">
        {holding
          ? `+${accumulated.toFixed(2)} ${def.unitLabel}`
          : `${isSprinkle ? 'Hold:' : 'Pour'} ${def.name.replace('Fresh ', '').replace('Kosher ', '').replace('Extra Virgin ', '')}`}
      </span>
    </button>
  );
};
