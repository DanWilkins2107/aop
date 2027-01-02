import { Controls, MarkerType, ReactFlow, type Viewport } from "@xyflow/react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ErrorNotice } from "../components/ErrorNotice.js";
import { NewNodeDialog } from "../components/NewNodeDialog.js";
import { RoutedEdge, type RoutedEdgeType } from "../components/RoutedEdge.js";
import { StageCard, type StageCardNode } from "../components/StageCard.js";
import { withDescendants } from "../lib/ancestry.js";
import { loadProjectGraph } from "../lib/api.js";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  fittedViewport,
  inReadingOrder,
  layoutGraph,
  shownGraph,
  structureKey,
  type FitOptions,
} from "../lib/layout.js";
import { touchesProject } from "../lib/changes.js";
import { useLiveData } from "../lib/live.js";
import { isInvalidated } from "../lib/stageStyle.js";
import { useStoredFlag } from "../lib/storedFlag.js";
import { extendable } from "../extendable/extendable.js";
import { FitOnNewCards } from "./graph/FitOnNewCards.js";
import { useHiddenNodes } from "./graph/hiddenNodes.js";

const nodeTypes = { stage: StageCard };
const edgeTypes = { routed: RoutedEdge };

const SUBTASK_STROKE = "#adb5bd";
/** Red, so a blocker reads apart from parent-to-child links. Matches `--danger` in base.css. */
const BLOCKS_STROKE = "#c92a2a";

/** Below this the canvas is a small window, so cards stay big enough to read. */
const NARROW_WIDTH = 640;

// The left side clears the zoom controls. Below half size the text can't be read, so a project too
// wide for that starts at its top left and pans instead.
const WIDE_FIT: FitOptions = { padding: { x: 56, y: 24 }, minZoom: 0.5, maxZoom: 1 };
const NARROW_FIT: FitOptions = { padding: { x: 16, y: 16 }, minZoom: 0.7, maxZoom: 1 };
// What the fit button does: the whole graph, however small.
const FIT_ALL = { padding: "16px", maxZoom: 1 } as const;

/** The canvas's size, known before anything paints. */
function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, size };
}

function EmptyGraph({ hasNodes }: { hasNodes: boolean }) {
  return (
    <div className="graph-empty">
      <strong>{hasNodes ? "Every node here is hidden" : "Nothing here yet"}</strong>
      <span className="muted">
        {hasNodes
          ? 'Turn off a filter or show nodes from the "Hidden" list.'
          : "Create the first node to start the process."}
      </span>
    </div>
  );
}

export const GraphPage = extendable("aop.page.Graph", 1, function GraphPage() {
  const { projectId = "" } = useParams();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  // Remembered per project.
  const [hideInvalidated, setHideInvalidated] = useStoredFlag(`aop:hideInvalidated:${projectId}`);
  const [hideDone, setHideDone] = useStoredFlag(`aop:hideDone:${projectId}`);
  const { ref: canvasRef, size } = useSize();
  // React Flow applies its starting view just after it mounts, so it stays hidden until then.
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const narrow = size !== null && size.width < NARROW_WIDTH;

  const { data, error } = useLiveData(() => loadProjectGraph(projectId), projectId, {
    affects: (notice) => touchesProject(notice, projectId),
  });
  const hidden = useHiddenNodes(projectId, data);

  // The nodes hidden by hand that still exist, each with how many cards go with it.
  const { hiddenRoots, hiddenIds } = useMemo(() => {
    if (!data) return { hiddenRoots: [], hiddenIds: new Set<string>() };
    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    const hiddenRoots = hidden.ids.flatMap((id) => {
      const node = byId.get(id);
      return node ? [{ node, under: withDescendants([id], data.edges).size - 1 }] : [];
    });
    return { hiddenRoots, hiddenIds: withDescendants(hidden.ids, data.edges) };
  }, [data, hidden.ids]);

  const shown = useMemo(
    () =>
      data
        ? shownGraph(data.nodes, data.edges, (n) =>
            hiddenIds.has(n.id) || (hideInvalidated && isInvalidated(n)) || (hideDone && n.stage === "done")
          )
        : null,
    [data, hiddenIds, hideInvalidated, hideDone],
  );
  const structure = shown ? structureKey(shown.nodes, shown.edges) : "";
  // Laid out again only when `structure`, which is everything the layout reads from `shown`, changes.
  const layout = useMemo(() => (shown ? layoutGraph(shown.nodes.map((n) => n.id), shown.edges) : null), [structure]);
  const choice = `${projectId}|${hideInvalidated}|${hideDone}|${hidden.ids.join(",")}`;

  const { flowNodes, flowEdges, viewport } = useMemo(() => {
    const none: Viewport = { x: 0, y: 0, zoom: 1 };
    if (!data || !size || !shown || !layout)
      return { flowNodes: [] as StageCardNode[], flowEdges: [] as RoutedEdgeType[], viewport: none };
    const { nodes, edges } = shown;
    const { positions, routes } = layout;
    const blockersOf = new Map(nodes.map((n) => [n.id, n.blocked_by]));
    const flowNodes: StageCardNode[] = inReadingOrder(nodes, positions).map((node) => ({
      id: node.id,
      type: "stage",
      position: positions.get(node.id) ?? { x: 0, y: 0 },
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
      data: { node, stages: data.stages, onHide: hidden.hide },
    }));
    const flowEdges: RoutedEdgeType[] = edges.map((edge) => {
      // A blocker that holds nothing any more, such as a done one, has its edge fade.
      const holding = blockersOf.get(edge.target_id)?.includes(edge.source_id) === true;
      const stroke = edge.kind === "subtask" ? SUBTASK_STROKE : BLOCKS_STROKE;
      return {
        id: edge.id,
        source: edge.source_id,
        target: edge.target_id,
        type: "routed",
        data: { points: routes.get(edge.id) ?? [] },
        zIndex: edge.kind === "subtask" ? 0 : 1,
        style:
          edge.kind === "subtask"
            ? { stroke, strokeWidth: 1.5 }
            : { stroke, strokeWidth: 1.5, strokeDasharray: "5 4", opacity: holding ? 1 : 0.3 },
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke },
      };
    });
    const shownAt = flowNodes.map((node) => node.position);
    return { flowNodes, flowEdges, viewport: fittedViewport(shownAt, size, narrow ? NARROW_FIT : WIDE_FIT) };
  }, [data, shown, layout, hidden.hide, size, narrow]);

  return (
    <div className="graph-page">
      <div className="graph-toolbar">
        <nav className="breadcrumb graph-crumbs">
          <Link to="/">Projects</Link>
          <span className="crumb-sep">›</span>
          <h1>{data?.project?.name ?? ""}</h1>
        </nav>
        <div className="graph-tools">
          {hiddenRoots.length > 0 ? (
            <details className="graph-hidden">
              <summary>Hidden ({hiddenRoots.length})</summary>
              <div className="graph-hidden-menu">
                <ul>
                  {hiddenRoots.map(({ node, under }) => (
                    <li key={node.id}>
                      <span className="graph-hidden-name">
                        <Link to={`/n/${node.id}`}>{node.title}</Link>
                        {under > 0 ? <span className="muted"> and {under} under it</span> : null}
                      </span>
                      <button type="button" onClick={() => hidden.show(node.id)} aria-label={`Show "${node.title}"`}>
                        Show
                      </button>
                    </li>
                  ))}
                </ul>
                <button type="button" onClick={hidden.showAll}>
                  Show all
                </button>
              </div>
            </details>
          ) : null}
          <label className="graph-filter">
            <input type="checkbox" checked={hideInvalidated} onChange={(e) => setHideInvalidated(e.target.checked)} />
            Hide invalidated
          </label>
          <label className="graph-filter">
            <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />
            Hide done
          </label>
          <Link to={`/p/${projectId}/settings`} className="quiet-link">
            Settings
          </Link>
          <button type="button" disabled={!data} onClick={() => setCreating(true)}>
            New node
          </button>
        </div>
      </div>
      {error ? (
        <div className="graph-error">
          <ErrorNotice error={error} />
        </div>
      ) : null}
      <div className="graph-canvas" ref={canvasRef}>
        {data && shown?.nodes.length === 0 ? <EmptyGraph hasNodes={data.nodes.length > 0} /> : null}
        {data && size ? (
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            defaultViewport={viewport}
            onInit={() => setReadyFor(projectId)}
            style={{ visibility: readyFor === projectId ? "visible" : "hidden" }}
            minZoom={0.1}
            zoomOnDoubleClick={false}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            // Each card's own link is its one stop for Tab. React Flow's would add an unnamed stop per
            // card and per edge, described with select and move keys that do nothing here.
            nodesFocusable={false}
            edgesFocusable={false}
            proOptions={{ hideAttribution: true }}
          >
            <Controls showInteractive={false} position="bottom-left" fitViewOptions={FIT_ALL} />
            <FitOnNewCards key={projectId} structure={structure} choice={choice} layout={layout} keepStill={hidden.keepStill} viewport={viewport} />
          </ReactFlow>
        ) : null}
      </div>
      {creating && data ? (
        <NewNodeDialog
          projectId={projectId}
          stages={data.stages}
          onClose={() => setCreating(false)}
          onCreated={(node) => void navigate(`/n/${node.id}`)}
        />
      ) : null}
    </div>
  );
});
