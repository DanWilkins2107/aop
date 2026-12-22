import { useCallback, useMemo, useRef, useState } from "react";
import type { EdgeRow } from "../../../../src/shared/nodes/types.js";

function readHidden(key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The nodes hidden with a card's "Hide" button, remembered per project. Each takes its subtasks
 * with it. Like "Hide invalidated" it's only this browser's view: nothing about the node changes.
 * Hiding or showing a node puts its parents in `keepStill`, so the view can hold them in place.
 */
export function useHiddenNodes(projectId: string, graph: { edges: Pick<EdgeRow, "source_id" | "target_id" | "kind">[] } | null | undefined) {
  const keepStill = useRef<string[]>([]);
  const edges = graph?.edges;
  const key = `aop:hiddenNodes:${projectId}`;
  const [stored, setStored] = useState(() => ({ key, ids: readHidden(key) }));
  const ids = useMemo(() => (stored.key === key ? stored.ids : readHidden(key)), [stored, key]);
  const save = useCallback(
    (change: (ids: string[]) => string[]) => {
      setStored((current) => {
        const next = change(current.key === key ? current.ids : readHidden(key));
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          // Only a convenience: hiding still works until the page reloads.
        }
        return { key, ids: next };
      });
    },
    [key],
  );
  const holdParents = useCallback(
    (id: string) => {
      keepStill.current = (edges ?? []).filter((e) => e.kind === "subtask" && e.target_id === id).map((e) => e.source_id);
    },
    [edges],
  );
  const hide = useCallback(
    (id: string) => {
      holdParents(id);
      save((ids) => (ids.includes(id) ? ids : [...ids, id]));
    },
    [save, holdParents],
  );
  const show = useCallback(
    (id: string) => {
      holdParents(id);
      save((ids) => ids.filter((other) => other !== id));
    },
    [save, holdParents],
  );
  const showAll = useCallback(() => save(() => []), [save]);
  return { ids, hide, show, showAll, keepStill };
}
