# AOP plugin

Skills that teach an agent how to behave on any AOP stage. Stage prompts say what to do; these say how.

| Skill | What it covers |
|---|---|
| `aop-context` | What nodes, stages and types are, and every AOP MCP tool |
| `aop-rulebook` | Rules for every stage, including keeping AOP out of repos |
| `aop-brevity` | Writing style and length budgets |

The skills are plain `SKILL.md` files in `skills/`, shared by every tool. Each tool gets a thin manifest beside them.

## MCP server
Agents also need AOP's MCP server, which `aop serve` runs at `http://127.0.0.1:4319/mcp`. A sandbox must allow `127.0.0.1:4319`.
- Claude Code: `claude mcp add --scope user --transport http aop http://127.0.0.1:4319/mcp`
- Codex: `codex mcp add aop --url http://127.0.0.1:4319/mcp`. Then add `default_tools_approval_mode = "approve"` under `[mcp_servers.aop]` in `~/.codex/config.toml`, so AOP's tools never wait for approval. Untested.
- Copilot: add an HTTP MCP server at `http://127.0.0.1:4319/mcp`. Untested.

## Claude Code
```
/plugin marketplace add /path/to/aop/plugin
/plugin install aop@aop
```
Or for one session: `claude --plugin-dir /path/to/aop/plugin`.

## Codex
```
codex plugin marketplace add /path/to/aop/plugin
codex plugin add aop@aop
```
Codex reads the Claude Code manifests. Untested: this follows Codex's source, but hasn't been tried with `codex`.

## GitHub Copilot CLI
```
copilot plugin install /path/to/aop/plugin
```
Untested: the manifest in `.github/plugin/plugin.json` follows GitHub's plugin reference, but hasn't been tried with `copilot`.

## Changing the rules
Edit the skills here, or put project-specific rules in your stage prompts.
