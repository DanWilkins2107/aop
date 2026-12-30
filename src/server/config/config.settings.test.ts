import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "./config.js";
import { aopHome, configPath, resolveConfigPath } from "../shared/paths.js";
import { agentStartPath } from "../projects/projects.js";
import type { ConfigView } from "../../shared/config/types.js";
import { CONFIG_YAML, harness, makeHome, writeFiles, type Harness } from "../../../test-shared/harness.js";

const ROOT = resolve(import.meta.dirname, "../../..");

describe("open_from", () => {
  const withOpenFrom = (value: string) =>
    makeHome({ "config.yaml": `agent_session_command: s\nstages: ./stages.yaml\nopen_from: ${JSON.stringify(value)}\n` });

  it("takes an absolute path as written", () => {
    const absolute = resolve("/somewhere/else");
    expect(loadConfig(withOpenFrom(absolute))).toMatchObject({ open_from: absolute, openFromPath: absolute });
  });

  it("expands ~ to the user's home", () => {
    expect(loadConfig(withOpenFrom("~")).openFromPath).toBe(homedir());
    expect(loadConfig(withOpenFrom("~/code")).openFromPath).toBe(join(homedir(), "code"));
    expect(loadConfig(withOpenFrom("~\\code")).openFromPath).toBe(join(homedir(), "code"));
  });

  it("resolves a relative path from the config's folder, the same as stages", () => {
    const home = withOpenFrom("./work");
    expect(loadConfig(home).openFromPath).toBe(join(home, "work"));
  });

  it("defaults to ~/code, which doesn't have to exist", () => {
    const home = makeHome({ "config.yaml": "agent_session_command: s\nstages: ./stages.yaml\n" });
    expect(loadConfig(home)).toMatchObject({ open_from: "~/code", openFromPath: join(homedir(), "code") });
  });

  it("only treats a whole ~ segment as home", () => {
    expect(resolveConfigPath("/base", "~other")).toBe(resolve("/base", "~other"));
  });
});

describe("where a project's agents start", () => {
  const config = { openFromPath: resolve("/default") };

  it("is the project's path when it has one", () => {
    expect(agentStartPath({ repo_path: resolve("/repo") }, config)).toBe(resolve("/repo"));
  });

  it("is open_from when it doesn't", () => {
    expect(agentStartPath({ repo_path: null }, config)).toBe(resolve("/default"));
  });
});

describe("reading the config over the API", () => {
  let h: Harness;
  beforeEach(() => {
    h = harness();
  });

  it("shows the values, the real file path and where the links resolve", async () => {
    const res = await h.call<ConfigView>("GET", "/api/config");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      config_path: configPath(),
      problems: [],
      settings: {
        agent_session_command: "sandboxed-claude",
        out_of_sandbox_command: "claude",
        open_from: "~/code",
        open_from_path: join(homedir(), "code"),
        agent_timeout_minutes: 30,
        stages: "./stages.yaml",
        stages_path: join(aopHome(), "stages.yaml"),
        project_stages: [],
      },
    });
  });

  it("shows an unset command as null and defaults filled in", async () => {
    writeFiles(aopHome(), { "config.yaml": "agent_session_command: s\nstages: ./stages.yaml\n" });
    h.restart();
    const { settings } = (await h.call<ConfigView>("GET", "/api/config")).body;
    expect(settings).toMatchObject({ out_of_sandbox_command: null, agent_timeout_minutes: 60 });
  });

  it("shows the config it started with, until it restarts", async () => {
    writeFiles(aopHome(), { "config.yaml": CONFIG_YAML.replace("out_of_sandbox_command: claude", "out_of_sandbox_command: other") });
    expect((await h.call<ConfigView>("GET", "/api/config")).body.settings?.out_of_sandbox_command).toBe("claude");
    h.restart();
    expect((await h.call<ConfigView>("GET", "/api/config")).body.settings?.out_of_sandbox_command).toBe("other");
  });

  it("keeps answering with that config when a file goes bad", async () => {
    writeFiles(aopHome(), { "stages.yaml": "not: valid\n" });
    const res = await h.call<ConfigView>("GET", "/api/config");
    expect(res.status).toBe(200);
    expect(res.body.config_path).toBe(configPath());
    expect(res.body.settings?.agent_session_command).toBe("sandboxed-claude");
    expect(res.body.problems).toEqual([]);
  });
});

describe("retired settings", () => {
  it("ignores the settings improvements had before they were an extension, saying so", () => {
    const home = makeHome({ "config.yaml": `${CONFIG_YAML}improvement_stages: ./gone.yaml\nimprovements_path: ./skills\n` });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(loadConfig(home)).not.toHaveProperty("improvement_stages");
      expect(warn.mock.calls.map(([line]) => String(line))).toEqual([
        expect.stringContaining("improvement_stages is ignored"),
        expect.stringContaining("improvements_path is ignored"),
      ]);
    } finally {
      warn.mockRestore();
    }
  });
});

describe("what writes files", () => {
  it("doesn't import anything that writes files anywhere in the server, except for run logs, the server lock and editing the config", () => {
    const READ_ONLY = new Set(["existsSync", "readdirSync", "readFileSync", "realpathSync", "statSync"]);
    const folder = join(ROOT, "src", "server");
    const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      // Each writes only under AOP_HOME: the run logs, and the lock that keeps a second server off it.
      // configFiles saves config.yaml, its process files and their prompts, edited from the UI.
      if (["runLog.ts", "serverLock.ts", "configFiles.ts"].includes(basename(file))) continue;
      const source = readFileSync(join(folder, file), "utf8");
      expect(source, file).not.toMatch(/from "(node:)?fs\/promises"/);
      const allowed = new Set(READ_ONLY);
      if (file === join("runs", "codexContext.ts")) {
        // The session log reader needs a read-only descriptor to read only the tail.
        expect(source.match(/\bopenSync\b/g)).toHaveLength(2);
        expect(source).toContain('const fd = openSync(this.file, "r");');
        allowed.add("openSync").add("closeSync").add("fstatSync").add("readSync");
      }
      for (const [, names] of source.matchAll(/import \{([^}]*)\} from "(?:node:)?fs"/g)) {
        for (const name of (names ?? "").split(",").map((n) => n.trim()).filter(Boolean)) {
          expect(allowed.has(name), `${file} imports ${name}`).toBe(true);
        }
      }
      expect(source, file).not.toMatch(/import \* as \w+ from "(node:)?fs"/);
    }
  });
});
