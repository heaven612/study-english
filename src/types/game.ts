export type GameView = 'HUB' | 'PLAYING' | 'SUMMARY';

export type RunPhase = 'PHASE_1' | 'PHASE_2' | 'PHASE_3';

export type HubTab = 'worlds' | 'locker' | 'badges';

export type ActionKind = 'jump' | 'dash' | 'slide' | 'boost';

export type ObstacleKind = 'spikes' | 'laser' | 'pit' | 'boulder' | 'pad';

export type BiomeId =
  | 'ocean'
  | 'factory'
  | 'camp'
  | 'skate'
  | 'storm'
  | 'jungle'
  | 'music'
  | 'galaxy';

export type GameStyleId = 'temple-3d' | 'neon-dash' | 'aqua-glide' | 'rhythm-stage';

export type SkinId = 'cadet' | 'diver' | 'jungle' | 'racer' | 'astronaut';

export interface VocabWord {
  word: string;
  syllables: string;
  ipa: string;
  action: ActionKind;
  obstacle: ObstacleKind;
  viMeaning: string;
}

export interface RhythmSentence {
  fullText: string;
  chunks: string[];
  viMeaning: string;
}

export interface BossConfig {
  name: string;
  role: string;
  viRole: string;
  scenario: string;
  viScenario: string;
  grammarGoal: string;
  clueCards: string[];
  openingLine: string;
  followUpLine: string;
  victoryLine: string;
  offlineGrammarTokens: string[];
  offlineTopicTokens: string[];
  maxTurns: number;
}

export interface UnitTheme {
  accent: string;
  accentSoft: string;
  secondary: string;
  skyTop: string;
  skyBottom: string;
  groundLine: string;
  pursuerName: string;
  viPursuerName: string;
}

export interface UnitConfig {
  id: number;
  biome: BiomeId;
  gameStyle: GameStyleId;
  styleLabel: string;
  viStyleLabel: string;
  title: string;
  viSubtitle: string;
  badgeTitle: string;
  grammarSummary: string;
  theme: UnitTheme;
  vocab: VocabWord[];
  rhythmSentences: RhythmSentence[];
  boss: BossConfig;
}

export interface SkinConfig {
  id: SkinId;
  name: string;
  viName: string;
  cost: number;
  description: string;
  primaryColor: string;
  visorColor: string;
  trailColor: string;
}

export interface PlayerSettings {
  micSensitivity: number; // 0.2 to 1.0 (higher = more sensitive)
  runSpeed: 'normal' | 'fast';
  musicVolume: number; // 0 to 1
  sfxEnabled: boolean;
  devQaMode: boolean;
  styleOverride: 'auto' | GameStyleId;
}

export interface UnitProgress {
  completed: boolean;
  badgeEarned: boolean;
  bestScore: number;
  bestReactionSec: number | null;
  bestAccuracy: number;
  plays: number;
}

export interface PlayerProfile {
  starPoints: number;
  highestCombo: number;
  equippedSkin: SkinId;
  unlockedSkins: SkinId[];
  units: Record<number, UnitProgress>;
  settings: PlayerSettings;
}

export interface WordMetric {
  word: string;
  syllables: string;
  ipa: string;
  viMeaning: string;
  score: number;
  reactionSec: number;
  neededCoach: boolean;
}

export interface RunAnalytics {
  unitId: number;
  score: number;
  maxCombo: number;
  accurateCount: number;
  totalWords: number;
  avgReactionSec: number;
  phase2FluencyScore: number;
  bossScore: number;
  badgeAwarded: boolean;
  pointsEarned: number;
  wordMetrics: WordMetric[];
}

export interface DialogueTurn {
  role: 'npc' | 'player';
  text: string;
  viFeedback?: string;
  score?: number;
}

export interface DialogueEvalResult {
  mode: 'gemini' | 'offline';
  npcReply: string;
  viFeedback: string;
  score: number;
  turnPassed: boolean;
  gateUnlocked: boolean;
  notice?: string;
}
