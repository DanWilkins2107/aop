import { useEffect, useState } from "react";
import type { NodeView } from "../../../../src/shared/nodes/types.js";
import type { CommandView } from "../../../../src/shared/schedule/types.js";
import { extendable } from "../../extendable/extendable.js";
import { api, failureText } from "../../lib/api.js";
import { commandsStatus, commandTiming, lastRunText, nextRunText } from "../../lib/commandText.js";
import { Part } from "./Part.js";

/** How often the commands are read again. A run that changes nothing doesn't go through the change feed. */
const POLL_MS = 5_000;

function Command({ command }: { command: CommandView }) {
  return (
    <li data-command={command.name}>
      <strong>{command.name}</strong> <span className="muted">{commandTiming(command)}</span>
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

/** The commands AOP runs while the node is on its stage, with how each last went. Nothing on a stage without any. */
export const Commands = extendable("aop.node.Commands", 1, function Commands({ node }: { node: NodeView }) {
  const [state, setState] = useState<{ visit: string; commands: CommandView[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const visit = `${node.id} ${node.stage}`;
  const commands = state?.visit === visit ? state.commands : null;
  const polling = commands !== null && commands.length > 0;

  // Read again whenever the node changes, and on a timer while there are any.
  useEffect(() => {
    let live = true;
    const read = () => {
      api.commands(node.id).then(
        (next) => {
          if (!live) return;
          setState({ visit, commands: next });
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

  if (error !== null && commands === null) return <p className="muted section-text">Commands couldn't be loaded: {error}</p>;
  if (commands === null || commands.length === 0) return null;
  return (
    <Part title="Commands" status={commandsStatus(commands)}>
      <ul className="commands-list">
        {commands.map((command) => (
          <Command key={command.name} command={command} />
        ))}
      </ul>
    </Part>
  );
});
