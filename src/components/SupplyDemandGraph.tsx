import React, { useCallback, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  DotCurve,
  DotDirection,
  getShiftDirection,
  GraphState,
  INITIAL_GRAPH_STATE,
  TrueEventType,
} from '../types/coach';

interface SupplyDemandGraphProps {
  graphState: GraphState;
  onChange?: (next: GraphState) => void;
  trueType: TrueEventType | null;
  locked?: boolean;
  readOnly?: boolean;
  title?: string;
  showNewEquilibriumMarker?: boolean;
}

const SVG_WIDTH = 520;
const SVG_HEIGHT = 400;
const MARGIN = { top: 30, right: 38, bottom: 52, left: 62 };
const PLOT_W = SVG_WIDTH - MARGIN.left - MARGIN.right;
const PLOT_H = SVG_HEIGHT - MARGIN.top - MARGIN.bottom;

const MAX_SHIFT = 2.0;
const SHIFT_DEADZONE = 0.28;
const KEYBOARD_SHIFT_STEP = 1.5;

const CURVE_MIN_Q = 1.4;
const CURVE_MAX_Q = 8.6;
const DOT_MIN_P = 1.8;
const DOT_MAX_P = 8.2;

function toSvgX(q: number): number {
  return MARGIN.left + (q / 10) * PLOT_W;
}

function toSvgY(p: number): number {
  return MARGIN.top + PLOT_H - (p / 10) * PLOT_H;
}

function fromSvgX(x: number): number {
  return ((x - MARGIN.left) / PLOT_W) * 10;
}

function fromSvgY(y: number): number {
  return ((MARGIN.top + PLOT_H - y) / PLOT_H) * 10;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

const MIN_BOUND_Q = 0.55;
const MAX_BOUND_Q = 9.35;

function shiftedQBounds(shift: number): { q1: number; q2: number } {
  if (shift >= 0) {
    const t = shift / MAX_SHIFT;
    const q1 = CURVE_MIN_Q + shift;
    const q2 = CURVE_MAX_Q + t * (MAX_BOUND_Q - CURVE_MAX_Q);
    return { q1, q2 };
  }
  const t = Math.abs(shift) / MAX_SHIFT;
  const q1 = CURVE_MIN_Q - t * (CURVE_MIN_Q - MIN_BOUND_Q);
  const q2 = CURVE_MAX_Q + shift;
  return { q1, q2 };
}

function demandEndpoints(shift: number) {
  const { q1, q2 } = shiftedQBounds(shift);
  const p1 = 10 + shift - q1;
  const p2 = 10 + shift - q2;
  return { q1, p1, q2, p2 };
}

function supplyEndpoints(shift: number) {
  const { q1, q2 } = shiftedQBounds(shift);
  const p1 = q1 - shift;
  const p2 = q2 - shift;
  return { q1, p1, q2, p2 };
}

type DragTarget = 'demand' | 'supply' | 'dot' | null;

export const SupplyDemandGraph: React.FC<SupplyDemandGraphProps> = ({
  graphState,
  onChange,
  trueType,
  locked = false,
  readOnly = false,
  title,
  showNewEquilibriumMarker = false,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragTarget, setDragTarget] = useState<DragTarget>(null);
  const dragStartRef = useRef<{
    startQ: number;
    initialShift: number;
  } | null>(null);
  const [activeKeyboardCurve, setActiveKeyboardCurve] = useState<'demand' | 'supply'>('supply');
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');

  const isInteractive = !locked && !readOnly && trueType !== null && Boolean(onChange);
  const canDragCurves = isInteractive && (trueType === 'one_shift' || trueType === 'both_shifts');
  const isMovementMode = trueType === 'movement';

  const demandDir = getShiftDirection(graphState.demandShiftValue);
  const supplyDir = getShiftDirection(graphState.supplyShiftValue);
  const bothCurvesShifted = demandDir !== 'none' && supplyDir !== 'none';
  const showSingleCurveNote = !readOnly && trueType === 'one_shift' && bothCurvesShifted;

  const demandMoved = demandDir !== 'none';
  const supplyMoved = supplyDir !== 'none';
  const dotMovedFromOrigin =
    graphState.dotCurve !== null && graphState.dotDirection !== null;

  const getSvgCoords = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { q: 5, p: 5 };
    const rect = svg.getBoundingClientRect();
    const scaleX = SVG_WIDTH / rect.width;
    const scaleY = SVG_HEIGHT / rect.height;
    const svgX = (clientX - rect.left) * scaleX;
    const svgY = (clientY - rect.top) * scaleY;
    return {
      q: fromSvgX(svgX),
      p: fromSvgY(svgY),
    };
  }, []);

  const snapDotToCurves = useCallback(
    (qRaw: number, pRaw: number, dShift: number, sShift: number): Partial<GraphState> => {
      // Check proximity to original equilibrium (5,5)
      const distOrigin = Math.hypot(qRaw - 5, pRaw - 5);
      if (distOrigin < 0.48 && dShift === 0 && sShift === 0) {
        return {
          dotQ: 5,
          dotP: 5,
          dotCurve: null,
          dotDirection: null,
        };
      }

      // If in shift exploration mode and curves are shifted, allow free exploration or curve snap
      if (!isMovementMode && (dShift !== 0 || sShift !== 0)) {
        const clampedQ = clamp(qRaw, 1.2, 8.8);
        const clampedP = clamp(pRaw, 1.2, 8.8);
        return {
          dotQ: clampedQ,
          dotP: clampedP,
          dotCurve: null,
          dotDirection: clampedP > 5.3 ? 'up' : clampedP < 4.7 ? 'down' : null,
        };
      }

      // Snap to nearest of Demand (P = 10 - Q) or Supply (P = Q)
      // Perpendicular distance to P = 10 - Q is |Q + P - 10| / sqrt(2)
      // Perpendicular distance to P = Q is |Q - P| / sqrt(2)
      const distDemand = Math.abs(qRaw + pRaw - 10) / Math.SQRT2;
      const distSupply = Math.abs(qRaw - pRaw) / Math.SQRT2;

      const chosenCurve: DotCurve = distDemand <= distSupply ? 'demand' : 'supply';

      // Project onto chosen line:
      // For Demand (Q + P = 10): t = (P - Q + 10) / 2 -> P = clamp(...)
      // For Supply (P = Q): P = (Q + P) / 2
      const projectedP =
        chosenCurve === 'demand'
          ? clamp((pRaw - qRaw + 10) / 2, DOT_MIN_P, DOT_MAX_P)
          : clamp((qRaw + pRaw) / 2, DOT_MIN_P, DOT_MAX_P);

      if (Math.abs(projectedP - 5) < 0.42) {
        return {
          dotQ: 5,
          dotP: 5,
          dotCurve: null,
          dotDirection: null,
        };
      }

      const finalQ = chosenCurve === 'demand' ? 10 - projectedP : projectedP;
      const dotDirection: DotDirection = projectedP > 5 ? 'up' : 'down';

      return {
        dotQ: finalQ,
        dotP: projectedP,
        dotCurve: chosenCurve,
        dotDirection,
      };
    },
    [isMovementMode]
  );

  const handlePointerDownCurve = (
    curve: 'demand' | 'supply',
    e: React.PointerEvent<SVGElement>
  ) => {
    if (!canDragCurves) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const { q } = getSvgCoords(e.clientX, e.clientY);
    setDragTarget(curve);
    dragStartRef.current = {
      startQ: q,
      initialShift:
        curve === 'demand' ? graphState.demandShiftValue : graphState.supplyShiftValue,
    };
  };

  const handlePointerDownDot = (e: React.PointerEvent<SVGElement>) => {
    if (!isInteractive) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragTarget('dot');
    dragStartRef.current = null;
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragTarget || !onChange || !isInteractive) return;
    const { q, p } = getSvgCoords(e.clientX, e.clientY);

    if (dragTarget === 'demand' && dragStartRef.current) {
      const delta = q - dragStartRef.current.startQ;
      const nextShift = clamp(
        dragStartRef.current.initialShift + delta,
        -MAX_SHIFT,
        MAX_SHIFT
      );
      onChange({ ...graphState, demandShiftValue: nextShift });
    } else if (dragTarget === 'supply' && dragStartRef.current) {
      const delta = q - dragStartRef.current.startQ;
      const nextShift = clamp(
        dragStartRef.current.initialShift + delta,
        -MAX_SHIFT,
        MAX_SHIFT
      );
      onChange({ ...graphState, supplyShiftValue: nextShift });
    } else if (dragTarget === 'dot') {
      const patch = snapDotToCurves(
        q,
        p,
        graphState.demandShiftValue,
        graphState.supplyShiftValue
      );
      onChange({ ...graphState, ...patch });
    }
  };

  const handlePointerUp = () => {
    if (!dragTarget || !onChange) {
      setDragTarget(null);
      return;
    }

    if (dragTarget === 'demand') {
      const snapped =
        Math.abs(graphState.demandShiftValue) < SHIFT_DEADZONE
          ? 0
          : graphState.demandShiftValue;
      const next = { ...graphState, demandShiftValue: snapped };
      onChange(next);
      const dir = getShiftDirection(snapped);
      setLiveAnnouncement(
        dir === 'none'
          ? 'Demand curve returned to original position.'
          : `Demand curve shifted ${dir} (${dir === 'right' ? 'increase' : 'decrease'}).`
      );
    } else if (dragTarget === 'supply') {
      const snapped =
        Math.abs(graphState.supplyShiftValue) < SHIFT_DEADZONE
          ? 0
          : graphState.supplyShiftValue;
      const next = { ...graphState, supplyShiftValue: snapped };
      onChange(next);
      const dir = getShiftDirection(snapped);
      setLiveAnnouncement(
        dir === 'none'
          ? 'Supply curve returned to original position.'
          : `Supply curve shifted ${dir} (${dir === 'right' ? 'increase' : 'decrease'}).`
      );
    } else if (dragTarget === 'dot') {
      if (graphState.dotCurve && graphState.dotDirection) {
        setLiveAnnouncement(
          `Dot moved ${graphState.dotDirection} along the ${graphState.dotCurve} curve.`
        );
      } else {
        setLiveAnnouncement('Dot at original equilibrium.');
      }
    }

    setDragTarget(null);
    dragStartRef.current = null;
  };

  // Click directly on a curve in movement mode to snap dot there
  const handleCurveClickInMovement = (
    curve: 'demand' | 'supply',
    e: React.MouseEvent<SVGElement>
  ) => {
    if (!isInteractive || !isMovementMode || !onChange) return;
    const { q, p } = getSvgCoords(e.clientX, e.clientY);
    const projectedP =
      curve === 'demand'
        ? clamp((p - q + 10) / 2, DOT_MIN_P, DOT_MAX_P)
        : clamp((q + p) / 2, DOT_MIN_P, DOT_MAX_P);
    if (Math.abs(projectedP - 5) < 0.42) {
      onChange({ ...graphState, dotQ: 5, dotP: 5, dotCurve: null, dotDirection: null });
      setLiveAnnouncement('Dot returned to original equilibrium.');
      return;
    }
    const finalQ = curve === 'demand' ? 10 - projectedP : projectedP;
    const dir: DotDirection = projectedP > 5 ? 'up' : 'down';
    setActiveKeyboardCurve(curve);
    onChange({
      ...graphState,
      dotQ: finalQ,
      dotP: projectedP,
      dotCurve: curve,
      dotDirection: dir,
    });
    setLiveAnnouncement(`Dot moved ${dir} along the ${curve} curve.`);
  };

  // Keyboard support for shifting curves
  const handleCurveKeyDown = (
    curve: 'demand' | 'supply',
    e: React.KeyboardEvent<SVGElement>
  ) => {
    if (!canDragCurves || !onChange) return;
    const current =
      curve === 'demand' ? graphState.demandShiftValue : graphState.supplyShiftValue;
    let next = current;

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      next = current > SHIFT_DEADZONE ? 0 : -KEYBOARD_SHIFT_STEP;
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      next = current < -SHIFT_DEADZONE ? 0 : KEYBOARD_SHIFT_STEP;
    } else if (e.key === 'Home' || e.key === '0' || e.key === 'Backspace') {
      e.preventDefault();
      next = 0;
    } else {
      return;
    }

    const updated =
      curve === 'demand'
        ? { ...graphState, demandShiftValue: next }
        : { ...graphState, supplyShiftValue: next };
    onChange(updated);
    const dir = getShiftDirection(next);
    const label = curve === 'demand' ? 'Demand' : 'Supply';
    setLiveAnnouncement(
      dir === 'none'
        ? `${label} returned to original position.`
        : `${label} shifted ${dir} (${dir === 'right' ? 'increase' : 'decrease'}).`
    );
  };

  // Keyboard support for moving dot
  const handleDotKeyDown = (e: React.KeyboardEvent<SVGElement>) => {
    if (!isInteractive || !onChange) return;

    const currentCurve: 'demand' | 'supply' =
      graphState.dotCurve ?? activeKeyboardCurve;

    if (e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      setActiveKeyboardCurve('demand');
      if (graphState.dotDirection) {
        const nextP = graphState.dotP;
        const nextQ = 10 - nextP;
        onChange({ ...graphState, dotCurve: 'demand', dotQ: nextQ, dotP: nextP });
        setLiveAnnouncement(`Dot moved ${graphState.dotDirection} along the demand curve.`);
      } else {
        setLiveAnnouncement('Selected demand curve for dot movement. Use Up or Down arrow.');
      }
      return;
    }

    if (e.key === 's' || e.key === 'S') {
      e.preventDefault();
      setActiveKeyboardCurve('supply');
      if (graphState.dotDirection) {
        const nextP = graphState.dotP;
        const nextQ = nextP;
        onChange({ ...graphState, dotCurve: 'supply', dotQ: nextQ, dotP: nextP });
        setLiveAnnouncement(`Dot moved ${graphState.dotDirection} along the supply curve.`);
      } else {
        setLiveAnnouncement('Selected supply curve for dot movement. Use Up or Down arrow.');
      }
      return;
    }

    if (e.key === 'Home' || e.key === '0' || e.key === 'Backspace') {
      e.preventDefault();
      onChange({ ...graphState, dotQ: 5, dotP: 5, dotCurve: null, dotDirection: null });
      setLiveAnnouncement('Dot returned to original equilibrium.');
      return;
    }

    let deltaP = 0;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      deltaP = 1.8;
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      deltaP = -1.8;
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      deltaP = currentCurve === 'demand' ? 1.8 : -1.8;
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      deltaP = currentCurve === 'demand' ? -1.8 : 1.8;
    } else {
      return;
    }

    let nextP: number;
    if (graphState.dotP === 5) {
      nextP = 5 + deltaP;
    } else if ((graphState.dotP > 5 && deltaP < 0) || (graphState.dotP < 5 && deltaP > 0)) {
      nextP = 5;
    } else {
      nextP = clamp(graphState.dotP + deltaP * 0.5, DOT_MIN_P, DOT_MAX_P);
    }

    if (Math.abs(nextP - 5) < 0.42) {
      onChange({ ...graphState, dotQ: 5, dotP: 5, dotCurve: null, dotDirection: null });
      setLiveAnnouncement('Dot returned to original equilibrium.');
      return;
    }

    nextP = clamp(nextP, DOT_MIN_P, DOT_MAX_P);
    const nextQ = currentCurve === 'demand' ? 10 - nextP : nextP;
    const dir: DotDirection = nextP > 5 ? 'up' : 'down';
    onChange({
      ...graphState,
      dotQ: nextQ,
      dotP: nextP,
      dotCurve: currentCurve,
      dotDirection: dir,
    });
    setLiveAnnouncement(`Dot moved ${dir} along the ${currentCurve} curve.`);
  };

  const handleReset = () => {
    if (!isInteractive || !onChange) return;
    onChange(INITIAL_GRAPH_STATE);
    setLiveAnnouncement('Graph reset to original equilibrium.');
  };

  // Curve coordinates
  const dOrig = demandEndpoints(0);
  const dCurr = demandEndpoints(graphState.demandShiftValue);
  const sOrig = supplyEndpoints(0);
  const sCurr = supplyEndpoints(graphState.supplyShiftValue);

  // New equilibrium intersection (for read-only Correct Graph when shifts occur)
  // Demand: P = 10 - (Q - dShift) -> P = 10 + dShift - Q
  // Supply: P = Q - sShift
  // Intersection: 2Q = 10 + dShift + sShift => Q* = 5 + (dShift + sShift)/2, P* = Q* - sShift
  const newEqQ = 5 + (graphState.demandShiftValue + graphState.supplyShiftValue) / 2;
  const newEqP = newEqQ - graphState.supplyShiftValue;
  const hasAnyShift = demandMoved || supplyMoved;

  // Live text readout
  const readoutText = useMemo(() => {
    if (trueType === 'movement') {
      if (graphState.dotCurve && graphState.dotDirection) {
        const curveName = graphState.dotCurve === 'demand' ? 'demand' : 'supply';
        return `Dot: moved ${graphState.dotDirection} along ${curveName}`;
      }
      return 'Dot: at original equilibrium (no movement yet)';
    }

    const dText =
      demandDir === 'none'
        ? 'Demand: no shift'
        : `Demand: shifted ${demandDir} (${demandDir === 'right' ? 'increase' : 'decrease'})`;
    const sText =
      supplyDir === 'none'
        ? 'Supply: no shift'
        : `Supply: shifted ${supplyDir} (${supplyDir === 'right' ? 'increase' : 'decrease'})`;

    if (dotMovedFromOrigin) {
      return `${dText} · ${sText} · Exploration dot moved (ungraded)`;
    }
    return `${dText} · ${sText}`;
  }, [trueType, demandDir, supplyDir, graphState.dotCurve, graphState.dotDirection, dotMovedFromOrigin]);

  return (
    <div className="flex flex-col gap-3">
      {title && (
        <div className="text-sm font-semibold text-slate-900">{title}</div>
      )}

      {/* Curve Legend — color + line style + label */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-5">
          <span className="inline-flex items-center gap-2 font-medium text-slate-800">
            <svg width="26" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="26" y2="4" stroke="#1D4ED8" strokeWidth="3" />
            </svg>
            Demand (D, solid)
          </span>
          <span className="inline-flex items-center gap-2 font-medium text-slate-800">
            <svg width="26" height="8" aria-hidden="true">
              <line
                x1="0"
                y1="4"
                x2="26"
                y2="4"
                stroke="#C2410C"
                strokeWidth="3"
                strokeDasharray="7 4"
              />
            </svg>
            Supply (S, dashed)
          </span>
        </div>

        {isInteractive && (
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset graph
          </button>
        )}
      </div>

      {/* Main SVG Plot */}
      <div className="relative rounded-xl border border-slate-200 bg-white p-2">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
          className="w-full h-auto select-none touch-none"
          role="img"
          aria-label={`Supply and demand graph. ${readoutText}`}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <defs>
            <marker
              id="shift-arrow-demand"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#1D4ED8" />
            </marker>
            <marker
              id="shift-arrow-supply"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#C2410C" />
            </marker>
          </defs>

          {/* Subtle background grid */}
          {[2, 4, 6, 8].map((v) => (
            <g key={v}>
              <line
                x1={toSvgX(v)}
                y1={MARGIN.top}
                x2={toSvgX(v)}
                y2={MARGIN.top + PLOT_H}
                stroke="#F1F5F9"
                strokeWidth="1"
              />
              <line
                x1={MARGIN.left}
                y1={toSvgY(v)}
                x2={MARGIN.left + PLOT_W}
                y2={toSvgY(v)}
                stroke="#F1F5F9"
                strokeWidth="1"
              />
            </g>
          ))}

          {/* Axes */}
          <line
            x1={MARGIN.left}
            y1={MARGIN.top}
            x2={MARGIN.left}
            y2={MARGIN.top + PLOT_H}
            stroke="#334155"
            strokeWidth="2"
          />
          <line
            x1={MARGIN.left}
            y1={MARGIN.top + PLOT_H}
            x2={MARGIN.left + PLOT_W}
            y2={MARGIN.top + PLOT_H}
            stroke="#334155"
            strokeWidth="2"
          />

          {/* Axis Labels */}
          <text
            x={MARGIN.left - 18}
            y={MARGIN.top + 10}
            textAnchor="middle"
            className="fill-slate-800 text-[15px] font-bold"
          >
            P
          </text>
          <text
            x={MARGIN.left + PLOT_W - 6}
            y={MARGIN.top + PLOT_H + 24}
            textAnchor="end"
            className="fill-slate-800 text-[15px] font-bold"
          >
            Q
          </text>
          <text
            x={MARGIN.left - 10}
            y={MARGIN.top + PLOT_H + 18}
            textAnchor="end"
            className="fill-slate-400 text-[12px]"
          >
            0
          </text>

          {/* Original Equilibrium Guide Lines & Marker (Fixed, Never Moves) */}
          <g aria-hidden="true">
            <line
              x1={MARGIN.left}
              y1={toSvgY(5)}
              x2={toSvgX(5)}
              y2={toSvgY(5)}
              stroke="#94A3B8"
              strokeWidth="1.25"
              strokeDasharray="4 4"
            />
            <line
              x1={toSvgX(5)}
              y1={toSvgY(5)}
              x2={toSvgX(5)}
              y2={MARGIN.top + PLOT_H}
              stroke="#94A3B8"
              strokeWidth="1.25"
              strokeDasharray="4 4"
            />
            <text
              x={MARGIN.left - 10}
              y={toSvgY(5) + 4}
              textAnchor="end"
              className="fill-slate-500 text-[12px] font-medium"
            >
              P₁
            </text>
            <text
              x={toSvgX(5)}
              y={MARGIN.top + PLOT_H + 18}
              textAnchor="middle"
              className="fill-slate-500 text-[12px] font-medium"
            >
              Q₁
            </text>
            <circle
              cx={toSvgX(5)}
              cy={toSvgY(5)}
              r="5.5"
              fill="#FFFFFF"
              stroke="#64748B"
              strokeWidth="1.75"
            />
            <text
              x={toSvgX(5) + 10}
              y={toSvgY(5) - 9}
              className="fill-slate-500 text-[11px] font-medium"
            >
              Original equilibrium
            </text>
          </g>

          {/* Ghost Original Demand (shown when shifted) */}
          {demandMoved && (
            <g opacity="0.4">
              <line
                x1={toSvgX(dOrig.q1)}
                y1={toSvgY(dOrig.p1)}
                x2={toSvgX(dOrig.q2)}
                y2={toSvgY(dOrig.p2)}
                stroke="#1D4ED8"
                strokeWidth="2"
                strokeDasharray="3 4"
              />
              <text
                x={toSvgX(dOrig.q2) + 6}
                y={toSvgY(dOrig.p2) + 4}
                className="fill-blue-700 text-[12px] font-semibold"
              >
                D₁
              </text>
              {/* Directional arrow */}
              <line
                x1={toSvgX(7.1)}
                y1={toSvgY(2.9)}
                x2={toSvgX(7.1 + graphState.demandShiftValue * 0.85)}
                y2={toSvgY(2.9)}
                stroke="#1D4ED8"
                strokeWidth="2"
                markerEnd="url(#shift-arrow-demand)"
              />
            </g>
          )}

          {/* Ghost Original Supply (shown when shifted) */}
          {supplyMoved && (
            <g opacity="0.4">
              <line
                x1={toSvgX(sOrig.q1)}
                y1={toSvgY(sOrig.p1)}
                x2={toSvgX(sOrig.q2)}
                y2={toSvgY(sOrig.p2)}
                stroke="#C2410C"
                strokeWidth="2"
                strokeDasharray="3 4"
              />
              <text
                x={toSvgX(sOrig.q2) + 6}
                y={toSvgY(sOrig.p2) + 4}
                className="fill-orange-700 text-[12px] font-semibold"
              >
                S₁
              </text>
              {/* Directional arrow */}
              <line
                x1={toSvgX(7.1)}
                y1={toSvgY(7.1)}
                x2={toSvgX(7.1 + graphState.supplyShiftValue * 0.85)}
                y2={toSvgY(7.1)}
                stroke="#C2410C"
                strokeWidth="2"
                markerEnd="url(#shift-arrow-supply)"
              />
            </g>
          )}

          {/* Active Demand Curve (Solid Blue) */}
          <g
            tabIndex={canDragCurves ? 0 : undefined}
            role={canDragCurves ? 'slider' : undefined}
            aria-label={
              canDragCurves
                ? `Demand curve. Currently ${demandDir === 'none' ? 'at original position' : `shifted ${demandDir}`}. Use Left and Right arrow keys to shift.`
                : undefined
            }
            aria-valuetext={
              demandDir === 'none' ? 'No shift' : `Shifted ${demandDir}`
            }
            onKeyDown={(e) => handleCurveKeyDown('demand', e)}
            onPointerDown={(e) => handlePointerDownCurve('demand', e)}
            onClick={(e) => handleCurveClickInMovement('demand', e)}
            className={
              canDragCurves
                ? 'cursor-ew-resize focus:outline-none'
                : isInteractive && isMovementMode
                  ? 'cursor-pointer'
                  : ''
            }
          >
            {/* Invisible wider hit target for touch & mouse */}
            <line
              x1={toSvgX(dCurr.q1)}
              y1={toSvgY(dCurr.p1)}
              x2={toSvgX(dCurr.q2)}
              y2={toSvgY(dCurr.p2)}
              stroke="transparent"
              strokeWidth="24"
            />
            <line
              x1={toSvgX(dCurr.q1)}
              y1={toSvgY(dCurr.p1)}
              x2={toSvgX(dCurr.q2)}
              y2={toSvgY(dCurr.p2)}
              stroke="#1D4ED8"
              strokeWidth={dragTarget === 'demand' ? 4 : 3}
              strokeLinecap="round"
            />
            <text
              x={toSvgX(dCurr.q2) + 7}
              y={toSvgY(dCurr.p2) + 5}
              className="fill-blue-700 text-[14px] font-bold"
            >
              {demandMoved ? 'D₂' : 'D'}
            </text>
          </g>

          {/* Active Supply Curve (Long-Dashed Burnt Orange) */}
          <g
            tabIndex={canDragCurves ? 0 : undefined}
            role={canDragCurves ? 'slider' : undefined}
            aria-label={
              canDragCurves
                ? `Supply curve. Currently ${supplyDir === 'none' ? 'at original position' : `shifted ${supplyDir}`}. Use Left and Right arrow keys to shift.`
                : undefined
            }
            aria-valuetext={
              supplyDir === 'none' ? 'No shift' : `Shifted ${supplyDir}`
            }
            onKeyDown={(e) => handleCurveKeyDown('supply', e)}
            onPointerDown={(e) => handlePointerDownCurve('supply', e)}
            onClick={(e) => handleCurveClickInMovement('supply', e)}
            className={
              canDragCurves
                ? 'cursor-ew-resize focus:outline-none'
                : isInteractive && isMovementMode
                  ? 'cursor-pointer'
                  : ''
            }
          >
            {/* Invisible wider hit target */}
            <line
              x1={toSvgX(sCurr.q1)}
              y1={toSvgY(sCurr.p1)}
              x2={toSvgX(sCurr.q2)}
              y2={toSvgY(sCurr.p2)}
              stroke="transparent"
              strokeWidth="24"
            />
            <line
              x1={toSvgX(sCurr.q1)}
              y1={toSvgY(sCurr.p1)}
              x2={toSvgX(sCurr.q2)}
              y2={toSvgY(sCurr.p2)}
              stroke="#C2410C"
              strokeWidth={dragTarget === 'supply' ? 4 : 3}
              strokeDasharray="10 5"
              strokeLinecap="round"
            />
            <text
              x={toSvgX(sCurr.q2) + 7}
              y={toSvgY(sCurr.p2) + 5}
              className="fill-orange-700 text-[14px] font-bold"
            >
              {supplyMoved ? 'S₂' : 'S'}
            </text>
          </g>

          {/* New Equilibrium Marker on Read-Only Correct Graph */}
          {showNewEquilibriumMarker && hasAnyShift && (
            <g aria-hidden="true">
              <line
                x1={MARGIN.left}
                y1={toSvgY(newEqP)}
                x2={toSvgX(newEqQ)}
                y2={toSvgY(newEqP)}
                stroke="#0F766E"
                strokeWidth="1.5"
                strokeDasharray="4 4"
              />
              <line
                x1={toSvgX(newEqQ)}
                y1={toSvgY(newEqP)}
                x2={toSvgX(newEqQ)}
                y2={MARGIN.top + PLOT_H}
                stroke="#0F766E"
                strokeWidth="1.5"
                strokeDasharray="4 4"
              />
              {Math.abs(newEqP - 5) > 0.25 && (
                <text
                  x={MARGIN.left - 10}
                  y={toSvgY(newEqP) + 4}
                  textAnchor="end"
                  className="fill-teal-700 text-[12px] font-semibold"
                >
                  P₂
                </text>
              )}
              {Math.abs(newEqQ - 5) > 0.25 && (
                <text
                  x={toSvgX(newEqQ)}
                  y={MARGIN.top + PLOT_H + 18}
                  textAnchor="middle"
                  className="fill-teal-700 text-[12px] font-semibold"
                >
                  Q₂
                </text>
              )}
              <circle
                cx={toSvgX(newEqQ)}
                cy={toSvgY(newEqP)}
                r="5.5"
                fill="#0F766E"
                stroke="#FFFFFF"
                strokeWidth="2"
              />
              <text
                x={toSvgX(newEqQ) + 9}
                y={toSvgY(newEqP) - 8}
                className="fill-teal-800 text-[11px] font-semibold"
              >
                New equilibrium
              </text>
            </g>
          )}

          {/* Resulting P₂ / Q₂ dashed guide lines when dot is moved away from (5,5) */}
          {(dotMovedFromOrigin ||
            (Math.hypot(graphState.dotQ - 5, graphState.dotP - 5) > 0.45)) && (
            <g aria-hidden="true">
              <line
                x1={MARGIN.left}
                y1={toSvgY(graphState.dotP)}
                x2={toSvgX(graphState.dotQ)}
                y2={toSvgY(graphState.dotP)}
                stroke="#0F766E"
                strokeWidth="1.5"
                strokeDasharray="4 4"
              />
              <line
                x1={toSvgX(graphState.dotQ)}
                y1={toSvgY(graphState.dotP)}
                x2={toSvgX(graphState.dotQ)}
                y2={MARGIN.top + PLOT_H}
                stroke="#0F766E"
                strokeWidth="1.5"
                strokeDasharray="4 4"
              />
              <text
                x={MARGIN.left - 10}
                y={toSvgY(graphState.dotP) + 4}
                textAnchor="end"
                className="fill-teal-700 text-[12px] font-semibold"
              >
                P₂
              </text>
              <text
                x={toSvgX(graphState.dotQ)}
                y={MARGIN.top + PLOT_H + 18}
                textAnchor="middle"
                className="fill-teal-700 text-[12px] font-semibold"
              >
                Q₂
              </text>
            </g>
          )}

          {/* Draggable Dot (starts at Original Equilibrium) */}
          {!(showNewEquilibriumMarker && hasAnyShift && !dotMovedFromOrigin) && (
            <g
              tabIndex={isInteractive ? 0 : undefined}
              role={isInteractive ? 'slider' : undefined}
              aria-label={
                isInteractive
                  ? isMovementMode
                    ? `Movable point. Currently ${graphState.dotCurve && graphState.dotDirection ? `moved ${graphState.dotDirection} along ${graphState.dotCurve}` : 'at original equilibrium'}. Press D for Demand or S for Supply, and arrow keys to move.`
                    : 'Exploration dot (ungraded). Drag or use arrow keys to explore.'
                  : undefined
              }
              aria-valuetext={
                graphState.dotCurve && graphState.dotDirection
                  ? `Moved ${graphState.dotDirection} along ${graphState.dotCurve}`
                  : 'At original equilibrium'
              }
              onKeyDown={handleDotKeyDown}
              onPointerDown={handlePointerDownDot}
              className={
                isInteractive
                  ? 'cursor-grab active:cursor-grabbing focus:outline-none'
                  : ''
              }
            >
              {/* Larger invisible hit area */}
              <circle
                cx={toSvgX(graphState.dotQ)}
                cy={toSvgY(graphState.dotP)}
                r="20"
                fill="transparent"
              />
              <circle
                cx={toSvgX(graphState.dotQ)}
                cy={toSvgY(graphState.dotP)}
                r={dragTarget === 'dot' ? '8.5' : '7'}
                fill="#0F766E"
                stroke="#FFFFFF"
                strokeWidth="2.5"
              />
            </g>
          )}
        </svg>

        {/* Locked badge notice */}
        {locked && !readOnly && (
          <div className="mt-1 text-right text-xs text-slate-400">
            Graph locked after submission
          </div>
        )}
      </div>

      {/* Gentle note if both curves dragged in a one-curve question */}
      {showSingleCurveNote && (
        <div
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          Note: This question involves one curve.
        </div>
      )}

      {/* Live Text Readout & Keyboard Instructions */}
      <div className="flex flex-col gap-1">
        <div className="text-sm font-medium text-slate-800">{readoutText}</div>
        {isInteractive && (
          <div className="text-xs text-slate-500">
            {isMovementMode
              ? 'Drag the teal dot up or down along a curve (or click a curve). Keyboard: Tab to dot, D/S to choose curve, arrow keys to move.'
              : 'Drag a curve left or right to shift it. Keyboard: Tab to Demand or Supply, Left/Right arrows to shift.'}
          </div>
        )}
      </div>

      {/* Screen-reader live region & full state description */}
      <div className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>
      <div className="sr-only">{readoutText}</div>
    </div>
  );
};
