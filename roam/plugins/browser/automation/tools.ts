import { BROWSER_COMMAND, BROWSER_DESCRIPTION } from "../shared/tool-copy.ts";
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
import { BrowserSettingsKind } from "../contract.ts";
import {
	decodeBrowserInput,
	parseBrowserRequest,
	prepareBrowserInput,
} from "../shared/browser/request.ts";
import { isRecordValue } from "../shared/browser/parse-operation.ts";
import type { BrowserOperation } from "../shared/browser/operation.ts";
import { browserUsage } from "../shared/browser/usage.ts";
import { executeBrowserOperation } from "../shared/browser/execute-operation.ts";
import { executeBrowserBatch } from "../shared/browser/batch.ts";
import type { CdpClient } from "../machine/cdp-client.ts";
import { screenshot, Results } from "./results.ts";
import type { Tabs } from "./tabs.ts";

// A handoff is a single session action, not a CDP command or a batch step.
function parseRequest(input: unknown) {
	let value = input;
	if (typeof value === "object" && value && "command" in value)
		value = prepareBrowserInput(value).command;
	value = decodeBrowserInput(value);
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
	const output = (value: Record<string, unknown>) => {
		if (op.action === "tabs" && Array.isArray(value["tabs"]))
			tabs.rememberListed(value["tabs"]);
		return tabs.results.output(value);
	};
	if (op.action === "request_input") {
		tabs.requestInput(op.ref_id);
		return output({ requested: op.ref_id });
	}
	return executeBrowserOperation<
		ReturnType<typeof output> | ReturnType<typeof screenshot>
	>(
		op,
		{
			start: async () => {
				await client.ensureRunning(signal);
				return "Browser ready";
			},
			stop: (ref) => {
				tabs.detach(ref);
				return ref ?? "all tabs";
			},
			list: (query) => tabs.list(client, signal, !!query),
			open: (url) => tabs.open(client, url, signal),
			close: (ref) => tabs.close(client, ref, signal),
			show: async (ref) => {
				await tabs.attach(client, ref, signal);
				await client.send("Page.bringToFront", {}, signal);
				return ref;
			},
			withTab: async (operation, run) => {
				const ref = operation.ref_id;
				const render = ["click", "fill", "type", "press", "load_all"].includes(
					operation.action,
				);
				const elementRefs = await tabs.attach(client, ref, signal, render);
				if (operation.action === "screenshot")
					await client.send("Page.bringToFront", {}, signal);
				return run({
					cdp: client.connection,
					refId: ref,
					sessionId: ref,
					elementRefs,
				});
			},
			output,
			text: (ref_id, key, value) => output({ ref_id, [key]: value }),
			read: (handle, offset) => tabs.results.read(handle, offset),
			discard: (handle) => tabs.results.discard(handle),
			format: "jpeg",
			screenshot,
		},
		signal,
	);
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
							screenshot:
								"ref_id id?|selector?; brings tab to foreground → JPEG image_url",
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
				const fields = (response: Awaited<ReturnType<typeof execute>>) => {
					const value = response.structuredOutput;
					if (!value || typeof value !== "object" || Array.isArray(value))
						throw new Error("Expected an object result");
					return value;
				};
				const response = await executeBrowserBatch<
					BrowserOperation | { action: "request_input"; ref_id: string },
					Awaited<ReturnType<typeof execute>>
				>(
					request.operations,
					(operation) => {
						const op =
							"ref_id" in operation && operation.ref_id
								? { ...operation, ref_id: tabs.resolveRef(operation.ref_id) }
								: operation;
						return tabs.run(
							"ref_id" in op &&
								op.action !== "stop" &&
								op.action !== "request_input"
								? op.ref_id
								: undefined,
							(client, signal) => execute(op, tabs, client, signal),
							abortSignal,
						);
					},
					fields,
					(results) =>
						tabs.results.output({
							...(request.host ? { host: request.host } : {}),
							results,
						}),
					abortSignal,
				);
				// Batch host belongs inside the cached JSON, not on its first page.
				if (!request.host || request.operations.length > 1) return response;
				const structuredOutput = { host: request.host, ...fields(response) };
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
			},
		}),
	];
}
