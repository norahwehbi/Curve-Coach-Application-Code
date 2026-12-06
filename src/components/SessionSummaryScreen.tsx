import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { SessionTally, SummaryModelResponse } from '../types/coach';
import { buildPlainTextSummary, computeTallyStats } from '../utils/tally';

interface SessionSummaryScreenProps {
  tally: SessionTally;
  modelSummary: SummaryModelResponse;
  onStartNewSession: () => void;
}

export const SessionSummaryScreen: React.FC<SessionSummaryScreenProps> = ({
  tally,
  modelSummary,
  onStartNewSession,
}) => {
  const [copied, setCopied] = useState(false);
  const stats = computeTallyStats(tally);

  const handleCopy = async () => {
    const text = buildPlainTextSummary(tally, modelSummary);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback copy if clipboard API unavailable
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <section
      aria-label="Session summary"
      className="mx-auto w-full max-w-3xl py-6 sm:py-10"
    >
      <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="border-b border-slate-200 pb-5">
          <h1 className="font-display text-3xl font-bold text-slate-900">
            Session Summary
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 tabular-nums">
            Total score: {stats.totalPointsEarned}/{stats.totalPointsPossible} points across{' '}
            {tally.records.length} scored question{tally.records.length === 1 ? '' : 's'}
          </p>
        </div>

        {/* 1. Points score by problem type */}
        <div className="mt-6">
          <h2 className="text-base font-semibold text-slate-900">
            Points score by problem type
          </h2>

          <div className="mt-3 overflow-hidden rounded-lg border border-slate-200">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-4 py-2.5 font-medium">Problem type</th>
                  <th className="px-4 py-2.5 text-right font-medium">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {stats.byType.map((row) => (
                  <tr key={row.trueType}>
                    <td className="px-4 py-3 font-medium text-slate-900">{row.label}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-800 tabular-nums">
                      {row.attempts === 0
                        ? 'not attempted'
                        : `${row.pointsEarned}/${row.pointsPossible}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-700 tabular-nums">
            {stats.mixedCount > 0 && (
              <span>
                Step 0 type identification:{' '}
                <strong className="font-mono font-semibold text-slate-900">
                  {stats.step0Earned}/{stats.step0Possible}
                </strong>
              </span>
            )}
            <span>
              Hints used:{' '}
              <strong className="font-mono font-semibold text-slate-900">
                {tally.totalHintsUsed}
              </strong>
            </span>
            <span>
              Worked solutions viewed (unscored):{' '}
              <strong className="font-mono font-semibold text-slate-900">
                {tally.workedSolutionsViewedUnscored}
              </strong>
            </span>
          </div>
        </div>

        {/* 2. Concepts handled well */}
        <div className="mt-7 border-t border-slate-200 pt-6">
          <h2 className="text-base font-semibold text-slate-900">
            Concepts handled well
          </h2>
          {modelSummary.conceptsHandledWell.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">None yet</p>
          ) : (
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700">
              {modelSummary.conceptsHandledWell.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          )}
        </div>

        {/* 3. Most frequent misconception */}
        <div className="mt-7 border-t border-slate-200 pt-6">
          <h2 className="text-base font-semibold text-slate-900">
            Most frequent misconception
          </h2>
          {stats.mostFrequentMisconception ? (
            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              <div className="font-semibold">
                {stats.mostFrequentMisconception.label}
              </div>
              <div className="mt-1 text-amber-900 tabular-nums">
                Occurred {stats.mostFrequentMisconception.count} time
                {stats.mostFrequentMisconception.count === 1 ? '' : 's'} —{' '}
                {stats.mostFrequentMisconception.exampleQuestion}
              </div>
            </div>
          ) : (
            <p className="mt-2 text-sm text-slate-600">None observed</p>
          )}
        </div>

        {/* 4. Review priorities */}
        <div className="mt-7 border-t border-slate-200 pt-6">
          <h2 className="text-base font-semibold text-slate-900">Review priorities</h2>
          {modelSummary.reviewPriorities.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">
              Try a few Mixed practice questions to test identifying shifts versus movements along a curve.
            </p>
          ) : (
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700">
              {modelSummary.reviewPriorities.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          )}
        </div>

        {/* 5. One short encouraging closing sentence */}
        {modelSummary.closingSentence && (
          <p className="mt-7 border-t border-slate-200 pt-5 text-sm font-medium text-slate-800">
            {modelSummary.closingSentence}
          </p>
        )}

        {/* Buttons */}
        <div className="mt-7 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-6">
          <button
            type="button"
            onClick={onStartNewSession}
            className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            Start new session
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" aria-hidden="true" />
                <span>Copy summary</span>
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
};
