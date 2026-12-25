// The stage command runs kept to look back on: those that changed their node, and those that failed.

import type { PastCommandRun } from "../../shared/schedule/types.js";
import type { Db } from "../db/db.js";
import { newId } from "../db/records.js";

/** How many runs of one command on one node to keep, so one that always fails can't fill the database. */
const KEPT = 50;

export function recordCommandRun(db: Db, nodeId: string, run: Omit<PastCommandRun, "id">): void {
  db.transaction(() => {
    db.prepare(
      `INSERT INTO command_runs (id, node_id, stage, command, started_at, ended_at, exit_code, outcome, message, error)
        VALUES (@id, @nodeId, @stage, @command, @started_at, @ended_at, @exit_code, @outcome, @message, @error)`,
    ).run({ ...run, id: newId(), nodeId });
    db.prepare(
      `DELETE FROM command_runs WHERE rowid IN (
        SELECT rowid FROM command_runs WHERE node_id = ? AND command = ? ORDER BY rowid DESC LIMIT -1 OFFSET ${KEPT})`,
    ).run(nodeId, run.command);
  })();
}

/** Newest first. */
export function listCommandRuns(db: Db, nodeId: string): PastCommandRun[] {
  return db
    .prepare(
      `SELECT id, stage, command, started_at, ended_at, exit_code, outcome, message, error
        FROM command_runs WHERE node_id = ? ORDER BY rowid DESC`,
    )
    .all(nodeId) as PastCommandRun[];
}
