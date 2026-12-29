import { randomUUID } from "node:crypto";

import {
	arr,
	bool,
	contribute,
	int,
	method,
	oneOf,
	union,
	obj,
	opt,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";

import { Dashboard, WatchSummary } from "../contract.ts";
import {
	config,
	owner,
	scope,
	Stored,
	summary,
	row,
	nudge,
	interval,
	paused,
} from "./schedule.ts";

import { type RoamFacetHost, githubWatchPlugin } from "../plugin.ts";
import { watchGuidance } from "../shared/tool-copy.ts";
import { GitHubReader } from "../protocol.ts";
import { parseTarget } from "../shared/targets.ts";
import { checkDue, due, reconcile, dispatch, nextPoll } from "./poller.ts";
import type { EventHook, FeedHook } from "./updates.ts";

const bucket = obj({ items: arr(Stored) });
const Watches = githubWatchPlugin.document("watches", {
	schema: bucket,
	version: 4,
	keyed: true,
	persist: true,
	initial: (): Static<typeof bucket> => ({ items: [] }),
	migrate(old, from) {
		if (
			(from !== 1 && from !== 2 && from !== 3) ||
			!Array.isArray(old["items"])
		)
			throw new Error("Invalid GitHub Watch document migration");
		// Early v1 rows have no conversation, machine or account. Never guess
		// an owner. Chord validates the retained pinned rows against Stored.
		return {
			items: old["items"].filter((item): item is Stored => {
				if (!item || typeof item !== "object" || Array.isArray(item))
					throw new Error("Invalid GitHub watch");
				return from !== 1 || "pin" in item;
			}),
		};
	},
	checkpointWhen: () => true,
});

export const WatchStore = githubWatchPlugin.local("store", {
	version: 6,
	params: {},
	members: {
		items: arr(Stored),
		poll: method(obj({ restart: opt(bool()) }), int()),
		dashboard: method(obj({ ...scope, canControl: bool() }), Dashboard),
		control: method(
			obj({ ...scope, id: str(), action: oneOf("pause", "resume", "cancel") }),
			bool(),
		),
		nudge: method(
			union([
				obj({
					installation: int(),
					repo: str(),
					kind: oneOf("issue", "pr", "run"),
					number: int(),
				}),
				obj({ installation: int(), removed: opt(arr(str())) }),
			]),
			int(),
		),
		watch: method(
			obj({
				...owner,
				...config,
				thread: str(),
				environment: str(),
				prInitialDelayMinutes: int(),
			}),
			str(),
		),
		status: method(obj(owner), arr(WatchSummary)),
		cancel: method(obj({ ...owner, host: str(), thread: opt(str()) }), str()),
		removeSession: method(obj({ session: SessionId }), int()),
	},
});

function matches(w: Stored, who: Pick<Stored, "session" | "conversation">) {
	return w.session === who.session && w.conversation === who.conversation;
}

function sameTarget(w: Stored, host: string, thread: string) {
	if (w.target.url === thread) return true;
	if (w.host !== host) return false;
	const parsed = parseTarget(thread, host);
	return (
		parsed.repo === w.target.repo &&
		parsed.number === w.target.number &&
		parsed.run === (w.target.kind === "run")
	);
}

export function serveStore(
	host: RoamFacetHost,
	feed?: FeedHook,
	events?: EventHook,
) {
	host.serve(WatchStore, (_params, self) => {
		const docs = self.document(Watches);
		const key = "global";
		const watches = docs.at(key);
		const running = new Map<string, AbortController>();
		return {
			items: self.derive([watches], ([doc]) => doc.items),
			dashboard: async ({ settings, session, canControl }) => ({
				canControl,
				watches: watches.value.items
					.filter((w) => w.settings === settings && w.session === session)
					.map(row),
			}),
			control: async ({ settings, session, id, action }, ctx) => {
				let changed = false;
				await docs.change(
					key,
					(draft) => {
						const index = draft.items.findIndex(
							(w) =>
								w.id === id && w.settings === settings && w.session === session,
						);
						const w = draft.items[index];
						if (!w) return;
						if (action === "cancel") draft.items.splice(index, 1);
						else if (action === "pause") {
							if (paused(w)) return;
							w.manualPause = true;
						} else {
							if (!paused(w)) return;
							delete w.manualPause;
							delete w.error;
							delete w.retries;
							w.nextCheckAt = Date.now();
						}
						changed = true;
					},
					ctx,
				);
				if (changed) running.get(id)?.abort();
				return changed;
			},
			nudge: async (event, ctx) => {
				const now = Date.now();
				let count = 0;
				await docs.change(
					key,
					(draft) => {
						for (const item of draft.items)
							if (nudge(item, event, now)) count++;
					},
					ctx,
				);
				return count;
			},
			poll: async ({ restart }, ctx) => {
				const change = async (apply: (items: Stored[]) => void) => {
					await docs.change(key, (draft) => apply(draft.items), ctx);
				};
				if (restart) await change(reconcile);
				const ready = due(watches.value.items, running);
				await Promise.all(
					ready.map((w) => checkDue(w, running, change, ctx, feed, events)),
				);
				return ready.length;
			},
			watch: async (input, ctx) => {
				const {
					session,
					conversation,
					thread,
					environment,
					host: ghHost,
					timeoutSeconds,
					pollIntervalMinutes,
					settings,
				} = input;
				const find = (w: Stored) =>
					matches(w, input) && sameTarget(w, ghHost, thread);
				const previous = watches.value.items.find(find);
				if (
					previous &&
					(previous.settings !== settings || previous.host !== ghHost)
				)
					throw new Error(
						"Original GitHub Watch settings changed. Cancel before starting a different watch.",
					);
				if (previous && !paused(previous))
					return (
						previous.target.url +
						": already watching" +
						watchGuidance(previous.target.url)
					);
				const reader = await ctx.get(GitHubReader, { session });
				const checked = await reader.check(
					{
						conversation,
						environment,
						host: ghHost,
						timeoutSeconds,
						settings,
						thread: previous?.target.url ?? thread,
						...(previous ? { pin: previous.pin } : {}),
					},
					ctx,
				);
				if ("retry" in checked)
					throw new Error(
						"GitHub unavailable or rate limited. Try again later.",
					);
				const { target, pin, snapshot, terminal } = checked;
				const lastCheckAt = Date.now();
				const nextCheckAt = previous
					? lastCheckAt
					: lastCheckAt +
						(target.kind === "pr"
							? 60000 * input.prInitialDelayMinutes
							: interval(pollIntervalMinutes));
				let result = terminal
					? terminal.text + " No watch started."
					: target.url +
						": watching. First check " +
						new Date(nextCheckAt).toISOString().slice(0, 16) +
						"Z" +
						watchGuidance(target.url);
				await docs.change(
					key,
					(draft) => {
						const index = draft.items.findIndex(find);
						const item = draft.items[index];
						if (item && !paused(item)) {
							result =
								target.url + ": already watching" + watchGuidance(target.url);
							return;
						}
						if (item?.id !== previous?.id)
							throw new Error("Watch changed during setup. Check status.");
						if (item) draft.items.splice(index, 1);
						if (!terminal)
							draft.items.push({
								session,
								conversation,
								target,
								pin,
								id: randomUUID(),
								settings,
								host: ghHost,
								timeoutSeconds,
								pollIntervalMinutes,
								nextCheckAt,
								lastCheckAt,
								snapshot: previous?.snapshot ?? snapshot,
								firstCheck: previous?.firstCheck ?? true,
							});
					},
					ctx,
				);
				return result;
			},
			status: async (who) =>
				watches.value.items.filter((w) => matches(w, who)).map(summary),
			cancel: async (input, ctx) => {
				const { thread } = input;
				if (thread !== undefined && !thread.trim())
					throw new Error("Supply a target or omit thread to cancel all.");
				const ids: string[] = [];
				await docs.change(
					key,
					(draft) => {
						draft.items = draft.items.filter((w) => {
							if (
								!matches(w, input) ||
								(thread !== undefined && !sameTarget(w, input.host, thread))
							)
								return true;
							ids.push(w.id);
							return false;
						});
					},
					ctx,
				);
				for (const id of ids) running.get(id)?.abort();
				return thread
					? (ids.length ? "Cancelled " : "Not watching ") + thread
					: "Cancelled " + ids.length + " watch(es).";
			},
			removeSession: async ({ session }, ctx) => {
				const ids = watches.value.items
					.filter((w) => w.session === session)
					.map((w) => w.id);
				await docs.change(
					key,
					(draft) => {
						draft.items = draft.items.filter((w) => w.session !== session);
					},
					ctx,
				);
				for (const id of ids) running.get(id)?.abort();
				return ids.length;
			},
		};
	});
	contribute(host, githubWatchPlugin.id("poller"), (part) => {
		const store = part.get(WatchStore, {});
		const next = part.derive([store.items], ([items]) => nextPoll(items));
		part.onLive((ctx) =>
			dispatch(
				ctx.abortSignal,
				() => next.value,
				(restart) => store.poll({ restart }, ctx),
			),
		);
	});
}
