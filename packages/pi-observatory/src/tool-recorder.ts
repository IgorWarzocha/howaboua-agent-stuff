import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { displayValue } from "./normalise.ts";

export interface ObservationOrigin {
	sessionId: string;
	cwd: string;
}

type Append = (
	ctx: ExtensionContext,
	type: string,
	data: object,
	origin?: ObservationOrigin,
) => boolean;
interface Started extends ObservationOrigin {
	entryId: string;
	rootId: string;
	parentId: string | undefined;
	arguments: string;
	sourceInfo: unknown;
}

const MAX_OBSERVATION_BYTES = 128 * 1024;
const SAFE_UTF16_LENGTH = Math.floor(MAX_OBSERVATION_BYTES / 3);

function bounded(value: unknown): string {
	const text = displayValue(value, true);
	if (text.length <= SAFE_UTF16_LENGTH) return text;
	const bytes = Buffer.from(text);
	return bytes.length <= MAX_OBSERVATION_BYTES
		? text
		: `${bytes.subarray(0, MAX_OBSERVATION_BYTES).toString()}\n[Observation truncated]`;
}

/** Public events retain nested results that Pi's session receipts omit. */
export function recordToolObservations(
	pi: ExtensionAPI,
	append: Append,
	onError: (ctx: ExtensionContext) => void,
): void {
	const started = new Map<string, Started>();
	let toolSources: Map<string, unknown> | undefined;

	function populateToolSources(): Map<string, unknown> {
		const map = new Map<string, unknown>();
		for (const tool of pi.getAllTools())
			map.set(tool.name, tool.sourceInfo ?? null);
		toolSources = map;
		return map;
	}

	function sourceInfoFor(toolName: string): unknown {
		const map = toolSources ?? populateToolSources();
		if (map.has(toolName)) return map.get(toolName);
		const refreshed = populateToolSources();
		if (refreshed.has(toolName)) return refreshed.get(toolName);
		refreshed.set(toolName, null);
		return null;
	}

	pi.on("session_start", () => {
		started.clear();
		toolSources = undefined;
	});
	pi.on("resources_discover", () => {
		toolSources = undefined;
	});
	pi.on("session_shutdown", () => {
		started.clear();
		toolSources = undefined;
	});
	pi.on("tool_execution_start", (event, ctx) => {
		try {
			const parent = event.parentToolCallId
				? started.get(event.parentToolCallId)
				: undefined;
			let entry = ctx.sessionManager.getLeafEntry();
			if (!parent) {
				while (
					entry &&
					!(entry.type === "message" && entry.message.role === "assistant")
				)
					entry = entry.parentId
						? ctx.sessionManager.getEntry(entry.parentId)
						: undefined;
			}
			if (!parent && (!entry || event.parentToolCallId)) return;
			const origin: Started = {
				sessionId: parent?.sessionId ?? ctx.sessionManager.getSessionId(),
				cwd: parent?.cwd ?? ctx.sessionManager.getCwd(),
				entryId: parent?.entryId ?? entry?.id ?? "",
				rootId: parent?.rootId ?? event.toolCallId,
				parentId: event.parentToolCallId,
				arguments: event.parentToolCallId ? bounded(event.args) : "",
				sourceInfo: sourceInfoFor(event.toolName),
			};
			started.set(event.toolCallId, origin);
			append(
				ctx,
				"pi-observatory:tool",
				{
					version: 1,
					...origin,
					callId: event.toolCallId,
					name: event.toolName,
				},
				origin,
			);
		} catch {
			onError(ctx);
		}
	});
	pi.on("tool_execution_end", (event, ctx) => {
		const origin = started.get(event.toolCallId);
		if (!origin) return;
		try {
			append(
				ctx,
				"pi-observatory:tool",
				{
					version: 1,
					...origin,
					callId: event.toolCallId,
					name: event.toolName,
					...(event.parentToolCallId
						? { result: bounded(event.result), isError: event.isError }
						: {}),
					durationMs: event.durationMs,
				},
				origin,
			);
		} catch {
			onError(ctx);
		} finally {
			// Yielded Code/Notebook work can still start children after its outer call returns.
			// Retain only identity, not captured arguments, until this session ends.
			origin.arguments = "";
		}
	});
}
