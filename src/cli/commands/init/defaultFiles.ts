import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { configPath, resolveConfigPath } from "../../../server/shared/paths.js";
import { parseYamlFile } from "../../../server/shared/yamlFile.js";

/** Copies the default process from the package into `home`, skipping any file already there. */
export function copyDefaults(packageRoot: string, home: string, say: (text: string) => void): void {
  const defaults = join(packageRoot, "defaults");
  const files = ["stages.yaml", ...readdirSync(join(defaults, "prompts")).map((name) => join("prompts", name))];
  mkdirSync(join(home, "prompts"), { recursive: true });
  for (const file of files) {
    const target = join(home, file);
    if (existsSync(target)) {
      say(`Kept ${target}`);
      continue;
    }
    copyFileSync(join(defaults, file), target);
    say(`Wrote ${target}`);
  }
}

/** A setting in the config at `home`, if the config reads as a map. */
function configSetting(home: string, key: string): unknown {
  const parsed = parseYamlFile(configPath(home));
  if (!parsed.ok || typeof parsed.value !== "object" || parsed.value === null) return undefined;
  return key in parsed.value ? Reflect.get(parsed.value, key) : undefined;
}

/** Whether the config at `home` links `key` to `home/<file>`, so the default belongs there. */
export function usesHomeFile(home: string, key: string, file: string): boolean {
  const value = configSetting(home, key);
  return typeof value === "string" && resolveConfigPath(home, value) === join(home, file);
}
