import React from 'react';
import { ArrowRight } from 'lucide-react';
import { Difficulty, MODE_OPTIONS, PracticeMode } from '../types/coach';

interface StartScreenProps {
  difficulty: Difficulty;
  onDifficultyChange: (d: Difficulty) => void;
  onSelectMode: (mode: PracticeMode) => void;
  disabled?: boolean;
  isSwitchingMode?: boolean;
  onCancelSwitch?: () => void;
}

const DIFFICULTIES: Array<{ id: Difficulty; label: string }> = [
  { id: 'easy', label: 'Easy' },
  { id: 'medium', label: 'Medium' },
  { id: 'hard', label: 'Hard' },
];

export const StartScreen: React.FC<StartScreenProps> = ({
  difficulty,
  onDifficultyChange,
  onSelectMode,
  disabled = false,
  isSwitchingMode = false,
  onCancelSwitch,
}) => {
  return (
    <section className="mx-auto w-full max-w-4xl py-6 sm:py-10">
      <div className="mb-8 flex flex-col gap-3">
        {isSwitchingMode && onCancelSwitch && (
          <div>
            <button
              type="button"
              onClick={onCancelSwitch}
              className="text-sm font-medium text-teal-800 hover:text-teal-900 underline underline-offset-4"
            >
              Back to current question
            </button>
          </div>
        )}
        <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
          {isSwitchingMode ? 'Choose a new practice mode' : 'Supply & demand practice'}
        </h1>
        <p className="max-w-2xl text-base leading-relaxed text-slate-600">
          {isSwitchingMode
            ? 'Your running points and session progress stay intact. Pick your next mode below.'
            : 'Work through one market scenario at a time. Adjust the graph, interpret the outcome, and receive step-by-step feedback.'}
        </p>
      </div>

      {/* Optional Difficulty Selector */}
      <div className="mb-7 flex flex-wrap items-center gap-4">
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-semibold text-slate-800">Difficulty</span>
          <span className="text-xs text-slate-500">Optional</span>
        </div>
        <div
          role="radiogroup"
          aria-label="Difficulty level (optional)"
          className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-1"
        >
          {DIFFICULTIES.map((item) => {
            const active = difficulty === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                onClick={() => onDifficultyChange(item.id)}
                className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Four Mode Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {MODE_OPTIONS.map((mode) => (
          <button
            key={mode.id}
            type="button"
            disabled={disabled}
            onClick={() => onSelectMode(mode.id)}
            className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 text-left transition-colors hover:border-teal-700 hover:bg-teal-50/30 disabled:opacity-50"
          >
            <div>
              <h2 className="font-display text-xl font-semibold text-slate-900 group-hover:text-teal-900">
                {mode.title}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                {mode.description}
              </p>
            </div>
            <div className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-teal-800">
              <span>Start practice</span>
              <ArrowRight
                className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </div>
          </button>
        ))}
      </div>
    </section>
  );
};
