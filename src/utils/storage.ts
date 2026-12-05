import { CURRICULUM_UNITS } from '../data/curriculum';
import type { PlayerProfile, PlayerSettings, RunAnalytics, SkinId, UnitProgress } from '../types/game';

const STORAGE_KEY = 'explorers_dash_profile_v1';

function createDefaultUnits(): Record<number, UnitProgress> {
  const units: Record<number, UnitProgress> = {};
  for (const unit of CURRICULUM_UNITS) {
    units[unit.id] = {
      completed: false,
      badgeEarned: false,
      bestScore: 0,
      bestReactionSec: null,
      bestAccuracy: 0,
      plays: 0,
    };
  }
  return units;
}

export const DEFAULT_SETTINGS: PlayerSettings = {
  micSensitivity: 0.65,
  runSpeed: 'normal',
  musicVolume: 0.45,
  sfxEnabled: true,
  devQaMode: false,
  styleOverride: 'auto',
};

export function createDefaultProfile(): PlayerProfile {
  return {
    starPoints: 0,
    highestCombo: 0,
    equippedSkin: 'cadet',
    unlockedSkins: ['cadet'],
    units: createDefaultUnits(),
    settings: { ...DEFAULT_SETTINGS },
  };
}

export function loadProfile(): PlayerProfile {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultProfile();
    const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
    const defaults = createDefaultProfile();
    return {
      starPoints: typeof parsed.starPoints === 'number' ? parsed.starPoints : defaults.starPoints,
      highestCombo: typeof parsed.highestCombo === 'number' ? parsed.highestCombo : defaults.highestCombo,
      equippedSkin: parsed.equippedSkin ?? defaults.equippedSkin,
      unlockedSkins: Array.isArray(parsed.unlockedSkins) && parsed.unlockedSkins.length > 0
        ? Array.from(new Set(['cadet', ...parsed.unlockedSkins])) as SkinId[]
        : defaults.unlockedSkins,
      units: {
        ...defaults.units,
        ...(parsed.units ?? {}),
      },
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings ?? {}),
      },
    };
  } catch {
    return createDefaultProfile();
  }
}

export function saveProfile(profile: PlayerProfile): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore quota/storage errors in private contexts
  }
}

export function applyRunToProfile(profile: PlayerProfile, analytics: RunAnalytics): PlayerProfile {
  const prevUnit = profile.units[analytics.unitId] ?? {
    completed: false,
    badgeEarned: false,
    bestScore: 0,
    bestReactionSec: null,
    bestAccuracy: 0,
    plays: 0,
  };

  const accuracyPct =
    analytics.totalWords > 0
      ? Math.round((analytics.accurateCount / analytics.totalWords) * 100)
      : 0;

  const nextBestReaction =
    analytics.avgReactionSec > 0
      ? prevUnit.bestReactionSec === null
        ? analytics.avgReactionSec
        : Math.min(prevUnit.bestReactionSec, analytics.avgReactionSec)
      : prevUnit.bestReactionSec;

  const updated: PlayerProfile = {
    ...profile,
    starPoints: profile.starPoints + analytics.pointsEarned,
    highestCombo: Math.max(profile.highestCombo, analytics.maxCombo),
    units: {
      ...profile.units,
      [analytics.unitId]: {
        completed: true,
        badgeEarned: prevUnit.badgeEarned || analytics.badgeAwarded,
        bestScore: Math.max(prevUnit.bestScore, analytics.score),
        bestReactionSec: nextBestReaction,
        bestAccuracy: Math.max(prevUnit.bestAccuracy, accuracyPct),
        plays: prevUnit.plays + 1,
      },
    },
  };

  saveProfile(updated);
  return updated;
}
