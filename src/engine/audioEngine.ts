import type { BiomeId } from '../types/game';

interface BiomeMusicSpec {
  bpm: number;
  notes: number[];
  bass: number[];
  wave: OscillatorType;
}

const BIOME_MUSIC: Record<BiomeId, BiomeMusicSpec> = {
  ocean: { bpm: 112, notes: [261.6, 329.6, 392.0, 493.9, 523.3, 392.0, 329.6, 293.7], bass: [130.8, 130.8, 146.8, 164.8], wave: 'triangle' },
  factory: { bpm: 120, notes: [220.0, 261.6, 329.6, 293.7, 220.0, 392.0, 329.6, 261.6], bass: [110.0, 110.0, 130.8, 98.0], wave: 'sawtooth' },
  camp: { bpm: 116, notes: [293.7, 370.0, 440.0, 587.3, 440.0, 370.0, 329.6, 440.0], bass: [146.8, 146.8, 110.0, 123.5], wave: 'triangle' },
  skate: { bpm: 128, notes: [329.6, 392.0, 493.9, 587.3, 659.3, 493.9, 392.0, 440.0], bass: [164.8, 146.8, 130.8, 146.8], wave: 'sawtooth' },
  storm: { bpm: 126, notes: [220.0, 246.9, 261.6, 329.6, 392.0, 329.6, 261.6, 246.9], bass: [110.0, 98.0, 87.3, 98.0], wave: 'sawtooth' },
  jungle: { bpm: 118, notes: [246.9, 293.7, 370.0, 440.0, 493.9, 440.0, 370.0, 293.7], bass: [123.5, 123.5, 146.8, 110.0], wave: 'triangle' },
  music: { bpm: 124, notes: [261.6, 329.6, 392.0, 440.0, 523.3, 440.0, 392.0, 329.6], bass: [130.8, 164.8, 174.6, 196.0], wave: 'sine' },
  galaxy: { bpm: 114, notes: [293.7, 349.2, 440.0, 523.3, 659.3, 523.3, 440.0, 349.2], bass: [146.8, 130.8, 116.5, 130.8], wave: 'sine' },
};

class AudioEngine {
  private ctx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;

  private musicTimer: number | null = null;
  private stepIndex = 0;
  private activeBiome: BiomeId = 'ocean';
  private baseMusicVolume = 0.45;
  private sfxEnabled = true;
  private micSensitivity = 0.65;

  private speechDuckUntil = 0;
  private ttsDucking = false;
  private isDucked = false;
  private micPermissionState: 'idle' | 'granted' | 'denied' = 'idle';

  public ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.baseMusicVolume * 0.25;
      this.musicGain.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxEnabled ? 0.55 : 0;
      this.sfxGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public setSettings(musicVolume: number, sfxEnabled: boolean, micSensitivity: number): void {
    this.baseMusicVolume = Math.max(0, Math.min(1, musicVolume));
    this.sfxEnabled = sfxEnabled;
    this.micSensitivity = Math.max(0.2, Math.min(1, micSensitivity));
    this.updateMusicGain();
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxEnabled ? 0.55 : 0, this.ctx.currentTime, 0.04);
    }
  }

  public getMicState(): 'idle' | 'granted' | 'denied' {
    return this.micPermissionState;
  }

  public async initMicrophone(): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (this.micStream && this.analyser) {
      this.micPermissionState = 'granted';
      return true;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      this.micPermissionState = 'denied';
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      this.micStream = stream;
      this.micSource = ctx.createMediaStreamSource(stream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.72;
      this.micSource.connect(this.analyser);
      this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
      this.micPermissionState = 'granted';
      return true;
    } catch {
      this.micPermissionState = 'denied';
      return false;
    }
  }

  /**
   * Returns 0..1 audio energy level from the microphone and automatically triggers
   * smooth music ducking when the child speaks.
   */
  public sampleMicLevel(): number {
    if (!this.analyser || !this.freqData) {
      this.refreshDuckState();
      return 0;
    }
    this.analyser.getByteFrequencyData(this.freqData);
    let sum = 0;
    // Focus on human speech frequency bins
    const limit = Math.min(28, this.freqData.length);
    for (let i = 1; i < limit; i++) {
      sum += this.freqData[i];
    }
    const rawAvg = sum / Math.max(1, limit - 1) / 255;
    const gainBoost = 0.7 + this.micSensitivity * 2.1;
    const level = Math.min(1, rawAvg * gainBoost);

    if (level > 0.16) {
      this.speechDuckUntil = performance.now() + 650;
    }
    this.refreshDuckState();
    return level;
  }

  public getSpectrumBars(barCount = 12): number[] {
    const bars = new Array<number>(barCount).fill(0.06);
    if (!this.analyser || !this.freqData) return bars;
    this.analyser.getByteFrequencyData(this.freqData);
    const usable = Math.min(36, this.freqData.length);
    const step = Math.max(1, Math.floor(usable / barCount));
    const gainBoost = 0.75 + this.micSensitivity * 1.9;
    for (let i = 0; i < barCount; i++) {
      const val = (this.freqData[Math.min(usable - 1, i * step + 1)] / 255) * gainBoost;
      bars[i] = Math.max(0.06, Math.min(1, val));
    }
    return bars;
  }

  public setTtsDucking(active: boolean): void {
    this.ttsDucking = active;
    this.refreshDuckState();
  }

  public isMusicDucked(): boolean {
    return this.isDucked;
  }

  private refreshDuckState(): void {
    const shouldDuck = this.ttsDucking || performance.now() < this.speechDuckUntil;
    if (shouldDuck !== this.isDucked) {
      this.isDucked = shouldDuck;
      this.updateMusicGain();
    }
  }

  private updateMusicGain(): void {
    if (!this.musicGain || !this.ctx) return;
    const base = this.baseMusicVolume * 0.24;
    const target = this.isDucked ? base * 0.16 : base;
    const timeConst = this.isDucked ? 0.08 : 0.35;
    this.musicGain.gain.setTargetAtTime(target, this.ctx.currentTime, timeConst);
  }

  public startMusic(biome: BiomeId): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.stopMusic();
    this.activeBiome = biome;
    this.stepIndex = 0;
    const spec = BIOME_MUSIC[biome];
    const stepMs = Math.round((60 / spec.bpm / 2) * 1000);

    this.musicTimer = window.setInterval(() => {
      if (!this.ctx || !this.musicGain || this.baseMusicVolume <= 0.01) return;
      if (this.ctx.state !== 'running') return;
      this.refreshDuckState();

      const now = this.ctx.currentTime;
      const noteFreq = spec.notes[this.stepIndex % spec.notes.length];

      // Melodic synth pulse
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1400;

      osc.type = spec.wave;
      osc.frequency.setValueAtTime(noteFreq, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.22, now + 0.02);
      env.gain.exponentialRampToValueAtTime(0.001, now + stepMs / 1000 * 0.92);

      osc.connect(filter);
      filter.connect(env);
      env.connect(this.musicGain);
      osc.start(now);
      osc.stop(now + stepMs / 1000);

      // Bass pulse on quarter notes
      if (this.stepIndex % 2 === 0) {
        const bassFreq = spec.bass[Math.floor(this.stepIndex / 2) % spec.bass.length];
        const bOsc = this.ctx.createOscillator();
        const bEnv = this.ctx.createGain();
        bOsc.type = 'sine';
        bOsc.frequency.setValueAtTime(bassFreq, now);
        bEnv.gain.setValueAtTime(0.001, now);
        bEnv.gain.linearRampToValueAtTime(0.32, now + 0.02);
        bEnv.gain.exponentialRampToValueAtTime(0.001, now + (stepMs * 1.7) / 1000);
        bOsc.connect(bEnv);
        bEnv.connect(this.musicGain);
        bOsc.start(now);
        bOsc.stop(now + (stepMs * 1.8) / 1000);
      }

      this.stepIndex += 1;
    }, stepMs);
  }

  public stopMusic(): void {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    volume = 0.25,
    delay = 0
  ): void {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    }
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(volume, now + 0.015);
    env.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(env);
    env.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playPerfect(): void {
    this.playTone(523.25, 783.99, 0.16, 'triangle', 0.28, 0);
    this.playTone(659.25, 1046.5, 0.22, 'sine', 0.26, 0.06);
  }

  public playGood(): void {
    this.playTone(392.0, 587.33, 0.16, 'triangle', 0.24, 0);
  }

  public playShieldHit(): void {
    this.playTone(220, 120, 0.24, 'sine', 0.26, 0);
    this.playTone(180, 140, 0.18, 'triangle', 0.18, 0.06);
  }

  public playNitroBoost(): void {
    this.playTone(320, 880, 0.26, 'sawtooth', 0.16, 0);
    this.playTone(660, 1320, 0.2, 'triangle', 0.2, 0.05);
  }

  public playGateUnlock(): void {
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, idx) => {
      this.playTone(freq, freq * 1.02, 0.36, 'triangle', 0.24, idx * 0.08);
    });
  }

  public playUiClick(): void {
    this.playTone(540, 680, 0.06, 'sine', 0.12, 0);
  }
}

export const audioEngine = new AudioEngine();
