import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  Difficulty,
  handleAskCoach,
  handleEndSession,
  handleHint,
  handleNextQuestion,
  handleStartMode,
  handleStep0,
  handleSubmitAnswer,
  handleWorkedSolution,
  PracticeMode,
} from './server/coachService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '1mb' }));

function getErrorPayload(err: unknown): { status: number; message: string } {
  const e = err as { status?: number; message?: string };
  const msg = e?.message || 'Unexpected error communicating with Curve Coach.';
  if (e?.status === 403 || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'API key error: please verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (e?.status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Rate limit reached while contacting Curve Coach. Please wait a moment and retry.',
    };
  }
  return {
    status: typeof e?.status === 'number' && e.status >= 400 ? e.status : 500,
    message: msg,
  };
}

app.post('/api/coach/start', async (req: Request, res: Response) => {
  try {
    const { sessionId, mode, difficulty, isNewModeWithinSession } = req.body as {
      sessionId?: string;
      mode?: PracticeMode;
      difficulty?: Difficulty;
      isNewModeWithinSession?: boolean;
    };
    if (!sessionId || !mode) {
      res.status(400).json({ error: 'sessionId and mode are required.' });
      return;
    }
    const result = await handleStartMode({
      sessionId,
      mode,
      difficulty: difficulty || 'medium',
      isNewModeWithinSession: Boolean(isNewModeWithinSession),
    });
    res.json(result);
  } catch (err) {
    const payload = getErrorPayload(err);
    res.status(payload.status).json({ error: payload.message });
  }
});

app.post('/api/coach/next', async (req: Request, res: Response) => {
  try {
    const { sessionId, mode, difficulty } = req.body as {
      sessionId?: string;
      mode?: PracticeMode;
      difficulty?: Difficulty;
    };
    if (!sessionId) {
      res.status(400).json({ error: 'sessionId is required.' });
      return;
    }
    const result = await handleNextQuestion({
      sessionId,
      mode: mode || 'mixed',
      difficulty: difficulty || 'medium',
    });
    res.json(result);
  } catch (err) {
    const payload = getErrorPayload(err);
    res.status(payload.status).json({ error: payload.message });
  }
});

app.post('/api/coach/step0', async (req: Request, res: Response) => {
  try {
    const { sessionId, choice } = req.body as { sessionId?: string; choice?: string };
    if (!sessionId || !choice) {
      res.status(400).json({ error: 'sessionId and choice are required.' });
      return;
    }
    const result = await handleStep0({ sessionId, choice });
    res.json(result);
  } catch (err) {
    const payload = getErrorPayload(err);
    res.status(payload.status).json({ error: payload.message });
  }
});

app.post('/api/coach/hint', async (req: Request, res: Response) => {
  try {
    const { sessionId, unfinishedStep, completedStep1Text } = req.body as {
      sessionId?: string;
      unfinishedStep?: 0 | 1 | 2;
      completedStep1Text?: string;
    };
    if (!sessionId || unfinishedStep === undefined) {
      res.status(400).json({ error: 'sessionId and unfinishedStep are required.' });
      return;
    }
    const result = await handleHint({
      sessionId,
      unfinishedStep,
      completedStep1Text,
    });
    res.json(result);
  } catch (err) {
    const payload = getErrorPayload(err);
    res.status(payload.status).json({ error: payload.message });
  }
});

app.post('/api/coach/worked-solution', async (req: Request, res: Response) => {
  try {
    const { sessionId } = req.body as { sessionId?: string };
    if (!sessionId) {
      res.status(400).json({ error: 'sessionId is required.' });
      return;
    }
    const result = await handleWorkedSolution({ sessionId });
    res.json(result);
  } catch (err) {
    const payload = getErrorPayload(err);
    res.status(payload.status).json({ error: payload.message });
  }
});

app.post('/api/coach/submit', async (req: Request, res: Response) => {
  try {
    const { sessionId, answerMessage } = req.body as {
      sessionId?: string;
      answerMessage?: string;
    };
    if (!sessionId || !answerMessage) {
      res.status(400).json({ error: 'sessionId and answerMessage are required.' });
      return;
    }
    const result = await handleSubmitAnswer({ sessionId, answerMessage });
    res.json(result);
  } catch (err) {
    const payload = getErrorPayload(err);
    res.status(payload.status).json({ error: payload.message });
  }
});

app.post('/api/coach/ask', async (req: Request, res: Response) => {
  try {
    const { sessionId, text } = req.body as { sessionId?: string; text?: string };
    if (!sessionId || !text) {
      res.status(400).json({ error: 'sessionId and text are required.' });
      return;
    }
    const result = await handleAskCoach({ sessionId, text });
    res.json(result);
  } catch (err) {
    const payload = getErrorPayload(err);
    res.status(payload.status).json({ error: payload.message });
  }
});

app.post('/api/coach/end-session', async (req: Request, res: Response) => {
  try {
    const { sessionId, tallySummaryText } = req.body as {
      sessionId?: string;
      tallySummaryText?: string;
    };
    if (!sessionId) {
      res.status(400).json({ error: 'sessionId is required.' });
      return;
    }
    const result = await handleEndSession({
      sessionId,
      tallySummaryText: tallySummaryText || 'No questions attempted.',
    });
    res.json(result);
  } catch (err) {
    const payload = getErrorPayload(err);
    res.status(payload.status).json({ error: payload.message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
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
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Curve Coach server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
