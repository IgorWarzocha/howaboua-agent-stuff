import { stripTerminalSequences } from "@earendil-works/pi-tui";

/** Current activity is derived only from streamed message blocks and tool evidence. */
function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function isAsciiControlOrSpace(code: number): boolean {
	return code <= 0x20 || (code >= 0x7f && code <= 0x9f);
}

export function compact(value: string): string {
	const plain = stripTerminalSequences(value);
	let out = "";
	let pendingSpace = false;
	for (let i = 0; i < plain.length; i++) {
		const code = plain.charCodeAt(i);
		const isSpace =
			code <= 0x9f
				? isAsciiControlOrSpace(code)
				: code === 0xa0 || /\s/.test(plain[i] ?? "");
		if (isSpace) {
			if (out.length > 0) pendingSpace = true;
			continue;
		}
		if (pendingSpace) {
			out += " ";
			pendingSpace = false;
			if (out.length > 100) return `${out.slice(0, 97)}...`;
		}
		out += plain[i] ?? "";
		if (out.length > 100) return `${out.slice(0, 97)}...`;
	}
	return out;
}

export function toolLabel(
	name: string,
	input: unknown,
	done = false,
	warning?: "blocked" | "failed",
): string {
	const key = name.split(/[./]/).at(-1) ?? name;
	// Status belongs to the name, before the optional target can be shortened.
	const friendly = `${warning === "blocked" ? "Needs attention" : warning === "failed" ? "Failed" : done ? "Used" : "Running"} ${key}`;
	const args = record(input);
	let target = args?.["path"] ?? args?.["file_path"];
	if (key === "exec_command" || key === "bash")
		target = args?.["cmd"] ?? args?.["command"];
	if (key === "apply_patch" && typeof input === "string")
		target = input.match(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/m)?.[1];
	return compact(
		`${friendly}${typeof target === "string" ? ` · ${target}` : ""}`,
	);
}

function labelForTrace(item: Record<string, unknown>): string {
	const status = item["status"];
	return toolLabel(
		String(item["name"]),
		item["input"],
		status === "done" || status === "error",
		status === "blocked"
			? "blocked"
			: status === "error"
				? "failed"
				: undefined,
	);
}

export function traceActivity(
	name: string,
	result: unknown,
	seenCompleted?: ReadonlySet<string>,
):
	| {
			active: string[];
			completed: { id: string; label: string }[];
			hasCompleted: boolean;
	  }
	| undefined {
	// PCC trace updates omit codeMode. Restrict this boundary to its outer tools.
	if (name !== "exec" && name !== "wait") return undefined;
	const details = record(record(result)?.["details"]);
	const rawTraces = details?.["traces"];
	if (!details || !Array.isArray(rawTraces) || rawTraces.length === 0)
		return undefined;
	const active: string[] = [];
	const recentDone: Record<string, unknown>[] = [];
	let validCount = 0;
	for (let i = 0; i < rawTraces.length; i++) {
		const trace = record(rawTraces[i]);
		if (
			!trace ||
			typeof trace["id"] !== "string" ||
			typeof trace["name"] !== "string"
		)
			continue;
		const status = trace["status"];
		if (status === "running" || status === "blocked") {
			validCount++;
			active.push(labelForTrace(trace));
		} else if (status === "done" || status === "error") {
			validCount++;
			recentDone.push(trace);
			if (recentDone.length > 8) recentDone.shift();
		}
	}
	if (validCount === 0) return undefined;
	const cellPrefix = `trace:${String(details["cellId"] ?? "")}:`;
	const completed: { id: string; label: string }[] = [];
	for (let i = 0; i < recentDone.length; i++) {
		const item = recentDone[i]!;
		const id = `${cellPrefix}${String(item["id"])}`;
		if (seenCompleted?.has(id)) continue;
		completed.push({ id, label: labelForTrace(item) });
	}
	return { active, completed, hasCompleted: recentDone.length > 0 };
}

export function nativeActivity(
	result: unknown,
	seenCompleted?: ReadonlySet<string>,
): { id: string; label: string }[] | undefined {
	const calls = record(record(result)?.["nestedCalls"])?.["calls"];
	if (!Array.isArray(calls)) return undefined;
	const start = Math.max(0, calls.length - 256);
	const out: { id: string; label: string }[] = [];
	for (let i = start; i < calls.length; i++) {
		const call = record(calls[i]);
		if (
			!call ||
			typeof call["id"] !== "string" ||
			typeof call["name"] !== "string" ||
			(call["status"] !== "ok" && call["status"] !== "error")
		)
			continue;
		if (seenCompleted?.has(call["id"])) continue;
		out.push({
			id: call["id"],
			label: toolLabel(
				call["name"],
				call["arguments"],
				true,
				call["status"] === "error" ? "failed" : undefined,
			),
		});
	}
	return out;
}
