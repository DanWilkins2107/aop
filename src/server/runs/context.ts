// The text agents read: what the `context` tool returns for a node, and the prompt each launched agent gets on stdin.

import { allPromptFiles, type AopConfig } from "../config/config.js";
import type { Db } from "../db/db.js";
import { relative } from "node:path";
import { canonicalPath, getImprovement, listProposals } from "../improvements/improvements.js";
import { branchOfRun, getNode, graphFor, graphsOf, listLinks, listMessages, type Graphs, type NodeRow } from "../nodes/nodes.js";
import { isWithin } from "../shared/paths.js";
import { getProject } from "../projects/projects.js";

interface Neighbour {
  id: string;
  title: string;
  stage: string;
}

const line = (node: Neighbour) => `- ${node.id} [${node.stage}] ${node.title}`;

function neighbours(db: Db, sql: string, id: string): Neighbour[] {
  return db.prepare(sql).all({ id }) as Neighbour[];
}

const ANCESTORS = `
  WITH RECURSIVE up(id, depth) AS (
    SELECT source_id, 1 FROM edges WHERE target_id = @id AND kind = 'subtask' AND removed_at IS NULL
    UNION
    SELECT e.source_id, u.depth + 1 FROM edges e JOIN up u ON e.target_id = u.id
     WHERE e.kind = 'subtask' AND e.removed_at IS NULL
  )
  SELECT n.id, n.title, n.stage FROM nodes n JOIN up ON up.id = n.id
   GROUP BY n.id ORDER BY max(up.depth) DESC`;

const CHILDREN = `
  SELECT n.id, n.title, n.stage FROM edges e JOIN nodes n ON n.id = e.target_id
   WHERE e.source_id = @id AND e.kind = 'subtask' AND e.removed_at IS NULL ORDER BY e.rowid`;

const SIBLINGS = `
  SELECT DISTINCT n.id, n.title, n.stage FROM edges up
    JOIN edges down ON down.source_id = up.source_id AND down.kind = 'subtask' AND down.removed_at IS NULL
    JOIN nodes n ON n.id = down.target_id
   WHERE up.target_id = @id AND up.kind = 'subtask' AND up.removed_at IS NULL AND n.id <> @id`;

const BLOCKED_BY = `
  SELECT n.id, n.title, n.stage FROM edges e JOIN nodes n ON n.id = e.source_id
   WHERE e.target_id = @id AND e.kind = 'blocks' AND e.removed_at IS NULL ORDER BY e.rowid`;

const BLOCKS = `
  SELECT n.id, n.title, n.stage FROM edges e JOIN nodes n ON n.id = e.target_id
   WHERE e.source_id = @id AND e.kind = 'blocks' AND e.removed_at IS NULL ORDER BY e.rowid`;

function section(title: string, body: string[]): string[] {
  return body.length === 0 ? [] : [`## ${title}`, ...body, ""];
}

/**
 * What the `context` tool gives: where a node sits in the tree and what's known about it. The prompt
 * of every launched agent includes the same text, with its run ID, so this is the one place that
 * writes it.
 */
export function nodeContext(db: Db, config: AopConfig, nodeId: string, runId?: string): string {
  const graphs = graphsOf(config);
  const node = getNode(db, graphs, nodeId);
  const where = node.kind === "improvement" ? "none. This is an improvement to how agents work" : getProject(db, node.project_id).name;

  const branch = runBranch(db, graphs, node, runId);
  const moves = movingOn(node, branch);

  const messages = listMessages(db, nodeId).map(
    (m) => `[${m.command === null ? m.author : `command ${m.command}`}, ${m.stage}${m.branch === null ? "" : `, branch ${m.branch}`}, ${m.created_at}]\n${m.body}`,
  );

  return [
    `# ${node.title}`,
    "",
    `Node: ${node.id}`,
    ...(runId !== undefined ? [`Run: ${runId} (your run ID, which every write tool takes as \`run_id\`)`] : []),
    `Project: ${where}`,
    `Type: ${node.type}`,
    `Stage: ${node.stage}`,
    ...(branch !== undefined
      ? [`Branch: ${branch.path}, at stage ${branch.stage}. Your run works this branch only; your messages are tagged with it.`]
      : []),
    ...(node.invalidation_reason !== null ? [`Invalidated because: ${node.invalidation_reason}`] : []),
    ...(node.invalidated_by_parent && node.stage !== "invalidated" ? ["Invalidated by a parent."] : []),
    ...(node.held ? ["Held: a parent is still splitting."] : []),
    "",
    ...section("Ancestors, from the root down", neighbours(db, ANCESTORS, nodeId).map(line)),
    ...section("Children", neighbours(db, CHILDREN, nodeId).map(line)),
    ...section("Siblings", neighbours(db, SIBLINGS, nodeId).map(line)),
    ...section("Blocked by", neighbours(db, BLOCKED_BY, nodeId).map(line)),
    ...section("Blocks", neighbours(db, BLOCKS, nodeId).map(line)),
    ...section("Description", node.body === "" ? [] : [node.body]),
    ...section("Messages, oldest first", messages),
    ...section("Links", listLinks(db, nodeId).map((link) => `- ${link.kind}: ${link.url}`)),
    ...(node.kind === "improvement" ? improvementSections(db, config, nodeId) : []),
    ...section("Moving on", moves),
  ]
    .join("\n")
    .trimEnd();
}

/** The "Moving on" lines: how the run can leave its branch, or the node its stage. */
function movingOn(node: ReturnType<typeof getNode>, branch: ReturnType<typeof branchOfRun>): string[] {
  if (branch !== undefined) {
    return [
      ...branch.moves.map(({ outcome, target }) =>
        `- the \`next\` tool with outcome \`${outcome}\` ${target === null ? "finishes your branch" : `moves your branch on to ${target}`}`,
      ),
      "- the `ask` tool asks a human, and your step starts again with the answer. In a parallel group, the whole group starts again",
      "- the `fail` tool with a reason stops every branch and marks this node failed, only when the work can't be done and asking won't help",
    ];
  }
  const moves: string[] = [];
  if (node.stage === "splitting") {
    moves.push(
      `A split is in progress, begun from ${node.return_stage}. Don't use the \`split_start\` tool again.`,
      "Any children listed above already exist, so carry on from them rather than recreating them.",
      "Finish with the `split_finish` tool.",
    );
  } else if (node.turn === "agent") {
    moves.push(...node.available_outcomes.map(({ outcome, target }) => `- the \`next\` tool with outcome \`${outcome}\` moves this node to ${target}`));
    moves.push("- the `split_start` tool then the `split_finish` tool holds new children until the split is done");
  } else {
    moves.push(`This node is at ${node.stage}, where no agent tool moves it.`);
  }
  if (node.turn === "agent") {
    moves.push(
      "- the `ask` tool asks a human, and this stage starts again with the answer",
      "- the `fail` tool with a reason marks this node failed, only when the work can't be done and asking won't help",
    );
  }
  return moves;
}

/** The branch `runId` works on this node, if it's one of the node's branch runs. */
function runBranch(db: Db, graphs: Graphs, node: NodeRow, runId: string | undefined): ReturnType<typeof branchOfRun> {
  if (runId === undefined) return undefined;
  const run = db.prepare("SELECT branch_id FROM runs WHERE id = ? AND node_id = ? AND status = 'running'").get(runId, node.id) as { branch_id: string | null } | undefined;
  if (run?.branch_id == null) return undefined;
  return branchOfRun(db, graphFor(graphs, node), node, run.branch_id);
}

const LOAD_SKILLS =
  "Before doing anything else, load the `aop-context` and `aop-rulebook` skills from the AOP plugin, and follow them.";

/** The stage whose prompt a run on this node uses. A resumed split restarts the stage that began it. */
function promptStage(node: NodeRow): string {
  return node.stage === "splitting" ? (node.return_stage ?? node.stage) : node.stage;
}

/** Where an improvement came from, what it may change, and what it proposes so far. */
function improvementSections(db: Db, config: AopConfig, nodeId: string): string[] {
  const improvement = getImprovement(db, config, nodeId);
  const source = improvement.source;
  // An extension's prompts are a build's copy, so a change to them goes to the extension itself.
  const built = [...config.extensionPrompts.values()];
  const prompts = allPromptFiles(config).filter((path) => !built.some((folder) => isWithin(path, folder)));
  const repo = config.improvementsRepo === null ? null : canonicalPath(config.improvementsRepo);
  /** Where a proposal's file is in that repo, which is where a PR's worktree has it. */
  const inRepo = (path: string) => {
    if (repo === null) return "";
    return isWithin(path, repo) ? `; in the repo at ${relative(repo, path).replaceAll("\\", "/")}` : "; outside the repo";
  };
  return [
    ...section(
      "Source message",
      source === null
        ? []
        : [
            `From node ${source.node_id ?? "(deleted)"} "${source.node_title}"${source.project_name ? ` in project ${source.project_name}` : ""}:`,
            source.excerpt,
          ],
    ),
    ...section("What can change", [
      `- Files inside ${config.improvementsDir}, where you start`,
      ...prompts.map((path) => `- ${path}`),
      "Never edit them directly: the `propose` tool stores each change for review, and only a human saves one to its real file.",
      config.improvementsRepo === null
        ? "That folder isn't in a git repo, so Raise PR isn't offered."
        : `That folder is in the git repo ${config.improvementsRepo}.`,
    ]),
    ...section(
      "Proposed changes",
      listProposals(db, config, nodeId).map((p) => `- ${p.path} (${p.current === null ? "new file" : "changes the file"}, last by ${p.updated_by}${inRepo(p.path)})`),
    ),
  ];
}

/** For an agent carrying on its session. Its old run ID no longer works, and the node and stage prompt may have changed. */
const RESUMED = [
  "AOP restarted, which stopped you partway through. Carry on from where you left off: don't start again.",
  "- Whatever you were in the middle of may be half done, so check it first. Anything you had running in the background has stopped.",
  "- You have a new run ID, on the `Run:` line below. Use it for every write from now on, as the old one is refused.",
  "- Your node and your stage's instructions follow as they are now. They may have changed.",
].join("\n");

/**
 * Everything a launched agent gets on stdin, with its branch's stage prompt on a branch, as read when
 * the config was loaded. `resumed` is for one carrying on an earlier session.
 */
export function buildPrompt(
  db: Db,
  config: AopConfig,
  node: NodeRow,
  run: { id: string; branchStage: string | undefined; resumed: boolean },
): string {
  const stage = run.branchStage ?? promptStage(node);
  const promptFile = graphFor(graphsOf(config), node).stages.get(stage)?.prompt;
  const prompt = promptFile === undefined ? undefined : config.prompts.get(promptFile);
  if (prompt === undefined) throw new Error(`Stage "${stage}" has no prompt in its process file`);
  return [run.resumed ? RESUMED : LOAD_SKILLS, nodeContext(db, config, node.id, run.id), prompt.trimEnd()].join("\n\n") + "\n";
}
