import { useReactFlow, useStoreApi, type Viewport } from "@xyflow/react";
import { useLayoutEffect, useRef } from "react";
import { anchoredViewport, type Point } from "../../lib/layout.js";
import { extendable } from "../../extendable/extendable.js";

const sameView = (a: Viewport, b: Viewport) =>
  Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.zoom - b.zoom) < 1e-3;

interface Last {
  structure: string;
  choice: string;
  positions: Map<string, Point>;
  fit: Viewport;
}

/**
 * Where the view goes as the cards change from `before` to `now`, or null to leave it, and the fit
 * to remember. `current` is the view now, `fitted` the view that fits every card.
 */
function nextView(
  before: Last | null,
  now: Omit<Last, "fit">,
  views: { current: Viewport; fitted: Viewport; canvas: { width: number; height: number } },
  prefer: string[],
): { view: Viewport | null; fit: Viewport } {
  const { current, fitted, canvas } = views;
  if (before === null) return { view: fitted, fit: fitted };
  if (before.structure === now.structure) return { view: null, fit: before.fit };
  if (before.choice !== now.choice) {
    const view = anchoredViewport(current, { before: before.positions, after: now.positions }, canvas, prefer);
    return { view, fit: before.fit };
  }
  return sameView(current, before.fit) ? { view: fitted, fit: fitted } : { view: null, fit: before.fit };
}

/**
 * Moves the view only when which cards are shown changes. The first cards fit the view. Hiding or
 * showing cards keeps the zoom and pans so a card on screen stays where it was: the first of
 * `keepStill` still shown, else the one nearest the middle. Nodes added or removed live refit only if
 * the user hasn't moved the view since the last fit. A refetch with the same cards, a stage change
 * or a resize never moves the view. Key it by project, so a new project fits afresh.
 */
export const FitOnNewCards = extendable("aop.graph.FitOnNewCards", 1, function FitOnNewCards({
  structure,
  choice,
  layout,
  keepStill,
  viewport,
}: {
  structure: string;
  /** The user's own hiding choices: "Hide invalidated" and the hidden nodes. */
  choice: string;
  layout: { positions: Map<string, Point> } | null;
  /** Cards to hold in place on the next change of `choice`, used once. */
  keepStill: { current: string[] };
  viewport: Viewport;
}) {
  const { setViewport, getViewport } = useReactFlow();
  const store = useStoreApi();
  const last = useRef<Last | null>(null);
  useLayoutEffect(() => {
    if (!layout || layout.positions.size === 0) return;
    const before = last.current;
    const now = { structure, choice, positions: layout.positions };
    const { view, fit } = nextView(before, now, { current: getViewport(), fitted: viewport, canvas: store.getState() }, keepStill.current);
    if (before?.choice !== choice) keepStill.current = [];
    if (view) void setViewport(view);
    last.current = { ...now, fit };
    // Not on `viewport`: one that changed for any other reason, like a resize, mustn't move the view.
  }, [structure, choice, setViewport, getViewport]);
  return null;
});
