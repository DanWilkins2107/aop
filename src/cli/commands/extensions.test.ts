import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../cli.js";
import type { Command, CommandOverride } from "../shared/command.js";
import { CliFailure } from "../shared/cliFailure.js";
import { type CliExtension, extendCommands, loadCliExtensions } from "./extensions.js";

const hello: Command = {
  name: "hello",
  version: 1,
  usage: ["aop hello <who>"],
  run(c, argv) {
    c.log(`Hello, ${argv[0] ?? "world"}`);
    return Promise.resolve();
  },
};

/** Wraps the command's output in brackets. */
const bracket = (id: string, version = 1): CommandOverride => ({
  id,
  version,
  async run(c, argv, Original) {
    c.log("[");
    await Original.run(c, argv);
    c.log("]");
  },
});

/** Collects warnings. */
function warnings(): { list: string[]; warn: (text: string) => void } {
  const list: string[] = [];
  return {
    list,
    warn: (text) => {
      list.push(text);
    },
  };
}

async function aop(argv: string[], extensions: CliExtension[]) {
  const out = { code: -1, stdout: "", stderr: "" };
  const sink = (key: "stdout" | "stderr") =>
    new Writable({
      write(chunk: Buffer, _encoding, done) {
        out[key] += chunk.toString();
        done();
      },
    });
  const exit = (code: number) => {
    out.code = code;
  };
  await runCli({ argv, env: {}, stdout: sink("stdout"), stderr: sink("stderr"), exit }, extensions);
  return out;
}

describe("extendCommands", () => {
  it("adds an extension's command under its own ID, and later extensions can override it", async () => {
    const res = await aop(["hello", "Ann"], [
      { extension: "greet", layers: [hello] },
      { extension: "wrap", layers: [bracket("greet.cli.hello")] },
    ]);
    expect(res).toEqual({ code: 0, stdout: "[\nHello, Ann\n]\n", stderr: "" });
  });

  it("overrides AOP's own commands under aop.cli.<name>", () => {
    const list = extendCommands([{ extension: "x", layers: [{ ...bracket("aop.cli.ps"), help: "Wrapped." }] }], () => {});
    expect(list.find((command) => command.id === "aop.cli.ps")?.help).toBe("Wrapped.");
  });

  it("refuses a command whose name is taken, by AOP or an earlier extension", () => {
    const { list: warned, warn } = warnings();
    const list = extendCommands(
      [
        { extension: "one", layers: [{ ...hello, name: "logs" }, hello] },
        { extension: "two", layers: [hello] },
      ],
      warn,
    );
    expect(list.filter((command) => command.name === "hello").map((command) => command.id)).toEqual(["one.cli.hello"]);
    expect(list.find((command) => command.name === "logs")?.extension).toBeUndefined();
    expect(warned).toEqual([`one's command "logs" is skipped, as AOP already has one.`, `two's command "hello" is skipped, as one already has one.`]);
  });

  it("warns of an override of another version, or of no command, and still applies the first", () => {
    const { list: warned, warn } = warnings();
    const list = extendCommands([{ extension: "x", layers: [{ ...bracket("aop.cli.ps", 2), usage: ["aop ps --new"] }, bracket("aop.cli.nope")] }], warn);
    expect(list.find((command) => command.id === "aop.cli.ps")?.usage).toEqual(["aop ps --new"]);
    expect(warned).toEqual(["x overrides aop.cli.ps v2, but its command is v1.", "x overrides aop.cli.nope, but there's no such command."]);
  });

  it("runs the layer below when an override throws before reaching it", async () => {
    const broken: CommandOverride = { id: "greet.cli.hello", version: 1, run: () => Promise.reject(new Error("boom")) };
    const res = await aop(["hello"], [
      { extension: "greet", layers: [hello] },
      { extension: "bad", layers: [broken] },
    ]);
    expect(res).toEqual({ code: 0, stdout: "Hello, world\n", stderr: "bad's override of greet.cli.hello failed, so it's skipped: boom\n" });
  });

  it("passes a command's own failure on, without falling back", async () => {
    const failing: CommandOverride = { id: "greet.cli.hello", version: 1, run: () => Promise.reject(new CliFailure("No")) };
    const res = await aop(["hello"], [
      { extension: "greet", layers: [hello] },
      { extension: "strict", layers: [failing] },
    ]);
    expect(res).toEqual({ code: 1, stdout: "", stderr: "No\n" });
  });

  it("lists added commands in the help under the extension that added them", async () => {
    const res = await aop(["help"], [{ extension: "greet", layers: [hello] }]);
    expect(res.stdout).toContain("From extensions:\n  aop hello <who>  (greet)\n");
    expect(res.stdout.indexOf("aop hello")).toBeGreaterThan(res.stdout.indexOf("aop --version"));
  });
});

describe("loadCliExtensions", () => {
  let dir = "";
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function built(extensions: { name: string; cli?: string }[]): void {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "aop-cli-extensions-")));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
    const record = extensions.map(({ name, cli }) => {
      if (cli === undefined) return { name, entries: { web: "web/index.js" } };
      mkdirSync(join(dir, name, "cli"), { recursive: true });
      writeFileSync(join(dir, name, "cli", "index.js"), cli);
      return { name, entries: { cli: "cli/index.js" } };
    });
    writeFileSync(join(dir, "extension-build.json"), JSON.stringify({ extensions: record, problems: [] }));
  }

  it("is none, silently, with no build", async () => {
    const { list: warned, warn } = warnings();
    expect(await loadCliExtensions(warn, join(tmpdir(), "aop-no-such-build"))).toEqual([]);
    expect(warned).toEqual([]);
  });

  it("loads each cli entry in order, skipping with a warning one that throws or exports something else", async () => {
    built([
      { name: "web-only" },
      { name: "throws", cli: 'throw new Error("bad");' },
      { name: "wrong", cli: "export default { name: 'x' };" },
      { name: "good", cli: "export default [{ name: 'hi', version: 1, usage: ['aop hi'], run: async (c) => c.log('hi') }];" },
    ]);
    const { list: warned, warn } = warnings();
    const loaded = await loadCliExtensions(warn, dir);
    expect(loaded.map((one) => [one.extension, one.layers.length])).toEqual([["good", 1]]);
    expect(warned).toEqual([
      "throws's commands are skipped, as they failed to load: bad",
      "wrong's commands are skipped, as its cli entry must default-export a list of commands and overrides.",
    ]);
  });
});
