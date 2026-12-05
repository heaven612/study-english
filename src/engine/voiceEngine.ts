import { audioEngine } from './audioEngine';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export interface VoiceCallbacks {
  onTranscript: (transcript: string, isFinal: boolean, alternatives: string[]) => void;
  onStateChange?: (listening: boolean, error?: string) => void;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

class VoiceEngine {
  private recognition: SpeechRecognitionLike | null = null;
  private shouldKeepListening = false;
  private pausedForTts = false;
  private isListening = false;
  private callbacks: VoiceCallbacks | null = null;
  private restartTimer: number | null = null;
  private cachedVoice: SpeechSynthesisVoice | null = null;

  private getCtor(): SpeechRecognitionCtor | null {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
  }

  public start(callbacks: VoiceCallbacks): boolean {
    const Ctor = this.getCtor();
    this.callbacks = callbacks;
    if (!Ctor) {
      callbacks.onStateChange?.(false, 'unsupported');
      return false;
    }

    this.shouldKeepListening = true;
    this.pausedForTts = false;
    this.spawnRecognition(Ctor);
    return true;
  }

  private spawnRecognition(Ctor: SpeechRecognitionCtor): void {
    this.clearRestart();
    if (this.recognition) {
      try {
        this.recognition.onresult = null;
        this.recognition.onerror = null;
        this.recognition.onend = null;
        this.recognition.abort();
      } catch {
        // ignore cleanup
      }
      this.recognition = null;
    }

    const rec = new Ctor();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 3;

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      if (this.pausedForTts) return;
      let combined = '';
      let isFinal = false;
      const alternatives: string[] = [];

      // Collect recent window of results so interim recognition stays fast and responsive
      const startIdx = Math.max(0, event.resultIndex - 1);
      for (let i = startIdx; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.length > 0) {
          combined += `${res[0].transcript} `;
          if (i >= event.resultIndex) {
            for (let a = 0; a < res.length; a++) {
              alternatives.push(res[a].transcript);
            }
          }
        }
        if (i === event.results.length - 1 && res.isFinal) {
          isFinal = true;
        }
      }

      const trimmed = combined.trim();
      if (trimmed) {
        this.callbacks?.onTranscript(trimmed, isFinal, alternatives);
      }
    };

    rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        this.shouldKeepListening = false;
        this.isListening = false;
        this.callbacks?.onStateChange?.(false, 'denied');
      } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
        this.callbacks?.onStateChange?.(this.isListening, event.error);
      }
    };

    rec.onend = () => {
      this.isListening = false;
      if (this.shouldKeepListening && !this.pausedForTts) {
        this.clearRestart();
        this.restartTimer = window.setTimeout(() => {
          const NextCtor = this.getCtor();
          if (this.shouldKeepListening && !this.pausedForTts && NextCtor) {
            this.spawnRecognition(NextCtor);
          }
        }, 180);
      } else {
        this.callbacks?.onStateChange?.(false);
      }
    };

    this.recognition = rec;
    try {
      rec.start();
      this.isListening = true;
      this.callbacks?.onStateChange?.(true);
    } catch {
      this.isListening = false;
    }
  }

  public resetBuffer(): void {
    if (!this.shouldKeepListening || this.pausedForTts) return;
    const Ctor = this.getCtor();
    if (Ctor) {
      this.spawnRecognition(Ctor);
    }
  }

  public stop(): void {
    this.shouldKeepListening = false;
    this.pausedForTts = false;
    this.clearRestart();
    if (this.recognition) {
      try {
        this.recognition.onresult = null;
        this.recognition.onerror = null;
        this.recognition.onend = null;
        this.recognition.abort();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
    this.isListening = false;
    this.callbacks?.onStateChange?.(false);
  }

  private clearRestart(): void {
    if (this.restartTimer !== null) {
      window.clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private pickVoice(): SpeechSynthesisVoice | null {
    if (typeof window === 'undefined' || !window.speechSynthesis) return null;
    if (this.cachedVoice) return this.cachedVoice;
    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find((v) => v.lang === 'en-US' && /Google|Samantha|Jenny|Aria|Natural/i.test(v.name)) ||
      voices.find((v) => v.lang.startsWith('en-US')) ||
      voices.find((v) => v.lang.startsWith('en'));
    if (preferred) this.cachedVoice = preferred;
    return preferred ?? null;
  }

  public stopSpeaking(): void {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    audioEngine.setTtsDucking(false);
    if (this.pausedForTts) {
      this.pausedForTts = false;
      const Ctor = this.getCtor();
      if (this.shouldKeepListening && Ctor) {
        this.spawnRecognition(Ctor);
      }
    }
  }

  /**
   * Speaks English model pronunciation or NPC dialogue while automatically ducking
   * background music and pausing mic capture briefly to avoid echo self-triggering.
   */
  public speak(text: string, opts?: { rate?: number; pitch?: number; pauseMic?: boolean }): Promise<void> {
    return new Promise((resolve) => {
      if (typeof window === 'undefined' || !window.speechSynthesis) {
        resolve();
        return;
      }

      const pauseMic = opts?.pauseMic ?? true;
      window.speechSynthesis.cancel();
      audioEngine.setTtsDucking(true);

      if (pauseMic && this.shouldKeepListening) {
        this.pausedForTts = true;
        if (this.recognition) {
          try {
            this.recognition.abort();
          } catch {
            // ignore
          }
          this.recognition = null;
        }
      }

      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-US';
      utter.rate = opts?.rate ?? 0.94;
      utter.pitch = opts?.pitch ?? 1.05;
      const voice = this.pickVoice();
      if (voice) utter.voice = voice;

      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        audioEngine.setTtsDucking(false);
        if (pauseMic && this.pausedForTts) {
          this.pausedForTts = false;
          const Ctor = this.getCtor();
          if (this.shouldKeepListening && Ctor) {
            this.spawnRecognition(Ctor);
          }
        }
        resolve();
      };

      utter.onend = finish;
      utter.onerror = finish;
      // Safety timeout in case speechSynthesis stalls on some browsers
      window.setTimeout(finish, Math.max(3500, text.length * 95));
      window.speechSynthesis.speak(utter);
    });
  }
}

export const voiceEngine = new VoiceEngine();
