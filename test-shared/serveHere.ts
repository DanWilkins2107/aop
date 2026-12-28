import { homedir } from "node:os";
import { resolve } from "node:path";
import { format } from "node:util";
import { onTestFinished, vi } from "vitest";
import { runServer } from "../src/server/serve.js";

interface Served {
  /** Where its API listens, or undefined if it refused to start. */
  url: string | undefined;
  exitCode: typeof process.exitCode;
  /** What it printed as errors, with any stack traces. */
  errors: string;
}

/**
 * Starts a server as `aop serve` does, but in this process, which has its code loaded already: a new
 * process can take over 30 seconds to load it on a busy Windows machine. Returns once it has cleared up
 * what a crash left, or refused to start. If it started, it's stopped when the test finishes.
 * `env` is set until then, and an undefined value unsets.
 */
export async function serveHere(env: Record<string, string | undefined>, args: string[] = ["--port", "0"]): Promise<Served> {
  const outerExitCode = process.exitCode;
  const realHome = homedir();
  const before = new Set(process.listeners("SIGHUP"));
  onTestFinished(async () => {
    const stop = process.listeners("SIGHUP").find((listener) => !before.has(listener));
    if (stop) {
      for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) process.off(signal, stop);
      // Exiting is the last thing a clean shutdown does.
      await new Promise<void>((done) => {
        vi.spyOn(process, "exit").mockImplementation((() => done()) as unknown as typeof process.exit);
        stop("SIGHUP");
      });
    }
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }, 60_000);

  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  // With no AOP_HOME the server uses the user's home, which must then be a stand-in.
  if (!process.env["AOP_HOME"] && resolve(homedir()) === resolve(realHome)) {
    throw new Error("Tests must not run against the real ~/.aop");
  }
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

  let exitCode: typeof process.exitCode;
  try {
    await runServer(args, "Usage: test");
    exitCode = process.exitCode;
  } finally {
    process.exitCode = outerExitCode;
  }
  const printed = log.mock.calls.map((call) => format(...call)).join("\n");
  return {
    url: /^AOP listening on (\S+)$/m.exec(printed)?.[1],
    exitCode,
    errors: error.mock.calls.map((call) => format(...call)).join("\n"),
  };
}
