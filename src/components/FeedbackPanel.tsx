import React from 'react';
import { Check, X } from 'lucide-react';
import {
  correctGraphToGraphState,
  FeedbackData,
  GraphState,
  MISCONCEPTION_LABELS,
  PracticeMode,
  trueTypeLabel,
} from '../types/coach';
import { SupplyDemandGraph } from './SupplyDemandGraph';

interface FeedbackPanelProps {
  feedback: FeedbackData;
  mode: PracticeMode;
  learnerGraph: GraphState;
  onNextQuestion: () => void;
  onOpenWorkedSolution: () => void;
  onNewMode: () => void;
  onEndSession: () => void;
  loading?: boolean;
  workedSolutionOpen?: boolean;
}

export const FeedbackPanel: React.FC<FeedbackPanelProps> = ({
  feedback,
  mode,
  learnerGraph,
  onNextQuestion,
  onOpenWorkedSolution,
  onNewMode,
  onEndSession,
  loading = false,
  workedSolutionOpen = false,
}) => {
  const correctGraphState = correctGraphToGraphState(feedback.correctGraph);

  return (
    <section
      aria-label="Feedback"
      className="mt-6 rounded-xl border border-slate-200 bg-white p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900">Feedback</h2>
          {mode === 'mixed' && (
            <p className="mt-1 text-sm text-slate-600">
              True event type:{' '}
              <span className="font-semibold text-slate-900">
                {trueTypeLabel(feedback.trueType)}
              </span>
            </p>
          )}
        </div>

        {!feedback.parseFailed && (
          <div className="font-mono text-base font-semibold text-slate-900 tabular-nums">
            Question score: {feedback.totalEarned}/{feedback.totalPossible}
          </div>
        )}
      </div>

      {/* Fallback raw text if model reply could not be parsed into steps */}
      {feedback.parseFailed ? (
        <div className="mt-4 whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-800">
          {feedback.rawText}
        </div>
      ) : (
        <ol className="mt-5 flex flex-col gap-4">
          {feedback.steps.map((step) => (
            <li
              key={step.stepNumber}
              className={`rounded-lg border p-4 ${
                step.isFirstIncorrect
                  ? 'border-rose-300 bg-rose-50/40'
                  : step.correct
                    ? 'border-slate-200 bg-white'
                    : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-sm font-semibold text-slate-900">
                    Step {step.stepNumber}: {step.title}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1 text-xs font-semibold ${
                      step.correct ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {step.correct ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <X className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{step.correct ? 'Correct' : 'Incorrect'}</span>
                  </span>

                  {step.isFirstIncorrect && (
                    <span className="rounded bg-rose-700 px-2 py-0.5 text-xs font-semibold text-white">
                      Start here
                    </span>
                  )}
                </div>

                <span className="font-mono text-sm font-semibold text-slate-800 tabular-nums">
                  {step.pointsEarned}/{step.pointsPossible}
                </span>
              </div>

              {step.learnerAnswer && (
                <div className="mt-2 text-sm text-slate-600">
                  Your answer:{' '}
                  <span className="font-medium text-slate-900">{step.learnerAnswer}</span>
                </div>
              )}

              {step.explanation && (
                <p className="mt-2 text-sm leading-relaxed text-slate-700">
                  {step.explanation}
                </p>
              )}

              {step.correctGivenEarlierError && (
                <p className="mt-2 text-xs font-semibold text-teal-800">
                  Correct given your earlier answer
                </p>
              )}
            </li>
          ))}
        </ol>
      )}

      {/* Misconception flag */}
      {feedback.misconceptionCode && (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <span className="font-semibold">Misconception: </span>
          <span>
            {MISCONCEPTION_LABELS[feedback.misconceptionCode]}
          </span>
        </div>
      )}

      {/* Side-by-side Your graph vs Correct graph */}
      <div className="mt-6 border-t border-slate-200 pt-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <SupplyDemandGraph
            graphState={learnerGraph}
            trueType={feedback.trueType}
            readOnly
            locked
            title="Your graph"
          />
          <SupplyDemandGraph
            graphState={correctGraphState}
            trueType={feedback.trueType}
            readOnly
            locked
            showNewEquilibriumMarker
            title="Correct graph"
          />
        </div>
      </div>

      {/* Action Buttons below feedback (no retry button) */}
      <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-5">
        <button
          type="button"
          disabled={loading}
          onClick={onNextQuestion}
          className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          Next question
        </button>
        {!workedSolutionOpen && (
          <button
            type="button"
            disabled={loading}
            onClick={onOpenWorkedSolution}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            Worked solution
          </button>
        )}
        <button
          type="button"
          disabled={loading}
          onClick={onNewMode}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          New mode
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={onEndSession}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          End session
        </button>
      </div>
    </section>
  );
};
