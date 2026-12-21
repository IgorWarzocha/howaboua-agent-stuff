import type { JsonObject, JsonValue } from "@earendil-works/pi-roam/v1";
import type {
	CardCall,
	ToolCall,
} from "@earendil-works/pi-roam/v1/web/transcript";

export function object(value: JsonValue | undefined): JsonObject | undefined {
	return value && typeof value === "object" && !Array.isArray(value)
		? value
		: undefined;
}

export function arg(call: CardCall, key: string) {
	const value = call.args.kind === "object" ? call.args.value[key] : undefined;
	return typeof value === "string" ? value : "";
}

export function patchLine(details: JsonObject | undefined) {
	const files = details?.files;
	if (!Array.isArray(files) || !files.length) return;
	const more =
		typeof details?.count === "number" ? details.count - files.length : 0;
	return (
		files.filter((file) => typeof file === "string").join(", ") +
		(more > 0 ? " +" + more : "")
	);
}

export function callsOf(call: ToolCall) {
	const calls = object(call.details)?.calls;
	return Array.isArray(calls)
		? calls.flatMap((value) => {
				const entry = object(value);
				return entry && typeof entry.name === "string" ? [entry] : [];
			})
		: [];
}

// The trailing wait instruction belongs to the model. Preserve cell output verbatim.
export function cellOutput(call: ToolCall) {
	const details = object(call.details);
	if (!details?.yielded || typeof details.cellId !== "string")
		return call.output;
	const suffix = "Still running (" + details.cellId + "). Call wait.";
	return call.output.endsWith(suffix)
		? call.output.slice(0, -suffix.length).replace(/\n$/, "")
		: call.output;
}

export function subjectLine(entry: JsonObject, showSubject = true) {
	if (entry.name === "howaboua__web__settings__run") return "Codex Web Run";
	const subject = object(entry.subject);
	const title = entry.cmd ?? patchLine(object(subject?.patch)) ?? subject?.path;
	if (showSubject && typeof title === "string") return title;
	if (typeof entry.cellName === "string") return entry.cellName;
	const [owner, plugin, ...rest] = String(entry.name).split("__");
	const action = rest.at(-1);
	if (!plugin || !action) return String(entry.name);
	return plugin === action ||
		(owner === "howaboua" && (plugin === "pcc" || plugin === "comms"))
		? action
		: plugin + "." + action;
}

export function failedCall(entry: JsonObject) {
	return (
		entry.failed === true ||
		(typeof entry.exitCode === "number" && entry.exitCode !== 0)
	);
}
