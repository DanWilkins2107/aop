import { useEffect, useState } from "react";
import type { BranchView, NodeView } from "../../../../src/shared/nodes/types.js";
import type { RunView } from "../../../../src/shared/runs/types.js";
import { api, failureText, urls } from "../../lib/api.js";
import { humanize } from "../../lib/format.js";
import { latestRunByBranch, subflowSteps, type BranchChip, type ChipState } from "../../lib/subflow.js";
import { extendable } from "../../extendable/extendable.js";

const MARKS: Record<ChipState, string> = { running: "⏳", waiting: "·", pass: "✓", fail: "✗", done: "✓" };

interface Loaded {
  branches: BranchView[];
  runs: RunView[];
}

function Chip({ chip, runId }: { chip: BranchChip; runId: string | undefined }) {
  const status = chip.outcome ?? chip.state;
  return (
    <li className={`branch-chip branch-${chip.state}`} title={`${chip.path}: ${status}`} data-branch={chip.path}>
      <span aria-hidden="true">{MARKS[chip.state]}</span> {humanize(chip.name)}
      {chip.at !== null && chip.outcome === null ? <span className="muted"> at {humanize(chip.at)}</span> : null}
      {chip.state === "done" ? <span className="muted"> {humanize(status)}</span> : null}
      <span className="visually-hidden">, {status}</span>
      {runId !== undefined ? (
        <>
          {" "}
          <a href={urls.runLog(runId)} target="_blank" rel="noreferrer" className="muted" aria-label={`Log of ${humanize(chip.name)}`}>
            log
          </a>
        </>
      ) : null}
    </li>
  );
}

/** Where the node is inside a sub-workflow: each step, a chip per branch, and the round when it loops. */
export const Subflow = extendable("aop.node.Subflow", 1, function Subflow({ node }: { node: NodeView }) {
  const [state, setState] = useState<{ nodeId: string; loaded: Loaded } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Read again whenever the node changes, which includes a branch's run starting or finishing.
  useEffect(() => {
    let live = true;
    Promise.all([api.branches(node.id), api.runs(node.id)]).then(
      ([branches, runs]) => {
        if (!live) return;
        setState({ nodeId: node.id, loaded: { branches, runs } });
        setError(null);
      },
      (failure: unknown) => live && setError(failureText(failure)),
    );
    return () => {
      live = false;
    };
  }, [node]);

  const loaded = state?.nodeId === node.id ? state.loaded : null;
  if (error && !loaded) return <p className="muted section-text">Sub-workflow couldn't be loaded: {error}</p>;
  if (!loaded || loaded.branches.length === 0) return null;

  const logs = latestRunByBranch(loaded.runs);
  return (
    <section className="panel subflow" aria-label="Sub-workflow">
      <h2>Sub-workflow</h2>
      {subflowSteps(node.stage, loaded.branches).map((step) => (
        <div key={step.key} className="subflow-step">
          <p className="subflow-trail">
            {step.trail.map(humanize).join(" › ")}
            {step.round ? (
              <span className="subflow-round muted">
                {" "}
                round {step.round.entered}/{step.round.max}
              </span>
            ) : null}
          </p>
          <ul className="branch-chips">
            {step.chips.map((chip) => (
              <Chip key={chip.path} chip={chip} runId={logs.get(chip.path)} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
});
