import {
	type Caller,
	callerKeyOf,
	forbidden,
	invalid,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	callerOf,
	givesTo,
	ServerRuntime,
	SessionAccess,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	FastModeKind,
	FastRules,
	type OpenAIResponsesId,
	OpenAIResponsesKind,
} from "../contract.ts";
import {
	openaiResponsesPlugin,
	type RoamContext,
	type RoamFacetHost,
} from "../plugin.ts";
import { changeFast, isSubscription } from "./fast-rules.ts";
import { FastAccess } from "./session-fast.ts";

const FastSettings = openaiResponsesPlugin.thingValue(
	FastModeKind,
	"fast-rules",
	{
		version: 1,
		schema: FastRules,
		empty: [],
	},
);

async function checkFastProvider(
	workspace: WorkspaceId,
	thing: OpenAIResponsesId,
	caller: Caller,
	ctx: RoamContext,
) {
	const things = await ctx.get(Things, {});
	const answer = await things.answerOf(
		{ workspace, thing, callerKey: callerKeyOf(caller) },
		ctx,
	);
	if (
		answer?.kind !== OpenAIResponsesKind.name ||
		!answer.ticks.includes("edit")
	)
		throw forbidden("Fast mode needs Edit on the Codex account.");
	const { info } = await ctx.get(OpenAIResponsesKind.contract, {
		workspace,
		thing,
	});
	if (!isSubscription(info.value))
		throw invalid("args", "Choose a signed-in Codex subscription.");
}

export function serveFastMode(host: RoamFacetHost) {
	host.serve(FastAccess, ({ session, provider, person }, principal, self) => {
		if (principal.kind !== "worker" || principal.session !== session)
			throw forbidden("Only the session worker can check Fast mode access.");
		const caller = { kind: "person" as const, person };
		const { answer } = self.get(SessionAccess, {
			session,
			callerKey: callerKeyOf(caller),
		});
		const grants = givesTo(self, session, caller);
		const runtime = self.registry(ServerRuntime);
		const grant = self.derive([answer, grants], ([agent, access]) => {
			const account = access[provider];
			if (
				!agent?.ticks.includes("read") ||
				account?.kind !== OpenAIResponsesKind.name ||
				!account.ticks.includes("read")
			)
				return "none" as const;
			// Keep the same authority as editing a local override or making one here.
			const local = Object.values(access).find(
				(row) => row.kind === FastModeKind.name && row.depth === 0,
			);
			const allowed = local
				? local.ticks.includes("edit")
				: access[session]?.makes?.includes(FastModeKind.name);
			return account.ticks.includes("edit") && allowed
				? ("edit" as const)
				: ("read" as const);
		});
		return {
			grant,
			check: async (_args, ctx) => {
				if (grant.value !== "edit") return false;
				await runtime.value.host.root(
					(root) => checkFastProvider(session, provider, caller, root),
					ctx,
				);
				return grant.value === "edit";
			},
		};
	});
	thingServer(host, FastModeKind, {
		values: [FastSettings],
		making: async ({ thing, workspace, input, by }, ctx) => {
			for (const provider of new Set(input.rules.map((rule) => rule.provider)))
				await checkFastProvider(workspace, provider, callerOf(by), ctx);
			await FastSettings.start(thing, input.rules.reduce(changeFast, []), ctx);
		},
		implement: ({ thing, workspace, caller, self }) => {
			const settings = FastSettings.at(self, thing);
			return {
				rules: () => settings.value,
				setFast: async (change, ctx) => {
					// A rule can still be removed after its account goes away.
					if (change.tier !== null)
						await checkFastProvider(workspace, change.provider, caller, ctx);
					let written: FastRules = [];
					await settings.update((rules) => {
						written = changeFast(rules, change);
						return written;
					}, ctx);
					return written;
				},
			};
		},
	});
}
