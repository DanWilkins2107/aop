import { z } from "zod";
import { IMPROVEMENTS_PROJECT_ID } from "../../shared/improvements/improvementsProjectId.js";
import type { CommandRunView, CommandsView, CommandView } from "../../shared/schedule/types.js";
import type { AopConfig } from "../config/config.js";
import { type ChangeFeed, nodesNotice } from "../db/changes.js";
import type { Db } from "../db/db.js";
import { getNode, getNodeRow, graphFor, graphsOf, holdersOf, listLinks, next, postMessage, type Graphs, type NodeRow } from "../nodes/nodes.js";
import { getProject } from "../projects/projects.js";
import type { StageCommand } from "../stages/stageCommands.js";
import { listCommandRuns, recordCommandRun } from "./commandRuns.js";
import { CommandExitError, runCommand } from "./runCommand.js";

/** How often to look for commands that are due. */
const TICK_MS = 5_000;

/** The most commands to run at once. The rest wait for a later look. */
const MAX_RUNNING = 4;

/** How many failures in a row before the node is told. */
const FAILURES_BEFORE_MESSAGE = 3;

/** How much of an answer that can't be read its error quotes. */
const QUOTED_STDOUT = 500;

const text = z.string().trim().min(1).optional();
const resultSchema = z.strictObject({ outcome: text, message: text });
type Result = z.infer<typeof resultSchema>;

interface PollerOptions {
  /** The config `aop serve` loaded when it started. */
  config: AopConfig;
  changes: ChangeFeed;
  /** Runs a command and gives its stdout. Tests pass their own. */
  run?: typeof runCommand;
}

/** One command on one node, for as long as the node stays on the stage. */
interface Poll {
  key: string;
  nodeId: string;
  stage: string;
  command: StageCommand;
  /** The event that brought the node to its stage. Coming back later is another visit. */
  visit: number;
  startedAt: number;
  failures: number;
  lastRun: CommandRunView | null;
}

const keyOf = (nodeId: string, command: StageCommand) => JSON.stringify([nodeId, command.name]);

/** Null before its first run. */
function nextRunAt(poll: Poll | undefined): string | null {
  if (poll === undefined || !Number.isFinite(poll.startedAt)) return null;
  return new Date(poll.startedAt + poll.command.everyMs).toISOString();
}

/** What a command printed. Nothing at all means there's nothing to do. */
function parseResult(stdout: string): Result {
  if (stdout.trim() === "") return {};
  try {
    return resultSchema.parse(JSON.parse(stdout));
  } catch {
    throw new Error(`It must print nothing, or JSON with an "outcome", a "message" or both. It printed: ${stdout.trim().slice(0, QUOTED_STDOUT)}`);
  }
}

/**
 * Runs each human stage's `commands` on a timer while a node is on it, first as soon as it arrives. A
 * command gets the node as JSON, and can answer with an outcome of the stage, which moves the node, a
 * message, which is posted on it, or both. A node a human has claimed is left alone.
 *
 * Timings and failure counts are kept in memory, so every command runs afresh when the server starts.
 * Runs that change the node or fail are also recorded, in `commandRuns.ts`.
 */
export class CommandPoller {
  private readonly db: Db;
  private readonly graphs: Graphs;
  private readonly changes: ChangeFeed;
  private readonly run: typeof runCommand;
  private readonly polls = new Map<string, Poll>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly stopping = new AbortController();
  private timer: NodeJS.Timeout | null = null;

  constructor(db: Db, options: PollerOptions) {
    this.db = db;
    this.graphs = graphsOf(options.config);
    this.changes = options.changes;
    this.run = options.run ?? runCommand;
  }

  start(): void {
    if (this.timer !== null || this.stopping.signal.aborted) return;
    const look = () => {
      this.tick().catch((error: unknown) => console.error(error));
    };
    this.timer = setInterval(look, TICK_MS);
    this.timer.unref();
    look();
  }

  /** Kills the commands still running, and waits for them. The poller can't start again. */
  async stop(): Promise<void> {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.stopping.abort();
    await Promise.all(this.running.values());
  }

  /** Starts every command that's due, longest waiting first. Resolves once those it started have finished. */
  async tick(): Promise<void> {
    const polls = this.currentPolls();
    const live = new Set(polls.map((poll) => poll.key));
    for (const key of this.polls.keys()) if (!live.has(key)) this.polls.delete(key);

    const now = Date.now();
    const due = polls
      .filter((poll) => !this.running.has(poll.key) && now - poll.startedAt >= poll.command.everyMs)
      .toSorted((a, b) => a.startedAt - b.startedAt)
      .slice(0, Math.max(0, MAX_RUNNING - this.running.size));
    await Promise.all(
      due.map((poll) => {
        poll.startedAt = now;
        const run = this.poll(poll).finally(() => this.running.delete(poll.key));
        this.running.set(poll.key, run);
        return run;
      }),
    );
  }

  /** The commands of the stage a node is on, how each is getting on, and the runs recorded on any stage. */
  view(nodeId: string): CommandsView {
    const node = getNodeRow(this.db, nodeId);
    return { commands: this.commandViews(node), past_runs: listCommandRuns(this.db, nodeId) };
  }

  private commandViews(node: NodeRow): CommandView[] {
    const visit = this.visitOf(node.id);
    return this.commandsFor(node).map((command) => {
      const known = this.polls.get(keyOf(node.id, command));
      const poll = known?.visit === visit ? known : undefined;
      const running = poll !== undefined && this.running.has(poll.key);
      const state = node.claimed_by !== null ? "paused" : running ? "running" : "waiting";
      return {
        name: command.name,
        description: command.description ?? null,
        run: command.run,
        every_minutes: command.everyMs / 60_000,
        timeout_seconds: command.timeoutMs / 1000,
        state,
        last_run: poll?.lastRun ?? null,
        next_run_at: state === "waiting" ? nextRunAt(poll) : null,
      };
    });
  }

  /** Every command of every node that can be polled now, with what's remembered of those already seen. */
  private currentPolls(): Poll[] {
    const nodes = this.db
      .prepare("SELECT * FROM nodes WHERE claimed_by IS NULL AND stage IN (SELECT value FROM json_each(?)) ORDER BY rowid")
      .all(JSON.stringify(this.stagesWithCommands())) as NodeRow[];
    return nodes.flatMap((node) => {
      const commands = this.commandsFor(node);
      if (commands.length === 0) return [];
      const visit = this.visitOf(node.id);
      return commands.map((command) => this.pollFor(node, command, visit));
    });
  }

  private stagesWithCommands(): string[] {
    const graphs = [this.graphs.work, ...this.graphs.projects.values(), this.graphs.improvement];
    const stages = graphs.flatMap((graph) => (graph === null ? [] : [...graph.stages]));
    return stages.flatMap(([name, stage]) => (stage.commands === undefined ? [] : [name]));
  }

  private commandsFor(node: NodeRow): StageCommand[] {
    const graph = graphFor(this.graphs, node);
    // A stage since removed from the node's type has no outcomes: a human must move the node.
    if (graph.types.get(node.type)?.stages.has(node.stage) !== true) return [];
    const commands = graph.stages.get(node.stage)?.commands ?? [];
    if (commands.length === 0 || holdersOf(this.db, node.id).some((holder) => holder.via === "invalidated_parent")) return [];
    return commands;
  }

  private pollFor(node: NodeRow, command: StageCommand, visit: number): Poll {
    const key = keyOf(node.id, command);
    const known = this.polls.get(key);
    if (known?.visit === visit) return known;
    const poll: Poll = { key, nodeId: node.id, stage: node.stage, command, visit, startedAt: -Infinity, failures: 0, lastRun: null };
    this.polls.set(key, poll);
    return poll;
  }

  private visitOf(nodeId: string): number {
    const event = this.db
      .prepare("SELECT max(rowid) AS visit FROM events WHERE node_id = ? AND kind IN ('node_created', 'stage_changed')")
      .get(nodeId) as { visit: number | null };
    return event.visit ?? 0;
  }

  /** Runs one command and acts on its answer. Never rejects. */
  private async poll(poll: Poll): Promise<void> {
    const startedAt = new Date().toISOString();
    let exitCode: number | null = null;
    const ended = (message: string | null, error: string | null) => {
      poll.lastRun = { started_at: startedAt, ended_at: new Date().toISOString(), exit_code: exitCode, message, error };
      return poll.lastRun;
    };
    try {
      const stdout = await this.run(poll.command, this.inputFor(poll.nodeId), this.stopping.signal);
      if (this.stopping.signal.aborted) return;
      exitCode = 0;
      const result = parseResult(stdout);
      const changed = this.apply(poll, result);
      poll.failures = 0;
      const run = ended(result.message ?? null, null);
      if (changed) this.record(poll, run, result.outcome);
    } catch (error) {
      if (this.stopping.signal.aborted) return;
      if (error instanceof CommandExitError) exitCode = error.exitCode;
      const reason = (error as Error).message;
      this.record(poll, ended(null, reason));
      this.failed(poll, reason);
    }
  }

  /** Never throws: the node may have been deleted while the command ran. */
  private record({ nodeId, stage, command }: Poll, run: CommandRunView, outcome: string | null = null): void {
    try {
      recordCommandRun(this.db, nodeId, { ...run, stage, command: command.name, outcome });
    } catch (error) {
      console.error(error);
    }
  }

  private failed(poll: Poll, reason: string): void {
    poll.failures += 1;
    console.error(`Command ${poll.command.name} on node ${poll.nodeId} failed: ${reason}`);
    if (poll.failures !== FAILURES_BEFORE_MESSAGE) return;
    try {
      this.apply(poll, { message: `Failed ${FAILURES_BEFORE_MESSAGE} times in a row, and still trying. ${reason}` });
    } catch (error) {
      console.error(error);
    }
  }

  /** Posts the message, then takes the outcome: both or neither. Does nothing if the node has moved or been claimed meanwhile. Returns whether it changed the node. */
  private apply(poll: Poll, { outcome, message }: Result): boolean {
    const { nodeId, visit } = poll;
    const command = poll.command.name;
    const changed = this.db.transaction(() => {
      const node = getNode(this.db, this.graphs, nodeId);
      if (node.claimed_by !== null || this.visitOf(nodeId) !== visit) return false;
      const isNews = message !== undefined && (outcome !== undefined || message !== this.lastMessage(poll));
      if (isNews) postMessage(this.db, nodeId, node.stage, { author: "system", body: message, command });
      if (outcome !== undefined) next(this.db, this.graphs, nodeId, { outcome, actor: "system", command });
      return isNews || outcome !== undefined;
    })();
    if (changed) this.changes.notify(nodesNotice(this.db, nodeId));
    return changed;
  }

  /** What the command last said on this visit, so that one saying the same each time is heard once. */
  private lastMessage({ nodeId, visit, command }: Poll): string | undefined {
    const last = this.db
      .prepare(
        `SELECT m.body FROM events e JOIN messages m ON m.id = json_extract(e.data, '$.message_id')
          WHERE e.node_id = ? AND e.kind = 'message_added' AND e.rowid > ? AND m.command = ?
          ORDER BY e.rowid DESC LIMIT 1`,
      )
      .get(nodeId, visit, command.name) as { body: string } | undefined;
    return last?.body;
  }

  /** What a command reads on stdin. */
  private inputFor(nodeId: string) {
    const node = getNode(this.db, this.graphs, nodeId);
    const project = node.project_id === IMPROVEMENTS_PROJECT_ID ? null : getProject(this.db, node.project_id);
    return {
      id: node.id,
      title: node.title,
      description: node.body,
      type: node.type,
      stage: node.stage,
      outcomes: node.available_outcomes.map(({ outcome }) => outcome),
      links: listLinks(this.db, nodeId).map(({ kind, url }) => ({ kind, url })),
      project: project === null ? null : { id: project.id, name: project.name, path: project.repo_path },
    };
  }
}
