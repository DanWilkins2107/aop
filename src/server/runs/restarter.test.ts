import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG_YAML, makeHome, STAGES_YAML } from "../../../test-shared/harness.js";
import { loadConfig } from "../config/config.js";
import { ChangeFeed, EVERYTHING } from "../db/changes.js";
import { ConfigError } from "../shared/errors.js";
import { Restarter } from "./restarter.js";

const WATCH_INTERVAL_MS = 20;

describe("restarting from the UI", () => {
  let home: string;
  let prompts: Map<string, string>;
  const relaunch = vi.fn<(limit: number | null) => Promise<void>>();
  const stop = vi.fn<() => void>();
  const changes = new ChangeFeed();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    home = makeHome();
    vi.stubEnv("AOP_HOME", home);
    prompts = new Map();
    relaunch.mockReset().mockResolvedValue(undefined);
    stop.mockReset();
    return () => {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    };
  });

  function restarter(): Restarter {
    const made = new Restarter({
      config: loadConfig(),
      changes,
      relauncher: { extensions: () => ({ problems: [], prompts }), relaunch },
      agentLimit: () => 2,
      watchIntervalMs: WATCH_INTERVAL_MS,
    });
    made.start(stop);
    return made;
  }

  it("lists the config, process and prompt files that no longer hold what was loaded", () => {
    const made = restarter();
    expect(made.view()).toEqual({ can_restart: true, restarting: false, changed: [] });
    const [config, stages, prompt] = ["config.yaml", "stages.yaml", join("prompts", "implement.md")].map((file) => join(home, file)) as [string, string, string];
    writeFileSync(config, `${CONFIG_YAML}\n`);
    writeFileSync(stages, `${STAGES_YAML}\n`);
    rmSync(prompt);
    expect(made.view().changed).toEqual([config, stages, prompt]);
    writeFileSync(config, CONFIG_YAML);
    expect(made.view().changed).toEqual([stages, prompt]);
  });

  it("tells open pages when a file changes", () => {
    restarter();
    const heard = vi.fn<(notice: unknown) => void>();
    const unsubscribe = changes.subscribe(heard);
    writeFileSync(join(home, "prompts", "implement.md"), "Do it better.");
    expect(heard).not.toHaveBeenCalled();
    vi.advanceTimersByTime(WATCH_INTERVAL_MS);
    expect(heard).toHaveBeenCalledWith(EVERYTHING);
    unsubscribe();
  });

  it("asks for a new server with the current agent limit, then stops this one, once", async () => {
    const made = restarter();
    expect(await made.restart()).toMatchObject({ restarting: true });
    await made.restart();
    expect(relaunch.mock.calls).toEqual([[2]]);
    vi.advanceTimersByTime(249);
    expect(stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(stop).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1_000);
    expect(stop).toHaveBeenCalledOnce();
  });

  it("refuses a config that wouldn't load, and stops nothing", async () => {
    const made = restarter();
    writeFileSync(join(home, "stages.yaml"), "stages: { a: { turn: agent } }\ntypes: {}\n");
    await expect(made.restart()).rejects.toThrow(ConfigError);
    expect(relaunch).not.toHaveBeenCalled();
    expect(made.view().restarting).toBe(false);
  });

  it("accepts a prompt from an extension the next build will add", async () => {
    const made = restarter();
    const folder = join(home, "added", "prompts");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "implement.md"), "Do it my way.");
    writeFileSync(join(home, "stages.yaml"), STAGES_YAML.replace("./prompts/implement.md", "added:implement.md"));
    await expect(made.restart()).rejects.toThrow("isn't built");
    prompts.set("added", folder);
    expect(await made.restart()).toMatchObject({ restarting: true });
  });
});
