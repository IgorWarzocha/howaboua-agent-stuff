import type { Context } from "@earendil-works/pi-roam/v1";
import type {
	Conversation,
	ConversationId,
	EntryId,
	Message,
} from "@earendil-works/pi-roam/v1/worker";
import type { Runtime } from "psychoscript";
import { BindingStatusEntry } from "./contract.ts";
import type { ExecutionMode } from "./model-scope.ts";
import type { NotebookResult } from "./notebook-actions.ts";

type Mode = Exclude<ExecutionMode, "off">;
type Admission = {
	mode: Mode;
	id: EntryId;
	head: EntryId | undefined;
	message: Message;
};

function codeInventory(bindings: readonly Runtime.SessionBinding[]) {
	const shown: string[] = [];
	let length = 0;
	let omitted = 0;
	for (const binding of bindings) {
		if (binding.name === "globalThis") continue;
		const name = binding.loaded ? binding.name : binding.name + " (disk)";
		if (length + name.length + 2 > 8000) {
			omitted++;
			continue;
		}
		shown.push(name);
		length += name.length + 2;
	}
	const names = shown.length
		? shown.join(", ")
		: omitted
			? "none shown"
			: "none";
	return (
		"Code Mode bindings: " +
		names +
		(omitted ? " (" + omitted + " omitted)" : "")
	);
}

export function bindingStatus(
	code: (id: ConversationId) => readonly Runtime.SessionBinding[],
	notebook: (id: ConversationId, context: Context) => Promise<NotebookResult>,
) {
	const admissions = new Map<ConversationId, Admission>();
	async function sample(mode: Mode, id: ConversationId, context: Context) {
		try {
			if (mode === "psychoscript-code")
				return {
					title: "Code Mode bindings",
					content: codeInventory(code(id)),
				};
			const { details, message } = await notebook(id, context);
			const content = [
				details["startupNotice"],
				details["startupStatus"] ?? message,
			]
				.filter((value) => typeof value === "string" && value)
				.join("\n");
			return {
				title: "Notebook bindings",
				content,
			};
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			const reason = error instanceof Error ? error.message : String(error);
			return mode === "psychoscript-code"
				? {
						title: "Code Mode bindings unavailable",
						content: "Code Mode bindings could not be inspected: " + reason,
					}
				: {
						title: "Notebook bindings unavailable",
						content:
							"Notebook bindings could not be inspected: " +
							reason +
							"\nUse notebook diagnostics to inspect the failure before relying on retained state",
					};
		}
	}
	return {
		clear: () => admissions.clear(),
		forget: (id: ConversationId) => admissions.delete(id),
		async admit(conv: Conversation, mode: Mode, context: Context, now: number) {
			context.abortSignal?.throwIfAborted();
			const previous = admissions.get(conv.id);
			// A completed compaction invalidates Code even if it kept the old entry.
			// Notebook reuses its startup inventory while the entry remains in context.
			const marker = await conv.commit(
				(tx) => tx.latestHeadMarker(conv.id),
				context,
			);
			if (
				previous?.mode === mode &&
				(!marker || previous.id >= marker.head) &&
				(mode === "psychoscript-notebook" || previous.head === marker?.id)
			)
				return previous.message;
			const { title, content } = await sample(mode, conv.id, context);
			context.abortSignal?.throwIfAborted();
			const message = { role: "system" as const, content, timestamp: now };
			const entry = await conv.commit(
				(tx) =>
					tx.appendEntry(BindingStatusEntry, conv.id, {
						data: { title },
						model: [message],
					}),
				context,
			);
			admissions.set(conv.id, {
				mode,
				id: entry.id,
				head: marker?.id,
				message,
			});
			return message;
		},
	};
}
