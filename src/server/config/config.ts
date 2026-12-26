import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { z } from "zod";
import type { ConfigView } from "../../shared/config/types.js";
import { IMPROVEMENTS_PROJECT_ID } from "../../shared/improvements/improvementsProjectId.js";
import { ConfigError } from "../shared/errors.js";
import { aopHome, configPath, isWithin, repoAround, resolveConfigPath } from "../shared/paths.js";
import { builtExtensionPrompts, type ExtensionPrompts } from "../stages/stagePrompt.js";
import { loadStagesFile, promptFiles, type StageGraph } from "../stages/stages.js";
import { parseYaml, parseYamlFile } from "../shared/yamlFile.js";

const command = z.string().trim().min(1);

const settingsSchema = z.strictObject({
  agent_session_command: z
    .string({ error: (issue) => (issue.input === undefined ? "required" : "must be a command") })
    .trim()
    .min(1),
  out_of_sandbox_command: command.optional(),
  open_from: z.string().trim().min(1).default("~/code"),
  agent_timeout_minutes: z.number().positive().default(60),
  stages: z.string().min(1),
  project_stages: z.record(z.string().min(1), z.string().min(1)).optional(),
  improvement_stages: z.string().min(1).optional(),
  improvements_path: z.string().trim().min(1).default("./skills"),
  // Compiled in by `aop serve`, which checks them. The server never reads them.
  extensions: z.array(z.string().trim().min(1)).optional(),
});

type Settings = z.infer<typeof settingsSchema>;

export interface AopConfig extends Settings {
  /** Absolute path to `stages.yaml`. */
  stagesPath: string;
  /** Absolute path of `open_from`, where agents start for projects with no path. May not exist. */
  openFromPath: string;
  graph: StageGraph;
  /** Projects with a process of their own, by project ID. Every other project follows `graph`. */
  projectStages: Map<string, LinkedStages>;
  /** Absolute path to `improvement_stages.yaml`, or null when improvements are off. */
  improvementStagesPath: string | null;
  /** The improvement pipeline, or null when improvements are off. */
  improvementGraph: StageGraph | null;
  /** Absolute path of `improvements_path`, where improvement agents start. May not exist. */
  improvementsDir: string;
  /** The git repo holding `improvementsDir`, which Raise PR needs, or null. */
  improvementsRepo: string | null;
  /** The text of `config.yaml` and each process file, by absolute path, as loaded. Null if it couldn't be read. */
  sources: Map<string, string | null>;
  /** Each prompt file's text, by absolute path, as read with the rest. */
  prompts: Map<string, string>;
  /** The built extensions' prompt folders, which process files can name prompts from. */
  extensionPrompts: ExtensionPrompts;
}

interface LinkedStages {
  path: string;
  graph: StageGraph;
  /** The file's text. */
  source: string | null;
}

const mappingSchema = z.record(z.string(), z.unknown());

/**
 * Reads a linked process file, adding its problems. Returns null if it can't be found. `key` is the setting naming it, and `label` how its
 * problems name it.
 */
function loadLinkedStages(
  home: string,
  file: string,
  key: string,
  setting: string,
  problems: string[],
  extensions: ExtensionPrompts,
  label?: string,
): LinkedStages | null {
  const path = resolveConfigPath(home, setting);
  if (!existsSync(path)) {
    problems.push(`${path}: file not found. Create it, or point "${key}" in ${file} at your process file.`);
    return null;
  }
  // Before it's parsed, so that an edit in between shows as a change.
  const source = readText(path);
  const { graph, problems: stageProblems } = loadStagesFile(path, label, extensions);
  problems.push(...stageProblems);
  return { path, graph, source };
}

/** A file's text, or null if it can't be read. */
function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** The files a loaded config came from that hold something else now, or have gone. */
export function changedFiles(config: Pick<AopConfig, "sources" | "prompts">): string[] {
  return [...config.sources, ...config.prompts].filter(([path, text]) => readText(path) !== text).map(([path]) => path);
}

/** Each `project_stages` entry's process. Its problems name the project, since stage problems don't name the file. */
function loadProjectStages(
  home: string,
  file: string,
  raw: unknown,
  problems: string[],
  extensions: ExtensionPrompts,
): Map<string, LinkedStages> {
  const loaded = new Map<string, LinkedStages>();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return loaded;
  for (const [projectId, setting] of Object.entries(raw)) {
    const key = `project_stages.${projectId}`;
    if (projectId === IMPROVEMENTS_PROJECT_ID) {
      problems.push(`${file}: ${key}: improvements follow improvement_stages, not a project's process`);
      continue;
    }
    if (typeof setting !== "string" || setting.length === 0) continue; // The settings schema reports it.
    const own: string[] = [];
    const stages = loadLinkedStages(home, file, key, setting, own, extensions, `${key} (${basename(resolveConfigPath(home, setting))})`);
    problems.push(...own.map((problem) => (problem.startsWith(key) ? problem : `${key}: ${problem}`)));
    if (stages !== null) loaded.set(projectId, stages);
  }
  return loaded;
}

/**
 * Loads and validates the machine's one config, `config.yaml` in AOP_HOME, the process files it
 * links to and their prompts. Throws ConfigError with every problem found across them all.
 *
 * Reads the files every time. `aop serve` calls it once at start and passes the result down, so
 * edits apply when it next starts. `extensions` are the built extensions' prompt folders.
 */
export function loadConfig(home: string = aopHome(), extensions: ExtensionPrompts = builtExtensionPrompts()): AopConfig {
  return readConfig(home, extensions);
}

function settingsProblems(file: string, error: z.ZodError): string[] {
  return error.issues.map((issue) => `${file}: ${issue.path.join(".") || "(root)"}: ${issue.message}`);
}

/**
 * Every problem in `source` as the contents of `config.yaml` at `file`, on its own. The files it
 * links to are checked when the config is next loaded, so they can be fixed in either order.
 */
export function configSourceProblems(source: string, file: string): string[] {
  const parsed = parseYaml(source, file);
  if (!parsed.ok) return parsed.problems;
  const mapping = mappingSchema.safeParse(parsed.value);
  if (!mapping.success) return [`${file}: must be a mapping of settings`];
  const settings = settingsSchema.safeParse(mapping.data);
  return settings.success ? [] : settingsProblems(file, settings.error);
}

function readConfig(home: string, extensions: ExtensionPrompts): AopConfig {
  const file = configPath(home);
  if (!existsSync(file)) {
    throw new ConfigError([
      `${file}: file not found. Create it, with at least "agent_session_command: <the command that starts an agent session>" and "stages: ./stages.yaml".`,
    ]);
  }

  const source = readText(file);
  const parsed = parseYamlFile(file);
  if (!parsed.ok) throw new ConfigError(parsed.problems);
  const mapping = mappingSchema.safeParse(parsed.value);
  if (!mapping.success) throw new ConfigError([`${file}: must be a mapping of settings`]);
  const raw = mapping.data;

  const problems: string[] = [];
  const settings = settingsSchema.safeParse(raw);
  if (!settings.success) problems.push(...settingsProblems(file, settings.error));

  // Still check stages.yaml when another setting is bad, so one run reports everything.
  const stagesSetting = raw["stages"];
  if (typeof stagesSetting !== "string" || stagesSetting.length === 0) throw new ConfigError(problems);
  const stages = loadLinkedStages(home, file, "stages", stagesSetting, problems, extensions);
  if (stages === null) throw new ConfigError(problems);
  const projectStages = loadProjectStages(home, file, raw["project_stages"], problems, extensions);

  const improvementSetting = raw["improvement_stages"];
  const improvements =
    typeof improvementSetting === "string" && improvementSetting.length > 0
      ? loadLinkedStages(home, file, "improvement_stages", improvementSetting, problems, extensions, "improvement_stages.yaml")
      : null;

  if (!settings.success || problems.length > 0) throw new ConfigError(problems);

  const improvementsDir = resolveConfigPath(home, settings.data.improvements_path);
  // Its agents may change what's in it, and AOP_HOME holds the config, database and logs.
  if (isWithin(resolve(home), improvementsDir)) {
    throw new ConfigError([`${file}: improvements_path: ${improvementsDir} can't be AOP_HOME (${home}) or a folder holding it`]);
  }
  const config: Omit<AopConfig, "prompts"> = {
    ...settings.data,
    extensionPrompts: extensions,
    stagesPath: stages.path,
    openFromPath: resolveConfigPath(home, settings.data.open_from),
    graph: stages.graph,
    projectStages,
    improvementStagesPath: improvements?.path ?? null,
    improvementGraph: improvements?.graph ?? null,
    improvementsDir,
    improvementsRepo: repoAround(improvementsDir),
    sources: new Map([[file, source], ...linkedSources([stages, ...projectStages.values(), improvements])]),
  };
  return { ...config, prompts: readPrompts(file, config) };
}

const linkedSources = (linked: (LinkedStages | null)[]) => linked.flatMap((one) => (one === null ? [] : [[one.path, one.source] as const]));

/** Each prompt file's text, read now so a run uses what was there at the start. */
function readPrompts(file: string, config: Omit<AopConfig, "prompts">): Map<string, string> {
  const prompts = new Map<string, string>();
  const problems: string[] = [];
  for (const path of allPromptFiles(config)) {
    try {
      prompts.set(path, readFileSync(path, "utf8"));
    } catch (error) {
      problems.push(`${file}: can't read the prompt ${path}: ${(error as Error).message}`);
    }
  }
  if (problems.length > 0) throw new ConfigError(problems);
  return prompts;
}

/** Every prompt file of every process: the shared one, each project's own and the improvement pipeline. */
export function allPromptFiles(config: Pick<AopConfig, "graph" | "projectStages" | "improvementGraph">): string[] {
  const graphs = [config.graph, ...[...config.projectStages.values()].map((own) => own.graph), config.improvementGraph];
  return [...new Set(graphs.flatMap((graph) => (graph === null ? [] : promptFiles(graph))))];
}

/** What the settings page shows: the config this server loaded when it started. */
export function describeConfig(config: AopConfig, home: string = aopHome()): ConfigView {
  return {
    config_path: configPath(home),
    problems: [],
    settings: {
      agent_session_command: config.agent_session_command,
      out_of_sandbox_command: config.out_of_sandbox_command ?? null,
      open_from: config.open_from,
      open_from_path: config.openFromPath,
      agent_timeout_minutes: config.agent_timeout_minutes,
      stages: config.stages,
      stages_path: config.stagesPath,
      project_stages: [...config.projectStages].map(([project_id, own]) => ({
        project_id,
        stages: config.project_stages?.[project_id] ?? "",
        stages_path: own.path,
      })),
      improvement_stages: config.improvement_stages ?? null,
      improvement_stages_path: config.improvementStagesPath,
      improvements_path: config.improvements_path,
      improvements_dir: config.improvementsDir,
      improvements_repo: config.improvementsRepo,
    },
  };
}
