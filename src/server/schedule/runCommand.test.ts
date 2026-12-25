import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { isAlive } from "../os/osProcesses.js";
import { aopHome } from "../shared/paths.js";
import { runCommand } from "./runCommand.js";

/** A command running `script` as a file beside the process file, as a user's would. */
function commandOf(script: string, timeoutMs = 30_000) {
  const cwd = mkdtempSync(join(aopHome(), "command-"));
  writeFileSync(join(cwd, "check.mjs"), script);
  return { name: "check", run: "node ./check.mjs", cwd, everyMs: 60_000, timeoutMs };
}

const never = () => new AbortController().signal;

/** Writes its process ID, then hangs. */
const HANGS = `import { writeFileSync } from "node:fs"; writeFileSync("pid", String(process.pid)); setInterval(() => {}, 1000);`;

const pidIn = (cwd: string) => Number(readFileSync(join(cwd, "pid"), "utf8"));

it("gives the command its input on stdin and returns what it prints", async () => {
  const command = commandOf(`let s = ""; for await (const c of process.stdin) s += c; console.log(JSON.parse(s).title);`);
  expect(await runCommand(command, { title: "Fix “it” & more" }, never())).toBe("Fix “it” & more\n");
});

it("rejects with stderr when the command fails", async () => {
  const command = commandOf(`console.error("gh isn't signed in"); process.exitCode = 3;`);
  await expect(runCommand(command, {}, never())).rejects.toMatchObject({ exitCode: 3, message: "It exited with 3: gh isn't signed in" });
});

it("kills a command at its timeout, with what it started", async () => {
  const command = commandOf(HANGS, 5_000);
  await expect(runCommand(command, {}, never())).rejects.toThrow("still running after 5 seconds");
  await expect.poll(() => isAlive(pidIn(command.cwd)), { timeout: 10_000 }).toBe(false);
});

it("kills a command when it's told to stop", async () => {
  const command = commandOf(HANGS);
  const stopping = new AbortController();
  const run = runCommand(command, {}, stopping.signal);
  const stopped = expect(run).rejects.toThrow("It was stopped");
  await expect.poll(() => existsSync(join(command.cwd, "pid")) && pidIn(command.cwd) > 0, { timeout: 20_000 }).toBe(true);
  stopping.abort();
  await stopped;
  await expect.poll(() => isAlive(pidIn(command.cwd)), { timeout: 10_000 }).toBe(false);
});
