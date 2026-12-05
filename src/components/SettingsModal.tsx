import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Mic, Sliders, Volume2, VolumeX, X } from 'lucide-react';
import { audioEngine } from '../engine/audioEngine';
import { isSpeechRecognitionSupported } from '../engine/voiceEngine';
import type { PlayerSettings } from '../types/game';

interface SettingsModalProps {
  open: boolean;
  settings: PlayerSettings;
  onUpdate: (next: PlayerSettings) => void;
  onClose: () => void;
}

export function SettingsModal({ open, settings, onUpdate, onClose }: SettingsModalProps) {
  const [micLevel, setMicLevel] = useState(0);
  const [micStatus, setMicStatus] = useState<'idle' | 'granted' | 'denied'>(audioEngine.getMicState());
  const [devExpanded, setDevExpanded] = useState(settings.devQaMode);

  useEffect(() => {
    if (!open) return;
    audioEngine.setSettings(settings.musicVolume, settings.sfxEnabled, settings.micSensitivity);
    const timer = window.setInterval(() => {
      setMicLevel(audioEngine.sampleMicLevel());
      setMicStatus(audioEngine.getMicState());
    }, 70);
    return () => window.clearInterval(timer);
  }, [open, settings]);

  if (!open) return null;

  const sttSupported = isSpeechRecognitionSupported();

  const handleTestMic = async () => {
    audioEngine.playUiClick();
    const ok = await audioEngine.initMicrophone();
    setMicStatus(ok ? 'granted' : 'denied');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Microphone and Game Settings"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-[#121A2D] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-100">
              Mic &amp; Game Settings
            </h2>
            <p className="mt-0.5 text-sm text-slate-400">
              Cài đặt Micro, tốc độ chạy và âm thanh cho bé
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-700/80 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-5 space-y-6">
          {/* Mic Check & Sensitivity */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Mic size={16} className="text-cyan-400" />
                <span>Mic Sensitivity · Độ nhạy Micro</span>
              </div>
              <span className="font-mono text-xs tabular-nums text-cyan-300">
                {Math.round(settings.micSensitivity * 100)}%
              </span>
            </div>

            <input
              type="range"
              min={0.2}
              max={1}
              step={0.05}
              value={settings.micSensitivity}
              onChange={(e) =>
                onUpdate({ ...settings, micSensitivity: Number(e.target.value) })
              }
              className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-cyan-400"
            />

            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex-1">
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-900">
                  <div
                    className="h-full rounded-full bg-cyan-400 transition-transform duration-75"
                    style={{ transform: `scaleX(${Math.max(0.03, micLevel)})`, transformOrigin: 'left' }}
                  />
                </div>
                <p className="mt-1.5 text-xs text-slate-400">
                  {micStatus === 'granted'
                    ? 'Micro hoạt động tốt — hãy thử nói một từ tiếng Anh!'
                    : micStatus === 'denied'
                      ? 'Trình duyệt chưa cấp quyền Micro. Hãy bật quyền Micro hoặc dùng QA Mode.'
                      : 'Nhấn "Check Mic" để kiểm tra sóng âm trước khi chạy.'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleTestMic}
                className="shrink-0 whitespace-nowrap rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/25"
              >
                Check Mic
              </button>
            </div>

            {!sttSupported && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                Trình duyệt hiện tại chưa hỗ trợ Web Speech Recognition (khuyên dùng Chrome hoặc Edge). Bạn có thể bật Developer QA Mode bên dưới để chạy thử bằng bàn phím.
              </p>
            )}
          </div>

          {/* Run Speed */}
          <div className="space-y-2.5 border-t border-slate-800 pt-5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-100">
                Run Speed · Tốc độ chạy
              </span>
              <span className="text-xs text-slate-400">Phù hợp trình độ bé</span>
            </div>
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-900/90 p-1">
              <button
                type="button"
                onClick={() => {
                  audioEngine.playUiClick();
                  onUpdate({ ...settings, runSpeed: 'normal' });
                }}
                className={`whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  settings.runSpeed === 'normal'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Normal · Tiêu chuẩn
              </button>
              <button
                type="button"
                onClick={() => {
                  audioEngine.playUiClick();
                  onUpdate({ ...settings, runSpeed: 'fast' });
                }}
                className={`whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  settings.runSpeed === 'fast'
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Fast · Siêu tốc
              </button>
            </div>
          </div>

          {/* Game Visual Style Selector */}
          <div className="space-y-2.5 border-t border-slate-800 pt-5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-100">
                Game Style · Phong cách đồ họa
              </span>
              <span className="text-xs text-slate-400">Tự động theo Unit hoặc chọn 3D</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-900/90 p-1">
              {(
                [
                  { id: 'auto', label: 'Per Unit' },
                  { id: 'temple-3d', label: '3D Temple Run' },
                  { id: 'neon-dash', label: '2D Neon Dash' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    audioEngine.playUiClick();
                    onUpdate({ ...settings, styleOverride: opt.id });
                  }}
                  className={`whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors ${
                    settings.styleOverride === opt.id
                      ? 'bg-cyan-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Music & SFX */}
          <div className="space-y-3 border-t border-slate-800 pt-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                {settings.musicVolume > 0 ? (
                  <Volume2 size={16} className="text-cyan-400" />
                ) : (
                  <VolumeX size={16} className="text-slate-500" />
                )}
                <span>Music Volume · Nhạc nền tự giảm âm</span>
              </div>
              <span className="font-mono text-xs tabular-nums text-slate-300">
                {Math.round(settings.musicVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.musicVolume}
              onChange={(e) =>
                onUpdate({ ...settings, musicVolume: Number(e.target.value) })
              }
              className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-cyan-400"
            />
            <div className="flex items-center justify-between pt-1">
              <span className="text-xs text-slate-400">
                Sound Effects · Hiệu ứng nhảy, Nitro &amp; mở cổng
              </span>
              <button
                type="button"
                onClick={() =>
                  onUpdate({ ...settings, sfxEnabled: !settings.sfxEnabled })
                }
                className={`whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  settings.sfxEnabled
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                {settings.sfxEnabled ? 'SFX On' : 'SFX Muted'}
              </button>
            </div>
          </div>

          {/* Hidden Developer / QA Keyboard Mode */}
          <div className="border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={() => setDevExpanded((v) => !v)}
              className="flex w-full items-center justify-between text-xs font-medium text-slate-400 hover:text-slate-200"
            >
              <span className="flex items-center gap-2">
                <Sliders size={14} />
                Developer / QA Menu (Kiểm thử nhanh bằng bàn phím)
              </span>
              {devExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>

            {devExpanded && (
              <div className="mt-3 rounded-xl border border-slate-800 bg-[#0B1222] p-3.5">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold text-slate-200">
                      Enable QA Keyboard Simulation
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Phím 1 = Perfect · Phím 2 = Good · Phím 3 = Coach Slow-Mo · Phím 4 = Next Phase · Gõ thoại Boss nhanh
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdate({ ...settings, devQaMode: !settings.devQaMode })
                    }
                    className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      settings.devQaMode
                        ? 'bg-amber-400 text-slate-950'
                        : 'border border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {settings.devQaMode ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="whitespace-nowrap rounded-lg bg-cyan-400 px-5 py-2.5 text-sm font-bold text-slate-950 transition-colors hover:bg-cyan-300"
          >
            Done · Xong
          </button>
        </div>
      </div>
    </div>
  );
}
