/**
 * Lightweight Web Audio procedural sound engine for tactile paint squeezing,
 * droplet plops, wet spatula stirring, and match celebration chimes.
 * Runs 100% client-side with zero external audio files.
 */
class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = true;

  private squeezeGain: GainNode | null = null;
  private squeezeFilter: BiquadFilterNode | null = null;
  private squeezeSource: AudioBufferSourceNode | null = null;

  private stirGain: GainNode | null = null;
  private stirFilter: BiquadFilterNode | null = null;
  private stirSource: AudioBufferSourceNode | null = null;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.stopSqueeze();
      this.stopStir();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.noiseBuffer && this.ctx) {
      const length = this.ctx.sampleRate * 2;
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      // Warm pink-ish filtered noise for viscous fluids
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.12) * 1.4));
      }
      this.noiseBuffer = buffer;
    }
  }

  updateSqueeze(active: boolean, intensity = 0.5): void {
    if (!this.enabled) {
      this.stopSqueeze();
      return;
    }
    this.unlock();
    if (!this.ctx || !this.noiseBuffer) return;

    if (!active) {
      this.stopSqueeze();
      return;
    }

    const now = this.ctx.currentTime;
    if (!this.squeezeSource) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 260;
      filter.Q.value = 2.6;

      const gain = this.ctx.createGain();
      gain.gain.value = 0.0001;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start();

      this.squeezeSource = src;
      this.squeezeFilter = filter;
      this.squeezeGain = gain;
    }

    const freq = 200 + Math.min(1, intensity) * 280;
    const targetGain = 0.025 + Math.min(1, intensity) * 0.038;
    this.squeezeFilter?.frequency.setTargetAtTime(freq, now, 0.05);
    this.squeezeGain?.gain.setTargetAtTime(targetGain, now, 0.04);
  }

  stopSqueeze(): void {
    if (!this.ctx || !this.squeezeGain) return;
    const now = this.ctx.currentTime;
    this.squeezeGain.gain.setTargetAtTime(0.0001, now, 0.04);
  }

  playDrop(size = 0.5): void {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const startFreq = 165 - Math.min(1, size) * 45 + (Math.random() - 0.5) * 18;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 1.48, now + 0.045);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.11);

    const amp = 0.035 + Math.min(1, size) * 0.035;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(amp, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  updateStir(speed: number): void {
    if (!this.enabled) {
      this.stopStir();
      return;
    }
    this.unlock();
    if (!this.ctx || !this.noiseBuffer) return;

    const clamped = Math.min(1, Math.max(0, speed));
    const now = this.ctx.currentTime;

    if (clamped < 0.03) {
      if (this.stirGain) {
        this.stirGain.gain.setTargetAtTime(0.0001, now, 0.06);
      }
      return;
    }

    if (!this.stirSource) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 340;
      filter.Q.value = 1.4;

      const gain = this.ctx.createGain();
      gain.gain.value = 0.0001;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start();

      this.stirSource = src;
      this.stirFilter = filter;
      this.stirGain = gain;
    }

    this.stirFilter?.frequency.setTargetAtTime(240 + clamped * 520, now, 0.05);
    this.stirGain?.gain.setTargetAtTime(0.018 + clamped * 0.042, now, 0.04);
  }

  stopStir(): void {
    if (!this.ctx || !this.stirGain) return;
    this.stirGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.06);
  }

  playSuccess(): void {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.075;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.07, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }
}

export const studioAudio = new StudioAudioEngine();
