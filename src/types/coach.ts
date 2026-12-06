export type PracticeMode = 'movement' | 'single' | 'double' | 'mixed';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type TrueEventType = 'movement' | 'one_shift' | 'both_shifts';
export type ShiftDirection = 'none' | 'left' | 'right';
export type DotCurve = 'demand' | 'supply' | null;
export type DotDirection = 'up' | 'down' | null;
export type MisconceptionCode = 'a' | 'b' | 'c' | 'd' | 'e';

export interface GraphState {
  /** Horizontal shift in normalized Q units [-2.0, 2.0]. 0 = no shift. */
  demandShiftValue: number;
  /** Horizontal shift in normalized Q units [-2.0, 2.0]. 0 = no shift. */
  supplyShiftValue: number;
  /** Dot position in normalized (q, p) coordinates [0..10]. Equilibrium is (5, 5). */
  dotQ: number;
  dotP: number;
  /** Which curve the dot is snapped to when moved from origin (null if at origin). */
  dotCurve: DotCurve;
  /** Whether dot moved up or down in price from original equilibrium (null if at origin). */
  dotDirection: DotDirection;
}

export interface CorrectGraphState {
  demandShift: ShiftDirection;
  supplyShift: ShiftDirection;
  dotCurve: DotCurve;
  dotDirection: DotDirection;
}

export const INITIAL_GRAPH_STATE: GraphState = {
  demandShiftValue: 0,
  supplyShiftValue: 0,
  dotQ: 5,
  dotP: 5,
  dotCurve: null,
  dotDirection: null,
};

export function getShiftDirection(val: number): ShiftDirection {
  if (val > 0.28) return 'right';
  if (val < -0.28) return 'left';
  return 'none';
}

export function correctGraphToGraphState(correct: CorrectGraphState): GraphState {
  const demandShiftValue =
    correct.demandShift === 'right' ? 1.65 : correct.demandShift === 'left' ? -1.65 : 0;
  const supplyShiftValue =
    correct.supplyShift === 'right' ? 1.65 : correct.supplyShift === 'left' ? -1.65 : 0;

  let dotQ = 5;
  let dotP = 5;
  if (correct.dotCurve === 'demand' && correct.dotDirection) {
    dotP = correct.dotDirection === 'up' ? 7.2 : 2.8;
    dotQ = 10 - dotP;
  } else if (correct.dotCurve === 'supply' && correct.dotDirection) {
    dotP = correct.dotDirection === 'up' ? 7.2 : 2.8;
    dotQ = dotP;
  }

  return {
    demandShiftValue,
    supplyShiftValue,
    dotQ,
    dotP,
    dotCurve: correct.dotCurve,
    dotDirection: correct.dotDirection,
  };
}

export function formatStep1AnswerText(trueType: TrueEventType, graph: GraphState): string {
  if (trueType === 'movement') {
    if (!graph.dotCurve || !graph.dotDirection) return '';
    return `Dot moved ${graph.dotDirection} along the ${graph.dotCurve} curve`;
  }

  const dDir = getShiftDirection(graph.demandShiftValue);
  const sDir = getShiftDirection(graph.supplyShiftValue);
  const parts: string[] = [];
  if (dDir !== 'none') parts.push(`Demand shifts ${dDir}`);
  if (sDir !== 'none') parts.push(`Supply shifts ${sDir}`);
  return parts.join(', ');
}

export function isPartAComplete(trueType: TrueEventType | null, graph: GraphState): boolean {
  if (!trueType) return false;
  if (trueType === 'movement') {
    return graph.dotCurve !== null && graph.dotDirection !== null;
  }
  const dDir = getShiftDirection(graph.demandShiftValue);
  const sDir = getShiftDirection(graph.supplyShiftValue);
  if (trueType === 'one_shift') {
    return dDir !== 'none' || sDir !== 'none';
  }
  return dDir !== 'none' && sDir !== 'none';
}

export interface ScenarioData {
  mode: PracticeMode;
  trueType: TrueEventType | null; // null in mixed mode until Step 0 is answered
  displayEventType: string;
  market: string;
  event: string;
  isMixedPendingStep0: boolean;
  rawText: string;
}

export interface Step0Result {
  correct: boolean;
  points: number;
  learnerAnswer: string;
  explanation: string;
  trueType: TrueEventType;
  displayEventType: string;
}

export interface FeedbackStep {
  stepNumber: number;
  title: string;
  correct: boolean;
  pointsEarned: number;
  pointsPossible: number;
  learnerAnswer: string;
  explanation: string;
  isFirstIncorrect: boolean;
  correctGivenEarlierError: boolean;
}

export interface FeedbackData {
  parseFailed: boolean;
  trueType: TrueEventType;
  trueTypeLabel: string;
  steps: FeedbackStep[];
  totalEarned: number;
  totalPossible: number;
  misconceptionCode: MisconceptionCode | null;
  misconceptionText: string | null;
  correctGraph: CorrectGraphState;
  rawText: string;
}

export interface WorkedSolutionData {
  trueType: TrueEventType;
  trueTypeLabel: string;
  steps: Array<{
    stepLabel: string;
    answer: string;
    explanation: string;
  }>;
  correctGraph: CorrectGraphState;
  rawText: string;
}

export interface QuestionRecord {
  questionNumber: number;
  trueType: TrueEventType;
  mode: PracticeMode;
  market: string;
  event: string;
  steps: FeedbackStep[];
  pointsEarned: number;
  pointsPossible: number;
  firstIncorrectStep: number | null;
  misconception: MisconceptionCode | null;
  hintsUsed: number;
}

export interface SessionTally {
  records: QuestionRecord[];
  totalHintsUsed: number;
  workedSolutionsViewedTotal: number;
  workedSolutionsViewedUnscored: number;
}

export interface SummaryModelResponse {
  conceptsHandledWell: string[];
  mostFrequentMisconception: {
    code: string;
    label: string;
    count: number;
    example: string;
  } | null;
  reviewPriorities: string[];
  closingSentence: string;
  rawText: string;
}

export const MODE_OPTIONS: Array<{
  id: PracticeMode;
  title: string;
  description: string;
}> = [
  {
    id: 'movement',
    title: 'Movement along a curve',
    description: 'The good’s own price changes. Move the point along demand or supply.',
  },
  {
    id: 'single',
    title: 'Single shift',
    description: 'One non-price shock shifts either demand or supply, creating a surplus or shortage.',
  },
  {
    id: 'double',
    title: 'Double shift',
    description: 'Two shocks shift both curves. Determine which variable is clear and which is indeterminate.',
  },
  {
    id: 'mixed',
    title: 'Mixed practice',
    description: 'You identify the question type yourself',
  },
];

export const PART_B_OPTIONS: Record<TrueEventType, string[]> = {
  movement: [
    'Quantity demanded increases',
    'Quantity demanded decreases',
    'Quantity supplied increases',
    'Quantity supplied decreases',
  ],
  one_shift: ['Surplus', 'Shortage'],
  both_shifts: [
    'Price indeterminate, quantity increases',
    'Price indeterminate, quantity decreases',
    'Price increases, quantity indeterminate',
    'Price decreases, quantity indeterminate',
  ],
};

export const MISCONCEPTION_LABELS: Record<MisconceptionCode, string> = {
  a: '(a) shifting the wrong curve',
  b: '(b) right curve, wrong direction',
  c: '(c) confusing a shift with movement along a curve',
  d: '(d) reversing surplus and shortage',
  e: '(e) forgetting that price or quantity is indeterminate when both curves shift',
};

export function modeTitle(mode: PracticeMode): string {
  switch (mode) {
    case 'movement':
      return 'Movement along a curve';
    case 'single':
      return 'Single shift';
    case 'double':
      return 'Double shift';
    case 'mixed':
      return 'Mixed practice';
  }
}

export function trueTypeLabel(t: TrueEventType): string {
  switch (t) {
    case 'movement':
      return 'Movement along a curve';
    case 'one_shift':
      return 'One curve shifts';
    case 'both_shifts':
      return 'Both curves shift';
  }
}
