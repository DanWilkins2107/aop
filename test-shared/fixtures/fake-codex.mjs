// The fake agent under a name AOP reads as Codex. It behaves as fake-agent.mjs does, between the events
// `codex exec --json` starts and ends with. What it says stays plain text.
const emit = (event) => console.log(JSON.stringify(event));

emit({ type: "thread.started", thread_id: "00000000-0000-7000-8000-000000000002" });
emit({ type: "turn.started" });
await import("./fake-agent.mjs");
emit({ type: "turn.completed", usage: { input_tokens: 900, cached_input_tokens: 100, output_tokens: 77, reasoning_output_tokens: 5 } });
