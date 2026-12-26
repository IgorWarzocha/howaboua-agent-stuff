import {
	allow,
	constant,
	type Context,
	deny,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	AgentDoc,
	type ConversationId,
	defineDocFamily,
	type HookApi,
	LiveDoc,
	type ModelRef,
	ProviderDoc,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	type OpenHarness,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { FastMode, type FastOverride } from "../contract.ts";
import { openaiResponsesPlugin, type RoamFacetHost } from "../plugin.ts";
import { FastAccess } from "./fast-access.ts";

const FastDoc = defineDocFamily<{ choice: FastOverride }, null>({
	kind: openaiResponsesPlugin.id("fast"),
	version: 1,
	family: true,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ choice: "inherit" }),
	checkpointWhen: () => true,
});

const keyOf = (provider: string, model: string) =>
	JSON.stringify([provider, model]);
const STALE = new Error("Fast selection changed while saving");

export function serveFastMode(host: RoamFacetHost) {
	host.serve(
		FastMode,
		({ conversation, provider, model }, _principal, { inherited }, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const id = conversationId(conversation);
			const key = keyOf(provider, model);
			const applied = (ref: ModelRef | undefined) =>
				ref?.provider === provider && ref.modelId === model;

			function check(open: OpenHarness) {
				const current = settings.value;
				if (!current?.known || current.ended || open.closing) return "pending";
				const target =
					current.conversations.get(conversation)?.model ?? current.model;
				if (
					harness.value !== open ||
					current.main !== conversation ||
					target?.provider !== provider ||
					target.model !== model
				)
					return "stale";
				return undefined;
			}

			return {
				inspect: async (_, ctx) => {
					if (inherited === null) return "unsupported";
					const open = harness.value;
					if (!open) return "pending";
					const problem = check(open);
					if (problem) return problem;
					const { durable } = open;
					const [agent, live, state] = await Promise.all([
						durable.snapshot(AgentDoc, id, ctx),
						durable.snapshot(LiveDoc, id, ctx),
						durable.snapshot(FastDoc, id, key, ctx),
					]);
					if (check(open)) return "stale";
					if (!applied(agent?.model)) return "pending";
					const choice = state?.choice ?? "inherit";
					return {
						choice,
						inherited,
						effective: choice === "inherit" ? inherited : choice,
						busy: !!live?.run,
					};
				},
				select: async ({ choice, expectedInherited }, ctx) => {
					if (inherited === null) return "unsupported";
					if (inherited !== expectedInherited) return "stale";
					const open = harness.value;
					if (!open) return "pending";
					const problem = check(open);
					if (problem) return problem;
					try {
						return await open.durable.commit(async (tx) => {
							const record = await tx.conversation(id);
							if (!record || record.owner) return "stale";
							if ((await tx.doc(LiveDoc, id)).run) return "busy";
							if (!applied((await tx.doc(AgentDoc, id)).model))
								return "pending";
							// Legacy conversations get this id after beforeRequest.
							await tx.doc(ProviderDoc, id);
							const state = await tx.doc(FastDoc, id, key, null);
							if (check(open) || ctx.abortSignal?.aborted) throw STALE;
							state.choice = choice;
							return "saved";
						}, ctx);
					} catch (error) {
						if (error === STALE) return "stale";
						throw error;
					}
				},
			};
		},
		{
			admit: ({ session, provider, model }, principal, self) => {
				if (
					principal.kind !== "person" ||
					self.registry(WorkerRuntime).value.session !== session
				)
					return constant(deny("Not a person in this session"));
				const { answer } = self.get(FastAccess, {
					session,
					provider,
					model,
					person: principal.person,
				});
				return self.derive([answer], ([access]) =>
					access
						? allow({
								inherited: access.inherited,
								granted: access.configure
									? (["read", "configure"] as const)
									: (["read"] as const),
							})
						: deny("Fast requires session Read and provider Edit"),
				);
			},
		},
	);
}

// Durable names the conversation before each generation attempt. The transport
// gets only its provider session id and the authenticated provider thing.
export function fastRequests(
	main: () => ConversationId | undefined,
	harness: () => OpenHarness | undefined,
) {
	const pending = new Map<
		ConversationId,
		{
			open: OpenHarness;
			sessionId: string;
			provider: string;
			model: string;
			choice: "off" | "priority";
		}
	>();
	return {
		async bind(api: HookApi, ctx: Context, sessionId: string) {
			const id = api.conversationId;
			pending.delete(id);
			const open = harness();
			if (!open || open.closing || main() !== id) return;
			const target = (await api.agent(ctx)).model;
			if (!target) return;
			const { provider, modelId: model } = target;
			const state = await api.snapshot(FastDoc, id, keyOf(provider, model), ctx);
			if (state && state.choice !== "inherit" && !ctx.abortSignal?.aborted)
				pending.set(id, {
					open,
					sessionId,
					provider,
					model,
					choice: state.choice,
				});
		},
		end(id: ConversationId) {
			pending.delete(id);
		},
		choice(
			sessionId: string | undefined,
			provider: string | undefined,
			model: string,
		) {
			const id = main();
			if (id === undefined) return;
			const request = pending.get(id);
			if (
				request &&
				request.open === harness() &&
				!request.open.closing &&
				request.sessionId === sessionId &&
				request.provider === provider &&
				request.model === model
			)
				return request.choice;
		},
	};
}
