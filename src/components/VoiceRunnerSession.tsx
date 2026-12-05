import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Mic,
  Pause,
  Play,
  Send,
  Settings,
  Shield,
  Volume2,
  X,
} from 'lucide-react';
import { getSkinById, getUnitById } from '../data/curriculum';
import { audioEngine } from '../engine/audioEngine';
import { RunnerCanvasEngine, type ActiveObstacleInfo } from '../engine/runnerCanvas';
import { Temple3DRunnerEngine, type ProjectedPrompt3D } from '../engine/temple3DEngine';
import { isSpeechRecognitionSupported, voiceEngine } from '../engine/voiceEngine';
import type {
  DialogueEvalResult,
  DialogueTurn,
  GameStyleId,
  PlayerProfile,
  RunAnalytics,
  RunPhase,
  VocabWord,
  WordMetric,
} from '../types/game';
import {
  evaluateOfflineDialogue,
  scoreChunkMatch,
  scoreWordMatch,
} from '../utils/phonetics';

interface VoiceRunnerSessionProps {
  unitId: number;
  profile: PlayerProfile;
  onOpenSettings: () => void;
  onComplete: (analytics: RunAnalytics) => void;
  onExit: () => void;
}

const PHASE_1_WORD_COUNT = 8;

function selectRunVocab(allWords: VocabWord[]): VocabWord[] {
  // Always include the longest / signature word plus a balanced progressive mix of 8 words
  const sortedByLength = [...allWords].sort((a, b) => a.word.length - b.word.length);
  const signatureWord = sortedByLength[sortedByLength.length - 1];
  const rest = allWords.filter((w) => w.word !== signatureWord.word);
  // Deterministic shuffle with light randomness per run
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const picked = rest.slice(0, PHASE_1_WORD_COUNT - 1);
  picked.sort((a, b) => a.word.length - b.word.length);
  return [...picked, signatureWord];
}

export function VoiceRunnerSession({
  unitId,
  profile,
  onOpenSettings,
  onComplete,
  onExit,
}: VoiceRunnerSessionProps) {
  const unit = useMemo(() => getUnitById(unitId), [unitId]);
  const skin = useMemo(() => getSkinById(profile.equippedSkin), [profile.equippedSkin]);
  const runVocab = useMemo(() => selectRunVocab(unit.vocab), [unit]);

  const effectiveStyle: GameStyleId =
    profile.settings.styleOverride === 'auto'
      ? unit.gameStyle
      : profile.settings.styleOverride;
  const is3D = effectiveStyle === 'temple-3d';

  const activeStyleDisplay =
    profile.settings.styleOverride === 'auto'
      ? unit.styleLabel
      : effectiveStyle === 'temple-3d'
        ? '3D Temple Run'
        : effectiveStyle === 'aqua-glide'
          ? 'Aqua Sub Glider'
          : effectiveStyle === 'rhythm-stage'
            ? 'Rhythm Beat Stage'
            : 'Neon Geometry Dash';

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const threeMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<RunnerCanvasEngine | Temple3DRunnerEngine | null>(null);

  // 3D Projected Word Prompt & Callout Toast state
  const [prompt3D, setPrompt3D] = useState<ProjectedPrompt3D | null>(null);
  const [callout3D, setCallout3D] = useState<{
    text: string;
    subtext?: string;
    color: string;
    key: number;
  } | null>(null);
  const calloutTimerRef = useRef<number | null>(null);

  // Core run state
  const [phase, setPhase] = useState<RunPhase>('PHASE_1');
  const [paused, setPaused] = useState(false);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [maxCombo, setMaxCombo] = useState(0);
  const [shieldEnergy, setShieldEnergy] = useState(3);
  const [wordsCleared, setWordsCleared] = useState(0);

  // Live microphone & speech state
  const [micBars, setMicBars] = useState<number[]>(new Array<number>(8).fill(0.1));
  const [micDucked, setMicDucked] = useState(false);
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [heardText, setHeardText] = useState('');

  // Phase 1 active obstacle + Pronunciation Coach Slow-Mo
  const activeObsRef = useRef<ActiveObstacleInfo | null>(null);
  const [activeObs, setActiveObs] = useState<ActiveObstacleInfo | null>(null);
  const [coachTarget, setCoachTarget] = useState<{ vocab: VocabWord; obstacleId: number } | null>(null);
  const coachTargetRef = useRef<{ vocab: VocabWord; obstacleId: number } | null>(null);

  // Telemetry refs
  const metricsRef = useRef<WordMetric[]>([]);
  const phase2HitsRef = useRef(0);
  const phase2TotalChunksRef = useRef(
    unit.rhythmSentences.reduce((acc, s) => acc + s.chunks.length, 0)
  );
  const bossScoreRef = useRef(90);

  // Phase 2 Fluency & Rhythm Dash state
  const [sentenceIdx, setSentenceIdx] = useState(0);
  const [chunkIdx, setChunkIdx] = useState(0);
  const sentenceIdxRef = useRef(0);
  const chunkIdxRef = useRef(0);

  // Phase 3 Interactive NPC Boss Checkpoint state
  const [dialogueHistory, setDialogueHistory] = useState<DialogueTurn[]>([]);
  const [bossTurn, setBossTurn] = useState(1);
  const [bossDraftSpeech, setBossDraftSpeech] = useState('');
  const [bossEvaluating, setBossEvaluating] = useState(false);
  const [bossMode, setBossMode] = useState<'gemini' | 'offline'>('gemini');
  const [bossNotice, setBossNotice] = useState<string | null>(null);
  const [gateUnlocked, setGateUnlocked] = useState(false);
  const [qaBossInput, setQaBossInput] = useState('');

  // Keep refs synced with state for low-latency STT callbacks
  const phaseRef = useRef<RunPhase>('PHASE_1');
  const pausedRef = useRef(false);
  const scoreRef = useRef(0);
  const comboRef = useRef(0);
  const maxComboRef = useRef(0);
  const bossTurnRef = useRef(1);
  const bossEvaluatingRef = useRef(false);
  const gateUnlockedRef = useRef(false);
  const dialogueHistoryRef = useRef<DialogueTurn[]>([]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  useEffect(() => {
    pausedRef.current = paused;
    engineRef.current?.setPaused(paused);
  }, [paused]);
  useEffect(() => {
    coachTargetRef.current = coachTarget;
  }, [coachTarget]);
  useEffect(() => {
    sentenceIdxRef.current = sentenceIdx;
    chunkIdxRef.current = chunkIdx;
  }, [sentenceIdx, chunkIdx]);
  useEffect(() => {
    scoreRef.current = score;
  }, [score]);
  useEffect(() => {
    comboRef.current = combo;
    engineRef.current?.setCombo(combo);
  }, [combo]);
  useEffect(() => {
    maxComboRef.current = maxCombo;
  }, [maxCombo]);
  useEffect(() => {
    bossTurnRef.current = bossTurn;
  }, [bossTurn]);
  useEffect(() => {
    bossEvaluatingRef.current = bossEvaluating;
  }, [bossEvaluating]);
  useEffect(() => {
    gateUnlockedRef.current = gateUnlocked;
  }, [gateUnlocked]);
  useEffect(() => {
    dialogueHistoryRef.current = dialogueHistory;
  }, [dialogueHistory]);

  // Apply live settings updates to audio & canvas engines
  useEffect(() => {
    audioEngine.setSettings(
      profile.settings.musicVolume,
      profile.settings.sfxEnabled,
      profile.settings.micSensitivity
    );
    engineRef.current?.setSpeedMode(profile.settings.runSpeed);
    engineRef.current?.setSkin(skin);
  }, [profile.settings, skin]);

  const finishRun = useCallback(
    (badgeAwarded: boolean) => {
      audioEngine.stopMusic();
      voiceEngine.stop();
      voiceEngine.stopSpeaking();

      const metrics = metricsRef.current;
      const totalWords = Math.max(metrics.length, runVocab.length);
      const accurateCount = metrics.filter((m) => m.score >= 70 && !m.neededCoach).length;
      const avgReactionSec =
        metrics.length > 0
          ? metrics.reduce((acc, m) => acc + m.reactionSec, 0) / metrics.length
          : 1.4;
      const phase2FluencyScore = Math.min(
        100,
        Math.round(
          (phase2HitsRef.current / Math.max(1, phase2TotalChunksRef.current)) * 100
        )
      );
      const finalScore = scoreRef.current + (badgeAwarded ? 400 : 0);
      const pointsEarned = Math.max(120, Math.round(finalScore * 0.25) + (badgeAwarded ? 150 : 0));

      onComplete({
        unitId: unit.id,
        score: finalScore,
        maxCombo: maxComboRef.current,
        accurateCount,
        totalWords,
        avgReactionSec,
        phase2FluencyScore: Math.max(70, phase2FluencyScore),
        bossScore: bossScoreRef.current,
        badgeAwarded,
        pointsEarned,
        wordMetrics: metrics,
      });
    },
    [onComplete, runVocab.length, unit.id]
  );

  const transitionToPhase2 = useCallback(() => {
    if (phaseRef.current !== 'PHASE_1') return;
    setPhase('PHASE_2');
    phaseRef.current = 'PHASE_2';
    setCoachTarget(null);
    setSentenceIdx(0);
    setChunkIdx(0);
    sentenceIdxRef.current = 0;
    chunkIdxRef.current = 0;
    engineRef.current?.setPhase('PHASE_2');
    voiceEngine.resetBuffer();
    audioEngine.playNitroBoost();
  }, []);

  const transitionToPhase3 = useCallback(() => {
    if (phaseRef.current === 'PHASE_3') return;
    setPhase('PHASE_3');
    phaseRef.current = 'PHASE_3';
    engineRef.current?.setPhase('PHASE_3');
    setBossTurn(1);
    bossTurnRef.current = 1;
    setBossDraftSpeech('');
    setGateUnlocked(false);
    gateUnlockedRef.current = false;

    const initialTurn: DialogueTurn = {
      role: 'npc',
      text: unit.boss.openingLine,
    };
    setDialogueHistory([initialTurn]);
    dialogueHistoryRef.current = [initialTurn];
    void voiceEngine.speak(unit.boss.openingLine, { rate: 0.94, pauseMic: true });
  }, [unit.boss.openingLine]);

  const recordWordResult = useCallback(
    (vocab: VocabWord, matchScore: number, spawnedAt: number, neededCoach: boolean) => {
      const reactionSec = Math.max(0.35, Math.min(6.0, (performance.now() - spawnedAt) / 1000));
      const existing = metricsRef.current.find((m) => m.word === vocab.word);
      if (existing) {
        existing.score = Math.max(existing.score, matchScore);
        existing.neededCoach = existing.neededCoach || neededCoach;
      } else {
        metricsRef.current.push({
          word: vocab.word,
          syllables: vocab.syllables,
          ipa: vocab.ipa,
          viMeaning: vocab.viMeaning,
          score: matchScore,
          reactionSec,
          neededCoach,
        });
      }
    },
    []
  );

  const handlePhase1Hit = useCallback(
    (quality: 'perfect' | 'good', matchScore: number) => {
      const obs = activeObsRef.current;
      if (!obs || !engineRef.current) return;

      const cleared = engineRef.current.clearActiveObstacle(quality, obs.id);
      if (!cleared) return;

      recordWordResult(obs.vocab, matchScore, obs.spawnedAt, false);
      setWordsCleared((c) => c + 1);

      const nextCombo = quality === 'perfect' ? comboRef.current + 1 : Math.max(1, comboRef.current);
      const mult = nextCombo >= 5 ? 5 : nextCombo >= 3 ? 3 : nextCombo >= 2 ? 2 : 1;
      const pts = (quality === 'perfect' ? 200 : 120) * mult;

      setCombo(nextCombo);
      setMaxCombo((m) => Math.max(m, nextCombo));
      setScore((s) => s + pts);

      if (quality === 'perfect') {
        audioEngine.playPerfect();
      } else {
        audioEngine.playGood();
      }
      voiceEngine.resetBuffer();
    },
    [recordWordResult]
  );

  const handleCoachResolved = useCallback(
    (matchScore: number) => {
      const target = coachTargetRef.current;
      if (!target || !engineRef.current) return;
      recordWordResult(target.vocab, matchScore, performance.now() - 2200, true);
      setWordsCleared((c) => c + 1);
      setScore((s) => s + 80);
      setCoachTarget(null);
      coachTargetRef.current = null;
      engineRef.current.resumeFromCoach(target.obstacleId);
      audioEngine.playGood();
      voiceEngine.resetBuffer();
    },
    [recordWordResult]
  );

  const advancePhase2Chunk = useCallback(
    (matchedChunkText: string) => {
      const sIdx = sentenceIdxRef.current;
      const cIdx = chunkIdxRef.current;
      const currentSentence = unit.rhythmSentences[sIdx];
      if (!currentSentence) return;

      phase2HitsRef.current += 1;
      engineRef.current?.triggerNitroBoost(matchedChunkText);
      audioEngine.playNitroBoost();

      const nextCombo = comboRef.current + 1;
      setCombo(nextCombo);
      setMaxCombo((m) => Math.max(m, nextCombo));
      setScore((s) => s + 160);

      if (cIdx + 1 < currentSentence.chunks.length) {
        const nextC = cIdx + 1;
        setChunkIdx(nextC);
        chunkIdxRef.current = nextC;
      } else if (sIdx + 1 < unit.rhythmSentences.length) {
        const nextS = sIdx + 1;
        setSentenceIdx(nextS);
        setChunkIdx(0);
        sentenceIdxRef.current = nextS;
        chunkIdxRef.current = 0;
        voiceEngine.resetBuffer();
      } else {
        // Completed all Phase 2 Rhythm Sentences -> enter Boss Checkpoint!
        window.setTimeout(() => {
          transitionToPhase3();
        }, 700);
      }
    },
    [transitionToPhase3, unit.rhythmSentences]
  );

  const submitBossSpeech = useCallback(
    async (spokenText: string) => {
      const clean = spokenText.trim();
      if (!clean || bossEvaluatingRef.current || gateUnlockedRef.current) return;

      setBossEvaluating(true);
      bossEvaluatingRef.current = true;
      setBossDraftSpeech('');
      setQaBossInput('');

      const playerTurn: DialogueTurn = { role: 'player', text: clean };
      const updatedHistory = [...dialogueHistoryRef.current, playerTurn];
      setDialogueHistory(updatedHistory);
      dialogueHistoryRef.current = updatedHistory;

      let result: DialogueEvalResult;
      try {
        const resp = await fetch('/api/dialogue/evaluate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            unitId: unit.id,
            unitTitle: unit.title,
            npcName: unit.boss.name,
            npcRole: unit.boss.role,
            scenario: unit.boss.scenario,
            grammarGoal: unit.boss.grammarGoal,
            clueCards: unit.boss.clueCards,
            turnNumber: bossTurnRef.current,
            maxTurns: unit.boss.maxTurns,
            history: updatedHistory,
            playerSpeech: clean,
          }),
        });

        if (resp.ok) {
          result = (await resp.json()) as DialogueEvalResult;
          setBossMode('gemini');
          setBossNotice(null);
        } else {
          const errPayload = (await resp.json().catch(() => ({}))) as { error?: string };
          setBossMode('offline');
          const notice =
            'Đang dùng chế độ Offline Smart Mode (khớp ngữ âm & từ khóa ≥75%) vì Gemini AI chưa kết nối.';
          setBossNotice(notice);
          result = evaluateOfflineDialogue(clean, unit.boss, bossTurnRef.current, errPayload.error);
        }
      } catch {
        setBossMode('offline');
        const notice =
          'Đang dùng chế độ Offline Smart Mode (khớp ngữ âm & từ khóa ≥75%) do không kết nối được máy chủ AI.';
        setBossNotice(notice);
        result = evaluateOfflineDialogue(clean, unit.boss, bossTurnRef.current);
      }

      bossScoreRef.current = Math.max(bossScoreRef.current, result.score);

      const npcTurn: DialogueTurn = {
        role: 'npc',
        text: result.npcReply,
        viFeedback: result.viFeedback,
        score: result.score,
      };
      const nextHist = [...updatedHistory, npcTurn];
      setDialogueHistory(nextHist);
      dialogueHistoryRef.current = nextHist;
      setScore((s) => s + (result.turnPassed ? 250 : 60));

      setBossEvaluating(false);
      bossEvaluatingRef.current = false;

      if (result.gateUnlocked) {
        setGateUnlocked(true);
        gateUnlockedRef.current = true;
        audioEngine.playGateUnlock();
        engineRef.current?.triggerGateOpen();
        await voiceEngine.speak(result.npcReply, { rate: 0.96, pauseMic: true });
        window.setTimeout(() => {
          finishRun(true);
        }, 1200);
      } else {
        if (result.turnPassed) {
          const nextT = Math.min(unit.boss.maxTurns, bossTurnRef.current + 1);
          setBossTurn(nextT);
          bossTurnRef.current = nextT;
          audioEngine.playGood();
        }
        await voiceEngine.speak(result.npcReply, { rate: 0.94, pauseMic: true });
      }
    },
    [finishRun, unit]
  );

  // Mount 2D or 3D Engine, Audio Music, and Voice Recognition
  useEffect(() => {
    const callbacks = {
      onActiveObstacleChange: (obs: ActiveObstacleInfo | null) => {
        activeObsRef.current = obs;
        setActiveObs(obs);
      },
      onCoachNeeded: (vocab: VocabWord, obstacleId: number) => {
        setCombo(0);
        setShieldEnergy((prev) => Math.max(0, prev - 1));
        setCoachTarget({ vocab, obstacleId });
        coachTargetRef.current = { vocab, obstacleId };
        audioEngine.playShieldHit();
        void voiceEngine.speak(vocab.word, { rate: 0.82, pauseMic: true });
      },
      onPhase1Complete: () => {
        transitionToPhase2();
      },
      onScoreDelta: (delta: number) => {
        setScore((s) => s + delta);
      },
    };

    let engine: RunnerCanvasEngine | Temple3DRunnerEngine;

    if (is3D) {
      const mount = threeMountRef.current;
      if (!mount) return;
      engine = new Temple3DRunnerEngine(
        mount,
        unit,
        skin,
        runVocab,
        profile.settings.runSpeed,
        {
          ...callbacks,
          onProjectedPrompt: (proj) => setPrompt3D(proj),
          onCallout: (text, subtext, color) => {
            if (calloutTimerRef.current !== null) {
              window.clearTimeout(calloutTimerRef.current);
            }
            setCallout3D({ text, subtext, color, key: performance.now() });
            calloutTimerRef.current = window.setTimeout(() => setCallout3D(null), 1150);
          },
        }
      );
    } else {
      const canvas = canvasRef.current;
      if (!canvas) return;
      engine = new RunnerCanvasEngine(
        canvas,
        unit,
        skin,
        runVocab,
        profile.settings.runSpeed,
        callbacks,
        effectiveStyle
      );
    }

    engineRef.current = engine;
    engine.start();

    const handleResize = () => engine.resize();
    window.addEventListener('resize', handleResize);

    // Start synth background music & microphone analyser
    audioEngine.setSettings(
      profile.settings.musicVolume,
      profile.settings.sfxEnabled,
      profile.settings.micSensitivity
    );
    void audioEngine.initMicrophone();
    audioEngine.startMusic(unit.biome);

    // Start Web Speech Recognition
    const started = voiceEngine.start({
      onTranscript: (transcript, isFinal, alternatives) => {
        if (pausedRef.current) return;
        setHeardText(transcript);
        const candidates = [transcript, ...alternatives];

        // 1. Pronunciation Coach Slow-Mo Recovery
        if (coachTargetRef.current) {
          let best = 0;
          for (const cand of candidates) {
            const s = scoreWordMatch(cand, coachTargetRef.current.vocab.word);
            if (s > best) best = s;
          }
          if (best >= 70) {
            handleCoachResolved(best);
          }
          return;
        }

        // 2. Phase 1 Obstacle Pronunciation Sprint
        if (phaseRef.current === 'PHASE_1' && activeObsRef.current) {
          let best = 0;
          for (const cand of candidates) {
            const s = scoreWordMatch(cand, activeObsRef.current.vocab.word);
            if (s > best) best = s;
          }
          if (best >= 85) {
            handlePhase1Hit('perfect', best);
          } else if (best >= 70) {
            handlePhase1Hit('good', best);
          }
          return;
        }

        // 3. Phase 2 Fluency & Rhythm Dash
        if (phaseRef.current === 'PHASE_2') {
          const sentence = unit.rhythmSentences[sentenceIdxRef.current];
          if (!sentence) return;
          const targetChunk = sentence.chunks[chunkIdxRef.current];
          if (!targetChunk) return;

          let best = 0;
          for (const cand of candidates) {
            const s = scoreChunkMatch(cand, targetChunk);
            if (s > best) best = s;
          }
          if (best >= 72) {
            advancePhase2Chunk(targetChunk);
          }
          return;
        }

        // 4. Phase 3 Interactive NPC Boss Dialogue
        if (phaseRef.current === 'PHASE_3' && !bossEvaluatingRef.current && !gateUnlockedRef.current) {
          setBossDraftSpeech(transcript);
          if (isFinal && transcript.trim().split(/\s+/).length >= 3) {
            void submitBossSpeech(transcript);
          }
        }
      },
      onStateChange: (isOn, err) => {
        setListening(isOn);
        if (err === 'unsupported') {
          setMicError('Trình duyệt không hỗ trợ SpeechRecognition (hãy dùng Chrome/Edge hoặc bật QA Mode trong Cài đặt).');
        } else if (err === 'denied') {
          setMicError('Micro chưa được cấp quyền. Hãy cho phép Micro trên trình duyệt hoặc bật QA Mode.');
        } else if (isOn) {
          setMicError(null);
        }
      },
    });

    if (!started && !isSpeechRecognitionSupported()) {
      setMicError('Trình duyệt chưa hỗ trợ Web Speech API. Bạn có thể bật Developer QA Mode trong Settings để kiểm thử bằng bàn phím.');
    }

    const hudTimer = window.setInterval(() => {
      setMicBars(audioEngine.getSpectrumBars(8));
      setMicDucked(audioEngine.isMusicDucked());
    }, 85);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.clearInterval(hudTimer);
      if (calloutTimerRef.current !== null) {
        window.clearTimeout(calloutTimerRef.current);
      }
      engine.destroy();
      engineRef.current = null;
      audioEngine.stopMusic();
      voiceEngine.stop();
      voiceEngine.stopSpeaking();
    };
  }, [
    advancePhase2Chunk,
    effectiveStyle,
    handleCoachResolved,
    handlePhase1Hit,
    is3D,
    runVocab,
    submitBossSpeech,
    transitionToPhase2,
    unit,
  ]);

  // Hidden Developer QA Keyboard Shortcuts (active only when devQaMode is enabled)
  useEffect(() => {
    if (!profile.settings.devQaMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === '1') {
        if (coachTargetRef.current) {
          handleCoachResolved(95);
        } else if (phaseRef.current === 'PHASE_1') {
          handlePhase1Hit('perfect', 96);
        } else if (phaseRef.current === 'PHASE_2') {
          const chunk = unit.rhythmSentences[sentenceIdxRef.current]?.chunks[chunkIdxRef.current];
          if (chunk) advancePhase2Chunk(chunk);
        }
      } else if (e.key === '2') {
        if (coachTargetRef.current) {
          handleCoachResolved(80);
        } else if (phaseRef.current === 'PHASE_1') {
          handlePhase1Hit('good', 78);
        } else if (phaseRef.current === 'PHASE_2') {
          const chunk = unit.rhythmSentences[sentenceIdxRef.current]?.chunks[chunkIdxRef.current];
          if (chunk) advancePhase2Chunk(chunk);
        }
      } else if (e.key === '3' && phaseRef.current === 'PHASE_1' && activeObsRef.current) {
        setCombo(0);
        setShieldEnergy((prev) => Math.max(0, prev - 1));
        setCoachTarget({
          vocab: activeObsRef.current.vocab,
          obstacleId: activeObsRef.current.id,
        });
        coachTargetRef.current = {
          vocab: activeObsRef.current.vocab,
          obstacleId: activeObsRef.current.id,
        };
        void voiceEngine.speak(activeObsRef.current.vocab.word, { rate: 0.82, pauseMic: true });
      } else if (e.key === '4') {
        if (phaseRef.current === 'PHASE_1') {
          transitionToPhase2();
        } else if (phaseRef.current === 'PHASE_2') {
          transitionToPhase3();
        } else if (phaseRef.current === 'PHASE_3') {
          finishRun(true);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    advancePhase2Chunk,
    finishRun,
    handleCoachResolved,
    handlePhase1Hit,
    profile.settings.devQaMode,
    transitionToPhase2,
    transitionToPhase3,
    unit.rhythmSentences,
  ]);

  const currentSentence = unit.rhythmSentences[sentenceIdx];
  const comboMultiplier = combo >= 5 ? 5 : combo >= 3 ? 3 : combo >= 2 ? 2 : 1;

  return (
    <div className="relative flex h-screen w-full flex-col overflow-hidden bg-[#090E1A] select-none">
      {/* Compact Non-Obstructive Top HUD (no backdrop-blur over WebGL) */}
      <header className="z-20 flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/90 bg-[#090E1A] px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              audioEngine.playUiClick();
              onExit();
            }}
            aria-label="Exit run"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <X size={16} />
          </button>

          <div>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span className="font-mono font-semibold text-slate-200">Unit {unit.id}</span>
              <span aria-hidden="true">·</span>
              <span className="font-display font-bold text-white">{unit.title}</span>
              <span aria-hidden="true">·</span>
              <span style={{ color: unit.theme.accent }} className="font-semibold">
                {activeStyleDisplay}
              </span>
            </div>
            {/* 3-Phase Progress Indicator (non-hue-only) */}
            <div className="mt-0.5 flex items-center gap-2 text-xs">
              <span className={phase === 'PHASE_1' ? 'font-semibold text-cyan-300' : 'text-slate-500'}>
                1. Sprint ({wordsCleared}/{runVocab.length})
              </span>
              <span aria-hidden="true" className="text-slate-700">/</span>
              <span className={phase === 'PHASE_2' ? 'font-semibold text-amber-300' : 'text-slate-500'}>
                2. Fluency ({phase === 'PHASE_2' ? `${sentenceIdx + 1}/${unit.rhythmSentences.length}` : phase === 'PHASE_3' ? 'Done' : 'Next'})
              </span>
              <span aria-hidden="true" className="text-slate-700">/</span>
              <span className={phase === 'PHASE_3' ? 'font-semibold text-emerald-300' : 'text-slate-500'}>
                3. Boss Gate
              </span>
            </div>
          </div>
        </div>

        {/* Center Metrics: Shield, Score, Combo */}
        <div className="flex items-center gap-5 font-mono text-xs tabular-nums">
          <div className="flex items-center gap-1.5 text-cyan-300" title="Shield Energy">
            <Shield size={15} />
            <span>Shield {shieldEnergy}/3</span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Score</span>
            <span className="text-sm font-bold text-white">{score.toLocaleString()}</span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Combo</span>
            <span
              className={`text-sm font-bold ${
                comboMultiplier >= 3
                  ? 'text-amber-300'
                  : comboMultiplier === 2
                    ? 'text-emerald-300'
                    : 'text-slate-200'
              }`}
            >
              x{comboMultiplier}
            </span>
          </div>
        </div>

        {/* Right Controls: Audio-Reactive Mic Bars + Pause + Settings */}
        <div className="flex items-center gap-2.5">
          <div className="hidden items-center gap-2 rounded-lg border border-slate-800 bg-[#121A2D] px-3 py-1.5 sm:flex">
            <Mic size={13} className={listening ? 'text-cyan-400' : 'text-slate-500'} />
            <div className="flex h-4 items-end gap-0.5" aria-hidden="true">
              {micBars.map((b, i) => (
                <span
                  key={i}
                  className="w-1 rounded-full bg-cyan-400"
                  style={{
                    height: '16px',
                    transform: `scaleY(${Math.max(0.15, b)})`,
                    transformOrigin: 'bottom',
                  }}
                />
              ))}
            </div>
            <span className="text-[11px] text-slate-400">
              {micDucked ? 'Ducking' : listening ? 'Listening' : 'Standby'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Resume' : 'Pause'}
            className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-800 bg-[#121A2D] px-3 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800"
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
            {paused ? 'Resume' : 'Pause'}
          </button>

          <button
            type="button"
            onClick={() => {
              setPaused(true);
              onOpenSettings();
            }}
            aria-label="Open Settings"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-[#121A2D] text-slate-200 transition-colors hover:bg-slate-800"
          >
            <Settings size={15} />
          </button>
        </div>
      </header>

      {/* Main 60 FPS 2D Canvas or 3D WebGL Stage */}
      <div className="relative flex-1 overflow-hidden">
        {is3D ? (
          <div ref={threeMountRef} className="h-full w-full" />
        ) : (
          <canvas ref={canvasRef} className="block h-full w-full" />
        )}

        {/* 3D Temple Run Projected Target Word Prompt Card (Crisp Semantic DOM Overlay) */}
        {is3D && phase === 'PHASE_1' && !coachTarget && prompt3D && prompt3D.visible && (
          <div
            className="pointer-events-none absolute left-0 top-0 z-10"
            style={{
              left: `${prompt3D.screenX}%`,
              top: `${prompt3D.screenY}%`,
              transform: `translate(-50%, -100%) scale(${prompt3D.scale})`,
            }}
          >
            <div
              className="rounded-xl border-2 bg-[#090E1A]/95 px-5 py-2.5 text-center shadow-2xl"
              style={{ borderColor: unit.theme.accent }}
            >
              <p className="font-display whitespace-nowrap text-2xl font-extrabold tracking-wide text-white">
                {prompt3D.vocab.word.toUpperCase()}
              </p>
              <p className="mt-0.5 font-mono text-xs" style={{ color: unit.theme.accent }}>
                {prompt3D.vocab.ipa} · {prompt3D.vocab.action.toUpperCase()}
              </p>
            </div>
          </div>
        )}

        {/* 3D Floating Callout Banner (PERFECT / GOOD / NITRO BOOST / GATE UNLOCKED) */}
        {is3D && callout3D && (
          <div
            key={callout3D.key}
            className="pointer-events-none absolute inset-x-0 top-14 z-20 flex flex-col items-center text-center"
          >
            <p
              className="font-display text-3xl font-extrabold tracking-tight drop-shadow-[0_4px_12px_rgba(0,0,0,0.85)]"
              style={{ color: callout3D.color }}
            >
              {callout3D.text}
            </p>
            {callout3D.subtext && (
              <p className="mt-0.5 text-xs font-semibold text-slate-200 drop-shadow">
                {callout3D.subtext}
              </p>
            )}
          </div>
        )}

        {/* Mic Error / Browser Fallback Notice */}
        {micError && (
          <div className="absolute left-4 top-4 z-20 max-w-md rounded-xl border border-amber-500/40 bg-[#090E1A]/95 p-3 text-xs text-amber-200 shadow-lg">
            {micError}
          </div>
        )}

        {/* PHASE 1 BOTTOM LIVE TRANSCRIPT & HINT BAR */}
        {phase === 'PHASE_1' && !coachTarget && (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex flex-col items-center gap-2 px-4">
            <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-4 rounded-xl border border-slate-800 bg-[#090E1A]/94 px-5 py-2.5 text-xs">
              <span className="text-slate-400">
                Speak the word above the obstacle · Đọc to từ trên chướng ngại vật:
              </span>
              {activeObs && (
                <span className="font-display text-sm font-bold text-cyan-300">
                  {activeObs.vocab.word.toUpperCase()} ({activeObs.vocab.viMeaning})
                </span>
              )}
              {heardText && (
                <span className="font-mono text-slate-300">
                  Heard: &ldquo;{heardText.slice(-32)}&rdquo;
                </span>
              )}
            </div>
          </div>
        )}

        {/* PRONUNCIATION COACH OVERLAY (Bullet-Time Slow Motion) */}
        {coachTarget && phase === 'PHASE_1' && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#090E1A]/82 p-4">
            <div className="w-full max-w-md rounded-2xl border border-cyan-400/50 bg-[#121A2D] p-6 text-center shadow-2xl">
              <p className="text-xs font-semibold text-cyan-300">
                Slow-Motion Pronunciation Coach · Luyện Phát Âm Nhanh
              </p>
              <h2 className="mt-3 font-display text-4xl font-extrabold tracking-tight text-white">
                {coachTarget.vocab.syllables}
              </h2>
              <p className="mt-1.5 font-mono text-sm text-cyan-300">
                {coachTarget.vocab.ipa} · {coachTarget.vocab.viMeaning}
              </p>
              <p className="mt-4 text-sm text-slate-300">
                Nghe giọng mẫu và nói rõ ràng từ này để bật nhảy vượt qua!
              </p>

              {heardText && (
                <p className="mt-3 font-mono text-xs text-slate-400">
                  Heard: &ldquo;{heardText.slice(-36)}&rdquo;
                </p>
              )}

              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    void voiceEngine.speak(coachTarget.vocab.word, { rate: 0.8, pauseMic: true })
                  }
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-cyan-400/50 bg-cyan-400/15 px-4 py-2.5 text-xs font-bold text-cyan-200 transition-colors hover:bg-cyan-400/25"
                >
                  <Volume2 size={15} />
                  Listen Again · Nghe lại
                </button>
                <button
                  type="button"
                  onClick={() => handleCoachResolved(75)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-100 px-4 py-2.5 text-xs font-bold text-slate-950 transition-colors hover:bg-white"
                >
                  Continue · Tiếp tục
                  <ArrowRight size={14} />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PHASE 2 FLUENCY & RHYTHM PHRASE BAR */}
        {phase === 'PHASE_2' && currentSentence && (
          <div className="absolute inset-x-0 top-5 z-20 flex flex-col items-center px-4">
            <div className="w-full max-w-3xl rounded-2xl border border-slate-700/90 bg-[#090E1A]/95 p-5 shadow-2xl">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                <span>
                  Phase 2 Fluency Dash · Đọc trôi chảy từng cụm để kích hoạt Nitro Boost thoát khỏi{' '}
                  <strong className="text-rose-300">{unit.theme.viPursuerName}</strong>
                </span>
                <span className="font-mono tabular-nums text-amber-300">
                  Sentence {sentenceIdx + 1}/{unit.rhythmSentences.length}
                </span>
              </div>

              {/* Rhythm Chunks Bar */}
              <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                {currentSentence.chunks.map((chunk, idx) => {
                  const done = idx < chunkIdx;
                  const active = idx === chunkIdx;
                  return (
                    <span
                      key={chunk}
                      className={`rounded-xl border px-4 py-2.5 font-display text-lg font-bold transition-all sm:text-xl ${
                        done
                          ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                          : active
                            ? 'scale-105 border-amber-400 bg-amber-400/20 text-white shadow-lg'
                            : 'border-slate-800 bg-[#121A2D] text-slate-400'
                      }`}
                    >
                      {chunk}
                    </span>
                  );
                })}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/90 pt-3 text-xs">
                <span className="text-slate-400">{currentSentence.viMeaning}</span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      void voiceEngine.speak(currentSentence.fullText, { rate: 0.9, pauseMic: true })
                    }
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-700 px-3 py-1.5 font-semibold text-slate-200 transition-colors hover:bg-slate-800"
                  >
                    <Volume2 size={13} />
                    Hear Sentence
                  </button>
                  <button
                    type="button"
                    onClick={() => advancePhase2Chunk(currentSentence.chunks[chunkIdx])}
                    className="whitespace-nowrap rounded-lg border border-amber-400/40 bg-amber-400/15 px-3 py-1.5 font-semibold text-amber-200 transition-colors hover:bg-amber-400/25"
                  >
                    Boost Chunk
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* PHASE 3 INTERACTIVE NPC BOSS CHECKPOINT */}
        {phase === 'PHASE_3' && (
          <div className="absolute inset-0 z-20 flex items-end justify-start p-4 sm:items-center sm:p-8">
            <div className="flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#090E1A]/96 shadow-2xl">
              {/* Boss Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-4">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <span className="font-semibold" style={{ color: unit.theme.accent }}>
                      Phase 3 Boss Checkpoint
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Turn {bossTurn}/{unit.boss.maxTurns}</span>
                    <span aria-hidden="true">·</span>
                    <span>{bossMode === 'gemini' ? 'AI Dialogue' : 'Offline Smart Mode'}</span>
                  </div>
                  <h2 className="mt-0.5 font-display text-xl font-bold text-white">
                    {unit.boss.name} — {unit.boss.viRole}
                  </h2>
                </div>

                {/* 2-3 Idea Cue Cards in corner (Zero Fill-in-the-blank) */}
                <div className="text-right">
                  <p className="text-[11px] font-medium text-slate-400">
                    Idea Cues · Gợi ý nói tự do
                  </p>
                  <div className="mt-1 flex flex-wrap justify-end gap-2 font-mono text-xs text-cyan-300">
                    {unit.boss.clueCards.map((cue, idx) => (
                      <span key={cue}>
                        {cue}
                        {idx < unit.boss.clueCards.length - 1 && (
                          <span className="ml-2 text-slate-600">·</span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Vietnamese Context Tip */}
              <div className="border-b border-slate-800/80 bg-[#121A2D]/70 px-5 py-2.5 text-xs text-slate-300">
                {unit.boss.viScenario}
              </div>

              {bossNotice && (
                <div className="border-b border-amber-500/20 bg-amber-500/10 px-5 py-2 text-xs text-amber-200">
                  {bossNotice}
                </div>
              )}

              {/* Live Conversation Log */}
              <div className="max-h-60 flex-1 space-y-3 overflow-y-auto px-5 py-4">
                {dialogueHistory.map((turn, idx) => (
                  <div
                    key={idx}
                    className={`flex flex-col ${
                      turn.role === 'player' ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`max-w-[90%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                        turn.role === 'player'
                          ? 'bg-cyan-500/20 text-cyan-50'
                          : 'border border-slate-800 bg-[#121A2D] text-slate-100'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p>{turn.text}</p>
                        {turn.role === 'npc' && (
                          <button
                            type="button"
                            onClick={() =>
                              void voiceEngine.speak(turn.text, { rate: 0.94, pauseMic: true })
                            }
                            aria-label="Replay NPC voice"
                            className="shrink-0 text-slate-400 hover:text-cyan-300"
                          >
                            <Volume2 size={15} />
                          </button>
                        )}
                      </div>
                      {turn.viFeedback && (
                        <p className="mt-1.5 text-xs text-emerald-300">
                          {turn.viFeedback}
                        </p>
                      )}
                    </div>
                  </div>
                ))}

                {bossEvaluating && (
                  <p className="text-xs text-cyan-300">
                    {unit.boss.name} is listening and replying...
                  </p>
                )}
              </div>

              {/* Voice Speaking Capture Footer */}
              <div className="border-t border-slate-800 bg-[#0D1424] px-5 py-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-cyan-300">
                      {gateUnlocked
                        ? 'Gate Unlocked! Entering Victory Analytics...'
                        : 'Speak your answer in English · Nói câu trả lời tiếng Anh tự do:'}
                    </p>
                    <p className="mt-1 truncate font-mono text-xs text-slate-300">
                      {bossDraftSpeech
                        ? `"${bossDraftSpeech}"`
                        : 'Microphone is listening for your full sentence...'}
                    </p>
                  </div>

                  {!gateUnlocked && (
                    <button
                      type="button"
                      disabled={!bossDraftSpeech.trim() || bossEvaluating}
                      onClick={() => void submitBossSpeech(bossDraftSpeech)}
                      className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-cyan-400 px-4 py-2.5 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Send size={14} />
                      Send Spoken Reply
                    </button>
                  )}
                </div>

                {/* QA Text Fallback strictly when Developer QA Mode is enabled */}
                {profile.settings.devQaMode && !gateUnlocked && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (qaBossInput.trim()) {
                        void submitBossSpeech(qaBossInput);
                      }
                    }}
                    className="mt-3 flex items-center gap-2 border-t border-slate-800 pt-3"
                  >
                    <input
                      type="text"
                      value={qaBossInput}
                      onChange={(e) => setQaBossInput(e.target.value)}
                      placeholder="QA Mode: type a test English sentence and press Enter..."
                      className="flex-1 rounded-lg border border-slate-700 bg-[#090E1A] px-3 py-2 text-xs text-white placeholder:text-slate-500"
                    />
                    <button
                      type="submit"
                      disabled={bossEvaluating}
                      className="whitespace-nowrap rounded-lg bg-amber-400 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300"
                    >
                      QA Send
                    </button>
                  </form>
                )}
              </div>
            </div>
          </div>
        )}

        {/* PAUSE OVERLAY */}
        {paused && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#090E1A]/85 p-4">
            <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#121A2D] p-6 text-center shadow-2xl">
              <h2 className="font-display text-2xl font-bold text-white">Paused · Tạm dừng</h2>
              <p className="mt-1 text-sm text-slate-400">
                Unit {unit.id}: {unit.title}
              </p>
              <div className="mt-6 flex flex-col gap-3">
                <button
                  type="button"
                  onClick={() => setPaused(false)}
                  className="w-full whitespace-nowrap rounded-lg bg-cyan-400 py-2.5 text-sm font-bold text-slate-950 transition-colors hover:bg-cyan-300"
                >
                  Resume Run · Tiếp tục
                </button>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="w-full whitespace-nowrap rounded-lg border border-slate-700 py-2.5 text-sm font-semibold text-slate-200 transition-colors hover:bg-slate-800"
                >
                  Mic &amp; Speed Settings
                </button>
                <button
                  type="button"
                  onClick={onExit}
                  className="w-full whitespace-nowrap rounded-lg border border-rose-500/30 py-2.5 text-sm font-semibold text-rose-300 transition-colors hover:bg-rose-500/10"
                >
                  Exit to 8 Worlds
                </button>
              </div>
            </div>
          </div>
        )}

        {/* DEVELOPER QA SHORTCUT BAR (Only visible when Dev QA Mode enabled) */}
        {profile.settings.devQaMode && (
          <div className="absolute right-4 bottom-4 z-30 flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/40 bg-[#090E1A]/95 px-3 py-2 font-mono text-[11px] text-amber-200">
            <span className="font-bold">QA Keys:</span>
            <button
              type="button"
              onClick={() => {
                if (coachTarget) handleCoachResolved(95);
                else if (phase === 'PHASE_1') handlePhase1Hit('perfect', 96);
                else if (phase === 'PHASE_2' && currentSentence) {
                  advancePhase2Chunk(currentSentence.chunks[chunkIdx]);
                }
              }}
              className="rounded border border-amber-400/40 px-2 py-1 hover:bg-amber-400/20"
            >
              [1] Perfect
            </button>
            <button
              type="button"
              onClick={() => {
                if (coachTarget) handleCoachResolved(80);
                else if (phase === 'PHASE_1') handlePhase1Hit('good', 78);
              }}
              className="rounded border border-amber-400/40 px-2 py-1 hover:bg-amber-400/20"
            >
              [2] Good
            </button>
            <button
              type="button"
              onClick={() => {
                if (phase === 'PHASE_1') transitionToPhase2();
                else if (phase === 'PHASE_2') transitionToPhase3();
                else finishRun(true);
              }}
              className="rounded border border-amber-400/40 px-2 py-1 hover:bg-amber-400/20"
            >
              [4] Next Phase
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
