import { useCallback, useState } from 'react';
import { AnalyticsSummary } from './components/AnalyticsSummary';
import { ExplorerHub } from './components/ExplorerHub';
import { SettingsModal } from './components/SettingsModal';
import { VoiceRunnerSession } from './components/VoiceRunnerSession';
import { audioEngine } from './engine/audioEngine';
import type {
  GameView,
  HubTab,
  PlayerProfile,
  PlayerSettings,
  RunAnalytics,
  SkinId,
} from './types/game';
import { applyRunToProfile, loadProfile, saveProfile } from './utils/storage';

export default function App() {
  const [profile, setProfile] = useState<PlayerProfile>(() => loadProfile());
  const [view, setView] = useState<GameView>('HUB');
  const [hubTab, setHubTab] = useState<HubTab>('worlds');
  const [activeUnitId, setActiveUnitId] = useState<number>(1);
  const [runNonce, setRunNonce] = useState<number>(1);
  const [lastAnalytics, setLastAnalytics] = useState<RunAnalytics | null>(null);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);

  const handleUpdateSettings = useCallback((nextSettings: PlayerSettings) => {
    setProfile((prev) => {
      const updated: PlayerProfile = { ...prev, settings: nextSettings };
      saveProfile(updated);
      audioEngine.setSettings(
        nextSettings.musicVolume,
        nextSettings.sfxEnabled,
        nextSettings.micSensitivity
      );
      return updated;
    });
  }, []);

  const handleUnlockSkin = useCallback((skinId: SkinId, cost: number) => {
    setProfile((prev) => {
      if (prev.unlockedSkins.includes(skinId) || prev.starPoints < cost) return prev;
      const updated: PlayerProfile = {
        ...prev,
        starPoints: prev.starPoints - cost,
        unlockedSkins: [...prev.unlockedSkins, skinId],
        equippedSkin: skinId,
      };
      saveProfile(updated);
      return updated;
    });
  }, []);

  const handleEquipSkin = useCallback((skinId: SkinId) => {
    setProfile((prev) => {
      if (!prev.unlockedSkins.includes(skinId)) return prev;
      const updated: PlayerProfile = { ...prev, equippedSkin: skinId };
      saveProfile(updated);
      return updated;
    });
  }, []);

  const handleStartUnit = useCallback((unitId: number) => {
    audioEngine.ensureContext();
    setActiveUnitId(unitId);
    setRunNonce((n) => n + 1);
    setView('PLAYING');
  }, []);

  const handleRunComplete = useCallback((analytics: RunAnalytics) => {
    setLastAnalytics(analytics);
    setProfile((prev) => applyRunToProfile(prev, analytics));
    setView('SUMMARY');
  }, []);

  return (
    <>
      {view === 'HUB' && (
        <ExplorerHub
          profile={profile}
          activeTab={hubTab}
          onTabChange={setHubTab}
          onStartUnit={handleStartUnit}
          onUnlockSkin={handleUnlockSkin}
          onEquipSkin={handleEquipSkin}
          onUpdateSettings={handleUpdateSettings}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      {view === 'PLAYING' && (
        <VoiceRunnerSession
          key={`${activeUnitId}-${runNonce}`}
          unitId={activeUnitId}
          profile={profile}
          onOpenSettings={() => setSettingsOpen(true)}
          onComplete={handleRunComplete}
          onExit={() => setView('HUB')}
        />
      )}

      {view === 'SUMMARY' && lastAnalytics && (
        <AnalyticsSummary
          analytics={lastAnalytics}
          onReplay={() => handleStartUnit(lastAnalytics.unitId)}
          onNextUnit={(nextId) => handleStartUnit(nextId)}
          onReturnHub={() => setView('HUB')}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        settings={profile.settings}
        onUpdate={handleUpdateSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </>
  );
}
