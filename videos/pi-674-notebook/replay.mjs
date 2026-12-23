import { PsychoscriptNotebookClient } from "../../pi/extensions/codex-conversion/dist/tools/psychoscript-mode/notebook-client.js";
import { prepareCodeModeToolInput } from "../../pi/extensions/codex-conversion/dist/tools/code-mode/tool-input.js";
import { createExecSessionManager } from "../../pi/extensions/codex-conversion/dist/tools/exec/session-manager.js";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const cwd = import.meta.dirname;
const client = new PsychoscriptNotebookClient({
	agentDir: process.argv[2],
	prepareToolInput: prepareCodeModeToolInput,
	maxHeapMiB: 256,
});
const ctx = {
	cwd,
	extensionContext: {
		cwd,
		sessionManager: { getSessionId: () => "pr674", getBranch: () => [] },
	},
};
const shells = createExecSessionManager({
	bridgeBinaryPath: () =>
		resolve(
			cwd,
			"../../pi/extensions/codex-conversion/src/tools/exec/bin/" +
				process.platform +
				"-" +
				process.arch +
				"/exec_bridge" +
				(process.platform === "win32" ? ".exe" : ""),
		),
});
let calls = 0;
const tools = [
	{
		name: "exec_command",
		kind: "function",
		description: "Shell command",
		usage: "tools.exec_command({cmd:string})",
		async invoke({ cmd }, _, signal) {
			assert.equal(cmd, "cat comparison.csv");
			calls++;
			const r = await shells.exec({ cmd, login: false }, cwd, signal);
			assert.equal(r.exit_code, 0);
			return { output: r.output, exit_code: r.exit_code };
		},
	},
];
const initial = process.argv[3] === "first";
const source = initial
	? String.raw`const file = await tools.exec_command({
  cmd: "cat comparison.csv"
})
const rows = file.output.trim().split("\n").slice(1).map(line => {
  const [name, main, dev] = line.split(",")
  return {name, main:+main, dev:+dev}
})
text(rows.filter(r => r.dev < r.main).length)
text(rows.filter(r => r.dev > r.main).length)`
	: `const hit = rows.find(r =>
  r.name === "history/4000/literalHit"
)
text(hit)`;
try {
	const result = await client.execute(source, ctx, undefined, tools);
	assert.equal(result.kind, "result");
	const output = result.contentItems.map((x) => x.text);
	if (initial) assert.deepEqual(output, ["78", "16"]);
	if (!initial)
		assert.equal(JSON.parse(output[0]).name, "history/4000/literalHit");
	console.log(JSON.stringify({ source, calls, output }));
	if (initial) await client.checkpoint();
	assert.equal(calls, initial ? 1 : 0);
} finally {
	await client.shutdown();
	await shells.shutdown();
}
