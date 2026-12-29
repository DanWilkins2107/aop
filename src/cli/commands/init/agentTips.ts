import { agentToolFor } from "../../../server/runs/agentOutput.js";
import { MCP_PORT } from "../../../shared/http/mcpPort.js";

const MCP_URL = `http://127.0.0.1:${MCP_PORT}/mcp`;

/** Codex flags that say what it may do unattended. Without one, `codex exec` can only read files. */
const CODEX_ACCESS = /--approve-for-me|--sandbox|--profile|--yolo|--dangerously-bypass-approvals-and-sandbox|approvals_reviewer|sandbox_mode|\s-[sp]\b/;

/** How to let agents work with nobody there to approve things, or null if the command already does. */
export function unattendedTip(command: string): string | null {
  if (agentToolFor(command) === "codex") {
    if (CODEX_ACCESS.test(command)) return null;
    return "Agents run headless, so they can't ask you to approve commands or edits, and Codex is read-only by default. Consider its automatic review: add `--approve-for-me` to agent_session_command.";
  }
  if (command.includes("--permission-mode")) return null;
  return "Agents run headless, so they can't ask you to approve commands or edits. Consider Claude Code's auto mode: add `--permission-mode auto` to agent_session_command, or set permissions.defaultMode to \"auto\" in ~/.claude/settings.json.";
}

/** How to give agents AOP's MCP server. */
export function connectTip(command: string): string {
  if (agentToolFor(command) === "codex") {
    return [
      `Agents need AOP's MCP server. For Codex: codex mcp add aop --url ${MCP_URL}`,
      'Then add `default_tools_approval_mode = "approve"` under [mcp_servers.aop] in ~/.codex/config.toml, so its tools never wait for approval.',
    ].join("\n");
  }
  return `Agents need AOP's MCP server. For Claude Code: claude mcp add --scope user --transport http aop ${MCP_URL}`;
}
