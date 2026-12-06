import {
  MISCONCEPTION_LABELS,
  MisconceptionCode,
  QuestionRecord,
  SessionTally,
  SummaryModelResponse,
  TrueEventType,
  trueTypeLabel,
} from '../types/coach';

export interface TypeBreakdown {
  trueType: TrueEventType;
  label: string;
  attempts: number;
  pointsEarned: number;
  pointsPossible: number;
}

export interface ComputedTallyStats {
  totalPointsEarned: number;
  totalPointsPossible: number;
  byType: TypeBreakdown[];
  mixedCount: number;
  step0Earned: number;
  step0Possible: number;
  mostFrequentMisconception: {
    code: MisconceptionCode;
    label: string;
    count: number;
    exampleQuestion: string;
  } | null;
}

export function computeTallyStats(tally: SessionTally): ComputedTallyStats {
  const types: TrueEventType[] = ['movement', 'one_shift', 'both_shifts'];
  const byType: TypeBreakdown[] = types.map((t) => {
    const matching = tally.records.filter((r) => r.trueType === t);
    return {
      trueType: t,
      label: trueTypeLabel(t),
      attempts: matching.length,
      pointsEarned: matching.reduce((sum, r) => sum + r.pointsEarned, 0),
      pointsPossible: matching.reduce((sum, r) => sum + r.pointsPossible, 0),
    };
  });

  const mixedRecords = tally.records.filter((r) => r.mode === 'mixed');
  let step0Earned = 0;
  let step0Possible = 0;
  for (const r of mixedRecords) {
    const s0 = r.steps.find((s) => s.stepNumber === 0);
    if (s0) {
      step0Earned += s0.pointsEarned;
      step0Possible += s0.pointsPossible;
    }
  }

  const miscCounts = new Map<MisconceptionCode, { count: number; example: string }>();
  for (const r of tally.records) {
    if (r.misconception) {
      const existing = miscCounts.get(r.misconception);
      if (existing) {
        existing.count += 1;
      } else {
        miscCounts.set(r.misconception, {
          count: 1,
          example: `Q${r.questionNumber} (${r.market}: ${r.event})`,
        });
      }
    }
  }

  let topMisc: ComputedTallyStats['mostFrequentMisconception'] = null;
  for (const [code, data] of miscCounts.entries()) {
    if (!topMisc || data.count > topMisc.count) {
      topMisc = {
        code,
        label: MISCONCEPTION_LABELS[code],
        count: data.count,
        exampleQuestion: data.example,
      };
    }
  }

  return {
    totalPointsEarned: tally.records.reduce((s, r) => s + r.pointsEarned, 0),
    totalPointsPossible: tally.records.reduce((s, r) => s + r.pointsPossible, 0),
    byType,
    mixedCount: mixedRecords.length,
    step0Earned,
    step0Possible,
    mostFrequentMisconception: topMisc,
  };
}

export function buildTallyPromptText(tally: SessionTally): string {
  const stats = computeTallyStats(tally);
  const lines: string[] = [];

  lines.push('Points score by problem type:');
  for (const row of stats.byType) {
    if (row.attempts === 0) {
      lines.push(`- ${row.label}: not attempted`);
    } else {
      lines.push(
        `- ${row.label}: ${row.pointsEarned}/${row.pointsPossible} points (${row.attempts} attempt${row.attempts === 1 ? '' : 's'})`
      );
    }
  }
  if (stats.mixedCount > 0) {
    lines.push(`- Step 0 type identification: ${stats.step0Earned}/${stats.step0Possible}`);
  }
  lines.push(`- Hints used: ${tally.totalHintsUsed}`);
  lines.push(`- Worked solutions viewed (unscored): ${tally.workedSolutionsViewedUnscored}`);

  lines.push('');
  lines.push('Question-by-question log:');
  if (tally.records.length === 0) {
    lines.push('No scored questions attempted.');
  } else {
    for (const r of tally.records) {
      const stepSummary = r.steps
        .map(
          (s) =>
            `Step ${s.stepNumber} (${s.title}): ${s.correct ? 'Correct' : 'Incorrect'} ${s.pointsEarned}/${s.pointsPossible}`
        )
        .join('; ');
      lines.push(
        `Q${r.questionNumber} [${trueTypeLabel(r.trueType)}, mode=${r.mode}] ${r.market} — "${r.event}" | Score: ${r.pointsEarned}/${r.pointsPossible} | ${stepSummary}${r.misconception ? ` | Misconception: ${MISCONCEPTION_LABELS[r.misconception]}` : ''}`
      );
    }
  }

  return lines.join('\n');
}

export function buildPlainTextSummary(
  tally: SessionTally,
  modelSummary: SummaryModelResponse
): string {
  const stats = computeTallyStats(tally);
  const lines: string[] = ['Curve Coach — Session Summary', ''];

  lines.push('Points score by problem type');
  for (const row of stats.byType) {
    lines.push(
      `- ${row.label}: ${row.attempts === 0 ? 'not attempted' : `${row.pointsEarned}/${row.pointsPossible}`}`
    );
  }
  if (stats.mixedCount > 0) {
    lines.push(`Step 0 type identification: ${stats.step0Earned}/${stats.step0Possible}`);
  }
  lines.push(`Hints used: ${tally.totalHintsUsed}`);
  lines.push(`Worked solutions viewed (unscored): ${tally.workedSolutionsViewedUnscored}`);
  lines.push('');

  lines.push('Concepts handled well');
  if (modelSummary.conceptsHandledWell.length === 0) {
    lines.push('- None yet');
  } else {
    for (const item of modelSummary.conceptsHandledWell) {
      lines.push(`- ${item}`);
    }
  }
  lines.push('');

  lines.push('Most frequent misconception');
  if (stats.mostFrequentMisconception) {
    const m = stats.mostFrequentMisconception;
    lines.push(`${m.label} — Occurred ${m.count} time${m.count === 1 ? '' : 's'} (${m.exampleQuestion})`);
  } else {
    lines.push('None observed');
  }
  lines.push('');

  lines.push('Review priorities');
  if (modelSummary.reviewPriorities.length === 0) {
    lines.push('- Continue practicing mixed scenarios to reinforce curve shifts vs. movements.');
  } else {
    for (const p of modelSummary.reviewPriorities) {
      lines.push(`- ${p}`);
    }
  }

  if (modelSummary.closingSentence) {
    lines.push('');
    lines.push(modelSummary.closingSentence);
  }

  return lines.join('\n');
}
