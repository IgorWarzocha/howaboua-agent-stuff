import { BROWSER_COMMAND, BROWSER_DESCRIPTION } from "./shared/tool-copy.ts";
import {
	agentTool,
	described,
	obj,
	opt,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { BrowserSettingsKind } from "./contract.ts";
import {
	parseBrowserRequest,
	prepareBrowserInput,
} from "./shared/browser/request.ts";
import { isRecordValue } from "./shared/browser/parse-operation.ts";
import type { BrowserOperation } from "./shared/browser/operation.ts";
import { browserUsage } from "./shared/browser/usage.ts";
import {
	clickCoordinates,
	clickRef,
	clickSelector,
} from "./shared/cdp/actions/click.ts";
import { evaluateText } from "./shared/cdp/evaluate.ts";
import { fillElement } from "./shared/cdp/actions/fill.ts";
import { pressKey } from "./shared/cdp/actions/key.ts";
import {
	html,
	htmlRef,
	networkEntries,
	navigate,
	loadAll,
	rawCommand,
} from "./shared/cdp/actions/page.ts";
import {
	captureRef,
	captureSelector,
	captureViewport,
} from "./shared/cdp/actions/screenshot.ts";
import { snapshotData } from "./shared/cdp/snapshot.ts";
import { typeAtFocus, typeRef } from "./shared/cdp/actions/type.ts";
import { waitForCondition } from "./shared/cdp/actions/wait.ts";
import type { CdpClient } from "./cdp-client.ts";
import { screenshot, Results } from "./results.ts";
import type { Tabs } from "./tabs.ts";

// A handoff is a single session action, not a CDP command or a batch step.
function parseRequest(input: unknown) {
	let value = input;
	if (typeof value === "object" && value && "command" in value)
		value = prepareBrowserInput(value).command;
	if (typeof value === "string") value = JSON.parse(value);
	if (!isRecordValue(value) || value["action"] !== "request_input")
		return parseBrowserRequest(value);
	const { host, ref_id, ...rest } = value;
	if (
		Object.keys(rest).length !== 1 ||
		typeof ref_id !== "string" ||
		!ref_id.trim()
	)
		throw new Error("request_input expects ref_id and optional host");
	if (host !== undefined && (typeof host !== "string" || !host.trim()))
		throw new Error("host must be a non-empty string");
	return {
		host: host?.trim(),
		operations: [{ action: "request_input" as const, ref_id: ref_id.trim() }],
	};
}
async function execute(
	op: BrowserOperation | { action: "request_input"; ref_id: string },
	tabs: Tabs,
	client: CdpClient,
	signal: AbortSignal,
) {
	const output = (value: object) => tabs.results.output(value);
	switch (op.action) {
		case "request_input":
			tabs.requestInput(op.ref_id);
			return output({ requested: op.ref_id });
		case "start":
			await client.ensureRunning(signal);
			return output({ result: "Browser ready" });
		case "stop":
			tabs.detach(op.ref_id);
			return output({ stopped: op.ref_id ?? "all tabs" });
		case "read_result":
			return tabs.results.read(op.handle, op.offset);
		case "discard_result":
			return tabs.results.discard(op.handle);
		case "tabs": {
			const query = op.query?.toLowerCase();
			const list = (await tabs.list(client, signal, query)).filter(
				(tab) => !op.owned_only || tab.owned,
			);
			const offset = op.offset;
			if (offset > list.length) throw new Error("Offset exceeds tab count");
			const matches = list.slice(offset, offset + 50);
			const end = offset + matches.length;
			return output({
				tabs: matches,
				offset,
				...(end < list.length ? { next_offset: end } : {}),
			});
		}
		case "open":
			if ("url" in op) return output(await tabs.open(client, op.url, signal));
			break;
		case "close":
			return output(await tabs.close(client, op.ref_id, signal));
	}
	const ref_id = op.ref_id;
	const refs = await tabs.attach(
		client,
		ref_id,
		signal,
		["click", "fill", "type", "press", "load_all", "screenshot"].includes(
			op.action,
		),
	);
	const cdp = client.connection;
	const result = (value: string) => output({ ref_id, result: value || "ok" });
	switch (op.action) {
		case "open":
		case "find":
			return output(
				await snapshotData(cdp, ref_id, refs, {
					refId: ref_id,
					lineno: op.lineno,
					responseLength: op.response_length,
					...(op.action === "find" ? { pattern: op.pattern } : {}),
					signal,
				}),
			);
		case "show":
			await client.send("Page.bringToFront", {}, signal);
			return output({ shown: ref_id });
		case "navigate":
			refs.clear();
			return result(await navigate(cdp, ref_id, op.url, signal));
		case "click":
			return result(
				op.id !== undefined
					? await clickRef(cdp, ref_id, refs, op.id, signal)
					: op.selector !== undefined
						? await clickSelector(cdp, ref_id, op.selector, signal)
						: await clickCoordinates(cdp, ref_id, op.x, op.y, signal),
			);
		case "fill":
			return result(await fillElement(cdp, ref_id, refs, op, op.value, signal));
		case "type":
			return result(
				op.id === undefined
					? await typeAtFocus(cdp, ref_id, op.text, signal)
					: await typeRef(cdp, ref_id, refs, op.id, op.text, signal),
			);
		case "press":
			return result(await pressKey(cdp, ref_id, op.key, signal));
		case "wait":
			return result(
				await waitForCondition(cdp, ref_id, op, op.timeout_ms, signal),
			);
		case "evaluate":
			return output({
				ref_id,
				value: await evaluateText(cdp, ref_id, op.expression, signal),
			});
		case "network":
			return output({
				ref_id,
				entries: await networkEntries(cdp, ref_id, signal),
			});
		case "html":
			return output({
				ref_id,
				html:
					op.id !== undefined
						? await htmlRef(cdp, ref_id, refs, op.id, signal)
						: await html(cdp, ref_id, op.selector, signal),
			});
		case "raw":
			return result(
				await rawCommand(cdp, ref_id, op.method, op.params, signal),
			);
		case "load_all":
			return result(
				await loadAll(cdp, ref_id, op.selector, op.interval_ms, signal),
			);
		case "screenshot":
			return screenshot(
				ref_id,
				op.id !== undefined
					? await captureRef(cdp, ref_id, refs, op.id, "jpeg", signal)
					: op.selector
						? await captureSelector(cdp, ref_id, op.selector, "jpeg", signal)
						: await captureViewport(cdp, ref_id, "jpeg", signal),
			);
	}
}

export function browserTools(
	resolve: (api: ToolExecutionApi, machine: MachineId) => Tabs,
	available: () => { machine: MachineId; name: string }[],
) {
	return [
		defineTool({
			name: agentTool(BrowserSettingsKind.name, "browser"),
			description: BROWSER_DESCRIPTION,
			parameters: obj(
				{
					command: opt(
						described(str(), BROWSER_COMMAND + " and permitted machines"),
					),
				},
				{ open: true },
			),
			structuredOutputSchema: unknown(),
			executionMode: "sequential",
			replay: "unsafe",
			outputLimits: { maxBytes: 36000, maxLines: 1000 },
			async execute(input, api, { abortSignal }) {
				abortSignal?.throwIfAborted();
				const request = parseRequest(input);
				const machines = available();
				if ("discovery" in request) {
					const usage = browserUsage();
					return new Results().output({
						...usage,
						actions: {
							...usage.actions,
							tabs: "query? offset? owned_only?→session tabs; query searches all titles and URLs without sharing tabs in pane",
							request_input:
								"ref_id; flag session tab for human input, then explain steps in chat. Single action only",
							screenshot: "ref_id id?|selector?→JPEG image_url",
							stop: "ref_id?; clear element IDs without closing tabs",
						},
						machines,
						host: "Machine ID or unique name; required with multiple machines. Refs and handles stay on same machine",
						continue: usage.continue + "; read_result: join JSON chunks",
					});
				}
				const matches = machines.filter((m) => m.machine === request.host);
				const candidates = matches.length
					? matches
					: machines.filter((m) => !request.host || m.name === request.host);
				const machine = candidates[0];
				if (!machine || candidates.length !== 1)
					throw new Error(
						"Choose a permitted host by machine ID. Call browser with {} to list machines.",
					);
				const tabs = resolve(api, machine.machine);
				const results: object[] = [];
				for (const [index, op] of request.operations.entries()) {
					try {
						const response = await tabs.run(
							"ref_id" in op &&
								op.action !== "stop" &&
								op.action !== "request_input"
								? op.ref_id
								: undefined,
							(client, signal) => execute(op, tabs, client, signal),
							abortSignal,
						);
						const value = response.structuredOutput;
						if (!value || typeof value !== "object" || Array.isArray(value))
							throw new Error("Expected an object result");
						if (request.operations.length === 1) {
							if (!request.host) return response;
							const structuredOutput = { host: request.host, ...value };
							return {
								...response,
								structuredOutput,
								output: response.output.map((block) =>
									block.type === "text"
										? {
												...block,
												text: JSON.stringify({
													host: request.host,
													...JSON.parse(block.text),
												}),
											}
										: block,
								),
							};
						}
						results.push({ operation: op.action, index, ...value });
					} catch (error) {
						throw new Error(
							"batch failed at " +
								op.action +
								"[" +
								index +
								"] after " +
								results.length +
								" completed operation(s): " +
								(error instanceof Error ? error.message : String(error)),
							{ cause: error },
						);
					}
				}
				return tabs.results.output({
					...(request.host ? { host: request.host } : {}),
					results,
				});
			},
		}),
	];
}
