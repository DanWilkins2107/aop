import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { aopHome } from "../shared/paths.js";
import { openDb } from "./db.js";
import { migrations } from "./migrations.js";

const T = "2026-01-01T00:00:00.000Z";

describe("upgrading improvements to ordinary nodes", () => {
  it("keeps the nodes and their project, and moves sources and proposals into messages", () => {
    const step = migrations.findIndex((m) => m.sql.includes("DROP COLUMN kind"));
    expect(step).toBeGreaterThan(0);
    const path = join(mkdtempSync(join(aopHome(), "upgrade-")), "aop.db");
    const old = new Database(path);
    old.function("aop_project_being_deleted", { deterministic: false }, () => null);
    for (const migration of migrations.slice(0, step)) old.exec(migration.sql);
    old.pragma(`user_version = ${step}`);
    old.pragma("foreign_keys = ON");
    old.exec(`
      INSERT INTO projects (id, created_at, name, repo_path) VALUES ('p', '${T}', 'P', '/repo/p'), ('improvements', '${T}', 'Improvements', NULL);
      INSERT INTO nodes (id, created_at, project_id, title, type, stage, kind) VALUES
        ('w', '${T}', 'p', 'Work', 'dev', 'implement', 'work'),
        ('n', '${T}', 'improvements', 'Better tests', 'improvement', 'draft_change', 'improvement'),
        ('bare', '${T}', 'improvements', 'No source', 'improvement', 'done', 'improvement');
      INSERT INTO messages (id, created_at, node_id, stage, author, body) VALUES ('m', '${T}', 'w', 'implement', 'agent', 'Skipped them');
      INSERT INTO improvements (id, created_at, node_id, source_node_id, source_message_id, source_excerpt, source_node_title)
        VALUES ('i', '${T}', 'n', 'w', 'm', 'Skipped them', 'Work'), ('i2', '${T}', 'bare', NULL, NULL, NULL, NULL);
      INSERT INTO proposals (id, created_at, node_id, path, content, updated_at, updated_by) VALUES ('pr', '${T}', 'n', '/x.md', 'New wombat', '${T}', 'agent');
    `);
    old.close();

    const upgraded = openDb(path);
    try {
      expect(upgraded.prepare("SELECT id, project_id, stage FROM nodes ORDER BY rowid").all()).toEqual([
        { id: "w", project_id: "p", stage: "implement" },
        { id: "n", project_id: "improvements", stage: "draft_change" },
        { id: "bare", project_id: "improvements", stage: "done" },
      ]);
      expect(upgraded.prepare("SELECT node_id, author, body FROM messages WHERE id <> 'm' ORDER BY rowid").all()).toEqual([
        { node_id: "n", author: "system", body: 'Captured from a message on "Work" (node w):\n\nSkipped them' },
        { node_id: "n", author: "system", body: "Proposed contents of /x.md, last changed by agent:\n\n~~~~~~\nNew wombat\n~~~~~~" },
      ]);
      expect(upgraded.prepare("SELECT count(*) AS n FROM messages_fts WHERE messages_fts MATCH 'wombat'").get()).toEqual({ n: 1 });
      expect(upgraded.pragma("foreign_key_check")).toEqual([]);
      // The project takes new nodes like any other.
      upgraded.prepare("INSERT INTO nodes (id, created_at, project_id, title, type, stage) VALUES ('new', ?, 'improvements', 't', 'dev', 'implement')").run(T);
    } finally {
      upgraded.close();
    }
  });
});
