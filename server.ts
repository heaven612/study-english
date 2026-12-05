import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

interface DialogueTurn {
  role: 'npc' | 'player';
  text: string;
}

interface EvaluateDialogueBody {
  unitId: number;
  unitTitle: string;
  npcName: string;
  npcRole: string;
  scenario: string;
  grammarGoal: string;
  clueCards: string[];
  turnNumber: number;
  maxTurns: number;
  history: DialogueTurn[];
  playerSpeech: string;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    const hasGemini = Boolean(getGeminiClient());
    res.json({ ok: true, aiAvailable: hasGemini });
  });

  app.post('/api/dialogue/evaluate', async (req, res) => {
    const body = req.body as Partial<EvaluateDialogueBody>;
    if (!body || typeof body.playerSpeech !== 'string' || !body.playerSpeech.trim()) {
      res.status(400).json({ error: 'Missing player speech input.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        aiUnavailable: true,
        error: 'Gemini API key is not configured on the server.',
      });
      return;
    }

    const turnNumber = Math.max(1, Number(body.turnNumber) || 1);
    const maxTurns = Math.max(2, Math.min(3, Number(body.maxTurns) || 2));
    const historyLines = Array.isArray(body.history)
      ? body.history
          .slice(-6)
          .map((item) => `${item.role === 'npc' ? body.npcName || 'NPC' : 'Explorer'}: ${item.text}`)
          .join('\n')
      : '';

    const systemInstruction = [
      `You are ${body.npcName || 'Explorer Guide'} (${body.npcRole || 'Checkpoint Guardian'}) in a voice-controlled adventure game for 10-11 year old English learners.`,
      `Unit: ${body.unitTitle || 'Explorer Quest'}.`,
      `Scenario: ${body.scenario || 'Help open the energy gate.'}`,
      `Target grammar / expression: ${body.grammarGoal || 'Clear complete English sentence'}.`,
      `Idea cue words shown to the child: ${(body.clueCards || []).join(', ')}.`,
      'Rules:',
      '1. Respond warmly, enthusiastically, and concisely in 1-2 short natural English sentences (under 30 words) suited for a 10-year-old.',
      '2. NEVER use fill-in-the-blank prompts or grammar quiz jargon. Speak in-character as the NPC.',
      '3. Be encouraging with speech recognition quirks (minor typos or child phrasing).',
      '4. If the child gave a relevant complete thought (even simple) that connects to the scenario or target grammar, praise what they said and set turnPassed=true.',
      `5. If turnNumber >= ${maxTurns} and turnPassed is true, set gateUnlocked=true and celebrate opening the energy gate! If turnPassed is true and turnNumber < ${maxTurns}, ask one fun follow-up question in character to keep the conversation going.`,
      '6. If the answer is too short (1-2 words) or off-topic, set turnPassed=false, gateUnlocked=false, and gently prompt them with an exciting in-character hint.',
      '7. Also return a short Vietnamese encouragement tip (viFeedback, max 14 words) explaining what they did well or how to expand their sentence.',
    ].join('\n');

    const prompt = [
      historyLines ? `Conversation so far:\n${historyLines}\n` : '',
      `Current turn: ${turnNumber} of ${maxTurns}.`,
      `The child just spoke: "${body.playerSpeech.trim()}"`,
      'Evaluate their response and reply in character as JSON.',
    ].join('\n');

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              npcReply: {
                type: Type.STRING,
                description: 'Natural in-character English reply from the NPC (1-2 short sentences).',
              },
              viFeedback: {
                type: Type.STRING,
                description: 'Short friendly Vietnamese feedback tip (max 14 words).',
              },
              score: {
                type: Type.INTEGER,
                description: 'Speaking quality score from 60 to 100.',
              },
              turnPassed: {
                type: Type.BOOLEAN,
                description: 'True if the child gave a meaningful relevant response for this turn.',
              },
              gateUnlocked: {
                type: Type.BOOLEAN,
                description: 'True only when the final checkpoint conversation is complete and gate opens.',
              },
            },
            required: ['npcReply', 'viFeedback', 'score', 'turnPassed', 'gateUnlocked'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      const parsed = JSON.parse(rawText) as {
        npcReply: string;
        viFeedback: string;
        score: number;
        turnPassed: boolean;
        gateUnlocked: boolean;
      };

      res.json({
        mode: 'gemini',
        npcReply: parsed.npcReply,
        viFeedback: parsed.viFeedback,
        score: Math.max(50, Math.min(100, Math.round(parsed.score || 85))),
        turnPassed: Boolean(parsed.turnPassed),
        gateUnlocked: Boolean(parsed.gateUnlocked),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gemini evaluation request failed.';
      console.error('[Gemini Dialogue Error]', message);
      res.status(502).json({
        aiUnavailable: true,
        error: message,
      });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`The Explorer's Dash server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
