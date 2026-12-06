import React, { useCallback, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  HelpCircle,
  Lightbulb,
  Loader2,
  Send,
  X,
} from 'lucide-react';
import { FeedbackPanel } from './components/FeedbackPanel';
import { SessionSummaryScreen } from './components/SessionSummaryScreen';
import { StartScreen } from './components/StartScreen';
import { SupplyDemandGraph } from './components/SupplyDemandGraph';
import {
  correctGraphToGraphState,
  Difficulty,
  FeedbackData,
  formatStep1AnswerText,
  GraphState,
  INITIAL_GRAPH_STATE,
  isPartAComplete,
  modeTitle,
  PART_B_OPTIONS,
  PracticeMode,
  ScenarioData,
  SessionTally,
  Step0Result,
  SummaryModelResponse,
  TrueEventType,
  WorkedSolutionData,
} from './types/coach';
import { buildTallyPromptText, computeTallyStats } from './utils/tally';

type AppView = 'start' | 'practice' | 'new_mode' | 'summary';

interface HintItem {
  targetStep: 0 | 1 | 2;
  text: string;
}

const EMPTY_TALLY: SessionTally = {
  records: [],
  totalHintsUsed: 0,
  workedSolutionsViewedTotal: 0,
  workedSolutionsViewedUnscored: 0,
};

const STEP0_OPTIONS = [
  'Movement along a curve',
  'One curve shifts',
  'Both curves shift',
];

function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cc-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export default function App() {
  const [sessionId, setSessionId] = useState<string>(() => createSessionId());
  const [view, setView] = useState<AppView>('start');
  const [mode, setMode] = useState<PracticeMode>('single');
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');

  // Question state
  const [questionNumber, setQuestionNumber] = useState<number>(0);
  const [scenario, setScenario] = useState<ScenarioData | null>(null);
  const [step0Choice, setStep0Choice] = useState<string>('');
  const [step0Result, setStep0Result] = useState<Step0Result | null>(null);
  const [graphState, setGraphState] = useState<GraphState>(INITIAL_GRAPH_STATE);
  const [partBChoice, setPartBChoice] = useState<string>('');
  const [hints, setHints] = useState<HintItem[]>([]);
  const [hintsUsedThisQuestion, setHintsUsedThisQuestion] = useState<number>(0);
  const [feedback, setFeedback] = useState<FeedbackData | null>(null);
  const [workedSolution, setWorkedSolution] = useState<WorkedSolutionData | null>(null);
  const [unscoredByWorkedSolution, setUnscoredByWorkedSolution] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Silent session tally (only running points shown in header)
  const [tally, setTally] = useState<SessionTally>(EMPTY_TALLY);
  const [modelSummary, setModelSummary] = useState<SummaryModelResponse | null>(null);

  // Ask Curve Coach (out-of-scope notice)
  const [askInput, setAskInput] = useState<string>('');
  const [coachNotice, setCoachNotice] = useState<string | null>(null);

  // Async loading & retryable error
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingMessage, setLoadingMessage] = useState<string>('Loading...');
  const [apiError, setApiError] = useState<string | null>(null);
  const lastActionRef = useRef<(() => Promise<void>) | null>(null);

  const resetQuestionState = useCallback(() => {
    setStep0Choice('');
    setStep0Result(null);
    setGraphState(INITIAL_GRAPH_STATE);
    setPartBChoice('');
    setHints([]);
    setHintsUsedThisQuestion(0);
    setFeedback(null);
    setWorkedSolution(null);
    setUnscoredByWorkedSolution(false);
    setValidationError(null);
  }, []);

  const runApiAction = useCallback(
    async (label: string, fn: () => Promise<void>) => {
      lastActionRef.current = fn;
      setApiError(null);
      setLoading(true);
      setLoadingMessage(label);
      try {
        await fn();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to reach Curve Coach.';
        setApiError(msg);
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const handleRetry = () => {
    if (lastActionRef.current) {
      void runApiAction(loadingMessage, lastActionRef.current);
    }
  };

  // Start or switch mode
  const handleSelectMode = (selectedMode: PracticeMode) => {
    const isSwitchingWithinSession = view === 'new_mode' && questionNumber > 0;
    const activeSid = isSwitchingWithinSession ? sessionId : createSessionId();

    if (!isSwitchingWithinSession) {
      setSessionId(activeSid);
      setTally(EMPTY_TALLY);
      setModelSummary(null);
      setCoachNotice(null);
    }

    void runApiAction('Preparing your scenario...', async () => {
      const data = await postJson<{
        mode: PracticeMode;
        trueType?: TrueEventType;
        displayEventType: string;
        market: string;
        event: string;
        isMixedPendingStep0: boolean;
        rawText: string;
      }>('/api/coach/start', {
        sessionId: activeSid,
        mode: selectedMode,
        difficulty,
        isNewModeWithinSession: isSwitchingWithinSession,
      });

      resetQuestionState();
      setMode(selectedMode);
      setQuestionNumber((prev) => (isSwitchingWithinSession ? prev + 1 : 1));
      setScenario({
        mode: selectedMode,
        trueType: data.trueType ?? null,
        displayEventType: data.displayEventType,
        market: data.market,
        event: data.event,
        isMixedPendingStep0: data.isMixedPendingStep0,
        rawText: data.rawText,
      });
      setView('practice');
    });
  };

  // Next question in same mode
  const handleNextQuestion = () => {
    void runApiAction('Generating next scenario...', async () => {
      const data = await postJson<{
        mode: PracticeMode;
        trueType?: TrueEventType;
        displayEventType: string;
        market: string;
        event: string;
        isMixedPendingStep0: boolean;
        rawText: string;
      }>('/api/coach/next', {
        sessionId,
        mode,
        difficulty,
      });

      resetQuestionState();
      setQuestionNumber((prev) => prev + 1);
      setScenario({
        mode,
        trueType: data.trueType ?? null,
        displayEventType: data.displayEventType,
        market: data.market,
        event: data.event,
        isMixedPendingStep0: data.isMixedPendingStep0,
        rawText: data.rawText,
      });
    });
  };

  // Mixed Mode Step 0 check
  const handleCheckStep0 = (e: React.FormEvent) => {
    e.preventDefault();
    if (!step0Choice) {
      setValidationError('Please select an event type in Step 0 before checking.');
      return;
    }
    setValidationError(null);
    void runApiAction('Checking event type...', async () => {
      const data = await postJson<{
        correct: boolean;
        points: number;
        learnerAnswer: string;
        explanation: string;
        trueType: TrueEventType;
        displayEventType: string;
      }>('/api/coach/step0', {
        sessionId,
        choice: step0Choice,
      });

      setStep0Result({
        correct: data.correct,
        points: data.points,
        learnerAnswer: data.learnerAnswer,
        explanation: data.explanation,
        trueType: data.trueType,
        displayEventType: data.displayEventType,
      });
      setScenario((prev) =>
        prev
          ? {
              ...prev,
              trueType: data.trueType,
              displayEventType: data.displayEventType,
              isMixedPendingStep0: false,
            }
          : prev
      );
    });
  };

  const activeTrueType: TrueEventType | null = scenario?.trueType ?? null;
  const partAComplete = isPartAComplete(activeTrueType, graphState);

  // Next unfinished step for Hints
  const getNextUnfinishedStep = (): 0 | 1 | 2 => {
    if (scenario?.isMixedPendingStep0 && !step0Result) return 0;
    if (!partAComplete) return 1;
    return 2;
  };

  const handleRequestHint = () => {
    if (hintsUsedThisQuestion >= 2 || feedback || unscoredByWorkedSolution) return;
    const unfinishedStep = getNextUnfinishedStep();
    const completedStep1Text =
      unfinishedStep === 2 && activeTrueType
        ? formatStep1AnswerText(activeTrueType, graphState)
        : undefined;

    void runApiAction('Getting a hint...', async () => {
      const data = await postJson<{
        targetStep: 0 | 1 | 2;
        hint: string;
      }>('/api/coach/hint', {
        sessionId,
        unfinishedStep,
        completedStep1Text,
      });

      const stepNum =
        data.targetStep === 0 || data.targetStep === 1 || data.targetStep === 2
          ? data.targetStep
          : unfinishedStep;

      setHints((prev) => [...prev, { targetStep: stepNum, text: data.hint }]);
      setHintsUsedThisQuestion((prev) => prev + 1);
      setTally((prev) => ({
        ...prev,
        totalHintsUsed: prev.totalHintsUsed + 1,
      }));
    });
  };

  const handleRequestWorkedSolution = () => {
    if (workedSolution) return;
    const viewedBeforeAttempt = !feedback;

    void runApiAction('Loading worked solution...', async () => {
      const data = await postJson<WorkedSolutionData>('/api/coach/worked-solution', {
        sessionId,
      });

      setWorkedSolution(data);
      if (viewedBeforeAttempt) {
        setUnscoredByWorkedSolution(true);
        // Reveal true type in Mixed mode since question is now unscored
        setScenario((prev) =>
          prev
            ? {
                ...prev,
                trueType: data.trueType,
                displayEventType: data.trueTypeLabel,
                isMixedPendingStep0: false,
              }
            : prev
        );
      }

      setTally((prev) => ({
        ...prev,
        workedSolutionsViewedTotal: prev.workedSolutionsViewedTotal + 1,
        workedSolutionsViewedUnscored:
          prev.workedSolutionsViewedUnscored + (viewedBeforeAttempt ? 1 : 0),
      }));
    });
  };

  const handleSubmitAnswer = () => {
    if (!scenario || !activeTrueType || feedback || unscoredByWorkedSolution) return;

    if (!partAComplete) {
      setValidationError(
        activeTrueType === 'movement'
          ? 'Step 1 is missing: drag the dot along the demand or supply curve before submitting.'
          : activeTrueType === 'both_shifts'
            ? 'Step 1 is missing: shift both the demand and supply curves before submitting.'
            : 'Step 1 is missing: drag a curve on the graph before submitting.'
      );
      return;
    }

    if (!partBChoice) {
      setValidationError('Step 2 is missing: choose an option below the graph before submitting.');
      return;
    }

    setValidationError(null);
    const step1Text = formatStep1AnswerText(activeTrueType, graphState);
    const answerMessage = `Step 1: ${step1Text}. Step 2: ${partBChoice}.`;

    void runApiAction('Checking your answer...', async () => {
      const data = await postJson<FeedbackData>('/api/coach/submit', {
        sessionId,
        answerMessage,
      });

      setFeedback(data);

      // Record silent client-side tally
      const firstIncorrect = data.steps.find((s) => !s.correct)?.stepNumber ?? null;
      setTally((prev) => ({
        ...prev,
        records: [
          ...prev.records,
          {
            questionNumber,
            trueType: data.trueType,
            mode: scenario.mode,
            market: scenario.market,
            event: scenario.event,
            steps: data.steps,
            pointsEarned: data.totalEarned,
            pointsPossible: data.totalPossible,
            firstIncorrectStep: firstIncorrect,
            misconception: data.misconceptionCode,
            hintsUsed: hintsUsedThisQuestion,
          },
        ],
      }));
    });
  };

  const handleEndSession = () => {
    const tallySummaryText = buildTallyPromptText(tally);
    void runApiAction('Preparing your session summary...', async () => {
      const data = await postJson<SummaryModelResponse>('/api/coach/end-session', {
        sessionId,
        tallySummaryText,
      });
      setModelSummary(data);
      setView('summary');
    });
  };

  const handleStartNewSession = () => {
    setSessionId(createSessionId());
    setTally(EMPTY_TALLY);
    setModelSummary(null);
    setScenario(null);
    setQuestionNumber(0);
    resetQuestionState();
    setCoachNotice(null);
    setApiError(null);
    setView('start');
  };

  const handleAskCoach = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = askInput.trim();
    if (!trimmed || loading) return;

    void runApiAction('Asking Curve Coach...', async () => {
      const data = await postJson<{ message: string }>('/api/coach/ask', {
        sessionId,
        text: trimmed,
      });
      setCoachNotice(data.message);
      setAskInput('');
    });
  };

  const tallyStats = computeTallyStats(tally);
  const graphLocked =
    Boolean(feedback) || unscoredByWorkedSolution || Boolean(scenario?.isMixedPendingStep0);

  const renderInstructions = () => {
    if (!scenario || scenario.isMixedPendingStep0 || !activeTrueType) return null;

    if (scenario.mode === 'mixed') {
      return (
        <ol className="mt-2 space-y-1.5 text-sm leading-relaxed text-slate-700">
          <li>0. Identify the type of change (1 pt).</li>
          <li>1. Adjust the graph for that type (1 pt).</li>
          <li>2. Answer the multiple-choice question for that type (1 pt).</li>
        </ol>
      );
    }

    if (activeTrueType === 'movement') {
      return (
        <ol className="mt-2 space-y-1.5 text-sm leading-relaxed text-slate-700">
          <li>
            1. Drag the dot along the curve to show the change in the good&apos;s own price (1 pt).
          </li>
          <li>2. Choose the change in quantity (1 pt).</li>
        </ol>
      );
    }

    if (activeTrueType === 'one_shift') {
      return (
        <ol className="mt-2 space-y-1.5 text-sm leading-relaxed text-slate-700">
          <li>1. Drag the curve that shifts, in the correct direction (1 pt).</li>
          <li>2. Choose surplus or shortage at the original equilibrium price (1 pt).</li>
        </ol>
      );
    }

    return (
      <ol className="mt-2 space-y-1.5 text-sm leading-relaxed text-slate-700">
        <li>1. Drag both curves in the correct directions (1 pt).</li>
        <li>
          2. Choose the price/quantity outcome (1 pt). The outcome depends on the directions of the
          shifts, not their sizes.
        </li>
      </ol>
    );
  };

  const hintsForStep = (step: 0 | 1 | 2) => hints.filter((h) => h.targetStep === step);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Persistent Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6 min-w-0">
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              Curve Coach
            </span>

            {view !== 'start' && view !== 'summary' && (
              <div className="hidden md:flex items-center gap-2.5 text-xs font-medium text-slate-600 truncate">
                <span className="text-slate-900 font-semibold">{modeTitle(mode)}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">Question {questionNumber}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">Hints: {hintsUsedThisQuestion}/2</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono font-semibold text-teal-800 tabular-nums">
                  {tallyStats.totalPointsEarned} pts
                </span>
              </div>
            )}
          </div>

          {view !== 'start' && view !== 'summary' && (
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={loading}
                onClick={() => setView('new_mode')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                New mode
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={handleEndSession}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                End session
              </button>
            </div>
          )}
        </div>

        {/* Mobile metadata sub-line (compact, unboxed) */}
        {view !== 'start' && view !== 'summary' && (
          <div className="flex md:hidden items-center gap-2 border-t border-slate-100 px-4 py-1.5 text-xs text-slate-600 tabular-nums overflow-x-auto">
            <span className="font-semibold text-slate-800 whitespace-nowrap">{modeTitle(mode)}</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">Q{questionNumber}</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">Hints {hintsUsedThisQuestion}/2</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono font-semibold text-teal-800 whitespace-nowrap">
              {tallyStats.totalPointsEarned} pts
            </span>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        {/* Global Loading / API Error Banners */}
        {loading && (
          <div
            role="status"
            aria-live="polite"
            className="mb-5 flex items-center gap-2.5 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-sm font-medium text-teal-900"
          >
            <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
            <span>{loadingMessage}</span>
          </div>
        )}

        {apiError && (
          <div
            role="alert"
            className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
              <span>{apiError}</span>
            </div>
            <button
              type="button"
              onClick={handleRetry}
              className="rounded-md bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 whitespace-nowrap shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {/* VIEW: Start Screen or New Mode Screen */}
        {(view === 'start' || view === 'new_mode') && (
          <StartScreen
            difficulty={difficulty}
            onDifficultyChange={setDifficulty}
            onSelectMode={handleSelectMode}
            disabled={loading}
            isSwitchingMode={view === 'new_mode'}
            onCancelSwitch={() => setView('practice')}
          />
        )}

        {/* VIEW: Session Summary */}
        {view === 'summary' && modelSummary && (
          <SessionSummaryScreen
            tally={tally}
            modelSummary={modelSummary}
            onStartNewSession={handleStartNewSession}
          />
        )}

        {/* VIEW: Active Practice Question */}
        {view === 'practice' && scenario && (
          <div className="flex flex-col gap-6">
            {/* Two-Zone Sandbox Layout: Scenario & Controls | Interactive Graph */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              {/* Left / Top Zone: Scenario Panel + Step 0 / Part B + Hint & Worked Solution Controls */}
              <div className="flex flex-col gap-5 lg:col-span-5">
                {/* 1. SCENARIO PANEL (Four fields in strict order) */}
                <section
                  aria-label="Scenario"
                  className="rounded-xl border border-slate-200 bg-white p-6"
                >
                  <div className="text-xs font-semibold tracking-wide text-teal-800">
                    {scenario.displayEventType}
                  </div>

                  <h1 className="mt-2 font-display text-2xl font-bold text-slate-900">
                    {scenario.market}
                  </h1>

                  <p className="mt-3 text-base font-medium leading-relaxed text-slate-800">
                    {scenario.event}
                  </p>

                  {!scenario.isMixedPendingStep0 && (
                    <div className="mt-4 border-t border-slate-200 pt-4">
                      <div className="text-xs font-semibold text-slate-500">Your Task</div>
                      {renderInstructions()}
                    </div>
                  )}
                </section>

                {/* MIXED MODE GATING: Step 0 before reveal */}
                {scenario.isMixedPendingStep0 && (
                  <section
                    aria-label="Step 0: Identify the event type"
                    className="rounded-xl border border-slate-200 bg-white p-6"
                  >
                    <form onSubmit={handleCheckStep0}>
                      <h2 className="text-base font-semibold text-slate-900">
                        Step 0: Identify the event type
                      </h2>
                      <p className="mt-1 text-sm text-slate-600">
                        Decide what kind of change this event causes before adjusting the graph.
                      </p>

                      <div
                        role="radiogroup"
                        aria-label="Event type"
                        className="mt-4 flex flex-col gap-2.5"
                      >
                        {STEP0_OPTIONS.map((option) => {
                          const checked = step0Choice === option;
                          return (
                            <label
                              key={option}
                              className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-colors ${
                                checked
                                  ? 'border-teal-700 bg-teal-50/50 text-teal-950'
                                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                              }`}
                            >
                              <input
                                type="radio"
                                name="step0-type"
                                value={option}
                                checked={checked}
                                onChange={() => {
                                  setStep0Choice(option);
                                  setValidationError(null);
                                }}
                                className="h-4 w-4 accent-teal-700"
                              />
                              <span>{option}</span>
                            </label>
                          );
                        })}
                      </div>

                      {/* Hints for Step 0 */}
                      {hintsForStep(0).map((h, i) => (
                        <div
                          key={i}
                          className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950"
                        >
                          <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                          <span>{h.text}</span>
                        </div>
                      ))}

                      {validationError && (
                        <p role="alert" className="mt-3 text-sm font-medium text-rose-700">
                          {validationError}
                        </p>
                      )}

                      <div className="mt-5 flex flex-wrap items-center gap-3">
                        <button
                          type="submit"
                          disabled={loading}
                          className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          Check type
                        </button>
                      </div>
                    </form>
                  </section>
                )}

                {/* Step 0 Result Banner (shown in Mixed mode once Step 0 is answered) */}
                {step0Result && !feedback && (
                  <div
                    role="status"
                    className={`rounded-xl border p-4 text-sm ${
                      step0Result.correct
                        ? 'border-emerald-200 bg-emerald-50/60 text-emerald-950'
                        : 'border-rose-200 bg-rose-50/60 text-rose-950'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        {step0Result.correct ? (
                          <Check className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                        ) : (
                          <X className="h-4 w-4 text-rose-700" aria-hidden="true" />
                        )}
                        <span>
                          Step 0: {step0Result.correct ? 'Correct' : 'Incorrect'} —{' '}
                          {step0Result.displayEventType}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums">{step0Result.points}/1</span>
                    </div>
                    <p className="mt-1.5 leading-relaxed">{step0Result.explanation}</p>
                  </div>
                )}

                {/* 4. HINT & WORKED SOLUTION CONTROLS (always accessible during active question) */}
                {!feedback && !unscoredByWorkedSolution && (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={hintsUsedThisQuestion >= 2 || loading}
                      onClick={handleRequestHint}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <HelpCircle className="h-4 w-4 text-slate-600" aria-hidden="true" />
                      <span>Hint ({hintsUsedThisQuestion}/2)</span>
                    </button>

                    <button
                      type="button"
                      disabled={loading || Boolean(workedSolution)}
                      onClick={handleRequestWorkedSolution}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <BookOpen className="h-4 w-4 text-slate-600" aria-hidden="true" />
                      <span>Worked solution</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Right Zone: Interactive Graph (Part A) + Multiple-Choice Question (Part B) below it */}
              <div className="flex flex-col gap-5 lg:col-span-7">
                {scenario.isMixedPendingStep0 ? (
                  <div className="flex min-h-[340px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white/70 p-8 text-center">
                    <p className="font-display text-lg font-semibold text-slate-800">
                      Identify the event type first
                    </p>
                    <p className="mt-2 max-w-sm text-sm text-slate-500">
                      Complete Step 0 to unlock the supply and demand graph and Step 2 options.
                    </p>
                  </div>
                ) : (
                  <>
                    <section
                      aria-label="Step 1: Interactive supply and demand graph"
                      className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6"
                    >
                      <div className="mb-3 flex items-baseline justify-between gap-2">
                        <h2 className="text-base font-semibold text-slate-900">
                          Step 1: Graph
                        </h2>
                        <span className="font-mono text-xs text-slate-500 tabular-nums">1 pt</span>
                      </div>

                      <SupplyDemandGraph
                        graphState={graphState}
                        onChange={(next) => {
                          setGraphState(next);
                          if (validationError) setValidationError(null);
                        }}
                        trueType={activeTrueType}
                        locked={graphLocked}
                      />

                      {/* Hints for Step 1 */}
                      {hintsForStep(1).map((h, i) => (
                        <div
                          key={i}
                          className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950"
                        >
                          <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                          <span>{h.text}</span>
                        </div>
                      ))}
                    </section>

                    {/* 3. MULTIPLE-CHOICE QUESTION (Part B) — Below the graph, unlocked immediately */}
                    {activeTrueType && (
                      <section
                        aria-label="Step 2: Multiple-choice question"
                        className="rounded-xl border border-slate-200 bg-white p-6"
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <h2 className="text-base font-semibold text-slate-900">
                            Step 2: Choose the outcome
                          </h2>
                          <span className="font-mono text-xs text-slate-500 tabular-nums">1 pt</span>
                        </div>

                        {activeTrueType === 'one_shift' && (
                          <p className="mt-1 text-xs text-slate-600">
                            Measured at the original equilibrium price.
                          </p>
                        )}

                        <div
                          role="radiogroup"
                          aria-label="Multiple choice outcome"
                          className="mt-4 flex flex-col gap-2.5"
                        >
                          {PART_B_OPTIONS[activeTrueType].map((option) => {
                            const checked = partBChoice === option;
                            const disabled =
                              Boolean(feedback) || unscoredByWorkedSolution || loading;
                            return (
                              <label
                                key={option}
                                className={`flex min-h-[44px] items-center gap-3 rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-colors ${
                                  disabled
                                    ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400'
                                    : checked
                                      ? 'cursor-pointer border-teal-700 bg-teal-50/50 text-teal-950'
                                      : 'cursor-pointer border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name="part-b-choice"
                                  value={option}
                                  checked={checked}
                                  disabled={disabled}
                                  onChange={() => {
                                    setPartBChoice(option);
                                    setValidationError(null);
                                  }}
                                  className="h-4 w-4 accent-teal-700"
                                />
                                <span>{option}</span>
                              </label>
                            );
                          })}
                        </div>

                        {/* Hints for Step 2 */}
                        {hintsForStep(2).map((h, i) => (
                          <div
                            key={i}
                            className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950"
                          >
                            <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                            <span>{h.text}</span>
                          </div>
                        ))}

                        {validationError && (
                          <p role="alert" className="mt-3 text-sm font-medium text-rose-700">
                            {validationError}
                          </p>
                        )}

                        {/* Submit Button (only before feedback and before unscored worked solution) */}
                        {!feedback && !unscoredByWorkedSolution && (
                          <div className="mt-5">
                            <button
                              type="button"
                              aria-disabled={!partAComplete || !partBChoice || loading}
                              onClick={handleSubmitAnswer}
                              className={`w-full rounded-lg px-5 py-2.5 text-sm font-semibold transition-colors ${
                                partAComplete && partBChoice && !loading
                                  ? 'bg-teal-700 text-white hover:bg-teal-800'
                                  : 'cursor-not-allowed bg-slate-200 text-slate-500'
                              }`}
                            >
                              Submit answer
                            </button>
                          </div>
                        )}
                      </section>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* 5. FEEDBACK PANEL (only after submission) */}
            {feedback && (
              <FeedbackPanel
                feedback={feedback}
                mode={mode}
                learnerGraph={graphState}
                onNextQuestion={handleNextQuestion}
                onOpenWorkedSolution={handleRequestWorkedSolution}
                onNewMode={() => setView('new_mode')}
                onEndSession={handleEndSession}
                loading={loading}
                workedSolutionOpen={Boolean(workedSolution)}
              />
            )}

            {/* WORKED SOLUTION PANEL (when requested before attempt or after feedback) */}
            {workedSolution && (
              <section
                aria-label="Worked Solution (not scored)"
                className="rounded-xl border border-slate-200 bg-white p-6"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 pb-4">
                  <h2 className="font-display text-xl font-semibold text-slate-900">
                    Worked Solution (not scored)
                  </h2>
                  <span className="text-sm font-medium text-slate-600">
                    Type: <strong className="text-slate-900">{workedSolution.trueTypeLabel}</strong>
                  </span>
                </div>

                <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
                  <div className="lg:col-span-6">
                    {workedSolution.steps.length > 0 ? (
                      <ol className="flex flex-col gap-4">
                        {workedSolution.steps.map((s, idx) => (
                          <li
                            key={idx}
                            className="rounded-lg border border-slate-200 bg-slate-50/70 p-4"
                          >
                            <div className="text-sm font-semibold text-slate-900">
                              {s.stepLabel}: {s.answer}
                            </div>
                            <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                              {s.explanation}
                            </p>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <div className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-800">
                        {workedSolution.rawText}
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-6">
                    <SupplyDemandGraph
                      graphState={correctGraphToGraphState(workedSolution.correctGraph)}
                      trueType={workedSolution.trueType}
                      readOnly
                      locked
                      showNewEquilibriumMarker
                      title="Correct graph"
                    />
                  </div>
                </div>

                {/* Offer post-question navigation if opened before submitting an attempt */}
                {unscoredByWorkedSolution && !feedback && (
                  <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-5">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleNextQuestion}
                      className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      Next question
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => setView('new_mode')}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      New mode
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleEndSession}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      End session
                    </button>
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {/* Optional "Ask Curve Coach" out-of-scope box (shown during practice/start, not a chat thread) */}
        {view !== 'summary' && (
          <section
            aria-label="Ask Curve Coach"
            className="mt-10 border-t border-slate-200 pt-6"
          >
            <form
              onSubmit={handleAskCoach}
              className="flex flex-col gap-2 sm:flex-row sm:items-center"
            >
              <label
                htmlFor="ask-curve-coach-input"
                className="text-xs font-semibold text-slate-600 whitespace-nowrap shrink-0"
              >
                Ask Curve Coach
              </label>
              <div className="flex flex-1 items-center gap-2">
                <input
                  id="ask-curve-coach-input"
                  type="text"
                  value={askInput}
                  onChange={(e) => setAskInput(e.target.value)}
                  placeholder="Have a quick question about supply & demand?"
                  disabled={loading}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={loading || !askInput.trim()}
                  aria-label="Send question to Curve Coach"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ask</span>
                </button>
              </div>
            </form>

            {coachNotice && (
              <div
                role="status"
                className="mt-3 flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700"
              >
                <p>{coachNotice}</p>
                <button
                  type="button"
                  onClick={() => setCoachNotice(null)}
                  aria-label="Dismiss notice"
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
