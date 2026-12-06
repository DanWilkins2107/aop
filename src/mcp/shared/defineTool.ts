// What every MCP tool is made with: its definition turned into a registered tool, and the API's
// answers and errors turned into tool results.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { ApiFailure } from "./ApiFailure.js";
import type { AopTool, ToolDefinition } from "./types.js";

/** The argument every write tool takes. */
const RUN_ID_ARG = {
  run_id: z
    .string()
    .trim()
    .min(1)
    .describe("Your run ID, from your prompt. In a session `aop steer` opened, it's in AOP_RUN_ID."),
};

const textResult = (text: string, isError = false): CallToolResult => ({
  content: [{ type: "text", text }],
  ...(isError ? { isError: true } : {}),
});

/** A write tool's input: its own, with `run_id` after `node_id`. */
function withRunId(shape: z.ZodRawShape): z.ZodRawShape {
  const { node_id, ...rest } = shape;
  return { ...(node_id === undefined ? {} : { node_id }), ...RUN_ID_ARG, ...rest };
}

/** Makes a tool whose API failures become tool errors carrying the API's message. */
export function defineTool<Shape extends z.ZodRawShape>(tool: ToolDefinition<Shape>): AopTool {
  const shape = tool.writes === true ? withRunId(tool.input) : tool.input;
  return {
    name: tool.name,
    version: tool.version ?? 1,
    definition: tool,
    register(server, api) {
      const input = z.object(tool.input);
      const runId = z.object(RUN_ID_ARG);
      server.registerTool(
        tool.name,
        { description: tool.description, inputSchema: shape, ...(tool.annotations ? { annotations: tool.annotations } : {}) },
        async (raw: unknown) => {
          try {
            const args = input.parse(raw);
            const result = await tool.run(args, tool.writes === true ? api.asRun(runId.parse(raw).run_id) : api);
            return typeof result === "string" ? textResult(result) : result;
          } catch (error) {
            if (error instanceof ApiFailure) return textResult(error.message, true);
            throw error;
          }
        },
      );
    },
  };
}
