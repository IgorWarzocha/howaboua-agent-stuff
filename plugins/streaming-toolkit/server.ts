import {
	allow,
	constant,
	contribute,
	defineFacet,
	deny,
	until,
	untilAborted,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	ServerRuntime,
	SessionAccess,
} from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { Polls, type Poll } from "./contract.ts";
import { streamingToolkitPlugin } from "./plugin.ts";
import { PollStore, type StoredPoll } from "./poll-store.ts";
import { PollVotes } from "./poll-votes.ts";

function view(poll: StoredPoll | undefined, person: string): Poll | null {
	if (!poll) return null;
	const { votes, ...summary } = poll;
	return { ...summary, closed: !votes, choice: votes?.[person] ?? null };
}

function results(poll: StoredPoll) {
	const lines = poll.options.map(
		(name, index) => name + ": " + poll.counts[index],
	);
	return ["Poll results: " + poll.question, ...lines].join("\n");
}

export default defineFacet((host) => {
	const sending = new Set<string>();
	const readers = new Map<string, Set<() => void>>();
	function changed(key: string) {
		for (const sync of readers.get(key) ?? []) sync();
	}
	let active: { store: PollStore; votes: PollVotes } | undefined;
	contribute(host, streamingToolkitPlugin.id("retention"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			const store = new PollStore(runtime.value.dataDir, changed);
			const votes = new PollVotes(store);
			try {
				store.start();
				active = { store, votes };
				for (const key of readers.keys()) changed(key);
				await untilAborted(ctx);
			} finally {
				active = undefined;
				votes.stop();
				store.stop();
			}
		});
	});

	host.serve(
		Polls,
		({ session, conversation }, principal, { granted }, self) => {
			if (principal.kind !== "person")
				throw new Error("Polls require a person");
			const person = principal.person;
			const key = session + "_" + conversation;
			const runtime = self.registry(ServerRuntime);
			const state = self.writable<Poll | null>(null);
			const sync = () => state.set(view(active?.store.get(key), person));
			const canSend = granted.has("send");
			self.open(
				async () => {
					const group = readers.get(key) ?? new Set();
					group.add(sync);
					readers.set(key, group);
					sync();
				},
				() => {
					const group = readers.get(key);
					group?.delete(sync);
					if (!group?.size) readers.delete(key);
				},
			);
			const live = () => readers.get(key)?.has(sync);
			return {
				poll: () => self.derive([state], ([poll]) => poll),
				create: async ({ question, options, minutes }, ctx) => {
					if (!canSend || !active) return false;
					const labels = options.map((option) => option.trim());
					if (
						!question.trim() ||
						labels.some((option) => !option) ||
						new Set(labels).size !== labels.length ||
						[question, ...labels].some((s) => /[\p{Cc}\p{Zl}\p{Zp}]/u.test(s))
					)
						return false;
					const access = await ctx.get(SessionAccess, {
						session,
						callerKey: callerKey(principal),
					});
					try {
						const answer = await until(
							access.answer,
							(value) => value !== undefined,
							ctx,
						);
						if (!answer?.ticks.includes("send")) return false;
						const agent = await ctx.get(AgentKind.contract, {
							workspace: session,
							thing: answer.agentThing,
						});
						try {
							const { rows } = await until(
								agent.conversations,
								(value) => value !== undefined,
								ctx,
							);
							if (!rows.some((row) => row.conversation === conversation))
								return false;
						} finally {
							agent.release();
						}
					} finally {
						access.release();
					}
					if (
						!live() ||
						ctx.abortSignal?.aborted ||
						!active ||
						active.store.get(key)?.votes
					)
						return false;
					active.store.put(key, {
						id: uuidv7(),
						question: question.trim(),
						options: labels,
						counts: labels.map(() => 0),
						closesAt: Date.now() + minutes * 60_000,
						sent: false,
						votes: {},
					});
					return true;
				},
				vote: async ({ id, option }) =>
					active?.votes.vote(key, id, person, option) ?? false,
				close: async ({ id }) => {
					if (!canSend || !active) return false;
					const poll = active.store.get(key);
					if (!poll?.votes || poll.id !== id) return false;
					active.votes.flush(key);
					active.store.close(key);
					return true;
				},
				sendResults: async ({ id }, ctx) => {
					if (!canSend || !active) return false;
					const poll = active.store.get(key);
					if (!poll || poll.id !== id || poll.votes || poll.sent) return false;
					if (sending.has(id)) return false;
					sending.add(id);
					try {
						return await runtime.value.host.root(async (root) => {
							const control = await root.get(SessionControl, { session });
							if (
								!live() ||
								ctx.abortSignal?.aborted ||
								active?.store.get(key)?.id !== id
							)
								return false;
							await control.send(
								{
									conversation,
									author: { kind: "person", person, name: principal.name },
									text: results(poll),
									requestId: "poll:" + id,
									whenBusy: "steer",
								},
								root,
							);
							if (active?.store.get(key)?.id === id)
								active.store.put(key, { ...poll, sent: true });
							return true;
						}, ctx);
					} finally {
						sending.delete(id);
					}
				},
			};
		},
		{
			untraced: true,
			admit: ({ session }, principal, self) => {
				if (principal.kind !== "person" || !principal.signIn)
					return constant(deny("Only signed-in people can use polls"));
				const access = self.get(SessionAccess, {
					session,
					callerKey: callerKey(principal),
				}).answer;
				return self.derive([access], ([answer]) => {
					if (!answer?.ticks.includes("read"))
						return deny("Chat access required");
					return allow({
						granted: answer.ticks.includes("send")
							? (["read", "send"] as const)
							: (["read"] as const),
					});
				});
			},
		},
	);
});
