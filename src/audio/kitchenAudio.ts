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

    this.ctx = ctx;
    this.masterGain = master;
    this.sfxGain = sfx;
    this.musicGain = music;
    this.sizzleGain = sizzleGain;
    this.sizzleFilter = sizzleFilter;

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.stopBgmLoop();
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

  public setSizzle(intensity01: number): void {
    if (this.muted || !this.ctx || !this.sizzleGain || !this.sizzleFilter) return;
    const clamped = Math.max(0, Math.min(1, intensity01));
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
    const jitter = 0.95 + Math.random() * 0.1;

    // Wooden board knock
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(75 * jitter, now + 0.07);
    gain.gain.setValueAtTime(0.32, now);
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

  public playPourTick(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420 + Math.random() * 140, now);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  public playStir(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.linearRampToValueAtTime(240, now + 0.14);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.19);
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
