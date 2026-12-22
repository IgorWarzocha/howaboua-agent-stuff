import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { Tiktoken } from "js-tiktoken/lite";
import ranks from "js-tiktoken/ranks/o200k_base";

const encoding = new Tiktoken(ranks);
const count = (value) =>
	encoding.encode(
		typeof value === "string" ? value : JSON.stringify(value),
		[],
		[],
	).length;

function measure({ messages }, rendered) {
	const system = messages?.filter((m) => m.role === "system");
	if (
		!system?.length ||
		messages[0] !== system[0] ||
		system
			.slice(1)
			.some(
				(m) =>
					m.toolsAdded?.length ||
					m.toolsRemoved?.length ||
					Object.keys(m.sections ?? {}).length,
			)
	) {
		throw new Error(
			"Expected a leading system message followed only by plain system notices and conversation",
		);
	}
	const { content, sections = {}, toolsAdded = [] } = system[0];
	const base =
		typeof content === "string"
			? content
			: content
					.filter((block) => block.type === "text")
					.map((block) => block.text)
					.join("\n");
	const prompt =
		rendered ?? [base, ...Object.values(sections)].filter(Boolean).join("\n\n");
	const schemas = Object.fromEntries(
		toolsAdded.map((tool) => [tool.name, count(tool)]),
	);
	if (Object.keys(schemas).length !== toolsAdded.length)
		throw new Error("Duplicate tool name");
	const promptTokens = count(prompt);
	const schemaArray = count(toolsAdded);
	return {
		standing: promptTokens + schemaArray,
		chronological: system
			.slice(1)
			.reduce((sum, m) => sum + count(m.content), 0),
		prompt: promptTokens,
		base: count(base),
		sections: Object.fromEntries(
			Object.entries(sections).map(([name, value]) => [name, count(value)]),
		),
		schemaArray,
		schemas,
		signatures: (sections["pcc-tools"] ?? "")
			.split("\n")
			.filter((line) => line.startsWith("tools.")),
	};
}

const { values } = parseArgs({
	options: { request: { type: "string", multiple: true } },
});
const report = { encoding: "o200k_base", measurements: [] };
if (values.request) {
	for (const file of values.request) {
		const request = JSON.parse(await readFile(file, "utf8"));
		report.measurements.push({ source: file, ...measure(request) });
	}
} else {
	const home = await mkdtemp(join(tmpdir(), "roam-tokens-"));
	try {
		const child = fork(new URL("./token-fixture.mjs", import.meta.url), [], {
			cwd: home,
			env: {
				HOME: home,
				USER: "sample",
				LANG: "C.UTF-8",
				PATH: process.env.PATH,
			},
			execArgv: [],
		});
		const captures = [];
		child.on("message", (capture) => captures.push(capture));
		const [code] = await once(child, "close");
		if (code !== 0 || captures.length !== 8)
			throw new Error("Roam fixture failed");
		report.inventories = {};
		for (const { label, request, prompt, runtime, discovery } of captures) {
			const inventory =
				Object.keys(report.inventories).find((key) =>
					isDeepStrictEqual(report.inventories[key], runtime),
				) ?? label;
			report.inventories[inventory] ??= runtime;
			report.measurements.push({
				source: label,
				...measure(request, prompt),
				inventory,
				discoveryResultTokens:
					discovery &&
					Object.fromEntries(
						Object.entries(discovery).map(([call, text]) => [
							call,
							count(text),
						]),
					),
			});
		}
	} finally {
		await rm(home, { recursive: true, force: true });
	}
}
console.log(JSON.stringify(report, null, 2));
