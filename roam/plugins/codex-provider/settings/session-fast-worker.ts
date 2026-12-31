import {
	allow,
	constant,
	contribute,
	deny,
	forbidden,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import { defineDoc, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	type OpenHarness,
	SessionHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import type { FastRules, FastTier } from "../contract.ts";
import { openaiResponsesPlugin, type RoamFacetHost } from "../plugin.ts";
import { changeFast } from "./fast-rules.ts";
import { FastAccess, SessionFast } from "./session-fast.ts";

const Doc = defineDoc<{ rules: FastRules }>({
	kind: openaiResponsesPlugin.id("session-fast-rules"),
	version: 1,
	scope: "session",
	initial: () => ({ rules: [] }),
	checkpointWhen: () => true,
});

export function sessionFast(host: RoamFacetHost) {
	let open: { harness: OpenHarness; rules?: FastRules } | undefined;
	const listeners = new Set<() => void>();
	function changed() {
		for (const sync of listeners) sync();
	}
	contribute(host, openaiResponsesPlugin.id("session-fast-watch"), (part) => {
		part.on(part.registry(SessionHarness), async ({ value }, ctx) => {
			const current = value && { harness: value };
			open = current;
			changed();
			if (!value) return;
			const saved = await value.durable.snapshot(Doc, ctx);
			if (open && open === current) {
				open.rules = saved?.rules ?? [];
				changed();
			}
		});
	});
	host.serve(
		SessionFast,
		({ session, provider }, principal, _admitted, self) => {
			if (principal.kind !== "person")
				throw forbidden("Fast mode needs a person.");
			const access = self.get(FastAccess, {
				session,
				provider,
				person: principal.person,
			});
			const selection = self.writable<{ tier: FastTier | null } | null>(null);
			function sync() {
				const rules = open?.rules;
				selection.set(
					rules
						? {
								tier:
									rules.find((rule) => rule.provider === provider)?.tier ??
									null,
							}
						: null,
				);
			}
			self.onLive(async (ctx) => {
				listeners.add(sync);
				sync();
				try {
					await untilAborted(ctx);
				} finally {
					listeners.delete(sync);
				}
			});
			return {
				selection: () => self.derive([selection], ([v]) => v),
				select: async ({ tier }, ctx) => {
					const current = open;
					if (!current?.rules || !(await access.check({}, ctx))) return false;
					const rules = await current.harness.durable.commit(async (tx) => {
						const state = await tx.doc(Doc);
						if (
							current !== open ||
							current.harness.closing ||
							ctx.abortSignal?.aborted ||
							access.grant.value !== "edit"
						)
							return null;
						state.rules = changeFast(state.rules, {
							provider,
							family: "all",
							tier,
						});
						// Durable revokes the draft and its nested rows after commit.
						return state.rules.map((rule) => ({ ...rule }));
					}, ctx);
					if (!rules || current !== open) return false;
					current.rules = rules;
					changed();
					return true;
				},
			};
		},
		{
			admit: ({ session, provider }, principal, self) => {
				if (
					principal.kind !== "person" ||
					session !== self.registry(WorkerRuntime).value.session
				)
					return constant(deny("Not this session"));
				const access = self.get(FastAccess, {
					session,
					provider,
					person: principal.person,
				});
				return self.derive([access.grant], ([grant]) =>
					grant === "edit"
						? allow({ granted: ["read", "edit"] as const })
						: grant === "read"
							? allow({ granted: ["read"] as const })
							: deny("No access to this account"),
				);
			},
		},
	);
	return (legacy: FastRules): FastRules =>
		open?.rules?.length ? [...open.rules, ...legacy] : legacy;
}
