import { Chat, GoogleGenAI, ThinkingLevel } from '@google/genai';
import { CURVE_COACH_SYSTEM_PROMPT, SERVER_PROTOCOL_ADDENDUM } from './curveCoachPrompt.ts';

export type PracticeMode = 'movement' | 'single' | 'double' | 'mixed';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type TrueEventType = 'movement' | 'one_shift' | 'both_shifts';
export type ShiftDirection = 'none' | 'left' | 'right';
export type DotCurve = 'demand' | 'supply' | null;
export type DotDirection = 'up' | 'down' | null;

export interface CorrectGraphState {
  demandShift: ShiftDirection;
  supplyShift: ShiftDirection;
  dotCurve: DotCurve;
  dotDirection: DotDirection;
}

interface StoredQuestion {
  mode: PracticeMode;
  trueType: TrueEventType;
  market: string;
  event: string;
  correctGraph: CorrectGraphState;
  step0Answered: boolean;
  step0Result?: {
    correct: boolean;
    points: number;
    learnerAnswer: string;
    explanation: string;
  };
}

interface CoachSession {
  id: string;
  chat: Chat;
  mode: PracticeMode;
  difficulty: Difficulty;
  currentQuestion?: StoredQuestion;
  lastActiveAt: number;
}

const sessions = new Map<string, CoachSession>();

// Prune idle sessions older than 4 hours
setInterval(() => {
  const cutoff = Date.now() - 4 * 60 * 60 * 1000;
  for (const [id, session] of sessions.entries()) {
    if (session.lastActiveAt < cutoff) {
      sessions.delete(id);
    }
  }
}, 30 * 60 * 1000).unref();

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY is not configured in environment secrets.') as Error & { status?: number };
    err.status = 500;
    throw err;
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

async function sendWithRetry(chat: Chat, message: string, retries = 2): Promise<string> {
  let attempt = 0;
  while (true) {
    try {
      const response = await chat.sendMessage({ message });
      return response.text ?? '';
    } catch (err: unknown) {
      attempt += 1;
      const errObj = err as { status?: number; message?: string };
      const status = errObj?.status;
      const isTransient = status === 429 || status === 503 || status === 500;
      if (!isTransient || attempt > retries) {
        throw err;
      }
      const delayMs = 600 * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

function extractCoachJson(raw: string): { visibleText: string; parsed: Record<string, unknown> | null } {
  const match = raw.match(/<coach_json>\s*([\s\S]*?)\s*<\/coach_json>/i);
  if (!match) {
    return { visibleText: raw.trim(), parsed: null };
  }
  const visibleText = raw.replace(match[0], '').trim();
  try {
    const cleaned = match[1]
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    return { visibleText, parsed };
  } catch {
    return { visibleText, parsed: null };
  }
}

function normalizeTrueType(val: unknown): TrueEventType | null {
  if (typeof val !== 'string') return null;
  const v = val.toLowerCase().trim();
  if (v === 'movement' || v.includes('movement')) return 'movement';
  if (v === 'one_shift' || v === 'single' || v.includes('one curve') || v.includes('single')) return 'one_shift';
  if (v === 'both_shifts' || v === 'double' || v.includes('both curve') || v.includes('double')) return 'both_shifts';
  return null;
}

function normalizeMode(val: unknown): PracticeMode {
  if (val === 'movement' || val === 'single' || val === 'double' || val === 'mixed') return val;
  return 'mixed';
}

function normalizeCorrectGraph(raw: unknown): CorrectGraphState {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const normalizeShift = (s: unknown): ShiftDirection =>
    s === 'left' || s === 'right' ? s : 'none';
  const dotCurve: DotCurve =
    obj.dotCurve === 'demand' || obj.dotCurve === 'supply' ? obj.dotCurve : null;
  const dotDirection: DotDirection =
    obj.dotDirection === 'up' || obj.dotDirection === 'down' ? obj.dotDirection : null;

  return {
    demandShift: normalizeShift(obj.demandShift),
    supplyShift: normalizeShift(obj.supplyShift),
    dotCurve,
    dotDirection,
  };
}

function displayEventTypeLabel(trueType: TrueEventType): string {
  switch (trueType) {
    case 'movement':
      return 'Movement along a curve';
    case 'one_shift':
      return 'One curve shifts';
    case 'both_shifts':
      return 'Both curves shift';
  }
}

function fallbackParseScenarioText(text: string): { market: string; event: string } {
  const marketMatch = text.match(/Market:\s*(.+)/i);
  const eventMatch = text.match(/Event:\s*(.+)/i);
  return {
    market: marketMatch ? marketMatch[1].trim() : 'Market scenario',
    event: eventMatch ? eventMatch[1].trim() : text.trim(),
  };
}

function createChatSession(sessionId: string, mode: PracticeMode, difficulty: Difficulty): CoachSession {
  const ai = getAiClient();
  const chat = ai.chats.create({
    model: 'gemini-4-hydrogen',
    config: {
      systemInstruction: `${CURVE_COACH_SYSTEM_PROMPT}\n\n${SERVER_PROTOCOL_ADDENDUM}`,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
    },
  });
  const session: CoachSession = {
    id: sessionId,
    chat,
    mode,
    difficulty,
    lastActiveAt: Date.now(),
  };
  sessions.set(sessionId, session);
  return session;
}

export function modeToPromptLabel(mode: PracticeMode): string {
  switch (mode) {
    case 'movement':
      return 'movement along a curve';
    case 'single':
      return 'single shift';
    case 'double':
      return 'double shift';
    case 'mixed':
      return 'mixed';
  }
}

export async function handleStartMode(params: {
  sessionId: string;
  mode: PracticeMode;
  difficulty: Difficulty;
  isNewModeWithinSession?: boolean;
}) {
  const { sessionId, mode, difficulty, isNewModeWithinSession } = params;
  let session = sessions.get(sessionId);

  if (!session || !isNewModeWithinSession) {
    session = createChatSession(sessionId, mode, difficulty);
  } else {
    session.mode = mode;
    session.difficulty = difficulty;
    session.lastActiveAt = Date.now();
  }

  const promptText = isNewModeWithinSession
    ? `New mode: ${modeToPromptLabel(mode)}. Difficulty: ${difficulty}. Please present the next scenario without resetting my session.`
    : `Mode: ${modeToPromptLabel(mode)}. Difficulty: ${difficulty}.`;

  const rawReply = await sendWithRetry(session.chat, promptText);
  return buildScenarioResponse(session, rawReply, mode);
}

export async function handleNextQuestion(params: {
  sessionId: string;
  mode: PracticeMode;
  difficulty: Difficulty;
}) {
  const { sessionId, mode, difficulty } = params;
  let session = sessions.get(sessionId);
  if (!session) {
    // Recover gracefully if server restarted mid-session
    session = createChatSession(sessionId, mode, difficulty);
    const rawReply = await sendWithRetry(
      session.chat,
      `Mode: ${modeToPromptLabel(mode)}. Difficulty: ${difficulty}.`
    );
    return buildScenarioResponse(session, rawReply, mode);
  }
  session.lastActiveAt = Date.now();
  const rawReply = await sendWithRetry(session.chat, 'Next question.');
  return buildScenarioResponse(session, rawReply, session.mode);
}

function buildScenarioResponse(session: CoachSession, rawReply: string, mode: PracticeMode) {
  const { visibleText, parsed } = extractCoachJson(rawReply);
  const fallback = fallbackParseScenarioText(visibleText);

  const parsedMode = parsed ? normalizeMode(parsed.mode) : mode;
  const activeMode = mode || parsedMode;

  let trueType: TrueEventType =
    (parsed && normalizeTrueType(parsed.trueType)) ||
    (activeMode === 'movement'
      ? 'movement'
      : activeMode === 'single'
        ? 'one_shift'
        : activeMode === 'double'
          ? 'both_shifts'
          : 'one_shift');

  if (activeMode === 'movement') trueType = 'movement';
  if (activeMode === 'single') trueType = 'one_shift';
  if (activeMode === 'double') trueType = 'both_shifts';

  const market = (parsed && typeof parsed.market === 'string' && parsed.market.trim()) || fallback.market;
  const event = (parsed && typeof parsed.event === 'string' && parsed.event.trim()) || fallback.event;
  const correctGraph = normalizeCorrectGraph(parsed?.correctGraph);

  session.currentQuestion = {
    mode: activeMode,
    trueType,
    market,
    event,
    correctGraph,
    step0Answered: activeMode !== 'mixed',
  };

  if (activeMode === 'mixed') {
    return {
      kind: 'scenario' as const,
      mode: activeMode,
      displayEventType: 'Mixed practice (identify the type)',
      market,
      event,
      isMixedPendingStep0: true,
      rawText: visibleText,
    };
  }

  return {
    kind: 'scenario' as const,
    mode: activeMode,
    trueType,
    displayEventType: displayEventTypeLabel(trueType),
    market,
    event,
    isMixedPendingStep0: false,
    rawText: visibleText,
  };
}

export async function handleStep0(params: { sessionId: string; choice: string }) {
  const session = sessions.get(params.sessionId);
  if (!session || !session.currentQuestion) {
    const err = new Error('Active question session not found. Please start a new question.') as Error & { status?: number };
    err.status = 404;
    throw err;
  }
  session.lastActiveAt = Date.now();

  const message = `Step 0: ${params.choice}.`;
  const rawReply = await sendWithRetry(session.chat, message);
  const { visibleText, parsed } = extractCoachJson(rawReply);

  const trueType =
    (parsed && normalizeTrueType(parsed.trueType)) || session.currentQuestion.trueType;
  session.currentQuestion.trueType = trueType;
  session.currentQuestion.step0Answered = true;

  const expectedLabel = displayEventTypeLabel(trueType).toLowerCase();
  const choiceLower = params.choice.toLowerCase();
  const fallbackCorrect =
    (trueType === 'movement' && choiceLower.includes('movement')) ||
    (trueType === 'one_shift' && (choiceLower.includes('one curve') || choiceLower.includes('single'))) ||
    (trueType === 'both_shifts' && (choiceLower.includes('both curve') || choiceLower.includes('double')));

  const correct = typeof parsed?.correct === 'boolean' ? parsed.correct : fallbackCorrect;
  const points = typeof parsed?.points === 'number' ? parsed.points : correct ? 1 : 0;
  const explanation =
    typeof parsed?.explanation === 'string' && parsed.explanation.trim()
      ? parsed.explanation.trim()
      : visibleText;

  session.currentQuestion.step0Result = {
    correct,
    points,
    learnerAnswer: params.choice,
    explanation,
  };

  return {
    kind: 'step0' as const,
    correct,
    points,
    learnerAnswer: params.choice,
    explanation,
    trueType,
    displayEventType: displayEventTypeLabel(trueType),
    rawText: visibleText,
  };
}

export async function handleHint(params: {
  sessionId: string;
  unfinishedStep: 0 | 1 | 2;
  completedStep1Text?: string;
}) {
  const session = sessions.get(params.sessionId);
  if (!session || !session.currentQuestion) {
    const err = new Error('Active question session not found. Please start a new question.') as Error & { status?: number };
    err.status = 404;
    throw err;
  }
  session.lastActiveAt = Date.now();

  const isMixedBeforeStep0 =
    session.currentQuestion.mode === 'mixed' && !session.currentQuestion.step0Answered;

  let prompt = 'Hint please.';
  if (isMixedBeforeStep0 || params.unfinishedStep === 0) {
    prompt =
      'Hint please. [UI context: The learner is on Step 0 (identifying the event type). Give a hint ONLY for Step 0 without revealing which event type this is.]';
  } else if (params.unfinishedStep === 1) {
    prompt =
      'Hint please. [UI context: The learner has not completed Step 1 (the graph step) yet. Give a hint ONLY for Step 1 without revealing the answer.]';
  } else {
    prompt = `Hint please. [UI context: The learner has already completed Step 1 (${params.completedStep1Text || 'graph adjusted'}) and needs a hint ONLY for Step 2 (the multiple-choice question), without revealing the answer.]`;
  }

  const rawReply = await sendWithRetry(session.chat, prompt);
  const { visibleText, parsed } = extractCoachJson(rawReply);

  const hintText =
    typeof parsed?.hint === 'string' && parsed.hint.trim()
      ? parsed.hint.trim()
      : visibleText;

  return {
    kind: 'hint' as const,
    targetStep: typeof parsed?.targetStep === 'number' ? parsed.targetStep : params.unfinishedStep,
    hint: hintText,
    rawText: visibleText,
  };
}

export async function handleWorkedSolution(params: { sessionId: string }) {
  const session = sessions.get(params.sessionId);
  if (!session || !session.currentQuestion) {
    const err = new Error('Active question session not found. Please start a new question.') as Error & { status?: number };
    err.status = 404;
    throw err;
  }
  session.lastActiveAt = Date.now();

  const rawReply = await sendWithRetry(session.chat, 'Worked solution please.');
  const { visibleText, parsed } = extractCoachJson(rawReply);

  const trueType =
    (parsed && normalizeTrueType(parsed.trueType)) || session.currentQuestion.trueType;
  const correctGraph = parsed?.correctGraph
    ? normalizeCorrectGraph(parsed.correctGraph)
    : session.currentQuestion.correctGraph;

  const steps = Array.isArray(parsed?.steps)
    ? parsed.steps
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s) => ({
          stepLabel: String(s.stepLabel ?? ''),
          answer: String(s.answer ?? ''),
          explanation: String(s.explanation ?? ''),
        }))
    : [];

  return {
    kind: 'worked_solution' as const,
    trueType,
    trueTypeLabel: displayEventTypeLabel(trueType),
    steps,
    correctGraph,
    rawText: visibleText,
  };
}

export async function handleSubmitAnswer(params: {
  sessionId: string;
  answerMessage: string;
}) {
  const session = sessions.get(params.sessionId);
  if (!session || !session.currentQuestion) {
    const err = new Error('Active question session not found. Please start a new question.') as Error & { status?: number };
    err.status = 404;
    throw err;
  }
  session.lastActiveAt = Date.now();

  const rawReply = await sendWithRetry(session.chat, params.answerMessage);
  const { visibleText, parsed } = extractCoachJson(rawReply);

  const trueType =
    (parsed && normalizeTrueType(parsed.trueType)) || session.currentQuestion.trueType;
  const correctGraph = parsed?.correctGraph
    ? normalizeCorrectGraph(parsed.correctGraph)
    : session.currentQuestion.correctGraph;

  const rawSteps = Array.isArray(parsed?.steps) ? parsed.steps : [];

  if (!parsed || rawSteps.length === 0) {
    // Fallback text parser for numbered ✔/✘ lines
    const fallbackSteps = tryFallbackParseFeedbackSteps(visibleText);
    if (fallbackSteps.length === 0) {
      return {
        kind: 'feedback' as const,
        parseFailed: true,
        trueType,
        trueTypeLabel: displayEventTypeLabel(trueType),
        steps: [],
        totalEarned: 0,
        totalPossible: session.currentQuestion.mode === 'mixed' ? 3 : 2,
        misconceptionCode: null,
        misconceptionText: null,
        correctGraph,
        rawText: visibleText,
      };
    }

    const totalEarned = fallbackSteps.reduce((acc, s) => acc + s.pointsEarned, 0);
    const totalPossible = fallbackSteps.reduce((acc, s) => acc + s.pointsPossible, 0);
    return {
      kind: 'feedback' as const,
      parseFailed: false,
      trueType,
      trueTypeLabel: displayEventTypeLabel(trueType),
      steps: fallbackSteps,
      totalEarned,
      totalPossible,
      misconceptionCode: null,
      misconceptionText: null,
      correctGraph,
      rawText: visibleText,
    };
  }

  let steps = rawSteps
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .map((s, idx) => {
      const correct = Boolean(s.correct);
      const pointsEarned =
        typeof s.pointsEarned === 'number' ? s.pointsEarned : correct ? 1 : 0;
      return {
        stepNumber: typeof s.stepNumber === 'number' ? s.stepNumber : idx + 1,
        title: String(s.title ?? `Step ${idx + 1}`),
        correct,
        pointsEarned,
        pointsPossible: 1,
        learnerAnswer: String(s.learnerAnswer ?? ''),
        explanation: String(s.explanation ?? ''),
        isFirstIncorrect: Boolean(s.isFirstIncorrect),
        correctGivenEarlierError: Boolean(s.correctGivenEarlierError),
      };
    });

  // Ensure Step 0 is included in Mixed mode if the model omitted it in the feedback array
  if (
    session.currentQuestion.mode === 'mixed' &&
    session.currentQuestion.step0Result &&
    !steps.some((s) => s.stepNumber === 0)
  ) {
    const s0 = session.currentQuestion.step0Result;
    steps = [
      {
        stepNumber: 0,
        title: 'Identify the event type',
        correct: s0.correct,
        pointsEarned: s0.points,
        pointsPossible: 1,
        learnerAnswer: s0.learnerAnswer,
        explanation: s0.explanation,
        isFirstIncorrect: !s0.correct,
        correctGivenEarlierError: false,
      },
      ...steps,
    ];
  }

  // Normalize isFirstIncorrect so exactly the first incorrect step (if any) is flagged
  let seenIncorrect = false;
  steps = steps.map((s) => {
    if (!s.correct && !seenIncorrect) {
      seenIncorrect = true;
      return { ...s, isFirstIncorrect: true };
    }
    return { ...s, isFirstIncorrect: false };
  });

  const totalEarned = steps.reduce((acc, s) => acc + s.pointsEarned, 0);
  const totalPossible = steps.reduce((acc, s) => acc + s.pointsPossible, 0);

  const rawCode = parsed.misconceptionCode;
  const misconceptionCode =
    rawCode === 'a' || rawCode === 'b' || rawCode === 'c' || rawCode === 'd' || rawCode === 'e'
      ? rawCode
      : null;

  return {
    kind: 'feedback' as const,
    parseFailed: false,
    trueType,
    trueTypeLabel: displayEventTypeLabel(trueType),
    steps,
    totalEarned,
    totalPossible,
    misconceptionCode,
    misconceptionText:
      typeof parsed.misconceptionText === 'string' && parsed.misconceptionText.trim()
        ? parsed.misconceptionText.trim()
        : null,
    correctGraph,
    rawText: visibleText,
  };
}

function tryFallbackParseFeedbackSteps(text: string) {
  const lines = text.split('\n');
  const results: Array<{
    stepNumber: number;
    title: string;
    correct: boolean;
    pointsEarned: number;
    pointsPossible: number;
    learnerAnswer: string;
    explanation: string;
    isFirstIncorrect: boolean;
    correctGivenEarlierError: boolean;
  }> = [];

  let firstIncorrectMarked = false;
  for (const line of lines) {
    const m = line.match(/^\s*(?:Step\s*)?(\d)[.:)]\s*(.+)$/i);
    if (!m) continue;
    const body = m[2];
    const hasCheck = body.includes('✔') || /\b1\/1\b/.test(body) || /\bcorrect\b/i.test(body);
    const hasCross = body.includes('✘') || /\b0\/1\b/.test(body) || /\bincorrect\b/i.test(body);
    if (!hasCheck && !hasCross) continue;
    const correct = hasCheck && !hasCross;
    const isFirstIncorrect = !correct && !firstIncorrectMarked;
    if (!correct) firstIncorrectMarked = true;
    results.push({
      stepNumber: Number(m[1]),
      title: `Step ${m[1]}`,
      correct,
      pointsEarned: correct ? 1 : 0,
      pointsPossible: 1,
      learnerAnswer: '',
      explanation: body.replace(/[✔✘]/g, '').trim(),
      isFirstIncorrect,
      correctGivenEarlierError: false,
    });
  }
  return results;
}

export async function handleAskCoach(params: { sessionId: string; text: string }) {
  let session = sessions.get(params.sessionId);
  if (!session) {
    // Allow out-of-scope check even on start screen if user asks something
    session = createChatSession(params.sessionId, 'mixed', 'medium');
  }
  session.lastActiveAt = Date.now();

  const prompt = `${params.text}\n[UI context: The learner typed this into the optional "Ask Curve Coach" box. Reply in 1-2 sentences. If the request is unrelated to supply and demand practice, explain it is outside the scope of your purpose. Do not reveal the answer to any active question.]`;
  const rawReply = await sendWithRetry(session.chat, prompt);
  const { visibleText, parsed } = extractCoachJson(rawReply);

  const message =
    typeof parsed?.message === 'string' && parsed.message.trim()
      ? parsed.message.trim()
      : visibleText;

  return {
    kind: 'notice' as const,
    message,
    rawText: visibleText,
  };
}

export async function handleEndSession(params: {
  sessionId: string;
  tallySummaryText: string;
}) {
  let session = sessions.get(params.sessionId);
  if (!session) {
    session = createChatSession(params.sessionId, 'mixed', 'medium');
  }
  session.lastActiveAt = Date.now();

  const prompt = `End session.\n\nHere is the exact recorded session tally from the application (base your summary strictly on these recorded counts and questions, not memory):\n${params.tallySummaryText}`;
  const rawReply = await sendWithRetry(session.chat, prompt);
  const { visibleText, parsed } = extractCoachJson(rawReply);

  const conceptsHandledWell = Array.isArray(parsed?.conceptsHandledWell)
    ? parsed.conceptsHandledWell.map((c) => String(c)).filter(Boolean)
    : [];

  const rawMisc = parsed?.mostFrequentMisconception;
  const mostFrequentMisconception =
    rawMisc && typeof rawMisc === 'object'
      ? {
          code: String((rawMisc as Record<string, unknown>).code ?? ''),
          label: String((rawMisc as Record<string, unknown>).label ?? ''),
          count: Number((rawMisc as Record<string, unknown>).count ?? 0),
          example: String((rawMisc as Record<string, unknown>).example ?? ''),
        }
      : null;

  const reviewPriorities = Array.isArray(parsed?.reviewPriorities)
    ? parsed.reviewPriorities.map((r) => String(r)).filter(Boolean)
    : [];

  const closingSentence =
    typeof parsed?.closingSentence === 'string' && parsed.closingSentence.trim()
      ? parsed.closingSentence.trim()
      : '';

  return {
    kind: 'summary' as const,
    conceptsHandledWell,
    mostFrequentMisconception,
    reviewPriorities,
    closingSentence,
    rawText: visibleText,
  };
}
