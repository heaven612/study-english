import type { BossConfig, DialogueEvalResult } from '../types/game';

const HOMOPHONE_MAP: Record<string, string[]> = {
  sea: ['see', 'c'],
  whale: ['wail', 'well', 'while'],
  wheel: ['will', 'weel', 'real'],
  prey: ['pray', 'play'],
  beat: ['beet', 'bit'],
  wont: ['want', 'won'],
  flute: ['flu', 'fruit', 'float'],
  bug: ['bag', 'buck'],
  pull: ['pool', 'full'],
  push: ['bush'],
  lean: ['line', 'clean', 'mean'],
  spin: ['been', 'spend'],
  spot: ['sport', 'stop'],
  hide: ['high', 'height'],
  hunt: ['heart', 'hurt'],
  band: ['bend', 'banned'],
  drum: ['dram', 'dumb'],
  jazz: ['just', 'jaws'],
  pop: ['pub', 'bob'],
  rock: ['lock', 'walk'],
  orbit: ['all bit', 'or bit'],
  comet: ['comment', 'comic'],
  drought: ['trout', 'doubt', 'brought'],
  flood: ['blood', 'flat'],
  try: ['dry', 'tri'],
  fail: ['fell', 'feel', 'sale'],
  put: ['boot', 'foot'],
  turn: ['ton', 'ten'],
  use: ['you', 'youth', 'juice'],
  alone: ['along', 'a loan'],
  score: ['store', 'four'],
  force: ['fourth', 'forth', 'course'],
  squid: ['skid', 'quick'],
  shark: ['sharp', 'shock'],
  layer: ['player', 'later'],
};

export function normalizeSpeech(input: string): string {
  return input
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function phoneticKey(word: string): string {
  let w = normalizeSpeech(word).replace(/\s+/g, '');
  if (!w) return '';
  w = w
    .replace(/ph/g, 'f')
    .replace(/gh/g, '')
    .replace(/kn/g, 'n')
    .replace(/wr/g, 'r')
    .replace(/ck/g, 'k')
    .replace(/qu/g, 'kw')
    .replace(/x/g, 'ks')
    .replace(/ce|ci|cy/g, 's')
    .replace(/c/g, 'k')
    .replace(/tion|sion/g, 'shn')
    .replace(/sh|ch/g, 'x')
    .replace(/th/g, 't')
    .replace(/[aeiouy]+/g, 'a')
    .replace(/(.)\1+/g, '$1');
  return w;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

export function stringSimilarity(a: string, b: string): number {
  const na = normalizeSpeech(a).replace(/\s+/g, '');
  const nb = normalizeSpeech(b).replace(/\s+/g, '');
  if (!na || !nb) return 0;
  if (na === nb) return 100;
  const maxLen = Math.max(na.length, nb.length);
  const dist = levenshtein(na, nb);
  return Math.max(0, Math.round(((maxLen - dist) / maxLen) * 100));
}

function singleCandidateScore(candidate: string, target: string): number {
  const nc = normalizeSpeech(candidate);
  const nt = normalizeSpeech(target);
  if (!nc || !nt) return 0;
  if (nc === nt) return 100;

  // Check homophones for single-word targets
  const altList = HOMOPHONE_MAP[nt];
  if (altList && altList.includes(nc)) {
    return 88;
  }

  // Handle simple plural / tense inflection tolerance
  if (nc === `${nt}s` || nc === `${nt}es` || nc === `${nt}ed` || nc === `${nt}ing` || nt === `${nc}s`) {
    return 92;
  }

  const rawSim = stringSimilarity(nc, nt);
  const phonA = phoneticKey(nc);
  const phonB = phoneticKey(nt);
  const phonSim = phonA && phonB ? stringSimilarity(phonA, phonB) : 0;

  // Phonetic match gives strong boost for child pronunciation accents
  if (phonA === phonB && phonA.length >= 2) {
    return Math.max(rawSim, 90);
  }

  return Math.round(rawSim * 0.58 + phonSim * 0.42);
}

/**
 * Evaluates a continuous speech transcript against a target vocabulary word or short phrase.
 * Returns 0..100 score using sliding window n-gram + phonetic fuzzy matching.
 */
export function scoreWordMatch(transcript: string, targetWord: string): number {
  const cleanTranscript = normalizeSpeech(transcript);
  const cleanTarget = normalizeSpeech(targetWord);
  if (!cleanTranscript || !cleanTarget) return 0;

  // Fast exact substring check with word boundaries
  const padded = ` ${cleanTranscript} `;
  if (padded.includes(` ${cleanTarget} `)) {
    return 100;
  }

  const tokens = cleanTranscript.split(' ').filter(Boolean);
  const targetTokens = cleanTarget.split(' ').filter(Boolean);
  const windowSize = targetTokens.length;

  let best = 0;

  // Slide window of size windowSize (and +/- 1 for STT splitting/merging words like "sea turtle" -> "seaturtle")
  const sizes = new Set<number>([windowSize, Math.max(1, windowSize - 1), windowSize + 1]);
  for (const size of sizes) {
    if (size > tokens.length) continue;
    for (let i = 0; i <= tokens.length - size; i++) {
      const slice = tokens.slice(i, i + size).join(' ');
      const score = singleCandidateScore(slice, cleanTarget);
      if (score > best) best = score;
    }
  }

  // Also test full transcript if short
  if (tokens.length <= windowSize + 1) {
    const fullScore = singleCandidateScore(cleanTranscript, cleanTarget);
    if (fullScore > best) best = fullScore;
  }

  return best;
}

/**
 * Scores a Phase 2 rhythm phrase chunk inside a continuous transcript.
 * Returns 0..100 fluency match score.
 */
export function scoreChunkMatch(transcript: string, chunk: string): number {
  const cleanTranscript = normalizeSpeech(transcript);
  const cleanChunk = normalizeSpeech(chunk);
  if (!cleanTranscript || !cleanChunk) return 0;
  if (` ${cleanTranscript} `.includes(` ${cleanChunk} `)) return 100;

  const chunkWords = cleanChunk.split(' ').filter(Boolean);
  if (chunkWords.length === 0) return 0;

  let matchedWeight = 0;
  let totalWeight = 0;

  for (const word of chunkWords) {
    // Content words weigh more than tiny filler words
    const weight = word.length <= 2 ? 0.6 : 1.0;
    totalWeight += weight;
    const wScore = scoreWordMatch(cleanTranscript, word);
    if (wScore >= 72) {
      matchedWeight += weight * (wScore / 100);
    }
  }

  return Math.round((matchedWeight / Math.max(0.1, totalWeight)) * 100);
}

/**
 * Offline Keyword & Phonetic Fuzzy Matching Fallback (>= 75% fuzzy threshold)
 * for Phase 3 Interactive NPC Boss Dialogue when offline or Gemini API is unavailable.
 */
export function evaluateOfflineDialogue(
  playerSpeech: string,
  boss: BossConfig,
  turnNumber: number,
  notice?: string
): DialogueEvalResult {
  const clean = normalizeSpeech(playerSpeech);
  const words = clean.split(' ').filter(Boolean);

  if (words.length < 3) {
    return {
      mode: 'offline',
      npcReply: `Good try! Tell me a little more in a full sentence — you can use "${boss.clueCards[0]}" or "${boss.clueCards[1]}".`,
      viFeedback: 'Hãy nói một câu dài hơn một chút nhé (từ 3 từ trở lên) với gợi ý ở góc màn hình!',
      score: 62,
      turnPassed: false,
      gateUnlocked: false,
      notice,
    };
  }

  let bestGrammar = 0;
  for (const token of boss.offlineGrammarTokens) {
    const s = scoreWordMatch(clean, token);
    if (s > bestGrammar) bestGrammar = s;
  }

  let topicHits = 0;
  let bestTopic = 0;
  for (const token of boss.offlineTopicTokens) {
    const s = scoreWordMatch(clean, token);
    if (s > bestTopic) bestTopic = s;
    if (s >= 75) topicHits += 1;
  }

  const grammarMatched = bestGrammar >= 75;
  const topicMatched = bestTopic >= 75 || topicHits >= 1;
  const combinedScore = Math.min(
    100,
    Math.round(
      55 +
        (grammarMatched ? 22 : Math.round(bestGrammar * 0.2)) +
        (topicMatched ? 18 : Math.round(bestTopic * 0.15)) +
        Math.min(5, words.length)
    )
  );

  // Pass if either grammar + topic hit or clear complete sentence with strong topic relevance
  const turnPassed = (grammarMatched && topicMatched) || (words.length >= 5 && (grammarMatched || topicHits >= 2));

  if (!turnPassed) {
    return {
      mode: 'offline',
      npcReply: `Interesting thought! Can you say that again using "${boss.clueCards[0]}" and "${boss.clueCards[2] || boss.clueCards[1]}"?`,
      viFeedback: `Thử thêm từ gợi ý "${boss.clueCards[0]}" vào câu trả lời của bạn nhé!`,
      score: Math.max(65, Math.min(74, combinedScore)),
      turnPassed: false,
      gateUnlocked: false,
      notice,
    };
  }

  const isFinalTurn = turnNumber >= boss.maxTurns;
  if (isFinalTurn) {
    return {
      mode: 'offline',
      npcReply: boss.victoryLine,
      viFeedback: 'Xuất sắc! Bạn đã hoàn thành hội thoại và mở khóa Cánh Cổng Năng Lượng!',
      score: Math.max(82, combinedScore),
      turnPassed: true,
      gateUnlocked: true,
      notice,
    };
  }

  return {
    mode: 'offline',
    npcReply: boss.followUpLine,
    viFeedback: 'Câu trả lời rất tự nhiên! Hãy trả lời tiếp câu hỏi của NPC để mở cổng nhé.',
    score: Math.max(80, combinedScore),
    turnPassed: true,
    gateUnlocked: false,
    notice,
  };
}
