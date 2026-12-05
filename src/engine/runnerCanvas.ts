import { audioEngine } from './audioEngine';
import type { ActionKind, GameStyleId, ObstacleKind, RunPhase, SkinConfig, UnitConfig, VocabWord } from '../types/game';

export interface ActiveObstacleInfo {
  id: number;
  vocab: VocabWord;
  spawnedAt: number;
  progress: number; // 0 (far right) -> 1 (player collision zone)
}

interface ObstacleEntity {
  id: number;
  vocab: VocabWord;
  x: number;
  width: number;
  height: number;
  kind: ObstacleKind;
  action: ActionKind;
  cleared: boolean;
  hitCoach: boolean;
  spawnedAt: number;
  resolvedAt?: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
}

interface FloatingText {
  x: number;
  y: number;
  text: string;
  subtext?: string;
  color: string;
  life: number;
  maxLife: number;
}

interface EnergyGem {
  x: number;
  y: number;
  collected: boolean;
  phase: number;
}

interface AmbientProp {
  x: number;
  y: number;
  size: number;
  speed: number;
  alpha: number;
  seed: number;
}

export interface RunnerEngineCallbacks {
  onActiveObstacleChange: (obs: ActiveObstacleInfo | null) => void;
  onCoachNeeded: (vocab: VocabWord, obstacleId: number) => void;
  onPhase1Complete: () => void;
  onScoreDelta: (delta: number, label: string) => void;
}

const RAINBOW_COLORS = ['#38BDF8', '#34D399', '#FACC15', '#FB923C', '#F472B6', '#A78BFA'];

export class RunnerCanvasEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private unit: UnitConfig;
  private style: Exclude<GameStyleId, 'temple-3d'>;
  private skin: SkinConfig;
  private callbacks: RunnerEngineCallbacks;

  private width = 1280;
  private height = 600;
  private groundY = 470;
  private playerX = 250;

  private rafId: number | null = null;
  private lastTs = 0;
  private elapsed = 0;
  private scrollX = 0;

  // Game state
  private phase: RunPhase = 'PHASE_1';
  private paused = false;
  private slowMoActive = false;
  private timeScale = 1;
  private speedMultiplier = 1; // 1 for normal, 1.24 for fast
  private baseSpeed = 290;
  private currentSpeed = 290;

  // Player physics
  private playerY = 0; // offset above ground (0 = on ground, negative = in air)
  private playerVy = 0;
  private playerRotation = 0;
  private isBackflipping = false;
  private slideTimer = 0;
  private dashTimer = 0;
  private shieldFlashTimer = 0;
  private nitroTimer = 0;
  private combo = 0;

  // Camera shake
  private shakeTime = 0;
  private shakeIntensity = 0;

  // Entities
  private vocabQueue: VocabWord[] = [];
  private nextVocabIdx = 0;
  private obstacleSeq = 1;
  private obstacles: ObstacleEntity[] = [];
  private activeObstacleId: number | null = null;
  private spawnCooldown = 0.8;
  private phase1Finished = false;

  // Phase 2 chase
  private pursuerDistance = 175; // pixels behind player (smaller = closer)
  private gems: EnergyGem[] = [];
  private gemSpawnTimer = 0;

  // Phase 3 gate
  private gateOpenProgress = 0;
  private gateOpening = false;

  // Visual layers
  private particles: Particle[] = [];
  private floatingTexts: FloatingText[] = [];
  private ambientProps: AmbientProp[] = [];
  private trailHistory: Array<{ x: number; y: number }> = [];
  private lightningAlpha = 0;
  private micLevel = 0;
  private spectrumBars: number[] = new Array<number>(24).fill(0.08);

  constructor(
    canvas: HTMLCanvasElement,
    unit: UnitConfig,
    skin: SkinConfig,
    vocabQueue: VocabWord[],
    speedMode: 'normal' | 'fast',
    callbacks: RunnerEngineCallbacks,
    style: Exclude<GameStyleId, 'temple-3d'> = 'neon-dash'
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to acquire 2D canvas context');
    this.ctx = ctx;
    this.unit = unit;
    this.style = style;
    this.skin = skin;
    this.vocabQueue = vocabQueue;
    this.speedMultiplier = speedMode === 'fast' ? 1.24 : 1.0;
    this.callbacks = callbacks;

    this.resize();
    this.initAmbientProps();
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(640, Math.round(rect.width || 1280));
    this.height = Math.max(360, Math.round(rect.height || 600));
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.groundY = Math.round(this.height * 0.77);
    this.playerX = Math.round(Math.min(280, this.width * 0.23));
  }

  private initAmbientProps(): void {
    this.ambientProps = [];
    for (let i = 0; i < 36; i++) {
      this.ambientProps.push({
        x: Math.random() * this.width,
        y: Math.random() * this.groundY,
        size: 2 + Math.random() * 5,
        speed: 25 + Math.random() * 90,
        alpha: 0.25 + Math.random() * 0.55,
        seed: Math.random() * Math.PI * 2,
      });
    }
  }

  public setPhase(nextPhase: RunPhase): void {
    this.phase = nextPhase;
    this.slowMoActive = false;
    this.timeScale = 1;
    if (nextPhase === 'PHASE_2') {
      this.obstacles = [];
      this.activeObstacleId = null;
      this.callbacks.onActiveObstacleChange(null);
      this.pursuerDistance = 170;
      this.gems = [];
      this.addFloatingText(this.width * 0.5, this.height * 0.34, 'FLUENCY DASH!', 'Speak chunks to trigger Nitro Boost', this.unit.theme.accent);
    } else if (nextPhase === 'PHASE_3') {
      this.obstacles = [];
      this.gems = [];
      this.activeObstacleId = null;
      this.callbacks.onActiveObstacleChange(null);
      this.gateOpening = false;
      this.gateOpenProgress = 0;
      this.playerY = 0;
      this.playerVy = 0;
      this.playerRotation = 0;
      this.isBackflipping = false;
    }
  }

  public setSpeedMode(mode: 'normal' | 'fast'): void {
    this.speedMultiplier = mode === 'fast' ? 1.24 : 1.0;
  }

  public setSkin(skin: SkinConfig): void {
    this.skin = skin;
  }

  public setCombo(combo: number): void {
    this.combo = combo;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.lastTs = performance.now();
    }
  }

  public start(): void {
    this.lastTs = performance.now();
    const tick = (ts: number) => {
      const rawDt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
      this.lastTs = ts;
      if (!this.paused) {
        this.update(rawDt);
      }
      this.render();
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  public destroy(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public clearActiveObstacle(quality: 'perfect' | 'good', obstacleId?: number): boolean {
    const target = this.obstacles.find(
      (o) => !o.cleared && (obstacleId ? o.id === obstacleId : o.id === this.activeObstacleId)
    );
    if (!target) return false;

    target.cleared = true;
    target.resolvedAt = performance.now();
    this.slowMoActive = false;
    this.timeScale = 1;

    // Trigger acrobatic movement based on obstacle action + quality
    if (quality === 'perfect') {
      this.dashTimer = 0.45;
      if (target.action === 'slide') {
        this.slideTimer = 0.48;
      } else {
        this.playerVy = -620;
        this.isBackflipping = true;
        this.playerRotation = 0;
      }
      this.triggerShake(0.18, 7);
      this.spawnBurst(this.playerX + 18, this.groundY + this.playerY - 26, 26, '#FACC15', this.unit.theme.accent);
      this.addFloatingText(this.playerX + 40, this.groundY - 125, 'PERFECT!', target.vocab.word.toUpperCase(), '#FACC15');
    } else {
      if (target.action === 'slide') {
        this.slideTimer = 0.52;
      } else {
        this.playerVy = -540;
      }
      this.spawnBurst(this.playerX + 14, this.groundY + this.playerY - 22, 14, this.unit.theme.accent, '#FFFFFF');
      this.addFloatingText(this.playerX + 40, this.groundY - 115, 'GOOD!', target.vocab.word.toUpperCase(), '#34D399');
    }

    this.selectNextActiveObstacle();
    return true;
  }

  public resumeFromCoach(obstacleId: number): void {
    const target = this.obstacles.find((o) => o.id === obstacleId);
    if (target) {
      target.cleared = true;
      target.resolvedAt = performance.now();
    }
    this.slowMoActive = false;
    this.timeScale = 1;
    this.playerVy = -530;
    this.dashTimer = 0.35;
    this.spawnBurst(this.playerX + 20, this.groundY - 30, 18, '#38BDF8', '#FFFFFF');
    this.addFloatingText(this.playerX + 40, this.groundY - 120, 'NICE RECOVERY!', undefined, '#38BDF8');
    this.selectNextActiveObstacle();
  }

  public triggerNitroBoost(chunkText?: string): void {
    this.nitroTimer = 0.85;
    this.dashTimer = 0.55;
    this.pursuerDistance = Math.min(260, this.pursuerDistance + 52);
    this.triggerShake(0.16, 6);
    this.spawnBurst(this.playerX - 10, this.groundY + this.playerY - 24, 24, '#FACC15', this.unit.theme.accent);
    this.addFloatingText(
      this.playerX + 60,
      this.groundY - 135,
      'NITRO BOOST!',
      chunkText ? `"${chunkText}"` : undefined,
      '#FACC15'
    );
  }

  public triggerGateOpen(): void {
    this.gateOpening = true;
    this.triggerShake(0.35, 8);
    this.spawnBurst(this.width * 0.72, this.groundY - 120, 48, this.unit.theme.accent, '#FACC15');
    this.addFloatingText(this.width * 0.52, this.groundY - 180, 'GATE UNLOCKED!', 'Explorer Badge Earned', '#FACC15');
  }

  private triggerShake(duration: number, intensity: number): void {
    this.shakeTime = Math.max(this.shakeTime, duration);
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
  }

  private spawnBurst(x: number, y: number, count: number, colorA: string, colorB: string): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 70 + Math.random() * 280;
      const maxLife = 0.35 + Math.random() * 0.45;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60,
        size: 2.5 + Math.random() * 4.5,
        color: i % 2 === 0 ? colorA : colorB,
        alpha: 1,
        life: maxLife,
        maxLife,
      });
    }
  }

  private addFloatingText(x: number, y: number, text: string, subtext: string | undefined, color: string): void {
    this.floatingTexts.push({
      x,
      y,
      text,
      subtext,
      color,
      life: 1.1,
      maxLife: 1.1,
    });
  }

  private selectNextActiveObstacle(): void {
    const next = this.obstacles.find((o) => !o.cleared && o.x + o.width > this.playerX - 10);
    if (next) {
      if (this.activeObstacleId !== next.id) {
        this.activeObstacleId = next.id;
        this.callbacks.onActiveObstacleChange({
          id: next.id,
          vocab: next.vocab,
          spawnedAt: next.spawnedAt,
          progress: this.computeObstacleProgress(next),
        });
      }
    } else if (this.activeObstacleId !== null) {
      this.activeObstacleId = null;
      this.callbacks.onActiveObstacleChange(null);
    }
  }

  private computeObstacleProgress(obs: ObstacleEntity): number {
    const totalDist = Math.max(1, this.width + 60 - (this.playerX + 35));
    const rem = Math.max(0, obs.x - (this.playerX + 35));
    return Math.max(0, Math.min(1, 1 - rem / totalDist));
  }

  private update(rawDt: number): void {
    // Sample live microphone analyser for audio-reactive terrain & aura
    this.micLevel = audioEngine.sampleMicLevel();
    this.spectrumBars = audioEngine.getSpectrumBars(24);

    const targetScale = this.slowMoActive ? 0.06 : 1;
    this.timeScale += (targetScale - this.timeScale) * Math.min(1, rawDt * 12);
    const dt = rawDt * this.timeScale;
    this.elapsed += dt;

    // Speed progression
    if (this.phase === 'PHASE_1') {
      const ramp = 1 + (this.nextVocabIdx / Math.max(1, this.vocabQueue.length)) * 0.22;
      this.currentSpeed = this.baseSpeed * ramp * this.speedMultiplier + (this.dashTimer > 0 ? 150 : 0);
    } else if (this.phase === 'PHASE_2') {
      this.currentSpeed = 395 * this.speedMultiplier + (this.nitroTimer > 0 ? 220 : 0);
    } else {
      // Phase 3 stops smoothly at Energy Gate
      this.currentSpeed = this.gateOpening ? 320 : 0;
    }

    this.scrollX += this.currentSpeed * dt;

    // Timers
    if (this.slideTimer > 0) this.slideTimer = Math.max(0, this.slideTimer - dt);
    if (this.dashTimer > 0) this.dashTimer = Math.max(0, this.dashTimer - dt);
    if (this.shieldFlashTimer > 0) this.shieldFlashTimer = Math.max(0, this.shieldFlashTimer - rawDt);
    if (this.nitroTimer > 0) this.nitroTimer = Math.max(0, this.nitroTimer - dt);
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - rawDt);

    // Storm random lightning
    if (this.unit.biome === 'storm') {
      if (this.lightningAlpha > 0) {
        this.lightningAlpha = Math.max(0, this.lightningAlpha - rawDt * 2.4);
      } else if (Math.random() < rawDt * 0.28) {
        this.lightningAlpha = 0.55;
      }
    }

    // Player gravity physics
    const gravity = 1650;
    if (this.playerY < 0 || this.playerVy < 0) {
      this.playerVy += gravity * dt;
      this.playerY += this.playerVy * dt;
      if (this.isBackflipping) {
        this.playerRotation += dt * Math.PI * 4.2;
      }
      if (this.playerY >= 0) {
        this.playerY = 0;
        this.playerVy = 0;
        this.playerRotation = 0;
        this.isBackflipping = false;
        this.spawnBurst(this.playerX, this.groundY, 6, this.unit.theme.accent, '#FFFFFF');
      }
    }

    // Record player trail
    if (this.phase !== 'PHASE_3' || this.gateOpening) {
      this.trailHistory.unshift({ x: this.playerX, y: this.groundY + this.playerY - 24 });
      const maxTrail = this.combo >= 3 ? 22 : this.combo >= 2 ? 15 : 9;
      if (this.trailHistory.length > maxTrail) {
        this.trailHistory.length = maxTrail;
      }
      for (const pt of this.trailHistory) {
        pt.x -= this.currentSpeed * dt;
      }
    }

    // Ambient biome props
    for (const p of this.ambientProps) {
      if (this.unit.biome === 'ocean') {
        p.y -= p.speed * 0.4 * dt;
        p.x -= (this.currentSpeed * 0.22 + 12) * dt;
        if (p.y < -10) {
          p.y = this.groundY + 10;
          p.x = Math.random() * this.width;
        }
      } else if (this.unit.biome === 'storm') {
        p.x -= (this.currentSpeed * 0.5 + 140) * dt;
        p.y += 320 * dt;
        if (p.y > this.groundY || p.x < -20) {
          p.x = Math.random() * (this.width + 240);
          p.y = -15;
        }
      } else {
        p.x -= (this.currentSpeed * 0.25 + p.speed * 0.35) * dt;
        if (p.x < -20) {
          p.x = this.width + 20;
          p.y = 30 + Math.random() * (this.groundY - 60);
        }
      }
    }

    // Phase 1 obstacle spawning & collision
    if (this.phase === 'PHASE_1') {
      this.updatePhase1(dt);
    } else if (this.phase === 'PHASE_2') {
      this.updatePhase2(dt);
    } else if (this.phase === 'PHASE_3' && this.gateOpening) {
      this.gateOpenProgress = Math.min(1, this.gateOpenProgress + rawDt * 1.15);
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= rawDt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * rawDt;
      p.y += p.vy * rawDt;
      p.vy += 420 * rawDt;
      p.alpha = Math.max(0, p.life / p.maxLife);
    }

    // Update floating callout texts
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life -= rawDt;
      ft.y -= 44 * rawDt;
      if (ft.life <= 0) {
        this.floatingTexts.splice(i, 1);
      }
    }
  }

  private updatePhase1(dt: number): void {
    this.spawnCooldown -= dt;
    const hasUnclearedAhead = this.obstacles.some((o) => !o.cleared && o.x > this.playerX + 180);

    if (this.nextVocabIdx < this.vocabQueue.length && this.spawnCooldown <= 0 && !hasUnclearedAhead) {
      const vocab = this.vocabQueue[this.nextVocabIdx];
      this.nextVocabIdx += 1;
      const obs: ObstacleEntity = {
        id: this.obstacleSeq++,
        vocab,
        x: this.width + 70,
        width: vocab.obstacle === 'pit' ? 92 : 56,
        height: vocab.obstacle === 'laser' ? 110 : 58,
        kind: vocab.obstacle,
        action: vocab.action,
        cleared: false,
        hitCoach: false,
        spawnedAt: performance.now(),
      };
      this.obstacles.push(obs);
      this.spawnCooldown = this.speedMultiplier > 1.1 ? 1.85 : 2.25;
      this.selectNextActiveObstacle();
    }

    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const obs = this.obstacles[i];
      obs.x -= this.currentSpeed * dt;

      // Check collision zone if not cleared yet
      if (!obs.cleared && !obs.hitCoach && obs.x <= this.playerX + 46 && obs.x + obs.width >= this.playerX - 10) {
        obs.hitCoach = true;
        this.slowMoActive = true;
        this.shieldFlashTimer = 0.7;
        this.triggerShake(0.24, 9);
        this.spawnBurst(this.playerX + 24, this.groundY - 28, 20, '#38BDF8', '#FB7185');
        this.callbacks.onCoachNeeded(obs.vocab, obs.id);
      }

      if (obs.x + obs.width < -140) {
        this.obstacles.splice(i, 1);
      }
    }

    // Check if all Phase 1 words are cleared
    if (
      !this.phase1Finished &&
      this.nextVocabIdx >= this.vocabQueue.length &&
      this.obstacles.every((o) => o.cleared) &&
      this.obstacles.length === 0
    ) {
      this.phase1Finished = true;
      this.callbacks.onPhase1Complete();
    } else if (
      !this.phase1Finished &&
      this.nextVocabIdx >= this.vocabQueue.length &&
      this.obstacles.length > 0 &&
      this.obstacles.every((o) => o.cleared && o.x < this.playerX - 60)
    ) {
      this.phase1Finished = true;
      this.callbacks.onPhase1Complete();
    }
  }

  private updatePhase2(dt: number): void {
    // Pursuer gently creeps closer when not boosting (never kills player — keeps tension high!)
    if (this.nitroTimer <= 0) {
      this.pursuerDistance = Math.max(92, this.pursuerDistance - 18 * dt);
    }

    // Spawn energy gems along curved arcs
    this.gemSpawnTimer -= dt;
    if (this.gemSpawnTimer <= 0) {
      this.gemSpawnTimer = 0.28;
      const arcY = this.groundY - 48 - Math.sin(this.elapsed * 3.5) * 32;
      this.gems.push({
        x: this.width + 40,
        y: arcY,
        collected: false,
        phase: this.elapsed * 4,
      });
    }

    for (let i = this.gems.length - 1; i >= 0; i--) {
      const g = this.gems[i];
      g.x -= this.currentSpeed * dt;
      if (!g.collected && Math.abs(g.x - this.playerX) < 42) {
        g.collected = true;
        this.spawnBurst(g.x, g.y, 7, '#FACC15', this.unit.theme.accent);
        this.callbacks.onScoreDelta(25, 'gem');
      }
      if (g.x < -40 || g.collected) {
        this.gems.splice(i, 1);
      }
    }
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.save();

    // Camera shake offset
    if (this.shakeTime > 0) {
      const mag = this.shakeIntensity * (this.shakeTime / 0.25);
      ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
    }

    this.drawSkyAndParallax(ctx);
    this.drawTrackAndAudioBars(ctx);

    if (this.phase === 'PHASE_1') {
      this.drawObstacles(ctx);
    } else if (this.phase === 'PHASE_2') {
      this.drawGems(ctx);
      this.drawPursuer(ctx);
    } else if (this.phase === 'PHASE_3') {
      this.drawEnergyGate(ctx);
    }

    this.drawPlayer(ctx);
    this.drawParticles(ctx);
    this.drawFloatingTexts(ctx);

    // Subtle slow-motion blue vignette when Pronunciation Coach is active
    if (this.slowMoActive) {
      const vig = ctx.createRadialGradient(
        this.width * 0.5,
        this.height * 0.5,
        this.width * 0.25,
        this.width * 0.5,
        this.height * 0.5,
        this.width * 0.65
      );
      vig.addColorStop(0, 'rgba(9, 14, 26, 0)');
      vig.addColorStop(1, 'rgba(56, 189, 248, 0.22)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // Storm lightning flash overlay
    if (this.lightningAlpha > 0.01) {
      ctx.fillStyle = `rgba(224, 242, 254, ${this.lightningAlpha * 0.28})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    ctx.restore();
  }

  private drawSkyAndParallax(ctx: CanvasRenderingContext2D): void {
    const { theme, biome } = this.unit;
    const sky = ctx.createLinearGradient(0, 0, 0, this.groundY);
    sky.addColorStop(0, theme.skyTop);
    sky.addColorStop(1, theme.skyBottom);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, this.width, this.height);

    // Style-specific signature atmospheric layer
    if (this.style === 'aqua-glide') {
      // Shimmering underwater sun-caustic rays descending from ocean surface
      ctx.save();
      for (let i = 0; i < 6; i++) {
        const rayX = ((i * 260 - this.scrollX * 0.08) % (this.width + 260) + (this.width + 260)) % (this.width + 260) - 100;
        const rayGrad = ctx.createLinearGradient(rayX, 0, rayX + 90, this.groundY);
        rayGrad.addColorStop(0, 'rgba(34, 211, 238, 0.16)');
        rayGrad.addColorStop(1, 'rgba(34, 211, 238, 0)');
        ctx.fillStyle = rayGrad;
        ctx.beginPath();
        ctx.moveTo(rayX, 0);
        ctx.lineTo(rayX + 75, 0);
        ctx.lineTo(rayX + 190, this.groundY);
        ctx.lineTo(rayX + 60, this.groundY);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    } else if (this.style === 'rhythm-stage') {
      // Sweeping diagonal concert / arcade stage spotlights pulsing to the beat
      ctx.save();
      const beatPulse = 0.08 + Math.abs(Math.sin(this.elapsed * 4.2)) * 0.1;
      for (let i = 0; i < 4; i++) {
        const originX = (this.width / 5) * (i + 1);
        const swing = Math.sin(this.elapsed * 1.6 + i * 1.4) * 160;
        const beamGrad = ctx.createLinearGradient(originX, 0, originX + swing, this.groundY);
        beamGrad.addColorStop(0, theme.accent);
        beamGrad.addColorStop(1, 'rgba(9, 14, 26, 0)');
        ctx.globalAlpha = beatPulse;
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(originX - 18, 0);
        ctx.lineTo(originX + 18, 0);
        ctx.lineTo(originX + swing + 120, this.groundY);
        ctx.lineTo(originX + swing - 120, this.groundY);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Layer 1 (far silhouettes — 0.12x speed)
    const farShift = (this.scrollX * 0.12) % 320;
    ctx.save();
    ctx.strokeStyle = theme.accent;
    ctx.globalAlpha = 0.16;
    ctx.lineWidth = 1.5;

    if (biome === 'galaxy') {
      // Distant glowing planets & orbital rings
      for (let i = 0; i < 4; i++) {
        const px = ((i * 390 - this.scrollX * 0.08) % (this.width + 320) + (this.width + 320)) % (this.width + 320) - 120;
        const py = 95 + (i % 2) * 75;
        ctx.beginPath();
        ctx.arc(px, py, 28 + (i % 3) * 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(px, py, 56 + (i % 2) * 14, 12, -0.25, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (biome === 'factory') {
      // Rotating giant vector gears in background
      for (let i = 0; i < 5; i++) {
        const gx = ((i * 310 - this.scrollX * 0.1) % (this.width + 320) + (this.width + 320)) % (this.width + 320) - 100;
        const gy = 140 + (i % 2) * 110;
        const radius = 52 + (i % 3) * 16;
        ctx.save();
        ctx.translate(gx, gy);
        ctx.rotate(this.elapsed * (i % 2 === 0 ? 0.5 : -0.4));
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.stroke();
        for (let t = 0; t < 8; t++) {
          const a = (t / 8) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * radius, Math.sin(a) * radius);
          ctx.lineTo(Math.cos(a) * (radius + 12), Math.sin(a) * (radius + 12));
          ctx.stroke();
        }
        ctx.restore();
      }
    } else if (biome === 'music') {
      // Background stage equalizer pillars pulsing with audio
      for (let i = 0; i < 16; i++) {
        const bx = i * (this.width / 16) + 8;
        const barH = 70 + this.spectrumBars[i % this.spectrumBars.length] * 170;
        ctx.fillStyle = theme.accent;
        ctx.globalAlpha = 0.08;
        ctx.fillRect(bx, this.groundY - barH, this.width / 16 - 16, barH);
      }
    } else {
      // Geometric mountain / coral / canopy ridge line
      ctx.beginPath();
      ctx.moveTo(-320, this.groundY);
      for (let x = -farShift - 320; x <= this.width + 320; x += 160) {
        const peak = 115 + Math.sin(x * 0.012 + this.unit.id) * 48;
        ctx.lineTo(x + 80, this.groundY - peak);
        ctx.lineTo(x + 160, this.groundY - 40);
      }
      ctx.lineTo(this.width + 320, this.groundY);
      ctx.closePath();
      ctx.fillStyle = theme.accent;
      ctx.globalAlpha = 0.06;
      ctx.fill();
      ctx.globalAlpha = 0.2;
      ctx.stroke();
    }
    ctx.restore();

    // Layer 2 (mid geometric pillars — 0.35x speed)
    const midShift = (this.scrollX * 0.35) % 240;
    ctx.save();
    ctx.strokeStyle = theme.secondary;
    ctx.globalAlpha = 0.14;
    ctx.lineWidth = 1.5;
    for (let x = -midShift; x < this.width + 240; x += 240) {
      const h = 70 + ((Math.abs(Math.round(x + this.scrollX * 0.35)) % 3) * 28);
      if (biome === 'ocean') {
        // Stylized coral arcs
        ctx.beginPath();
        ctx.arc(x + 60, this.groundY, h * 0.6, Math.PI, 0);
        ctx.stroke();
      } else if (biome === 'jungle') {
        // Canopy arches
        ctx.beginPath();
        ctx.moveTo(x + 40, this.groundY);
        ctx.lineTo(x + 52, this.groundY - h * 1.4);
        ctx.lineTo(x + 115, this.groundY - h * 1.15);
        ctx.stroke();
      } else {
        // Geometric adventure pylons
        ctx.strokeRect(x + 30, this.groundY - h, 28, h);
      }
    }
    ctx.restore();

    // Layer 3 (ambient particles: bubbles, rain, sparks, stars)
    ctx.save();
    for (const p of this.ambientProps) {
      ctx.globalAlpha = p.alpha;
      if (biome === 'ocean') {
        ctx.strokeStyle = '#67E8F9';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.stroke();
      } else if (biome === 'storm') {
        ctx.strokeStyle = '#93C5FD';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - 10, p.y + 18);
        ctx.stroke();
      } else if (biome === 'galaxy') {
        ctx.fillStyle = '#E0E7FF';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 0.55, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = theme.accent;
        ctx.fillRect(p.x, p.y, p.size, p.size);
      }
    }
    ctx.restore();
  }

  private drawTrackAndAudioBars(ctx: CanvasRenderingContext2D): void {
    const { theme } = this.unit;

    // Ground deep fill
    ctx.fillStyle = '#070B16';
    ctx.fillRect(0, this.groundY, this.width, this.height - this.groundY);

    // Scrolling neon perspective grid beneath track
    const gridSpacing = 72;
    const gridShift = this.scrollX % gridSpacing;
    ctx.save();
    ctx.strokeStyle = theme.accent;
    ctx.globalAlpha = 0.16;
    ctx.lineWidth = 1;
    for (let x = -gridShift; x < this.width + gridSpacing; x += gridSpacing) {
      ctx.beginPath();
      ctx.moveTo(x, this.groundY);
      ctx.lineTo(x - 42, this.height);
      ctx.stroke();
    }
    for (let row = 1; row <= 3; row++) {
      const ry = this.groundY + row * ((this.height - this.groundY) / 3.4);
      ctx.beginPath();
      ctx.moveTo(0, ry);
      ctx.lineTo(this.width, ry);
      ctx.stroke();
    }
    ctx.restore();

    // Audio-reactive equalizer bars rising softly along the track horizon
    const barCount = this.spectrumBars.length;
    const barW = this.width / barCount;
    ctx.save();
    for (let i = 0; i < barCount; i++) {
      const amp = this.spectrumBars[i];
      const h = 4 + amp * 34;
      ctx.fillStyle = theme.accent;
      ctx.globalAlpha = 0.16 + amp * 0.35;
      ctx.fillRect(i * barW + 4, this.groundY - h, barW - 8, h);
    }
    ctx.restore();

    // Crisp luminous ground beam
    ctx.save();
    ctx.strokeStyle = theme.groundLine;
    ctx.lineWidth = 3;
    ctx.shadowColor = theme.groundLine;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(0, this.groundY);
    ctx.lineTo(this.width, this.groundY);
    ctx.stroke();
    ctx.restore();
  }

  private drawObstacles(ctx: CanvasRenderingContext2D): void {
    const { theme } = this.unit;

    for (const obs of this.obstacles) {
      const isTarget = obs.id === this.activeObstacleId && !obs.cleared;
      const alpha = obs.cleared ? 0.25 : 1;

      ctx.save();
      ctx.globalAlpha = alpha;

      // Obstacle geometry
      if (obs.kind === 'spikes') {
        ctx.fillStyle = isTarget ? '#F43F5E' : '#FB7185';
        ctx.strokeStyle = '#FFE4E6';
        ctx.lineWidth = 2;
        const spikes = 3;
        const sw = obs.width / spikes;
        for (let s = 0; s < spikes; s++) {
          const sx = obs.x + s * sw;
          ctx.beginPath();
          ctx.moveTo(sx, this.groundY);
          ctx.lineTo(sx + sw * 0.5, this.groundY - obs.height);
          ctx.lineTo(sx + sw, this.groundY);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      } else if (obs.kind === 'laser') {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.25)';
        ctx.fillRect(obs.x + 14, this.groundY - obs.height, 26, obs.height - 22);
        ctx.strokeStyle = '#FB7185';
        ctx.lineWidth = 3;
        ctx.shadowColor = '#FB7185';
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.moveTo(obs.x + 27, this.groundY - obs.height);
        ctx.lineTo(obs.x + 27, this.groundY - 24);
        ctx.stroke();
        // Emitter cap
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(obs.x + 10, this.groundY - obs.height - 10, 34, 12);
      } else if (obs.kind === 'pit') {
        ctx.fillStyle = '#03050C';
        ctx.fillRect(obs.x, this.groundY - 2, obs.width, this.height - this.groundY + 4);
        ctx.strokeStyle = '#F97316';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(obs.x, this.groundY, obs.width, 18);
      } else if (obs.kind === 'boulder') {
        const cx = obs.x + obs.width * 0.5;
        const cy = this.groundY - obs.height * 0.5;
        const r = obs.height * 0.5;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-this.elapsed * 4.5);
        ctx.fillStyle = '#1E293B';
        ctx.strokeStyle = theme.secondary;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2;
          const rad = r * (k % 2 === 0 ? 1 : 0.84);
          if (k === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
          else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else {
        // Rhythm Pad
        ctx.fillStyle = theme.accent;
        ctx.shadowColor = theme.accent;
        ctx.shadowBlur = 16;
        ctx.fillRect(obs.x, this.groundY - 14, obs.width, 14);
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(obs.x + obs.width * 0.25, this.groundY - 22);
        ctx.lineTo(obs.x + obs.width * 0.5, this.groundY - 36);
        ctx.lineTo(obs.x + obs.width * 0.75, this.groundY - 22);
        ctx.stroke();
      }

      // Floating high-contrast Vocabulary Prompt Card directly above obstacle
      if (!obs.cleared) {
        const wordText = obs.vocab.word.toUpperCase();
        const actionLabel = obs.action.toUpperCase();
        const cardCenterX = obs.x + obs.width * 0.5;
        const cardBottomY = this.groundY - Math.max(obs.height, 68) - 24;

        ctx.font = '700 22px "Outfit", system-ui, sans-serif';
        const textW = ctx.measureText(wordText).width;
        const cardW = Math.max(150, textW + 44);
        const cardH = 62;
        const cardX = cardCenterX - cardW * 0.5;
        const cardY = cardBottomY - cardH;

        // Connector line down to obstacle
        ctx.strokeStyle = isTarget ? theme.accent : 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cardCenterX, cardBottomY);
        ctx.lineTo(cardCenterX, cardBottomY + 18);
        ctx.stroke();

        // Card background
        ctx.fillStyle = isTarget ? 'rgba(9, 14, 26, 0.94)' : 'rgba(15, 23, 42, 0.82)';
        ctx.strokeStyle = isTarget ? theme.accent : 'rgba(148, 163, 184, 0.32)';
        ctx.lineWidth = isTarget ? 2.5 : 1.25;
        if (isTarget) {
          ctx.shadowColor = theme.accent;
          ctx.shadowBlur = 16;
        }
        this.roundRect(ctx, cardX, cardY, cardW, cardH, 12);
        ctx.fill();
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Main vocabulary word
        ctx.fillStyle = '#F8FAFC';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '700 22px "Outfit", system-ui, sans-serif';
        ctx.fillText(wordText, cardCenterX, cardY + 24);

        // Phonetic IPA + Action cue
        ctx.fillStyle = isTarget ? theme.accent : '#94A3B8';
        ctx.font = '500 12px "JetBrains Mono", monospace';
        ctx.fillText(`${obs.vocab.ipa} · ${actionLabel}`, cardCenterX, cardY + 46);
      }

      ctx.restore();
    }
  }

  private drawGems(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (const g of this.gems) {
      const bob = Math.sin(this.elapsed * 6 + g.phase) * 5;
      ctx.translate(g.x, g.y + bob);
      ctx.fillStyle = '#FACC15';
      ctx.strokeStyle = '#FEF08A';
      ctx.lineWidth = 1.8;
      ctx.shadowColor = '#FACC15';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.lineTo(9, 0);
      ctx.lineTo(0, 11);
      ctx.lineTo(-9, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.setTransform(
        this.canvas.width / this.width,
        0,
        0,
        this.canvas.height / this.height,
        0,
        0
      );
    }
    ctx.restore();
  }

  private drawPursuer(ctx: CanvasRenderingContext2D): void {
    const px = Math.max(36, this.playerX - this.pursuerDistance);
    const py = this.groundY - 76;
    const { theme } = this.unit;

    ctx.save();
    ctx.translate(px, py);

    // Swirling menacing neon hazard vortex / creature silhouette
    const pulse = 1 + Math.sin(this.elapsed * 10) * 0.08;
    ctx.scale(pulse, pulse);

    const grad = ctx.createRadialGradient(0, 0, 12, 0, 0, 88);
    grad.addColorStop(0, '#F43F5E');
    grad.addColorStop(0.55, theme.accentSoft);
    grad.addColorStop(1, 'rgba(9, 14, 26, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, 88, 0, Math.PI * 2);
    ctx.fill();

    // Rotating geometric blades / storm rings
    ctx.strokeStyle = '#FB7185';
    ctx.lineWidth = 3;
    for (let ring = 0; ring < 3; ring++) {
      ctx.save();
      ctx.rotate(this.elapsed * (3.2 - ring * 0.8) * (ring % 2 === 0 ? 1 : -1));
      ctx.beginPath();
      ctx.arc(0, 0, 26 + ring * 18, 0, Math.PI * 1.35);
      ctx.stroke();
      ctx.restore();
    }

    // Glowing eyes inside pursuer
    ctx.fillStyle = '#FEF08A';
    ctx.beginPath();
    ctx.arc(10, -8, 5, 0, Math.PI * 2);
    ctx.arc(24, -4, 4, 0, Math.PI * 2);
    ctx.fill();

    // Label beneath pursuer
    ctx.fillStyle = '#FDA4AF';
    ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(theme.pursuerName.toUpperCase(), 0, 68);

    ctx.restore();
  }

  private drawEnergyGate(ctx: CanvasRenderingContext2D): void {
    const gateX = Math.round(this.width * 0.72);
    const gateTop = this.groundY - 230;
    const { theme } = this.unit;

    ctx.save();
    // Gate frame pillars
    ctx.fillStyle = '#121A2D';
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 3;
    ctx.shadowColor = theme.accent;
    ctx.shadowBlur = 18;
    this.roundRect(ctx, gateX - 58, gateTop, 22, 230, 6);
    ctx.fill();
    ctx.stroke();
    this.roundRect(ctx, gateX + 36, gateTop, 22, 230, 6);
    ctx.fill();
    ctx.stroke();

    // Top lintel arch
    this.roundRect(ctx, gateX - 66, gateTop - 18, 132, 26, 8);
    ctx.fill();
    ctx.stroke();

    // Energy barrier curtains splitting open on gateOpenProgress
    const barrierHalf = (1 - this.gateOpenProgress) * 36;
    if (barrierHalf > 1) {
      ctx.fillStyle = theme.accentSoft;
      ctx.fillRect(gateX - 36, gateTop + 8, barrierHalf, 222);
      ctx.fillRect(gateX + 36 - barrierHalf, gateTop + 8, barrierHalf, 222);
    } else {
      // Open portal glow
      const portalGrad = ctx.createRadialGradient(gateX, this.groundY - 110, 8, gateX, this.groundY - 110, 90);
      portalGrad.addColorStop(0, '#FEF08A');
      portalGrad.addColorStop(0.5, theme.accent);
      portalGrad.addColorStop(1, 'rgba(9, 14, 26, 0)');
      ctx.fillStyle = portalGrad;
      ctx.beginPath();
      ctx.arc(gateX, this.groundY - 110, 90, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawPlayer(ctx: CanvasRenderingContext2D): void {
    const px = this.playerX;
    const isSliding = this.slideTimer > 0;
    const aquaFloat = this.style === 'aqua-glide' ? -18 + Math.sin(this.elapsed * 4.5) * 8 : 0;
    const hoverFloat = this.unit.biome === 'skate' ? -8 + Math.sin(this.elapsed * 7) * 3 : 0;
    const py = this.groundY + this.playerY + aquaFloat + hoverFloat - (isSliding ? 16 : 28);

    // 1. Draw Motion / Rainbow Combo Trail
    if (this.trailHistory.length > 1) {
      ctx.save();
      for (let i = 0; i < this.trailHistory.length - 1; i++) {
        const pt = this.trailHistory[i];
        const next = this.trailHistory[i + 1];
        const frac = 1 - i / this.trailHistory.length;
        ctx.strokeStyle =
          this.combo >= 2
            ? RAINBOW_COLORS[i % RAINBOW_COLORS.length]
            : this.nitroTimer > 0
              ? '#FACC15'
              : this.skin.trailColor;
        ctx.globalAlpha = frac * (this.combo >= 2 ? 0.85 : 0.55);
        ctx.lineWidth = (this.combo >= 3 ? 12 : 7) * frac;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(next.x, next.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.translate(px, py);

    // 2. Audio-reactive voice aura / sonar ring around explorer
    const auraRadius = 32 + this.micLevel * 28 + (this.combo >= 3 ? 8 : 0);
    ctx.save();
    ctx.strokeStyle = this.combo >= 3 ? '#FACC15' : this.skin.primaryColor;
    ctx.globalAlpha = 0.2 + this.micLevel * 0.55;
    ctx.lineWidth = 2 + this.micLevel * 3;
    ctx.beginPath();
    ctx.arc(0, 0, auraRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Shield bubble flash on coach recovery
    if (this.shieldFlashTimer > 0) {
      ctx.save();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Apply rotation (backflip or forward lean)
    const lean =
      this.phase === 'PHASE_3' && !this.gateOpening
        ? 0
        : this.style === 'aqua-glide'
          ? Math.max(-0.28, Math.min(0.28, this.playerVy * 0.0005))
          : isSliding
            ? -0.35
            : 0.14;
    ctx.rotate(this.isBackflipping ? this.playerRotation : lean);

    // STYLE A: AQUA GLIDER — Sleek Neon Mini-Submarine / Hydro-Craft
    if (this.style === 'aqua-glide') {
      // Rear spinning turbine blades + hydro-jet stream
      const propSpin = Math.sin(this.elapsed * 28) * 9;
      ctx.strokeStyle = '#67E8F9';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-34, -propSpin);
      ctx.lineTo(-34, propSpin);
      ctx.stroke();

      if (this.dashTimer > 0 || this.nitroTimer > 0) {
        ctx.fillStyle = '#FACC15';
        ctx.beginPath();
        ctx.moveTo(-36, -6);
        ctx.lineTo(-64 - Math.random() * 14, 0);
        ctx.lineTo(-36, 6);
        ctx.closePath();
        ctx.fill();
      }

      // Main submarine hull
      ctx.fillStyle = '#0B172A';
      ctx.strokeStyle = this.skin.primaryColor;
      ctx.lineWidth = 3;
      ctx.shadowColor = this.skin.primaryColor;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.ellipse(0, 2, 32, 16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Dorsal periscope fin
      ctx.fillStyle = this.skin.primaryColor;
      this.roundRect(ctx, -6, -20, 14, 9, 4);
      ctx.fill();

      // Panoramic glass dome cockpit
      ctx.fillStyle = this.skin.visorColor;
      ctx.beginPath();
      ctx.arc(14, 0, 9, -Math.PI * 0.5, Math.PI * 0.5);
      ctx.fill();

      // Forward headlamp cone
      const beam = ctx.createLinearGradient(28, 0, 120, 0);
      beam.addColorStop(0, 'rgba(253, 224, 71, 0.28)');
      beam.addColorStop(1, 'rgba(253, 224, 71, 0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(28, -4);
      ctx.lineTo(120, -28);
      ctx.lineTo(120, 28);
      ctx.lineTo(28, 4);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
      return;
    }

    // STYLE B & C: Geometric Explorer (with Hoverboard for Unit 4 or Beat Hover-Disc for Rhythm Stage)
    const bodyW = isSliding ? 42 : 30;
    const bodyH = isSliding ? 22 : 36;

    // Thruster flame when dashing/nitro
    if (this.dashTimer > 0 || this.nitroTimer > 0) {
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.moveTo(-bodyW * 0.5, -4);
      ctx.lineTo(-bodyW * 0.5 - 26 - Math.random() * 14, 2);
      ctx.lineTo(-bodyW * 0.5, 10);
      ctx.closePath();
      ctx.fill();
    }

    if (this.unit.biome === 'skate' || this.style === 'rhythm-stage') {
      // Glowing Hoverboard / Beat Hover-Disc beneath feet
      ctx.fillStyle = this.unit.theme.accent;
      ctx.shadowColor = this.unit.theme.accent;
      ctx.shadowBlur = 12;
      this.roundRect(ctx, -24, bodyH * 0.52, 48, 7, 4);
      ctx.fill();
      ctx.shadowBlur = 0;
    } else if (!isSliding && this.playerY === 0 && (this.phase !== 'PHASE_3' || this.gateOpening)) {
      // Classic running legs animation
      const stride = Math.sin(this.elapsed * 18) * 10;
      ctx.strokeStyle = this.skin.primaryColor;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-4, bodyH * 0.35);
      ctx.lineTo(-4 + stride, bodyH * 0.72);
      ctx.moveTo(4, bodyH * 0.35);
      ctx.lineTo(4 - stride, bodyH * 0.72);
      ctx.stroke();
    }

    // Main geometric torso / shell
    ctx.fillStyle = '#0F172A';
    ctx.strokeStyle = this.skin.primaryColor;
    ctx.lineWidth = 3;
    ctx.shadowColor = this.skin.primaryColor;
    ctx.shadowBlur = this.combo >= 2 ? 18 : 10;
    this.roundRect(ctx, -bodyW * 0.5, -bodyH * 0.5, bodyW, bodyH, 9);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Skin-specific accessory silhouette
    if (this.skin.id === 'diver') {
      ctx.strokeStyle = '#67E8F9';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, -4, 18, Math.PI * 1.15, Math.PI * 1.9);
      ctx.stroke();
    } else if (this.skin.id === 'jungle') {
      ctx.fillStyle = '#84CC16';
      ctx.beginPath();
      ctx.moveTo(-bodyW * 0.5, -8);
      ctx.lineTo(-bodyW * 0.5 - 12, -2);
      ctx.lineTo(-bodyW * 0.5, 6);
      ctx.closePath();
      ctx.fill();
    } else if (this.skin.id === 'racer') {
      ctx.fillStyle = '#FB923C';
      ctx.fillRect(-bodyW * 0.5 - 7, -10, 7, 18);
    } else if (this.skin.id === 'astronaut') {
      ctx.strokeStyle = '#E0E7FF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(2, -5, 16, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Glowing Explorer Visor
    ctx.fillStyle = this.skin.visorColor;
    this.roundRect(ctx, 2, -bodyH * 0.32, bodyW * 0.44, 10, 4);
    ctx.fill();

    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (const p of this.particles) {
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawFloatingTexts(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (const ft of this.floatingTexts) {
      const alpha = Math.min(1, ft.life / (ft.maxLife * 0.5));
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      ctx.font = '800 26px "Outfit", system-ui, sans-serif';
      ctx.fillStyle = ft.color;
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 8;
      ctx.fillText(ft.text, ft.x, ft.y);
      if (ft.subtext) {
        ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = '#E2E8F0';
        ctx.fillText(ft.subtext, ft.x, ft.y + 22);
      }
    }
    ctx.restore();
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }
}
