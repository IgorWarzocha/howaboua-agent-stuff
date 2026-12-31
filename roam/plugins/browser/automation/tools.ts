import { parseRoamRequest, type Transfer } from "./transfer-request.ts";
import { transferMedia, type MediaDestination } from "./transfers.ts";
import { BROWSER_COMMAND } from "../shared/tool-copy.ts";
import {
	agentTool,
	described,
	obj,
	opt,
	type SessionId,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	raiseAsAgents,
	type ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";
import {
	BrowserInputRequest,
	BrowserSettingsKind,
	type AgentPresence,
	type Profile,
} from "../contract.ts";
import {
	decodeBrowserInput,
	prepareBrowserInput,
} from "../shared/browser/request.ts";
import { isRecordValue } from "../shared/browser/parse-operation.ts";
import type { BrowserOperation } from "../shared/browser/operation.ts";
import { browserUsage } from "../shared/browser/usage.ts";
import { executeBrowserOperation } from "../shared/browser/execute-operation.ts";
import { executeBrowserBatch } from "../shared/browser/batch.ts";
import type { CdpClient } from "../machine/cdp-client.ts";
import { pointOf } from "../shared/cdp/actions/element.ts";
import type { ElementRefs } from "../shared/cdp/refs.ts";
import { sleep } from "../shared/cdp/timing.ts";
import type { CdpConnection } from "../shared/cdp/types.ts";
import { screenshot, Results } from "./results.ts";
import type { Tabs } from "./tabs.ts";

// What people see beside the agent's cursor.
const DOING = {
	open: "reading",
	find: "reading",
	html: "reading",
	network: "reading",
	screenshot: "looking",
	click: "clicking",
	type: "typing",
	fill: "typing",
	press: "typing",
	hover: "looking",
	scroll: "reading",
	upload: "working",
	navigate: "opening",
	wait: "waiting",
	evaluate: "working",
	raw: "working",
	load_all: "working",
} as const satisfies Record<string, AgentPresence["action"]>;

/** As long as the cursor takes to glide in the pane. */
const GLIDE_MS = 420;

/** Lets a watched cursor arrive before it clicks. */
function unhurried(cdp: CdpConnection): CdpConnection {
	return {
		onEvent: cdp.onEvent.bind(cdp),
		waitForEvent: cdp.waitForEvent.bind(cdp),
		async send(method, params, sessionId, signal) {
			const result = await cdp.send(method, params, sessionId, signal);
			if (
				method === "Input.dispatchMouseEvent" &&
				params?.["type"] === "mouseMoved"
			)
				await sleep(GLIDE_MS, signal);
			return result;
		},
	};
}

/** Typing moves no mouse, so take the cursor to the field first. */
async function pointAtField(
	cdp: CdpConnection,
	tab: string,
	refs: ElementRefs,
	op: BrowserOperation,
	tabs: Tabs,
	signal: AbortSignal,
) {
	if ((op.action !== "type" && op.action !== "fill") || op.id === undefined)
		return;
	try {
		const { x, y } = await pointOf(cdp, tab, refs, op.id, signal);
		tabs.point(x, y);
		await sleep(GLIDE_MS, signal);
	} catch {
		// The action itself reports what is wrong with the field.
		signal.throwIfAborted();
	}
}

// A handoff or status probe is a single session action, not a CDP command or a batch step.
function parseRequest(input: unknown) {
	let value = input;
	if (typeof value === "object" && value && "command" in value)
		value = prepareBrowserInput(value).command;
	value = decodeBrowserInput(value);
	if (value === undefined) return { discovery: true as const };
	if (!isRecordValue(value)) throw new Error("input must be a JSON object");
	const { profile = "agent", ...request } = value;
	if (profile !== "agent" && profile !== "private" && profile !== "user")
		throw new Error("profile must be agent, private or user");
	if (request["action"] === "status") {
		const { host, ...rest } = request;
		if (Object.keys(rest).length !== 1)
			throw new Error("status expects optional host only");
		if (host !== undefined && (typeof host !== "string" || !host.trim()))
			throw new Error("host must be a non-empty string");
		return { status: true as const, host: host?.trim() };
	}
	if (request["action"] !== "request_input") {
		// The call that lists actions has no other field.
		const parsed = parseRoamRequest(
			Object.keys(value).length ? request : value,
		);
		return "discovery" in parsed
			? parsed
			: { ...parsed, profile: profile as Profile };
	}
	const { host, ref_id, note, ...rest } = request;
	if (
		Object.keys(rest).length !== 1 ||
		typeof ref_id !== "string" ||
		!ref_id.trim()
	)
		throw new Error("request_input expects ref_id and optional host, note");
	if (host !== undefined && (typeof host !== "string" || !host.trim()))
		throw new Error("host must be a non-empty string");
	if (note !== undefined && (typeof note !== "string" || note.length > 1000))
		throw new Error("note must be a string up to 1000 characters");
	const trimmedNote = note?.trim();
	return {
		profile: profile as Profile,
		host: host?.trim(),
		operations: [
			{
				action: "request_input" as const,
				ref_id: ref_id.trim(),
				...(trimmedNote ? { note: trimmedNote } : {}),
			},
		],
	};
}
type RequestInputOp = {
	action: "request_input";
	ref_id: string;
	note?: string;
};
async function execute(
	op: BrowserOperation | Transfer | RequestInputOp,
	destination: MediaDestination,
	tabs: Tabs,
	client: CdpClient,
	profile: Profile,
	signal: AbortSignal,
	raiseInput: (
		refId: string,
		info: { title: string; url: string; profile: Profile },
		note?: string,
	) => Promise<string>,
) {
	const output = (value: Record<string, unknown>) => {
		if (op.action === "tabs" && Array.isArray(value["tabs"]))
			tabs.rememberListed(value["tabs"], profile);
		return tabs.results.output(value);
	};
	if (op.action === "download" || (op.action === "upload" && "things" in op)) {
		const { elements, dialogs } = await tabs.attach(
			client,
			op.ref_id,
			signal,
			"working",
			op.action === "upload",
		);
		return output(
			await transferMedia(
				op,
				client.connection,
				elements,
				dialogs,
				destination,
				signal,
			),
		);
	}
	if (op.action === "request_input") {
		const info = tabs.requestInput(op.ref_id);
		const request = await raiseInput(op.ref_id, info, op.note);
		return output({
			requested: op.ref_id,
			request,
			next: "Tell the user what to do and end your turn. You’ll get a message when they answer in Inbox or hand the tab back.",
		});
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
			open: (url) => tabs.open(client, url, profile, signal),
			close: (ref) => tabs.close(client, ref, signal),
			show: async (ref) => {
				await tabs.attach(client, ref, signal, "working");
				await client.send("Page.bringToFront", {}, signal);
				return ref;
			},
			withTab: async (operation, run) => {
				const ref = operation.ref_id;
				const render = [
					"click",
					"fill",
					"type",
					"press",
					"hover",
					"scroll",
					"upload",
					"load_all",
				].includes(operation.action);
				const { elements: elementRefs, dialogs } = await tabs.attach(
					client,
					ref,
					signal,
					DOING[operation.action],
					render,
				);
				if (operation.action === "screenshot")
					await client.send("Page.bringToFront", {}, signal);
				const watched = tabs.viewed(ref);
				// One connection for both: Chrome announces a tab's frames only once.
				const cdp = watched ? unhurried(client.connection) : client.connection;
				if (watched)
					await pointAtField(cdp, ref, elementRefs, operation, tabs, signal);
				return run({
					cdp,
					refId: ref,
					sessionId: ref,
					elementRefs,
					dialogs,
				});
			},
			output,
			text: (fields, key, value) => output({ ...fields, [key]: value }),
			read: (handle, offset) => tabs.results.read(handle, offset),
			discard: (handle) => tabs.results.discard(handle),
			format: "jpeg",
			screenshot,
		},
		signal,
	);
}

export function browserTools(
	media: Omit<MediaDestination, "context">,
	session: SessionId,
	resolve: (api: ToolExecutionApi, machine: MachineId) => Tabs,
	available: () => { machine: MachineId; name: string }[],
	probeStatus: (
		host?: string,
		signal?: AbortSignal,
	) => Promise<Record<string, unknown>>,
) {
	return [
		defineTool({
			name: agentTool(BrowserSettingsKind.name, "browser"),
			description:
				"Browse the web in your own Chromium tabs, which the user can watch and take over",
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
			async execute(input, api, context) {
				const { abortSignal } = context;
				abortSignal?.throwIfAborted();
				const request = parseRequest(input);
				if ("status" in request) {
					return new Results().output(
						await probeStatus(request.host, abortSignal),
					);
				}
				const machines = available();
				if ("discovery" in request) {
					const usage = browserUsage();
					return new Results().output({
						...usage,
						actions: {
							...usage.actions,
							upload:
								"ref_id id|selector files:[absolute browser-machine paths] or origin (e.g. https://example.com) + things:[PNG, JPEG, WebP, GIF, WAV or Markdown Thing IDs] (16 MiB total; things top frame, single action only)",
							download:
								"ref_id absolute url; same-origin HTTP(S) or blob, no redirects → Image or PCM WAV Audio Thing (16 MiB); as:document for untrusted plain text or Markdown (2 MiB, no HTML tags even in examples). Single action only",
							status:
								"host?; passive readiness check for permitted machines (never launches Chromium)",
							tabs: "query? offset? owned_only?→session tabs; query searches all titles and URLs in the profile's browser",
							show: "ref_id; bring tab to the user's attention",
							request_input:
								"ref_id note?; ask the user in Inbox and the Browser pane to do something in the tab (e.g. sign in). Single action only",
							screenshot:
								"ref_id id?|selector?; brings tab to foreground → JPEG image_url",
							stop: "ref_id?; clear element IDs without closing tabs",
						},
						profile:
							"With open url, start or tabs. agent (default): your own browser, stays signed in. private: forgotten when its tabs close. user: the user's logged-in browser, only when they ask or their login is needed. Refs remember theirs",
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
				const raiseInput = async (
					refId: string,
					info: { title: string; url: string; profile: Profile },
					note?: string,
				) => {
					const receipt = await raiseAsAgents(
						BrowserInputRequest,
						{
							input: {
								session,
								machine: machine.machine,
								machineName: machine.name,
								tabId: refId,
								title: info.title,
								url: info.url,
								profile: info.profile,
								...(note ? { note } : {}),
							},
							why:
								note ||
								`Needs your input in ${info.title || info.url || "browser tab"}`,
						},
						context,
					);
					return receipt.request;
				};
				const fields = (response: Awaited<ReturnType<typeof execute>>) => {
					const value = response.structuredOutput;
					if (!value || typeof value !== "object" || Array.isArray(value))
						throw new Error("Expected an object result");
					return value;
				};
				const response = await executeBrowserBatch<
					BrowserOperation | Transfer | RequestInputOp,
					Awaited<ReturnType<typeof execute>>
				>(
					request.operations,
					(operation) => {
						const op =
							"ref_id" in operation && operation.ref_id
								? { ...operation, ref_id: tabs.resolveRef(operation.ref_id) }
								: operation;
						const ref =
							"ref_id" in op &&
							op.action !== "stop" &&
							op.action !== "request_input"
								? op.ref_id
								: undefined;
						const profile = ref ? tabs.profile(ref) : request.profile;
						return tabs.run(
							profile,
							ref,
							(client, signal) =>
								execute(
									op,
									{ ...media, context },
									tabs,
									client,
									profile,
									signal,
									raiseInput,
								),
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
