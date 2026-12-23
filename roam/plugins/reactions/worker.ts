import {
	AssistantEntry,
	contribute,
	defineFacet,
	type PersonId,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	conversationId,
	INPUT_ENTRY,
	inputAuthor,
	inputDraft,
	saidParts,
	type InputAuthor,
} from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type Conversation,
	type ConversationId,
	defineDoc,
	type EntryId,
	GenerationTask,
	hook,
	InboxDoc,
	LiveDoc,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	ImmediateReaction,
	ReactionDelivery,
	ReactionSession,
	ReactionsSettingsKind,
	type ReactionView,
	readReactions,
} from "./contract.ts";
import { reactionsPlugin } from "./plugin.ts";
import { projectReactions, type ReactionEvent } from "./shared/reactions.ts";
import type { Reaction } from "./shared/settings.ts";

type Author = Extract<InputAuthor, { kind: "person" }>;
type State = {
	through?: EntryId;
	replies: { replyId: string; timestamp: number }[];
	selections: {
		person: PersonId;
		replyId: string;
		reaction: string;
		id: string;
		delivered: boolean;
	}[];
};

const Selections = defineDoc<State>({
	kind: reactionsPlugin.id("selections"),
	version: 1,
	scope: "conversation",
	history: "rewindable",
	fork: "asOf",
	initial: () => ({ replies: [], selections: [] }),
	checkpointWhen: (_state, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
});

// Index only reply identities. A cold mount also covers replies predating the plugin
// and a worker restart between committing an answer and running its end hook.
async function indexed(tx: Tx, conversationId: ConversationId) {
	const state = await tx.doc(Selections, conversationId);
	if (state.through === (await tx.latestEntryId(conversationId))) return state;
	const query = {
		conversationId,
		order: "ascending" as const,
		...(state.through ? { minEntryId: state.through } : {}),
	};
	let page = await tx.scanEntries(query, 100);
	for (;;) {
		for (const entry of page.items) {
			if (entry.id === state.through) continue;
			state.through = entry.id;
			if (!AssistantEntry.is(entry)) continue;
			const answer = entry.model?.[0];
			if (
				answer?.role === "assistant" &&
				(answer.stopReason === "stop" || answer.stopReason === "length") &&
				answer.content.some(
					(part) => part.type === "text" && /\S/u.test(part.text),
				)
			) {
				state.replies.push({
					replyId: String(entry.id),
					timestamp: answer.timestamp,
				});
			}
		}
		if (!page.next) return state;
		page = await tx.scanEntries(query, 100, page.next);
	}
}

function* events(state: State, person: PersonId): Iterable<ReactionEvent> {
	for (const reply of state.replies) yield { type: "reply", id: reply.replyId };
	const selectionIds = [];
	for (const row of state.selections) {
		if (row.person !== person) continue;
		yield { type: "selection", id: row.id, data: row };
		if (row.delivered) selectionIds.push(row.id);
	}
	yield { type: "delivery", details: { selectionIds } };
}

function projection(state: State, person: PersonId, reactions: Reaction[]) {
	return projectReactions(
		events(state, person),
		new Map(reactions.map((item) => [item.id, item])),
	);
}

async function toggle(
	tx: Tx,
	conversation: Conversation,
	author: Author,
	request: { replyId: string; reaction: string },
	reactions: Reaction[],
) {
	const { id } = conversation;
	const live = await tx.doc(LiveDoc, id);
	if (
		live.run ||
		live.compactions?.length ||
		(await tx.doc(InboxDoc, id)).items.length
	)
		return false;
	const { replyId, reaction } = request;
	const state = await indexed(tx, id);
	if (
		!state.replies.some((row) => row.replyId === replyId) ||
		!reactions.some((item) => item.id === reaction)
	)
		return false;
	const { data, startTurn } = projection(
		state,
		author.person,
		reactions,
	).toggle(replyId, reaction);
	const existing = state.selections.findIndex(
		(row) => row.person === author.person && row.replyId === replyId,
	);
	if (existing !== -1) state.selections.splice(existing, 1);
	if (!data.reaction) return true;
	const selection = uuidv7();
	state.selections.push({
		id: selection,
		person: author.person,
		replyId,
		reaction: data.reaction,
		delivered: false,
	});
	if (startTurn) {
		const delivery = projection(state, author.person, reactions).deliveryFor(
			replyId,
			selection,
		);
		if (!delivery) throw new Error("Missing reaction selection");
		const pressed = reactions.find((item) => item.id === data.reaction);
		const input = inputDraft(author, delivery.content, [], {
			kind: ImmediateReaction.kind,
			data: {
				content: delivery.content,
				...delivery.details,
				...(pressed && { shown: pressed.icon + " " + pressed.label }),
			},
		});
		// Admission and the exact selection stand or fall together. Never steer or enqueue.
		await conversation.admit(tx, { ...input, whenBusy: "reject" });
		state.selections.at(-1)!.delivered = true;
	}
	return true;
}

async function passive(
	tx: Tx,
	id: ConversationId,
	reactions: Reaction[],
	timestamp: number,
) {
	const { run } = await tx.doc(LiveDoc, id);
	if (!run?.first || run.turns || run.inputs.length !== 1) return;
	const input = await tx.submission(run.inputs[0]!);
	// Durable IDs increase across record kinds. Idle sends write their input
	// before their submission. Queued sends have a submission before placement.
	if (
		input?.type !== "input" ||
		input.entry !== run.first ||
		input.id < input.entry
	)
		return;
	const entry = await tx.entry(input.entry);
	if (entry?.kind !== INPUT_ENTRY) return;
	const author = inputAuthor(entry);
	const message = entry.model?.[0];
	if (
		author?.kind !== "person" ||
		message?.role !== "user" ||
		!Array.isArray(message.content)
	)
		return;
	const [said] = saidParts(message.content, entry);
	if (said?.type !== "text" || /^[!/]/u.test(said.text.trimStart())) return;
	const state = await indexed(tx, id);
	const delivery = projection(state, author.person, reactions).deliveryFor();
	if (!delivery) return;
	const feedback = {
		role: "user" as const,
		content: inputDraft(author, delivery.content, []).content,
		timestamp,
	};
	await tx.appendEntry(ReactionDelivery, id, {
		data: delivery.details,
		model: [feedback],
	});
	const delivered = new Set(delivery.details.selectionIds);
	for (const row of state.selections)
		if (delivered.has(row.id)) row.delivered = true;
	return feedback;
}

export default defineFacet((host, self) => {
	let open: OpenHarness | undefined;
	// The registry reader must not also contribute the harness part.
	contribute(host, reactionsPlugin.id("watch"), (watch) => {
		watch.on(watch.registry(SessionHarness), (call) => {
			open = call.kind === "value" ? call.value : undefined;
		});
	});
	let activeReactions: Reaction[] = [];
	const listeners = new Set<() => void>();
	function publish(reactions: Reaction[]) {
		activeReactions = reactions;
		for (const sync of listeners) sync();
	}
	thingHarness(self, ReactionsSettingsKind, (things) => {
		const nearest = things.at(-1);
		const use = nearest && withTicks(nearest.ref, "use");
		if (!use) return {};
		const reactions = readReactions(use.reactions.value);
		const observe = againWhen([use.reactions], (source) => source);
		return {
			again(refresh) {
				publish(reactions);
				const stop = observe(refresh);
				return () => {
					stop();
					if (activeReactions === reactions) publish([]);
				};
			},
			hooks: [
				hook(GenerationTask, {
					async beforeRequest({ messages }, api, ctx) {
						if (
							!reactions.length ||
							!open ||
							open.closing ||
							messages.at(-1)?.role === "toolResult"
						)
							return;
						const state = await api.snapshot(
							Selections,
							api.conversationId,
							ctx,
						);
						if (!state?.selections.some((row) => !row.delivered)) return;
						// Durable captured the current attempt's cutoff before this hook. Future
						// requests already carry the committed entry, including after a restart.
						const feedback = await open.durable.commit(
							(tx) => passive(tx, api.conversationId, reactions, api.now()),
							ctx,
						);
						if (feedback) return { messages: [...messages, feedback] };
					},
					// A mounted composer may re-enable reactions without reopening the conversation.
					async onRunEnd(end, api, ctx) {
						if (
							!open ||
							open.closing ||
							end.kind !== "answered" ||
							end.reason !== "answer"
						)
							return;
						if (await api.snapshot(Selections, api.conversationId, ctx)) {
							await open.durable.commit(async (tx) => {
								await indexed(tx, api.conversationId);
							}, ctx);
						}
					},
				}),
			],
		};
	});
	host.serve(
		ReactionSession,
		({ conversation }, principal, _grant, obj) => {
			const id = conversationId(conversation);
			const harness = obj.registry(SessionHarness);
			const settings = obj.registry(SessionSettings);
			const definitions = obj.writable(activeReactions);
			const sync = () => definitions.set(activeReactions);
			obj.open(
				async () => {
					listeners.add(sync);
					sync();
				},
				() => {
					listeners.delete(sync);
				},
			);
			obj.retryOn(harness);
			const state = obj.follow<OpenHarness, Readonly<State> | null>(
				harness,
				async (current, observer, ctx) => {
					const found = await current.durable.conversation(id, ctx);
					if (!found) return { value: null, detach() {} };
					await found.commit(async (tx) => {
						await indexed(tx, id);
					}, ctx);
					return (await current.durable.observeDoc(
						Selections,
						id,
						observer,
						ctx,
					))!;
				},
			);
			return {
				view: () =>
					obj.derive(
						[state, definitions],
						([value, reactions]): ReactionView => {
							if (!value || principal?.kind !== "person" || !reactions.length)
								return { reactions: [], replies: [] };
							const { selected } = projection(
								value,
								principal.person,
								reactions,
							);
							return {
								reactions,
								replies: value.replies.map((reply) => ({
									...reply,
									reaction: selected.get(reply.replyId)?.id ?? null,
								})),
							};
						},
					),
				toggle: async (request, ctx) => {
					const caller = ctx.principal;
					if (caller?.kind !== "person") return false;
					const author: Author = {
						kind: "person",
						person: caller.person,
						name: caller.name,
					};
					const current = await until(
						harness,
						(value) => value !== undefined,
						ctx,
					);
					if (!current) return false;
					await current.ready(ctx);
					const found = await current.durable.conversation(id, ctx);
					if (!found) return false;
					return found.commit((tx) => {
						const active = settings.value;
						if (
							!active?.known ||
							active.ended ||
							current.closing ||
							active.conversations.get(conversation)?.archived
						)
							return false;
						return toggle(tx, found, author, request, definitions.value);
					}, ctx);
				},
			};
		},
		{ admit: admitBySessionAccess(ReactionSession) },
	);
});
