import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  const holdingRef = useRef(false);
  const mountedRef = useRef(true);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const windowCleanupRef = useRef<(() => void) | null>(null);
  const callbacksRef = useRef({ defId, onPourStart, onPourCommit, onPourEnd });
  callbacksRef.current = { defId, onPourStart, onPourCommit, onPourEnd };

  const detachWindowListeners = useCallback(() => {
    if (windowCleanupRef.current) {
      windowCleanupRef.current();
      windowCleanupRef.current = null;
    }
  }, []);

  const stopHolding = useCallback(() => {
    if (!holdingRef.current) return;
    holdingRef.current = false;
    detachWindowListeners();

    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const pointerId = activePointerIdRef.current;
    activePointerIdRef.current = null;
    if (
      pointerId !== null &&
      buttonRef.current &&
      typeof buttonRef.current.hasPointerCapture === 'function' &&
      buttonRef.current.hasPointerCapture(pointerId)
    ) {
      try {
        buttonRef.current.releasePointerCapture(pointerId);
      } catch {
        // Ignore if pointer capture is already released or unsupported
      }
    }

    if (accRef.current > 0) {
      callbacksRef.current.onPourCommit(
        callbacksRef.current.defId,
        Number(accRef.current.toFixed(2))
      );
    }
    accRef.current = 0;
    if (mountedRef.current) {
      setAccumulated(0);
      setHolding(false);
    }
    callbacksRef.current.onPourEnd();
  }, [detachWindowListeners]);

  const beginHold = useCallback(() => {
    const currentDef = INGREDIENTS[callbacksRef.current.defId];
    if (!currentDef || holdingRef.current) return;

    holdingRef.current = true;
    setHolding(true);

    detachWindowListeners();
    const handleWindowRelease = () => {
      stopHolding();
    };
    window.addEventListener('pointerup', handleWindowRelease);
    window.addEventListener('pointercancel', handleWindowRelease);
    windowCleanupRef.current = () => {
      window.removeEventListener('pointerup', handleWindowRelease);
      window.removeEventListener('pointercancel', handleWindowRelease);
    };

    const rate = currentDef.pourRateUnitsPerSec ?? 0.8;
    const minTap = Number((rate * 0.25).toFixed(2));
    accRef.current = minTap;
    setAccumulated(minTap);
    callbacksRef.current.onPourStart(currentDef.baseColor);
    kitchenAudio.playPourTick();

    timerRef.current = window.setInterval(() => {
      accRef.current += rate * 0.08;
      setAccumulated(Number(accRef.current.toFixed(2)));
      if (Math.random() < 0.45) {
        kitchenAudio.playPourTick();
      }
    }, 80);
  }, [detachWindowListeners, stopHolding]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      detachWindowListeners();
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      stopHolding();
    };
  }, [detachWindowListeners, stopHolding]);

  if (!def) return null;

  const isSprinkle = def.unitType === 'sprinkle';

  return (
    <button
      ref={buttonRef}
      type="button"
      className={`pour-btn ${holding ? 'is-pouring' : ''}`}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        if (holdingRef.current) return;
        activePointerIdRef.current = e.pointerId;
        if (typeof e.currentTarget.setPointerCapture === 'function') {
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore synthetic or unsupported pointer capture calls
          }
        }
        beginHold();
      }}
      onPointerUp={(e) => {
        e.preventDefault();
        stopHolding();
      }}
      onPointerLeave={(e) => {
        const hasCapture =
          typeof e.currentTarget.hasPointerCapture === 'function' &&
          e.currentTarget.hasPointerCapture(e.pointerId);
        if (!hasCapture && holdingRef.current) {
          stopHolding();
        }
      }}
      onPointerCancel={() => {
        stopHolding();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (!e.repeat) {
            beginHold();
          }
        }
      }}
      onKeyUp={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          stopHolding();
        }
      }}
      onBlur={() => {
        stopHolding();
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
