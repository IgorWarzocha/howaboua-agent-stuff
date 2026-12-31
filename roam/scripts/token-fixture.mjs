// Runs in a subprocess with an empty home and no provider credentials.
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { getSystemMessageText } from "@earendil-works/pi-ai";
import {
	BACKGROUND_CONTEXT as ctx,
	until,
	PI_WORKSPACE,
} from "@earendil-works/pi-roam/v1";
import {
	testServer,
	testHarness,
	TEST_MODEL_PROVIDER,
	ids,
	within,
	builtInPlugin,
} from "@earendil-works/pi-roam/v1/testing";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, ThingKinds } from "@earendil-works/pi-roam/v1/server";
import {
	fauxAssistantMessage,
	fauxToolCall,
} from "@earendil-works/pi-roam/v1/worker";

const repo = dirname(import.meta.dirname);
const builtinsDir = dirname(builtInPlugin("harness"));
const builtins = readdirSync(builtinsDir)
	.filter(
		(name) =>
			!["harness", "sessions", "debug"].includes(name) &&
			existsSync(join(builtinsDir, name, "worker.ts")),
	)
	.map((name) => builtInPlugin(name));

// Ask the actual cell for its keys, not Roam's pre-translation registrations.
// Only the first request counts; the inventory is a subsequent tool result.
function inventoryCall(request, tool) {
	const direct = request.messages[0].toolsAdded.map((tool) => tool.name);
	if (!direct.includes(tool))
		throw new Error("Missing execution tool: " + tool);
	const code =
		tool === "exec"
			? 'text("INVENTORY:"+JSON.stringify({keys:Object.keys(tools).sort(), catalog:ALL_TOOLS.map(t=>t.name).sort()}))'
			: 'text("INVENTORY:"+JSON.stringify({keys:Object.keys(tools).sort()}))';
	return fauxAssistantMessage([fauxToolCall(tool, { code })], {
		stopReason: "toolUse",
	});
}

// Use separate cells: joining results changes token boundaries. Ask only for
// metadata, never execute an action such as invite.
const discoveryCalls = [
	"api()",
	"ALL_TOOLS.map(t=>t.name)",
	"JSON.stringify(ALL_TOOLS.map(t=>t.name))",
	'api("things")',
	"await tools.things({})",
	'api("subagents")',
	"await tools.subagents({})",
	'api("things","invite")',
	'ALL_TOOLS.find(t=>t.name==="things")',
].map((expression) => "text(" + expression + ")");

function discoveryResults(calls, results) {
	if (results.length !== calls.length)
		throw new Error("Incomplete discovery results");
	return Object.fromEntries(
		calls.map((call, i) => {
			const result = results[i];
			if (result.isError || !result.text || result.text === "undefined")
				throw new Error(call + ": " + result.text);
			return [call, result.text];
		}),
	);
}

function inventory(result) {
	const data = result?.text.match(/^INVENTORY:(.+)$/m)?.[1];
	if (!data || result.isError)
		throw new Error("Inventory failed: " + result?.text);
	const { keys, catalog } = JSON.parse(data);
	if (!keys.length || !keys.every((n) => typeof n === "string"))
		throw new Error("No runtime tool names returned");
	if (!catalog) return { via: result.tool, names: keys };
	const advertised = new Set(catalog);
	if (!catalog.length || !catalog.every((name) => keys.includes(name)))
		throw new Error("PCC catalog disagrees with the runtime tool keys");
	return {
		via: result.tool,
		names: catalog,
		otherKeys: keys.filter((name) => !advertised.has(name)),
	};
}

async function capture(server, plugins, label) {
	const one = await server.host.get(OneThing, { kind: ThisDevice.name }, ctx);
	const machine = ids.thing(
		await until(one.thing, (id) => id !== "", within("This device", ctx)),
		ThisDevice,
	);
	const worker = await testHarness(
		server,
		{
			plugins: [
				...plugins.filter((path) => existsSync(join(path, "worker.ts"))),
				...builtins,
			],
			location: { machine, folder: ids.folder(server.home) },
		},
		ctx,
	);
	try {
		let capture;
		const pcc = label === "cells" || label === "notebook";
		const calls = pcc ? discoveryCalls : [];
		worker.respond([
			(request) => {
				capture = {
					label,
					request,
					prompt: getSystemMessageText(request.messages[0]),
				};
				return inventoryCall(request, pcc ? "exec" : "codemode");
			},
			...calls.map(
				(code) => () =>
					fauxAssistantMessage([fauxToolCall("exec", { code })], {
						stopReason: "toolUse",
					}),
			),
			() => fauxAssistantMessage("OK"),
		]);
		const result = await worker.ask("Say OK.", ctx);
		// The native baseline deliberately omits the provider of this optional
		// registry. Keep its diagnostic visible, and reject every other error.
		const unserved = new Set();
		const errors = worker.errors.filter((error) => {
			if (
				label !== "native" ||
				error.kind !== "registry_undeclared" ||
				![
					"howaboua.pcc.tool-presentation",
					"howaboua.pcc.shell-checks",
					"howaboua.pcc.inline-audio",
				].includes(error.registry)
			)
				return true;
			for (const plugin of error.plugins) unserved.add(plugin);
			return false;
		});
		if (unserved.size)
			console.error(
				"Native baseline: PCC registry not installed for " +
					[...unserved].join(", "),
			);
		if (result.status !== "done" || !capture || errors.length)
			throw new Error("Synthetic request failed: " + JSON.stringify(errors));
		const results = worker.results();
		process.send({
			...capture,
			runtime: inventory(results[0]),
			discovery: pcc ? discoveryResults(calls, results.slice(1)) : undefined,
		});
	} finally {
		await worker.close(ctx);
	}
}

const root = join(repo, "plugins");
const plugins = readdirSync(root)
	// The test server always brings Roam’s own MCP plugin, which ours replaces,
	// and web-only plugins have no server or worker facet for the harness.
	.filter(
		(name) =>
			name !== "mcp" &&
			existsSync(join(root, name, "plugin.json")) &&
			(existsSync(join(root, name, "server.ts")) ||
				existsSync(join(root, name, "worker.ts"))),
	)
	.map((name) => join(root, name));
const pcc = join(root, "codex-conversion");
for (const includePcc of [false, true]) {
	const selected = plugins.filter((path) => includePcc || path !== pcc);
	const server = await testServer(
		{ plugins: [...selected, TEST_MODEL_PROVIDER] },
		ctx,
	);
	try {
		if (!includePcc) {
			await capture(server, selected, "native");
		} else {
			const kind = "howaboua.pcc.settings";
			const PccSettingsKind = (
				await server.host.registry(ThingKinds, ctx)
			).value.get(kind).value;
			const ref = await server.host.get(OneThing, { kind }, ctx);
			const thing = await until(
				ref.thing,
				(id) => id !== "",
				within("PCC", ctx),
			);
			const settings = await server.host.get(
				PccSettingsKind.contract,
				{ workspace: PI_WORKSPACE, thing },
				ctx,
			);
			for (const [name, cells, notebook] of [
				["cells", true, false],
				["notebook", true, true],
				["off", false, false],
			]) {
				await settings.setCells({ enabled: cells }, ctx);
				await settings.setNotebook({ enabled: notebook }, ctx);
				await capture(server, selected, name);
			}
			await settings.setCells({ enabled: true }, ctx);
			await settings.setModelScope({ scope: "selected" }, ctx);
			await capture(server, selected, "out-of-scope");
		}
	} finally {
		await server.close(ctx);
	}
}
