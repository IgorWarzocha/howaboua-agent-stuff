import type { Context } from "@earendil-works/pi-roam/v1";
import {
	AssistantEntry,
	type Cursor,
	type Harness,
	type EntryId,
	ToolResultEntry,
} from "@earendil-works/pi-roam/v1/worker";
import type { Conversation } from "@earendil-works/pi-roam/v1/worker";
import type { JsonObject } from "../discord/contracts.ts";
import { ThreadMinds } from "../memory/home.ts";
import { readTransportOps } from "./transport.ts";

const SAMPLES = 20;
const zero = () => ({
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	costUsd: 0,
});

/** Model use and failures since a moment, and what Discord still holds. Counts, names and IDs, never what was said. */
export async function opsReport(
	harness: Harness,
	conversation: Conversation,
	database: string,
	sinceMs: number,
	context: Context,
): Promise<JsonObject> {
	const usage = zero();
	const models = new Map<
		string,
		ReturnType<typeof zero> & {
			provider: string;
			model: string;
			responses: number;
			errors: number;
		}
	>();
	const modelErrors: JsonObject[] = [];
	const tools = new Map<string, number>();
	const recentFailures: JsonObject[] = [];
	let responses = 0;
	const threads = (await harness.snapshot(ThreadMinds, context))?.items ?? [];
	for (const { id, from } of [
		{ id: conversation.id, from: undefined },
		// The rest of a thread is the main conversation's past, counted there.
		...threads.map((thread) => ({
			id: thread.conversation,
			from: thread.from,
		})),
	]) {
		let cursor: Cursor | undefined;
		let past = false;
		do {
			const page = await harness.commit(
				(tx) =>
					tx.scanEntries(
						{
							conversationId: id,
							order: "descending",
							...(from === undefined ? {} : { minEntryId: from }),
						},
						256,
						cursor,
					),
				context,
			);
			for (const entry of page.items) {
				const message = entry.model?.[0];
				if (!message) continue;
				if (message.timestamp < sinceMs) {
					past = true;
					continue;
				}
				if (
					AssistantEntry.is(entry) &&
					message.role === "assistant" &&
					entry.byTaskId !== undefined
				) {
					const key = message.provider + " " + message.model;
					const row = models.get(key) ?? {
						...zero(),
						provider: message.provider,
						model: message.model,
						responses: 0,
						errors: 0,
					};
					models.set(key, row);
					responses++;
					row.responses++;
					for (const total of [usage, row]) {
						for (const field of [
							"input",
							"output",
							"cacheRead",
							"cacheWrite",
							"totalTokens",
						] as const)
							total[field] += message.usage[field];
						total.costUsd += message.usage.cost.total;
					}
					if (message.stopReason === "error") {
						row.errors++;
						if (modelErrors.length < SAMPLES)
							modelErrors.push({
								entryId: entry.id,
								timestampMs: message.timestamp,
								model: message.model,
							});
					}
				} else if (
					ToolResultEntry.is(entry) &&
					message.role === "toolResult" &&
					message.isError
				) {
					tools.set(message.toolName, (tools.get(message.toolName) ?? 0) + 1);
					if (recentFailures.length < SAMPLES)
						recentFailures.push({
							entryId: entry.id as EntryId,
							timestampMs: message.timestamp,
							tool: message.toolName,
						});
				}
			}
			cursor = page.next;
		} while (cursor !== undefined && !past);
	}
	return {
		since: new Date(sinceMs).toISOString(),
		observedAt: new Date().toISOString(),
		models: {
			responses,
			usage,
			byModel: [...models.values()].sort((a, b) => b.costUsd - a.costUsd),
			errors: modelErrors,
		},
		tools: {
			failures: [...tools]
				.map(([tool, failures]) => ({ tool, failures }))
				.sort((a, b) => b.failures - a.failures),
			recentFailures,
		},
		discord: { ...readTransportOps(database) } as JsonObject,
		gaps: [
			"Costs are Roam’s estimates, not invoices or limits. Compaction, dreams and a tool’s own model use are not included.",
			"A failed call inside a cell counts under the cell. Discord holds are current, whatever the window.",
		],
	};
}
