/*
 * Adapted from OpenDCAI/GameFactory-3A (engine_adapters/three_js/plugin/A3GamePlayable/src/engine/game-feel.js)
 * Revision: 889fcac0dd974cf8eab64a507ece3d5c6ecba7ff
 * Licensed under the Apache License, Version 2.0 (see LICENSE-GameFactory-3A.txt and NOTICE-GameFactory-3A.md).
 */

import * as THREE from 'three';

const seconds = (value) => {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('delta must be finite and non-negative');
  return value;
};

const bounded = (value, min, max, name) => {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be finite`);
  return THREE.MathUtils.clamp(value, min, max);
};

/** Presentation-only impulses. No timers, simulation time scaling, or gameplay writes. */
export class FeedbackController {
  constructor({ navigator = globalThis.navigator, window = globalThis.window,
    document = globalThis.document, media = window?.matchMedia?.('(prefers-reduced-motion: reduce)'),
    enabled = true, haptics = false, intensity = 1, reducedMotion } = {}) {
    this.navigator = navigator;
    this.window = window;
    this.document = document;
    this.media = media;
    this.systemReduced = Boolean(media?.matches);
    this.reducedOverride = reducedMotion;
    this.enabled = Boolean(enabled);
    this.haptics = Boolean(haptics);
    this.intensity = bounded(intensity, 0, 1, 'intensity');
    this.pulse = null;
    this.cooldown = 0;
    this.suspended = false;
    this.background = Boolean(document?.hidden);
    this.disposed = false;
    this._offset = new THREE.Vector3();
    this._updateResult = { offset: this._offset, fovKick: 0 };
    this.onMedia = (event) => { this.systemReduced = event.matches; this.clear(); };
    this.onBlur = () => { this.background = true; this.clear(); };
    this.onFocus = () => { this.background = Boolean(document?.hidden); };
    this.onVisibility = () => {
      this.background = Boolean(document?.hidden);
      if (this.background) this.clear();
    };
    media?.addEventListener?.('change', this.onMedia);
    window?.addEventListener?.('blur', this.onBlur);
    window?.addEventListener?.('focus', this.onFocus);
    document?.addEventListener?.('visibilitychange', this.onVisibility);
  }

  get reducedMotion() { return this.reducedOverride ?? this.systemReduced; }

  setPreferences({ enabled = this.enabled, haptics = this.haptics,
    intensity = this.intensity, reducedMotion = this.reducedOverride } = {}) {
    const level = bounded(intensity, 0, 1, 'intensity');
    this.enabled = Boolean(enabled);
    this.haptics = Boolean(haptics);
    this.intensity = level;
    this.reducedOverride = reducedMotion;
    this.clear();
  }

  /** One confirmed event, not every active attack frame. Latest pulse replaces earlier pulse. */
  trigger({ strength = 0.08, duration = 0.18, fovKick = 1, vibrationMs = 35 } = {}) {
    const pulse = {
      strength: bounded(strength, 0, 0.3, 'strength'),
      duration: bounded(duration, 0.01, 0.5, 'duration'),
      fovKick: bounded(fovKick, 0, 4, 'fovKick'), age: 0,
    };
    const ms = bounded(vibrationMs, 0, 100, 'vibrationMs');
    if (!this.enabled || this.suspended || this.background || this.disposed || this.intensity === 0) return false;
    if (!this.reducedMotion) this.pulse = pulse;
    if (this.haptics && this.cooldown === 0 && ms > 0) {
      this.vibrate(Math.round(ms * this.intensity));
      this.cooldown = 0.1;
    }
    return true;
  }

  vibrate(ms) {
    try { return this.navigator?.vibrate?.(ms) === true; } catch { return false; }
  }

  update(delta) {
    const dt = seconds(delta);
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.pulse) {
      this.pulse.age += dt;
      if (this.pulse.age >= this.pulse.duration) this.pulse = null;
    }
    const offset = this._offset;
    if (!this.pulse) {
      offset.set(0, 0, 0);
      this._updateResult.fovKick = 0;
      return this._updateResult;
    }
    const { age, duration, strength, fovKick } = this.pulse;
    const envelope = (1 - age / duration) ** 2 * this.intensity;
    // Time-based, deterministic, camera-local translation; no roll or flashing.
    offset.set(Math.sin(age * 97), Math.sin(age * 71), 0).multiplyScalar(strength * envelope);
    this._updateResult.fovKick = fovKick * envelope;
    return this._updateResult;
  }

  clear() {
    this.pulse = null;
    this.cooldown = 0;
    this._offset.set(0, 0, 0);
    this._updateResult.fovKick = 0;
    this.vibrate(0);
  }
  setSuspended(value) { this.suspended = Boolean(value); if (value) this.clear(); }
  dispose() {
    if (this.disposed) return;
    this.clear();
    this.disposed = true;
    this.media?.removeEventListener?.('change', this.onMedia);
    this.window?.removeEventListener?.('blur', this.onBlur);
    this.window?.removeEventListener?.('focus', this.onFocus);
    this.document?.removeEventListener?.('visibilitychange', this.onVisibility);
  }
}
