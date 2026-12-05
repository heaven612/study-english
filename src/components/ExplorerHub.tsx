import { useEffect, useState } from 'react';
import { Award, Check, Lock, Mic, Play, Settings, Volume2 } from 'lucide-react';
import { CURRICULUM_UNITS, EXPLORER_SKINS, getSkinById } from '../data/curriculum';
import { audioEngine } from '../engine/audioEngine';
import { voiceEngine } from '../engine/voiceEngine';
import type { HubTab, PlayerProfile, PlayerSettings, SkinId } from '../types/game';
import { BiomeIcon, ExplorerAvatarSvg } from './ExplorerAvatarSvg';

const HERO_IMAGE_SRC = '/src/assets/images/explorer_dash_hero_1796374868327.jpg';

interface ExplorerHubProps {
  profile: PlayerProfile;
  activeTab: HubTab;
  onTabChange: (tab: HubTab) => void;
  onStartUnit: (unitId: number) => void;
  onUnlockSkin: (skinId: SkinId, cost: number) => void;
  onEquipSkin: (skinId: SkinId) => void;
  onUpdateSettings: (next: PlayerSettings) => void;
  onOpenSettings: () => void;
}

export function ExplorerHub({
  profile,
  activeTab,
  onTabChange,
  onStartUnit,
  onUnlockSkin,
  onEquipSkin,
  onUpdateSettings,
  onOpenSettings,
}: ExplorerHubProps) {
  const [heroLoaded, setHeroLoaded] = useState(true);
  const [micBars, setMicBars] = useState<number[]>(new Array<number>(10).fill(0.08));
  const [micReady, setMicReady] = useState(audioEngine.getMicState() === 'granted');
  const [previewUnitId, setPreviewUnitId] = useState<number | null>(null);

  const equippedSkin = getSkinById(profile.equippedSkin);
  const earnedBadgesCount = Object.values(profile.units).filter((u) => u.badgeEarned).length;

  useEffect(() => {
    audioEngine.setSettings(
      profile.settings.musicVolume,
      profile.settings.sfxEnabled,
      profile.settings.micSensitivity
    );
    const id = window.setInterval(() => {
      audioEngine.sampleMicLevel();
      setMicBars(audioEngine.getSpectrumBars(10));
      setMicReady(audioEngine.getMicState() === 'granted');
    }, 85);
    return () => window.clearInterval(id);
  }, [profile.settings]);

  const handleQuickMicActivate = async () => {
    audioEngine.playUiClick();
    const ok = await audioEngine.initMicrophone();
    setMicReady(ok);
  };

  return (
    <div className="min-h-screen bg-[#090E1A] text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#090E1A]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 py-4 sm:px-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => onTabChange('worlds')}
            className="font-display shrink-0 whitespace-nowrap text-lg font-extrabold tracking-tight text-white transition-colors hover:text-cyan-300 sm:text-xl"
          >
            The Explorer&apos;s Dash
          </button>

          {/* Zone 2: Clean single-line navigation links */}
          <nav aria-label="Primary Navigation" className="flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => {
                audioEngine.playUiClick();
                onTabChange('worlds');
              }}
              className={`shrink-0 whitespace-nowrap pb-0.5 transition-colors ${
                activeTab === 'worlds'
                  ? 'border-b-2 border-cyan-400 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              8 Worlds
            </button>
            <button
              type="button"
              onClick={() => {
                audioEngine.playUiClick();
                onTabChange('locker');
              }}
              className={`shrink-0 whitespace-nowrap pb-0.5 transition-colors ${
                activeTab === 'locker'
                  ? 'border-b-2 border-cyan-400 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Skins
            </button>
            <button
              type="button"
              onClick={() => {
                audioEngine.playUiClick();
                onTabChange('badges');
              }}
              className={`shrink-0 whitespace-nowrap pb-0.5 transition-colors ${
                activeTab === 'badges'
                  ? 'border-b-2 border-cyan-400 text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Badges
            </button>
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => {
                audioEngine.playUiClick();
                onOpenSettings();
              }}
              className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-700 bg-[#121A2D] px-4 py-2 text-xs font-semibold text-slate-100 transition-colors hover:border-cyan-400/60 hover:bg-slate-800"
            >
              <Settings size={14} className="text-cyan-400" />
              Mic &amp; Settings
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-16 pt-6 sm:px-8">
        {/* Hero Panorama Banner (Primary Focal Anchor) */}
        <section className="relative overflow-hidden rounded-2xl border border-slate-800 bg-[#121A2D]">
          {heroLoaded ? (
            <img
              src={HERO_IMAGE_SRC}
              alt="The Explorer's Dash neon geometric adventure across ocean, storm, jungle, and galaxy worlds"
              referrerPolicy="no-referrer"
              onError={() => setHeroLoaded(false)}
              className="h-64 w-full object-cover object-center sm:h-72 lg:h-80"
            />
          ) : (
            <div className="h-64 w-full bg-gradient-to-br from-[#091833] via-[#121A2D] to-[#1A1233] sm:h-72 lg:h-80" />
          )}

          {/* Measured WCAG AA contrast scrim */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#090E1A] via-[#090E1A]/70 to-[#090E1A]/20" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#090E1A]/90 via-[#090E1A]/50 to-transparent" />

          <div className="absolute inset-0 flex flex-col justify-end p-6 sm:p-8 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl space-y-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-cyan-300">
                <span>100% Voice-Controlled Runner</span>
                <span aria-hidden="true">·</span>
                <span>Zero Fill-in-the-Blank</span>
                <span aria-hidden="true">·</span>
                <span>All 8 Units Unlocked</span>
              </div>
              <h1 className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl lg:text-5xl">
                Speak to Jump, Dash &amp; Unlock Worlds
              </h1>
              <p className="max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
                Giọng nói tiếng Anh của bạn là động cơ duy nhất: phát âm từ vựng vượt vật cản (Phase 1), đọc câu nhịp điệu bứt tốc Nitro (Phase 2), và đối thoại mở cùng NPC mở Cánh Cổng Năng Lượng (Phase 3).
              </p>

              {/* Clean unboxed profile metrics */}
              <div className="flex flex-wrap items-center gap-3 pt-1 font-mono text-xs tabular-nums text-slate-300">
                <span className="font-semibold text-amber-300">
                  {profile.starPoints.toLocaleString()} Star Points
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>{earnedBadgesCount}/8 Explorer Badges</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>Best Combo x{Math.max(1, profile.highestCombo)}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>Suit: {equippedSkin.name}</span>
              </div>
            </div>

            {/* Live Audio-Reactive Mic Readiness Widget */}
            <div className="mt-5 flex shrink-0 items-center gap-4 rounded-xl border border-slate-700/80 bg-[#090E1A]/85 px-4 py-3 backdrop-blur-md lg:mt-0">
              <div className="flex h-8 items-end gap-1" aria-hidden="true">
                {micBars.map((val, idx) => (
                  <span
                    key={idx}
                    className="w-1 rounded-full bg-cyan-400 transition-transform duration-75"
                    style={{
                      height: '28px',
                      transform: `scaleY(${Math.max(0.14, val)})`,
                      transformOrigin: 'bottom',
                    }}
                  />
                ))}
              </div>
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-white">
                  {micReady ? 'Microphone Active' : 'Enable Microphone'}
                </p>
                <p className="text-xs text-slate-400">
                  {micReady
                    ? 'Sẵn sàng bắt giọng nói & tự giảm nhạc nền'
                    : 'Bật Micro để điều khiển bằng giọng nói'}
                </p>
              </div>
              {!micReady && (
                <button
                  type="button"
                  onClick={handleQuickMicActivate}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-cyan-400 px-3.5 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-300"
                >
                  <Mic size={14} />
                  Turn On
                </button>
              )}
            </div>
          </div>
        </section>

        {/* TAB 1: 8 WORLDS MAP */}
        {activeTab === 'worlds' && (
          <section className="mt-10 space-y-6">
            <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
              <div>
                <h2 className="font-display text-2xl font-bold text-white">
                  Choose Your Expedition · Chọn Thế Giới Chạy
                </h2>
                <p className="mt-1 text-sm text-slate-400">
                  Mỗi bài mang một phong cách đồ họa riêng (3D Temple Run, Tàu Ngầm 2D, Trượt Ván Neon, Sân Khấu Nhịp Điệu) — hoặc chọn chạy 3D cho tất cả các bài!
                </p>
              </div>

              {/* Interactive Game Style Switcher (Functional Segmented Buttons) */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-[#121A2D] p-1">
                  {(
                    [
                      { id: 'auto', label: 'Unit Style' },
                      { id: 'temple-3d', label: '3D Temple Run' },
                      { id: 'neon-dash', label: '2D Neon Dash' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        audioEngine.playUiClick();
                        onUpdateSettings({ ...profile.settings, styleOverride: opt.id });
                      }}
                      className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        profile.settings.styleOverride === opt.id
                          ? 'bg-cyan-400 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4">
              {CURRICULUM_UNITS.map((unit) => {
                const progress = profile.units[unit.id];
                const isPreviewOpen = previewUnitId === unit.id;
                const displayStyle =
                  profile.settings.styleOverride === 'auto'
                    ? unit.styleLabel
                    : profile.settings.styleOverride === 'temple-3d'
                      ? '3D Temple Run'
                      : '2D Neon Dash';

                return (
                  <article
                    key={unit.id}
                    className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-[#121A2D] p-5 transition-colors hover:border-slate-700"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
                          <BiomeIcon biome={unit.biome} color={unit.theme.accent} size={17} />
                          <span className="font-mono font-semibold text-slate-200">
                            Unit {unit.id}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{unit.vocab.length} words</span>
                        </div>

                        {progress?.badgeEarned && (
                          <span
                            className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300"
                            title={unit.badgeTitle}
                          >
                            <Award size={14} />
                            Earned
                          </span>
                        )}
                      </div>

                      <h3 className="mt-3 font-display text-lg font-bold text-white">
                        {unit.title}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-400">{unit.viSubtitle}</p>

                      {/* Clean hairline biome color rule */}
                      <div
                        className="mt-4 h-0.5 w-12 rounded-full"
                        style={{ backgroundColor: unit.theme.accent }}
                      />

                      <div className="mt-4 space-y-1.5 text-xs text-slate-300">
                        <p>
                          <span className="text-slate-500">Style:</span>{' '}
                          <span className="font-semibold" style={{ color: unit.theme.accent }}>
                            {displayStyle}
                          </span>
                        </p>
                        <p>
                          <span className="text-slate-500">Fluency:</span> {unit.grammarSummary}
                        </p>
                        <p>
                          <span className="text-slate-500">Boss:</span> {unit.boss.name} ({unit.boss.viRole})
                        </p>
                      </div>

                      {progress && progress.plays > 0 && (
                        <div className="mt-3 flex items-center gap-2 font-mono text-xs tabular-nums text-slate-400">
                          <span>Best {progress.bestScore.toLocaleString()}</span>
                          <span aria-hidden="true">·</span>
                          <span>{progress.bestAccuracy}%</span>
                          {progress.bestReactionSec !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{progress.bestReactionSec.toFixed(1)}s</span>
                            </>
                          )}
                        </div>
                      )}

                      {/* Optional inline word preview for parents/teachers */}
                      {isPreviewOpen && (
                        <div className="mt-4 border-t border-slate-800 pt-3">
                          <p className="text-xs font-semibold text-slate-300">
                            Phase 1 Vocabulary (nhấn để nghe mẫu):
                          </p>
                          <div className="mt-2 flex flex-wrap gap-x-2.5 gap-y-1.5">
                            {unit.vocab.map((v) => (
                              <button
                                key={v.word}
                                type="button"
                                onClick={() => void voiceEngine.speak(v.word, { rate: 0.88, pauseMic: false })}
                                className="inline-flex items-center gap-1 text-xs text-cyan-300 hover:text-white"
                              >
                                <Volume2 size={11} />
                                {v.word}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="mt-5 flex items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewUnitId((prev) => (prev === unit.id ? null : unit.id))
                        }
                        className="whitespace-nowrap text-xs font-medium text-slate-400 transition-colors hover:text-slate-200"
                      >
                        {isPreviewOpen ? 'Hide Words' : 'Preview Words'}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          audioEngine.playUiClick();
                          onStartUnit(unit.id);
                        }}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-4 py-2 text-xs font-bold text-slate-950 transition-opacity hover:opacity-90"
                        style={{ backgroundColor: unit.theme.accent }}
                      >
                        <Play size={13} fill="currentColor" />
                        Start Run
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* TAB 2: EXPLORER SKIN LOCKER */}
        {activeTab === 'locker' && (
          <section className="mt-10 space-y-6">
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
              <div>
                <h2 className="font-display text-2xl font-bold text-white">
                  Explorer Skins · Kho Ngoại Trang Nhân Vật
                </h2>
                <p className="mt-1 text-sm text-slate-400">
                  Dùng Star Points kiếm được từ chuỗi Combo và hoàn thành màn chơi để mở khóa trang phục mới.
                </p>
              </div>
              <p className="font-mono text-sm font-bold tabular-nums text-amber-300">
                Available: {profile.starPoints.toLocaleString()} Star Points
              </p>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {EXPLORER_SKINS.map((skin) => {
                const unlocked = profile.unlockedSkins.includes(skin.id);
                const equipped = profile.equippedSkin === skin.id;
                const canAfford = profile.starPoints >= skin.cost;

                return (
                  <div
                    key={skin.id}
                    className={`flex flex-col justify-between rounded-2xl border bg-[#121A2D] p-6 ${
                      equipped ? 'border-cyan-400' : 'border-slate-800'
                    }`}
                  >
                    <div className="flex items-start gap-4">
                      <ExplorerAvatarSvg skin={skin} size={72} />
                      <div className="min-w-0">
                        <h3 className="font-display text-lg font-bold text-white">
                          {skin.name}
                        </h3>
                        <p className="text-xs text-slate-400">{skin.viName}</p>
                        <p className="mt-2 text-xs leading-relaxed text-slate-300">
                          {skin.description}
                        </p>
                      </div>
                    </div>

                    <div className="mt-6 flex items-center justify-between border-t border-slate-800 pt-4">
                      <span className="font-mono text-xs tabular-nums text-slate-400">
                        {skin.cost === 0 ? 'Starter Suit' : `${skin.cost.toLocaleString()} Star Points`}
                      </span>

                      {equipped ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                          <Check size={15} />
                          Equipped · Đang mặc
                        </span>
                      ) : unlocked ? (
                        <button
                          type="button"
                          onClick={() => {
                            audioEngine.playUiClick();
                            onEquipSkin(skin.id);
                          }}
                          className="whitespace-nowrap rounded-lg bg-slate-100 px-4 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-white"
                        >
                          Equip · Mặc ngay
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!canAfford}
                          onClick={() => {
                            audioEngine.playGateUnlock();
                            onUnlockSkin(skin.id, skin.cost);
                          }}
                          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-4 py-2 text-xs font-bold transition-colors ${
                            canAfford
                              ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                              : 'cursor-not-allowed border border-slate-700 bg-slate-900 text-slate-500'
                          }`}
                        >
                          <Lock size={13} />
                          Unlock · Mở khóa
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* TAB 3: EXPLORER BADGES */}
        {activeTab === 'badges' && (
          <section className="mt-10 space-y-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-white">
                Explorer Badges · Bộ Sưu Tập Huy Hiệu ({earnedBadgesCount}/8)
              </h2>
              <p className="mt-1 text-sm text-slate-400">
                Hoàn thành trạm hội thoại Boss (Phase 3) ở mỗi Unit để mở khóa Huy hiệu Explorer tương ứng.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {CURRICULUM_UNITS.map((unit) => {
                const progress = profile.units[unit.id];
                const earned = Boolean(progress?.badgeEarned);

                return (
                  <div
                    key={unit.id}
                    className={`rounded-2xl border bg-[#121A2D] p-5 ${
                      earned ? 'border-amber-400/50' : 'border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div
                        className="flex h-12 w-12 items-center justify-center rounded-xl border"
                        style={{
                          borderColor: earned ? `${unit.theme.accent}70` : '#1E293B',
                          backgroundColor: earned ? unit.theme.accentSoft : '#0B1222',
                        }}
                      >
                        <Award
                          size={24}
                          style={{ color: earned ? unit.theme.accent : '#475569' }}
                        />
                      </div>
                      <span className="font-mono text-xs text-slate-400">
                        Unit {unit.id}
                      </span>
                    </div>

                    <h3 className="mt-4 font-display text-base font-bold text-white">
                      {unit.badgeTitle}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-400">{unit.title}</p>

                    <div className="mt-4 border-t border-slate-800 pt-3 font-mono text-xs tabular-nums text-slate-400">
                      {earned ? (
                        <div className="space-y-1 text-slate-300">
                          <p>Best Score: {progress.bestScore.toLocaleString()}</p>
                          <p>
                            Accuracy: {progress.bestAccuracy}% ·{' '}
                            {progress.bestReactionSec !== null
                              ? `${progress.bestReactionSec.toFixed(2)}s/word`
                              : '—'}
                          </p>
                        </div>
                      ) : (
                        <p className="text-slate-500">Not earned yet · Chưa đạt</p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        audioEngine.playUiClick();
                        onStartUnit(unit.id);
                      }}
                      className="mt-4 w-full whitespace-nowrap rounded-lg border border-slate-700 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-cyan-400/50 hover:bg-slate-800"
                    >
                      {earned ? 'Replay Unit' : 'Challenge Unit'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
