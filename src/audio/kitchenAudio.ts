/**
 * Cozy procedural Web Audio engine (OpenGame dual-layer BGM + SFX mix).
 * Starts strictly muted by default (quiet during automated testing & cold open).
 */
class KitchenAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sizzleGain: GainNode | null = null;
  private sizzleFilter: BiquadFilterNode | null = null;
  private sfxNoiseBuffer: AudioBuffer | null = null;
  private lastSizzle = 0;
  private muted = true;
  private bgmTimer: number | null = null;
  private nextNoteTime = 0;
  private stepIdx = 0;

  private readonly scaleNotes = [
    261.63, // C4
    293.66, // D4
    329.63, // E4
    392.0,  // G4
    440.0,  // A4
    523.25, // C5
    587.33, // D5
    659.25, // E5
  ];

  private readonly melodyPattern = [0, 2, 4, 5, 4, 2, 3, 1, 0, 4, 5, 7, 5, 4, 2, 0];

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx) return this.ctx;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.ratio.value = 4;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.7;

    const sfx = ctx.createGain();
    sfx.gain.value = 0.35;

    const music = ctx.createGain();
    music.gain.value = 0.14;

    sfx.connect(compressor);
    music.connect(compressor);
    compressor.connect(master);
    master.connect(ctx.destination);

    // Continuous filtered pink-ish noise bed for sizzle
    const bufferSize = ctx.sampleRate * 2;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      output[i] = (lastOut + 0.04 * white) / 1.04;
      lastOut = output[i];
      output[i] *= 2.8;
    }

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;
    noiseSrc.loop = true;

    const sizzleFilter = ctx.createBiquadFilter();
    sizzleFilter.type = 'bandpass';
    sizzleFilter.frequency.value = 2600;
    sizzleFilter.Q.value = 0.9;

    const sizzleGain = ctx.createGain();
    sizzleGain.gain.value = 0;

    noiseSrc.connect(sizzleFilter);
    sizzleFilter.connect(sizzleGain);
    sizzleGain.connect(sfx);
    noiseSrc.start();

    // Reusable 1s white noise buffer for transient SFX (chop, dry pour, stir)
    const sfxNoiseSize = Math.max(1, Math.floor(ctx.sampleRate));
    const sfxNoiseBuffer = ctx.createBuffer(1, sfxNoiseSize, ctx.sampleRate);
    const sfxNoiseData = sfxNoiseBuffer.getChannelData(0);
    for (let i = 0; i < sfxNoiseSize; i++) {
      sfxNoiseData[i] = Math.random() * 2 - 1;
    }

    this.ctx = ctx;
    this.masterGain = master;
    this.sfxGain = sfx;
    this.musicGain = music;
    this.sizzleGain = sizzleGain;
    this.sizzleFilter = sizzleFilter;
    this.sfxNoiseBuffer = sfxNoiseBuffer;

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.stopBgmLoop();
        this.lastSizzle = 0;
        if (this.sizzleGain && this.ctx) {
          this.sizzleGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
        }
      } else if (!this.muted) {
        this.startBgmLoop();
      }
    });

    return ctx;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (!muted) {
      const ctx = this.ensureContext();
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume();
      }
      if (this.masterGain && ctx) {
        this.masterGain.gain.setTargetAtTime(0.7, ctx.currentTime, 0.06);
      }
      this.startBgmLoop();
    } else {
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      }
      this.stopBgmLoop();
    }
  }

  private startBgmLoop(): void {
    if (this.muted || this.bgmTimer !== null) return;
    const ctx = this.ctx;
    if (!ctx) return;
    this.nextNoteTime = ctx.currentTime + 0.05;
    this.bgmTimer = window.setInterval(() => {
      if (this.muted || !this.ctx || !this.musicGain) return;
      while (this.nextNoteTime < this.ctx.currentTime + 0.2) {
        this.scheduleBgmNote(this.nextNoteTime, this.stepIdx);
        this.nextNoteTime += 0.42;
        this.stepIdx = (this.stepIdx + 1) % this.melodyPattern.length;
      }
    }, 100);
  }

  private stopBgmLoop(): void {
    if (this.bgmTimer !== null) {
      window.clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  private scheduleBgmNote(time: number, step: number): void {
    if (!this.ctx || !this.musicGain) return;
    const noteFreq = this.scaleNotes[this.melodyPattern[step]];
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(noteFreq, time);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.18, time + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.38);

    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.4);

    // Warm root bass pulse every 4 steps
    if (step % 4 === 0) {
      const bass = this.ctx.createOscillator();
      const bGain = this.ctx.createGain();
      bass.type = 'sine';
      bass.frequency.setValueAtTime(step === 8 ? 174.61 : 130.81, time);
      bGain.gain.setValueAtTime(0.0001, time);
      bGain.gain.linearRampToValueAtTime(0.24, time + 0.05);
      bGain.gain.exponentialRampToValueAtTime(0.0001, time + 1.4);
      bass.connect(bGain);
      bGain.connect(this.musicGain);
      bass.start(time);
      bass.stop(time + 1.45);
    }
  }

  private createSfxNoiseSource(
    ctx: AudioContext,
    durationSec: number
  ): { src: AudioBufferSourceNode; offset: number } | null {
    if (!this.sfxNoiseBuffer) return null;
    const src = ctx.createBufferSource();
    src.buffer = this.sfxNoiseBuffer;
    const maxOffset = Math.max(0, this.sfxNoiseBuffer.duration - durationSec - 0.02);
    const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;
    return { src, offset };
  }

  public setSizzle(intensity01: number): void {
    if (this.muted || !this.ctx || !this.sizzleGain || !this.sizzleFilter) return;
    const clamped = Math.max(0, Math.min(1, intensity01));
    if (
      Math.abs(clamped - this.lastSizzle) <= 0.002 &&
      !(clamped === 0 && this.lastSizzle !== 0)
    ) {
      return;
    }
    this.lastSizzle = clamped;
    this.sizzleGain.gain.setTargetAtTime(
      clamped * 0.24,
      this.ctx.currentTime,
      0.12
    );
    this.sizzleFilter.frequency.setTargetAtTime(
      1800 + clamped * 2200,
      this.ctx.currentTime,
      0.15
    );
  }

  public playChop(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const pitchVar = 0.92 + Math.random() * 0.16;

    // Crisp knife-edge filtered noise transient
    const noise = this.createSfxNoiseSource(ctx, 0.036);
    if (noise) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime((1900 + Math.random() * 500) * pitchVar, now);
      filter.Q.setValueAtTime(1.4, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.24, now + 0.002);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);

      noise.src.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.sfxGain);
      noise.src.start(now, noise.offset);
      noise.src.stop(now + 0.036);
    }

    // Wooden board thump
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(195 * pitchVar, now);
    osc.frequency.exponentialRampToValueAtTime(70 * pitchVar, now + 0.068);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.3, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  public playDialClick(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.03);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  public playPourTick(kind: 'liquid' | 'dry' = 'liquid'): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;

    if (kind === 'dry') {
      // Crisp high-frequency grain tick (salt / cracked pepper)
      const noise = this.createSfxNoiseSource(ctx, 0.028);
      if (!noise) return;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(4400 + Math.random() * 1800, now);
      filter.Q.setValueAtTime(2.2, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.024);

      noise.src.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain);
      noise.src.start(now, noise.offset);
      noise.src.stop(now + 0.028);
      return;
    }

    // Soft liquid glug / droplet tone (oil / stock / lemon)
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const baseFreq = 320 + Math.random() * 140;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.48, now + 0.045);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playStir(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const vary = 0.88 + Math.random() * 0.24;

    // Warm wooden spoon swish / gentle scrape via swept bandpass noise
    const noise = this.createSfxNoiseSource(ctx, 0.22);
    if (noise) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(520 * vary, now);
      filter.frequency.exponentialRampToValueAtTime(860 * vary, now + 0.14);
      filter.Q.setValueAtTime(1.6 + Math.random() * 0.5, now);

      const swishGain = ctx.createGain();
      swishGain.gain.setValueAtTime(0.001, now);
      swishGain.gain.linearRampToValueAtTime(0.11, now + 0.045);
      swishGain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);

      noise.src.connect(filter);
      filter.connect(swishGain);
      swishGain.connect(this.sfxGain);
      noise.src.start(now, noise.offset);
      noise.src.stop(now + 0.22);
    }

    // Soft low woody body resonance
    const osc = ctx.createOscillator();
    const resGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(125 * vary, now);
    osc.frequency.exponentialRampToValueAtTime(95 * vary, now + 0.16);
    resGain.gain.setValueAtTime(0.001, now);
    resGain.gain.linearRampToValueAtTime(0.065, now + 0.025);
    resGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(resGain);
    resGain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playPlateChime(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const chord = [523.25, 659.25, 783.99];
    chord.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.07);
      gain.gain.setValueAtTime(0.001, now + idx * 0.07);
      gain.gain.linearRampToValueAtTime(0.18, now + idx * 0.07 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.07 + 0.55);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(now + idx * 0.07);
      osc.stop(now + idx * 0.07 + 0.6);
    });
  }
}

export const kitchenAudio = new KitchenAudioEngine();
