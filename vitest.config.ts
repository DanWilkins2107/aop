import { defineConfig } from "vitest/config";
import { overridesPlugin } from "./web/overridesPlugin.js";

/** The files that start real processes (the server, fake agents, the CLI's entry point, the TypeScript compiler), and so are slow. */
const INTEGRATION = [
  "src/server/runs/agentPolicy.test.ts",
  "src/server/runs/orchestrator.test.ts",
  "src/server/runs/orchestrator.branches.test.ts",
  "src/server/runs/orchestrator.limit.test.ts",
  "src/server/runs/orchestrator.recovery.test.ts",
  "src/server/runs/orchestrator.resume.test.ts",
  "src/server/serve.test.ts",
  "src/server/runs/runs.test.ts",
  "src/server/runs/orchestrator.consistency.test.ts",
  "src/server/schedule/runCommand.test.ts",
  "src/cli/cli.test.ts",
  "src/cli/main.test.ts",
  "src/cli/commands/init/runInit.test.ts",
  "src/cli/commands/logs.test.ts",
  "src/cli/commands/project.test.ts",
  "src/cli/commands/ps.test.ts",
  "src/cli/commands/reap.test.ts",
  "src/cli/commands/release.test.ts",
  "src/cli/commands/steer.test.ts",
  "src/cli/commands/serve/extensionBuild.test.ts",
  "src/cli/commands/serve/extensionBuild.overrides.test.ts",
  "src/cli/commands/serve/extensionBuild.sample.test.ts",
  "src/cli/commands/stop.test.ts",
  "src/mcp/server.test.ts",
];

export default defineConfig({
  // Tests see AOP's own components, whatever extensions the checkout last built.
  plugins: [overridesPlugin(null)],
  test: {
    // Points AOP_HOME at a temp dir before any test code runs.
    setupFiles: ["test-shared/setup.ts"],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["test/**/*.test.ts", "src/**/*.test.ts", "meta/**/*.test.ts"],
          exclude: INTEGRATION,
          sequence: { groupOrder: 0 },
          // Generous for in-process tests, because the dev machine is Windows and often busy.
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: INTEGRATION,
          // One file at a time, after the unit tests: run side by side, the processes start too slowly for their waits.
          fileParallelism: false,
          sequence: { groupOrder: 1 },
          // Process lookups and kills on Windows are PowerShell calls, a second or more each.
          testTimeout: 90_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
