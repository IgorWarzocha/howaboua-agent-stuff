import {
	arr,
	bool,
	int,
	obj,
	opt,
	PersonId,
	str,
	type Static,
	type Context,
} from "@earendil-works/pi-roam/v1";
import { githubWatchPlugin } from "../plugin.ts";
import { status } from "./contract.ts";
import { budget, hour, interval, notice, scan, snapshot } from "./scan.ts";
import type { RoamContext } from "../plugin.ts";
import type { FeedBridgeService } from "../shared/roam-feed-actors/bridge.ts";
import { eligible } from "./access.ts";

const rule = obj({
	...status,
	person: PersonId,
	due: int(),
	etag: opt(str()),
	cursor: opt(obj({ through: int(), seen: arr(int()) })),
	pending: opt(
		obj({
			key: str(),
			items: arr(obj({ number: int(), pr: bool() })),
			overflow: bool(),
		}),
	),
});
const state = obj({ rules: arr(rule), calls: arr(int()), blocked: int() });
export type State = Static<typeof state>;
type Rule = Static<typeof rule>;
export const Alerts = githubWatchPlugin.document("repository-alert-state", {
	version: 1,
	keyed: true,
	persist: true,
	schema: state,
	initial: (): State => ({ rules: [], calls: [], blocked: 0 }),
	checkpointWhen: () => true,
});

export function next(state: State, now: number) {
	const calls = state.calls.filter((at) => at > now - hour);
	return state.rules
		.filter(
			(rule) =>
				!rule.paused &&
				rule.due <= now &&
				state.blocked <= now &&
				calls.length < budget,
		)
		.sort((a, b) => a.due - b.due)[0];
}

export async function check(
	rule: Rule,
	change: (fn: (draft: Rule, state: State) => void) => Promise<void>,
	feed: () => FeedBridgeService | undefined,
	ctx: RoamContext,
	job: Context,
) {
	let error = "Check Feed, project access and the bot’s agent permissions.";
	try {
		const target = await eligible(rule.person, rule.workspace, feed(), ctx);
		const bot = target.bots.find((b) => b.id === rule.bot);
		if (!bot) throw new Error();
		let pending: Rule["pending"];
		error = "Could not read public GitHub issues.";
		const result = await scan(rule.repo, rule.etag, job.abortSignal);
		const checked = Date.now();
		await change((draft, state) => {
			state.blocked = Math.max(result.wait, state.blocked);
			draft.checked = checked;
			if (result.status === 304) {
				pending = rule.pending;
				delete draft.error;
				return;
			}
			if (result.now === undefined) {
				draft.error =
					"GitHub returned " +
					result.status +
					". Check public repository access or rate limits.";
				return;
			}
			const update = snapshot(
				result.data,
				rule.repo,
				rule.events,
				rule.cursor,
				result.now,
			);
			// A retry needs fresh evidence that the repository and items
			// are still public. Leave newer arrivals for the next scan.
			if (rule.pending) {
				const items = rule.pending.items.filter((item) =>
					update.visible.some(
						(row) => row.number === item.number && row.pr === item.pr,
					),
				);
				if (items.length) pending = { ...rule.pending, items };
				else {
					delete draft.pending;
					draft.error = "Previous alert no longer visible in public results.";
				}
				return;
			}
			draft.cursor = update.cursor;
			draft.etag = result.etag;
			delete draft.error;
			if (update.overflow)
				draft.error = "High activity: checked only the latest 100 entries.";
			if (update.items.length) {
				pending = {
					key: "gh-alert:" + rule.id + ":" + checked,
					items: update.items,
					overflow: update.overflow,
				};
				draft.pending = pending;
			}
		});
		if (!pending) return;
		error = "Feed delivery unavailable. Check the destination and bot.";
		const current = await eligible(rule.person, rule.workspace, feed(), ctx);
		const selected = current.bots.find((b) => b.id === rule.bot);
		if (!selected) throw new Error();
		job.abortSignal?.throwIfAborted();
		await current.bridge.publish(
			{
				requestId: pending.key,
				requiredBotId: selected.id,
				authorKind: "github",
				authorId: "github:" + rule.repo,
				authorName: rule.repo,
				workspace: rule.workspace,
				...notice(rule.repo, selected.handle, pending.items, pending.overflow),
			},
			job,
		);
		await change((draft) => {
			delete draft.pending;
			draft.botName = selected.name;
			draft.destination = current.destination;
			if (!pending?.overflow) delete draft.error;
		});
	} catch {
		job.abortSignal?.throwIfAborted();
		await change((draft) => {
			draft.error = error;
			draft.due = Date.now() + interval;
		});
	}
}
