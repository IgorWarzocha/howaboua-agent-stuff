import { parseRoamRequest } from "./automation/transfer-request.ts";
import { agentTool } from "@earendil-works/pi-roam/v1";
import { BrowserSettingsKind, type Profile } from "./contract.ts";
import { isRecordValue } from "./shared/browser/parse-operation.ts";
import {
	decodeBrowserInput,
	prepareBrowserInput,
} from "./shared/browser/request.ts";
import type {
	ActionClassifier,
	ActionPreset,
	SemanticAction,
} from "./shared/roam-guardian-policy/policy.ts";

interface BrowserTabLookupInfo {
	readonly url: string;
	readonly profile: Profile;
}

type BrowserTabLookup = (
	refId: string,
	host?: string,
	conversation?: string,
) => BrowserTabLookupInfo | undefined;

const BROWSER_TOOL = agentTool(BrowserSettingsKind.name, "browser");

export const BROWSER_ACTION_CATALOG: readonly ActionPreset[] = [
	{
		action: "browser.user",
		label: "Browser: personal profile",
		targetPlaceholder: "example.com",
	},
	{
		action: "browser.evaluate",
		label: "Browser: evaluate script / CDP",
		targetPlaceholder: "example.com",
	},
	{
		action: "browser.download",
		label: "Browser: save media",
		targetPlaceholder: "example.com",
	},
	{
		action: "browser.upload",
		label: "Browser: upload files",
		targetPlaceholder: "example.com",
	},
	{
		action: "browser.navigate",
		label: "Browser: open URL",
		targetPlaceholder: "example.com",
	},
	{
		action: "browser.submit",
		label: "Browser: submit / press Enter",
		targetPlaceholder: "example.com",
	},
	{
		action: "browser.*",
		label: "Browser: all classified actions",
		targetPlaceholder: "example.com",
	},
];

function hostOf(rawUrl: string): string {
	try {
		const parsed = new URL(rawUrl);
		return parsed.hostname || parsed.protocol.replace(/:$/, "") || "browser";
	} catch {
		return rawUrl.split(/[?#]/)[0]?.slice(0, 120) || "browser";
	}
}

/** Strips query and fragment so URL tokens never appear in approval summaries. */
function safeUrlSummary(rawUrl: string): string {
	try {
		const parsed = new URL(rawUrl);
		const path =
			parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "";
		return `${parsed.origin}${path}`.slice(0, 160);
	} catch {
		return hostOf(rawUrl);
	}
}

function fileBasename(filePath: string): string {
	const name = filePath.split(/[\\/]/).pop()?.trim();
	return name || "file";
}

function summarizeFiles(files: readonly string[]): string {
	const names = files.slice(0, 3).map(fileBasename);
	const suffix = files.length > 3 ? ` +${files.length - 3} more` : "";
	return `${files.length} file(s): ${names.join(", ")}${suffix}`.slice(0, 140);
}

function safeLookup(
	lookup: BrowserTabLookup | undefined,
	refId: string,
	host?: string,
): BrowserTabLookupInfo | undefined {
	if (!lookup) return undefined;
	try {
		return lookup(refId, host);
	} catch {
		return undefined;
	}
}

function classifyBrowserCall(
	args: Readonly<Record<string, unknown>>,
	lookup?: BrowserTabLookup,
): readonly SemanticAction[] {
	try {
		let value: unknown = args;
		if ("command" in args) {
			value = prepareBrowserInput(args).command;
		}
		value = decodeBrowserInput(value);
		if (!isRecordValue(value) || Object.keys(value).length === 0) return [];

		const rawProfile = value["profile"];
		const profile: Profile =
			rawProfile === "user" ||
			rawProfile === "private" ||
			rawProfile === "agent"
				? rawProfile
				: "agent";
		const { profile: _profile, ...request } = value;
		if (Object.keys(request).length === 0) return [];

		if (request["action"] === "status") return [];

		if (request["action"] === "request_input") {
			const refId =
				typeof request["ref_id"] === "string" ? request["ref_id"].trim() : "";
			const host =
				typeof request["host"] === "string"
					? request["host"].trim()
					: undefined;
			const tab = refId ? safeLookup(lookup, refId, host) : undefined;
			if (profile === "user" || tab?.profile === "user") {
				const target = tab?.url ? hostOf(tab.url) : refId || "browser";
				return [
					{
						action: "browser.user",
						target,
						summary: `Browser (personal profile): request_input on ${target}`,
					},
				];
			}
			return [];
		}

		const parsed = parseRoamRequest(request);
		if ("discovery" in parsed) return [];

		const results: SemanticAction[] = [];
		const seen = new Set<string>();
		const push = (entry: SemanticAction) => {
			const key = `${entry.action}\0${entry.target}\0${entry.summary}`;
			if (seen.has(key)) return;
			seen.add(key);
			results.push(entry);
		};

		for (const op of parsed.operations) {
			const refId =
				"ref_id" in op && typeof op.ref_id === "string" ? op.ref_id : "";
			const tab = refId ? safeLookup(lookup, refId, parsed.host) : undefined;
			const opUrl =
				"origin" in op
					? op.origin
					: "url" in op && typeof op.url === "string"
						? op.url
						: undefined;
			const target = opUrl
				? hostOf(opUrl)
				: tab?.url
					? hostOf(tab.url)
					: refId || "browser";
			const isUser = profile === "user" || tab?.profile === "user";

			if (isUser) {
				push({
					action: "browser.user",
					target,
					summary: `Browser (personal profile): ${op.action} on ${target}`,
				});
			}

			if (op.action === "evaluate") {
				push({
					action: "browser.evaluate",
					target,
					summary: `Browser: run script on ${target}`,
				});
			} else if (op.action === "raw") {
				push({
					action: "browser.evaluate",
					target,
					summary: `Browser: run CDP ${op.method} on ${target}`,
				});
			} else if (op.action === "download") {
				push({
					action: "browser.download",
					target,
					summary: "Browser: save media from " + target,
				});
			} else if (op.action === "upload") {
				push({
					action: "browser.upload",
					target,
					summary: `Browser: upload ${"things" in op ? op.things.length + " media Thing(s)" : summarizeFiles(op.files)} to ${target}`,
				});
			} else if (
				(op.action === "open" || op.action === "navigate") &&
				opUrl !== undefined
			) {
				push({
					action: "browser.navigate",
					target,
					summary: `Browser: open ${safeUrlSummary(opUrl)}`,
				});
			} else if (
				op.action === "press" &&
				op.key.trim().toLowerCase() === "enter"
			) {
				push({
					action: "browser.submit",
					target,
					summary: `Browser: press Enter on ${target}`,
				});
			}
		}

		return results;
	} catch {
		return [];
	}
}

export function createBrowserGuardianClassifier(
	lookup?: BrowserTabLookup,
): ActionClassifier {
	return {
		tools: [BROWSER_TOOL, "browser"],
		classify: (_tool, args, conversation) =>
			classifyBrowserCall(args, (ref, host) =>
				lookup?.(ref, host, conversation),
			),
	};
}
