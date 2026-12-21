// Runs in a subprocess with an empty home and no provider credentials.
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const repo = dirname(import.meta.dirname);
const anchor = pathToFileURL(
	realpathSync(join(repo, "node_modules/@earendil-works/pi-roam/package.json")),
);
const sdk = (path = "") =>
	import(import.meta.resolve("@earendil-works/pi-roam/v1" + path, anchor));
const { BACKGROUND_CONTEXT: ctx, until, PI_WORKSPACE } = await sdk();
const {
	testServer,
	testHarness,
	TEST_MODEL_PROVIDER,
	ids,
	within,
	builtInPlugin,
} = await sdk("/testing");
const { ThisDevice } = await sdk("/environments");
const { OneThing, ThingKinds } = await sdk("/server");
const { fauxAssistantMessage, fauxToolCall } = await sdk("/worker");
const { getSystemMessageText } = await import(
	import.meta.resolve("@earendil-works/pi-ai", anchor)
);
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
			plugins: [...plugins, ...builtins],
			location: { machine, folder: ids.folder(server.home) },
		},
		ctx,
	);
	try {
		let capture;
		const pcc = label.startsWith("code-") || label.startsWith("notebook-");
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
		if (result.status !== "done" || !capture || worker.errors.length)
			throw new Error(
				"Synthetic request failed: " + JSON.stringify(worker.errors),
			);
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
	.filter((name) => existsSync(join(root, name, "plugin.json")))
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
			for (const [name, mode] of [
				["code", "psychoscript-code"],
				["notebook", "psychoscript-notebook"],
				["off", "off"],
			]) {
				await settings.setExecutionMode({ mode }, ctx);
				for (const enabled of [false, true]) {
					await settings.setCompactGuidelines({ enabled }, ctx);
					await capture(
						server,
						selected,
						name + "-" + (enabled ? "compact" : "normal"),
					);
				}
			}
			await settings.setExecutionMode({ mode: "psychoscript-code" }, ctx);
			await settings.setCompactGuidelines({ enabled: false }, ctx);
			await settings.setModelScope({ scope: "selected" }, ctx);
			await capture(server, selected, "out-of-scope");
		}
	} finally {
		await server.close(ctx);
	}
}
