import { ArrowRight, Award, RotateCcw, Volume2 } from 'lucide-react';
import { getUnitById } from '../data/curriculum';
import { audioEngine } from '../engine/audioEngine';
import { voiceEngine } from '../engine/voiceEngine';
import type { RunAnalytics } from '../types/game';
import { BiomeIcon } from './ExplorerAvatarSvg';

interface AnalyticsSummaryProps {
  analytics: RunAnalytics;
  onReplay: () => void;
  onNextUnit: (nextUnitId: number) => void;
  onReturnHub: () => void;
}

export function AnalyticsSummary({
  analytics,
  onReplay,
  onNextUnit,
  onReturnHub,
}: AnalyticsSummaryProps) {
  const unit = getUnitById(analytics.unitId);
  const accuracyPct =
    analytics.totalWords > 0
      ? Math.round((analytics.accurateCount / analytics.totalWords) * 100)
      : 100;

  // Identify up to 3 words to practice (those needing Coach or lowest scores)
  const reviewWords = [...analytics.wordMetrics]
    .sort((a, b) => Number(b.neededCoach) - Number(a.neededCoach) || a.score - b.score)
    .filter((w) => w.neededCoach || w.score < 85)
    .slice(0, 3);

  const fallbackPracticeWords =
    reviewWords.length > 0
      ? reviewWords
      : [...analytics.wordMetrics].sort((a, b) => a.score - b.score).slice(0, 2);

  const hasNextUnit = analytics.unitId < 8;

  return (
    <div className="min-h-screen bg-[#090E1A] px-4 py-10 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-8">
        {/* Header Celebration */}
        <div className="rounded-2xl border border-slate-800 bg-[#121A2D] p-6 sm:p-8">
          <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
                <BiomeIcon biome={unit.biome} color={unit.theme.accent} size={16} />
                <span>Unit {unit.id}</span>
                <span aria-hidden="true">·</span>
                <span>{unit.title}</span>
                <span aria-hidden="true">·</span>
                <span>Voice Analytics Summary</span>
              </div>
              <h1 className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                Mission Complete!
              </h1>
              <p className="text-sm text-slate-300">
                Chúc mừng nhà thám hiểm đã mở khóa Cánh Cổng Năng Lượng và nhận huy hiệu{' '}
                <span className="font-semibold text-amber-300">{unit.badgeTitle}</span>.
              </p>
            </div>

            {analytics.badgeAwarded && (
              <div
                className="flex shrink-0 items-center gap-3.5 rounded-xl border px-5 py-4"
                style={{
                  borderColor: `${unit.theme.accent}55`,
                  backgroundColor: unit.theme.accentSoft,
                }}
              >
                <Award size={32} style={{ color: unit.theme.accent }} />
                <div>
                  <p className="font-display text-base font-bold text-white">
                    {unit.badgeTitle}
                  </p>
                  <p className="font-mono text-xs tabular-nums text-amber-300">
                    +{analytics.pointsEarned} Star Points
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Key Voice Metrics Row */}
          <div className="mt-8 grid grid-cols-2 gap-4 border-t border-slate-800 pt-6 sm:grid-cols-4">
            <div>
              <p className="text-xs text-slate-400">Accurate Words · Từ chuẩn</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-400">
                {analytics.accurateCount}/{analytics.totalWords}
              </p>
              <p className="mt-0.5 font-mono text-xs tabular-nums text-slate-400">
                {accuracyPct}% accuracy
              </p>
            </div>

            <div>
              <p className="text-xs text-slate-400">Avg Reaction · Tốc độ phản xạ</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-cyan-300">
                {analytics.avgReactionSec.toFixed(2)}s
              </p>
              <p className="mt-0.5 text-xs text-slate-400">per word · giây/từ</p>
            </div>

            <div>
              <p className="text-xs text-slate-400">Max Combo · Chuỗi cao nhất</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-300">
                x{Math.max(1, analytics.maxCombo)}
              </p>
              <p className="mt-0.5 text-xs text-slate-400">
                Fluency {analytics.phase2FluencyScore}% · Boss {analytics.bossScore}%
              </p>
            </div>

            <div>
              <p className="text-xs text-slate-400">Total Run Score · Tổng điểm</p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-white">
                {analytics.score.toLocaleString()}
              </p>
              <p className="mt-0.5 font-mono text-xs tabular-nums text-amber-300">
                +{analytics.pointsEarned} pts saved
              </p>
            </div>
          </div>
        </div>

        {/* Practice Review List (2-3 Tricky Words with Audio Replay) */}
        <div className="rounded-2xl border border-slate-800 bg-[#121A2D] p-6 sm:p-8">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
            <div>
              <h2 className="font-display text-xl font-bold text-white">
                Words to Practice · Từ nên ôn lại
              </h2>
              <p className="mt-1 text-sm text-slate-400">
                Nhấn nút nghe mẫu để luyện phát âm rõ từng âm tiết trước lượt chạy tiếp theo.
              </p>
            </div>
            <span className="text-xs text-slate-400">
              {reviewWords.length > 0
                ? `${reviewWords.length} từ cần chú ý`
                : 'Phát âm rất tốt — ôn nhanh từ trọng tâm'}
            </span>
          </div>

          <div className="mt-5 divide-y divide-slate-800/90">
            {fallbackPracticeWords.map((item) => (
              <div
                key={item.word}
                className="flex flex-col justify-between gap-4 py-4 sm:flex-row sm:items-center"
              >
                <div>
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span className="font-display text-xl font-bold text-white">
                      {item.word}
                    </span>
                    <span className="font-mono text-sm text-cyan-300">
                      {item.syllables}
                    </span>
                    <span className="font-mono text-xs text-slate-400">
                      {item.ipa}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span>{item.viMeaning}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Score {item.score}%
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {item.reactionSec.toFixed(2)}s
                    </span>
                    {item.neededCoach && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-300">Coach Slow-Mo</span>
                      </>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    audioEngine.playUiClick();
                    void voiceEngine.speak(item.word, { rate: 0.85, pauseMic: false });
                  }}
                  className="inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-4 py-2 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/25"
                >
                  <Volume2 size={15} />
                  Listen · Nghe mẫu
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Action Footer */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => {
              audioEngine.playUiClick();
              onReturnHub();
            }}
            className="whitespace-nowrap rounded-lg border border-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-200 transition-colors hover:bg-slate-800"
          >
            Back to 8 Worlds
          </button>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                audioEngine.playUiClick();
                onReplay();
              }}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-slate-700 bg-slate-800/80 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-700"
            >
              <RotateCcw size={16} />
              Play Again
            </button>

            {hasNextUnit && (
              <button
                type="button"
                onClick={() => {
                  audioEngine.playUiClick();
                  onNextUnit(analytics.unitId + 1);
                }}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-cyan-400 px-5 py-2.5 text-sm font-bold text-slate-950 transition-colors hover:bg-cyan-300"
              >
                Next Unit ({analytics.unitId + 1})
                <ArrowRight size={16} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
