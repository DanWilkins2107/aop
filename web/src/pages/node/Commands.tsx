import { useEffect, useState } from "react";
import type { NodeView } from "../../../../src/shared/nodes/types.js";
import type { CommandsView, CommandView, PastCommandRun } from "../../../../src/shared/schedule/types.js";
import { extendable } from "../../extendable/extendable.js";
import { api, failureText } from "../../lib/api.js";
import { commandsStatus, commandTiming, lastRunText, nextRunText, pastRunFacts, pastRunResult } from "../../lib/commandText.js";
import { formatStart } from "../../lib/format.js";
import { Part } from "./Part.js";

/** How often the commands are read again. A run that changes nothing doesn't go through the change feed. */
const POLL_MS = 5_000;

function Command({ command }: { command: CommandView }) {
  return (
    <li data-command={command.name}>
      <strong>{command.name}</strong> <span className="muted">{commandTiming(command)}</span>
      {command.description !== null ? <p className="command-text">{command.description}</p> : null}
      <code className="command-run">{command.run}</code>
      <dl>
        <dt>Last run</dt>
        <dd title={command.last_run?.started_at}>{lastRunText(command.last_run)}</dd>
        <dt>Next run</dt>
        <dd>{nextRunText(command)}</dd>
      </dl>
    </li>
  );
}

/** Only runs that changed the node or failed are kept, so the heading says so. */
function PastRuns({ runs }: { runs: PastCommandRun[] }) {
  if (runs.length === 0) return null;
  return (
    <section className="past-runs" aria-label="Past runs">
      <h3>Past runs that changed something or failed</h3>
      <ul className="commands-list">
        {runs.map((run) => (
          <li key={run.id}>
            <span title={run.started_at}>{formatStart(run.started_at)}</span> <strong>{run.command}</strong>{" "}
            <span className="muted">{pastRunFacts(run)}</span>
            <p className="command-text">{pastRunResult(run)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The commands AOP runs while the node is on its stage, with how each last went, and past runs from any stage. Nothing if there are neither. */
export const Commands = extendable("aop.node.Commands", 1, function Commands({ node }: { node: NodeView }) {
  const [state, setState] = useState<{ visit: string; view: CommandsView } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const visit = `${node.id} ${node.stage}`;
  const view = state?.visit === visit ? state.view : null;
  const polling = view !== null && view.commands.length > 0;

  // Read again whenever the node changes, and on a timer while there are any.
  useEffect(() => {
    let live = true;
    const read = () => {
      api.commands(node.id).then(
        (next) => {
          if (!live) return;
          setState({ visit, view: next });
          setError(null);
        },
        (failure: unknown) => live && setError(failureText(failure)),
      );
    };
    read();
    const timer = polling ? setInterval(read, POLL_MS) : undefined;
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [node, visit, polling]);

  if (error !== null && view === null) return <p className="muted section-text">Commands couldn't be loaded: {error}</p>;
  if (view === null || view.commands.length + view.past_runs.length === 0) return null;
  return (
    <Part title="Commands" status={commandsStatus(view.commands)}>
      {view.commands.length > 0 ? (
        <ul className="commands-list">
          {view.commands.map((command) => (
            <Command key={command.name} command={command} />
          ))}
        </ul>
      ) : null}
      <PastRuns runs={view.past_runs} />
    </Part>
  );
});
