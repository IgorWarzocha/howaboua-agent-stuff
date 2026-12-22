import {
	contribute,
	untilAborted,
	type defineFacet,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
} from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	GenerationTask,
	hook,
	LiveDoc,
	defineExtension,
	type Model,
	type Api,
} from "@earendil-works/pi-roam/v1/worker";
import {
	SessionHarness,
	SessionSettings,
	thingHarness,
	againWhen,
	againAll,
	HarnessPlugins,
	type OpenHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { OpenAIResponsesKind } from "../contract.ts";
import { openaiResponsesPlugin } from "../plugin.ts";
import { PersistentSession } from "./contract.ts";
import {
	PersistentDoc,
	persistentMessages,
	persistentEffort,
} from "./context.ts";
import { persistentSleep } from "./sleep.ts";

function supports(model: Model<Api> | undefined) {
	return (
		model?.id === "gpt-6.3-astra" &&
		model.api === "openai-codex-responses" &&
		!!model.compat &&
		"supportsMidConvoEffort" in model.compat &&
		model.compat.supportsMidConvoEffort === true
	);
}

export function installPersistent(
	...[host, self]: Parameters<Parameters<typeof defineFacet>[0]>
) {
	let open: OpenHarness | undefined;
	let main: ConversationKey | undefined;
	let provider: string | undefined;
	let selected = false;
	let codex = new Set<string>();
	const supported = () => !!provider && codex.has(provider);
	const active = () => selected && supported();
	const listeners = new Set<() => void>();
	let refreshTools: (() => void) | undefined;
	function changed() {
		for (const listener of listeners) listener();
		refreshTools?.();
	}

	thingHarness(self, OpenAIResponsesKind, (things) => {
		const routes = things.flatMap(({ ref, thing }) => {
			const route = withTicks(ref, "route");
			return route ? [{ thing, mode: route.mode }] : [];
		});
		codex = new Set(
			routes.filter((r) => r.mode.value === "codex").map((r) => r.thing),
		);
		const watch = againAll(
			...routes.map((r) => againWhen([r.mode], (mode) => mode)),
		);
		return {
			tools: active() ? [persistentSleep(active, listeners)] : [],
			again(refresh) {
				refreshTools = refresh;
				for (const listener of listeners) listener();
				const stop = watch(refresh);
				return () => {
					stop();
					if (refreshTools === refresh) refreshTools = undefined;
				};
			},
		};
	});
	contribute(host, openaiResponsesPlugin.id("persistent-watch"), (part) => {
		part.on(part.registry(SessionSettings), ({ value }) => {
			main = value?.known && !value.ended ? value.main : undefined;
			const choice =
				value?.known && !value.ended
					? (value.conversations.get(value.main)?.model ?? value.model)
					: null;
			provider =
				choice?.model === "gpt-6.3-astra" ? choice.provider : undefined;
			changed();
		});
		part.on(part.registry(SessionHarness), async ({ value }, ctx) => {
			open = value;
			selected = false;
			const state = await value?.durable.snapshot(PersistentDoc, ctx);
			if (open === value) {
				selected = state?.enabled ?? false;
				changed();
			}
		});
	});
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: openaiResponsesPlugin.id("persistent"),
			hooks: [
				hook(GenerationTask, {
					async beforeRequest({ messages }, api, ctx) {
						if (!open || !main || api.conversationId !== conversationId(main))
							return;
						if (
							!selected &&
							!messages.some(
								(m) =>
									m.role === "system" &&
									typeof m.content === "string" &&
									m.content.startsWith("<persistent_mode>"),
							)
						)
							return;
						const ref = (await api.agent(ctx)).model;
						return persistentMessages(
							open.durable,
							api,
							ctx,
							messages,
							!!ref &&
								codex.has(ref.provider) &&
								supports(api.models.getModel(ref.provider, ref.modelId)),
						);
					},
					beforeProviderRequest({ model, payload }, api) {
						if (
							main &&
							api.conversationId === conversationId(main) &&
							active() &&
							model.provider === provider &&
							supports(model)
						)
							return { payload: persistentEffort(payload) };
					},
				}),
			],
		}),
	]);
	host.serve(
		PersistentSession,
		({ conversation }, _principal, _admitted, obj) => {
			const status = obj.writable<"hidden" | "on" | "paused" | "off">("hidden");
			function sync() {
				const next =
					conversation !== main
						? "hidden"
						: selected
							? active()
								? "on"
								: "paused"
							: supported()
								? "off"
								: "hidden";
				if (status.value !== next) status.set(next);
			}
			obj.onLive(async (ctx) => {
				listeners.add(sync);
				sync();
				try {
					await untilAborted(ctx);
				} finally {
					listeners.delete(sync);
				}
			});
			return {
				status: () => obj.derive([status], ([v]) => v),
				select: async ({ enabled }, ctx) => {
					if (!open || conversation !== main || (enabled && !supported()))
						return false;
					const ok = await open.durable.commit(async (tx) => {
						if ((await tx.doc(LiveDoc, conversationId(conversation))).run)
							return false;
						const state = await tx.doc(PersistentDoc);
						state.enabled = enabled;
						return true;
					}, ctx);
					if (ok) {
						selected = enabled;
						changed();
					}
					return ok;
				},
			};
		},
		{ admit: admitBySessionAccess(PersistentSession) },
	);
	return { isCodex: (provider: string) => codex.has(provider) };
}
