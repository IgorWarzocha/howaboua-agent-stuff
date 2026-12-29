// The empty-params registry lives with the server, not a Settings page or agent.
import { createHash } from "node:crypto";
import {
	arr,
	BACKGROUND_CONTEXT,
	bool,
	int,
	method,
	nullable,
	obj,
	str,
	type Static,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, ThingBlocks } from "@earendil-works/pi-roam/v1/server";
import { setTimeout as sleep } from "node:timers/promises";
import { OpenAIResponsesId, OpenAIResponsesKind } from "../contract.ts";
import {
	openaiResponsesPlugin as plugin,
	type RoamContext,
	type RoamFacetHost,
	type RoamSelf,
} from "../plugin.ts";
import { QuotaSummary, ResetSettings } from "./contract.ts";
import { quotaAccount, type Credit } from "./client.ts";
import { messages } from "../messages.ts";

const Setting = obj({ thing: OpenAIResponsesId, settings: ResetSettings });
const Claim = obj({ request: str(), expires: int() });
const Registry = plugin.document("quota-settings", {
	version: 1,
	schema: obj({ settings: arr(Setting), claims: arr(Claim) }),
	initial: () => ({ settings: [], claims: [] }),
	persist: true,
	checkpointWhen: () => true,
});
export const QuotaRegistry = plugin.local("quota-registry", {
	version: 1,
	params: {},
	members: {
		settings: arr(Setting),
		save: method(Setting, ResetSettings),
		remove: method(obj({ thing: OpenAIResponsesId })),
		claim: method(Claim, bool()),
		releaseUndispatched: method(Claim),
	},
});
export const QuotaRunner = plugin.local("quota-runner", {
	version: 2,
	params: { thing: OpenAIResponsesId },
	members: {
		configure: method(ResetSettings, ResetSettings),
		refresh: method(obj({}), QuotaSummary),
		cached: method(obj({}), nullable(QuotaSummary)),
	},
});

export function serveQuota(host: RoamFacetHost) {
	host.serve(QuotaRegistry, (_, self) => {
		const registry = self.document(Registry);
		const runtime = self.registry(ServerRuntime);
		const settings = self.derive([registry], ([data]) => data.settings);
		const active = self.derive([settings], ([list]) =>
			list.filter((item) => item.settings.enabled).map((item) => item.thing),
		);
		let changed = new AbortController();
		let held = "";
		self.on(active, () => {
			if (JSON.stringify(active.value) !== held) {
				changed.abort();
				changed = new AbortController();
			}
		});
		self.onLive(async (ctx) => {
			while (!ctx.abortSignal?.aborted) {
				const signal = combine(ctx, changed.signal);
				// A root per set releases holds as soon as the set changes, including deletion.
				await runtime.value.host.root(async (root) => {
					const providers = active.value;
					held = JSON.stringify(providers);
					await Promise.all(
						providers.map((thing) => root.get(QuotaRunner, { thing })),
					);
					await wait(signal);
				}, ctx);
			}
		});
		return {
			settings,
			save: (value, ctx) =>
				self.tx(async (tx) => {
					const draft = await tx.draft(registry);
					// A stale minutes picker must not re-enable a switch another admin turned off.
					const previous = draft.settings.find(
						(item) =>
							item.thing === value.thing &&
							item.settings.signIn === value.settings.signIn,
					);
					if (value.settings.revision !== (previous?.settings.revision ?? 0))
						throw new Error("Reset settings changed");
					const settings = {
						...value.settings,
						revision: value.settings.revision + 1,
					};
					draft.settings = draft.settings.filter(
						(item) => item.thing !== value.thing,
					);
					draft.settings.push({ thing: value.thing, settings });
					return settings;
				}, ctx),
			remove: async ({ thing }, ctx) => {
				await self.tx(async (tx) => {
					const draft = await tx.draft(registry);
					draft.settings = draft.settings.filter(
						(item) => item.thing !== thing,
					);
				}, ctx);
				return null;
			},
			// Claim before dispatch. Even an interrupted POST must not be replayed after reload.
			claim: ({ request, expires }, ctx) =>
				self.tx(async (tx) => {
					const draft = await tx.draft(registry);
					const now = Date.now();
					draft.claims = draft.claims.filter((c) => c.expires > now);
					if (expires <= now || draft.claims.some((c) => c.request === request))
						return false;
					draft.claims.push({ request, expires });
					return true;
				}, ctx),
			releaseUndispatched: async ({ request, expires }, ctx) => {
				await self.tx(async (tx) => {
					const draft = await tx.draft(registry);
					draft.claims = draft.claims.filter(
						(c) => c.request !== request || c.expires !== expires,
					);
				}, ctx);
				return null;
			},
		};
	});
}
function combine(ctx: RoamContext, signal: AbortSignal) {
	return ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, signal]) : signal;
}
async function wait(signal: AbortSignal, until = Infinity) {
	while (!signal.aborted && until > Date.now()) {
		try {
			await sleep(Math.min(2147483647, until - Date.now()), undefined, {
				signal,
				ref: false,
			});
		} catch (error) {
			if (!signal.aborted) throw error;
		}
	}
}
interface Config {
	secretToken: string;
	mode: string;
	method: string;
	failedAt: number;
}
function subscription(cfg: Config) {
	return (
		cfg.mode === "codex" &&
		cfg.method === "oauth" &&
		cfg.secretToken &&
		cfg.failedAt === 0
	);
}
export function currentResets(
	thing: OpenAIResponsesId,
	cfg: Config,
	settings: Static<typeof Setting>[],
): ResetSettings {
	const signIn = createHash("sha256").update(cfg.secretToken).digest("hex");
	return (
		settings.find(
			(item) => item.thing === thing && item.settings.signIn === signIn,
		)?.settings ?? { signIn, revision: 0, enabled: false, minutes: "15" }
	);
}
/**
 * Resets are redeemed unless someone turned that off. The choice belongs to the
 * provider, so signing in again keeps it.
 */
export async function keepResetChoice(
	thing: OpenAIResponsesId,
	cfg: Config,
	registry: {
		readonly settings: Watchable<Static<typeof Setting>[]>;
		save(value: Static<typeof Setting>, ctx: RoamContext): Promise<unknown>;
	},
	ctx: RoamContext,
) {
	if (!subscription(cfg)) return;
	const { signIn } = currentResets(thing, cfg, []);
	const last = registry.settings.value.findLast((item) => item.thing === thing);
	if (last?.settings.signIn === signIn) return;
	const { enabled, minutes } = last?.settings ?? {
		enabled: true,
		minutes: "15" as const,
	};
	await registry.save(
		{ thing, settings: { signIn, revision: 0, enabled, minutes } },
		ctx,
	);
}
export function runQuota(
	self: RoamSelf,
	thing: OpenAIResponsesId,
	config: Watchable<Config>,
	authorize: (ctx: RoamContext) => Promise<string | undefined>,
) {
	const registry = self.get(QuotaRegistry, {});
	const policy = self.get(ThingBlocks, {
		thing,
		kind: OpenAIResponsesKind.name,
	});
	const state = self.derive(
		[config, registry.settings, policy.judged],
		([cfg, settings, judged]) => ({
			token: subscription(cfg) && judged.block === null ? cfg.secretToken : "",
			...currentResets(thing, cfg, settings),
		}),
	);
	let changed = new AbortController();
	function wake() {
		changed.abort();
		changed = new AbortController();
	}
	let last: string | undefined;
	let cachedUsage:
		| { readonly token: string; readonly summary: QuotaSummary }
		| undefined;
	function stateKey() {
		return JSON.stringify(state.value);
	}
	self.on(state, () => {
		if (cachedUsage && cachedUsage.token !== state.value.token) {
			cachedUsage = undefined;
		}
		const key = stateKey();
		if (key !== last) {
			last = key;
			wake();
		}
	});
	async function account(ctx: RoamContext, token: string) {
		if (!token) throw new Error("Subscription required");
		const auth = await authorize(ctx);
		if (state.value.token !== token) throw new Error("Sign-in changed");
		return quotaAccount(auth);
	}
	self.onLive(async (ctx) => {
		let scheduled: Credit[] = [];
		let previousToken = "";
		while (!ctx.abortSignal?.aborted) {
			const signal = combine(ctx, changed.signal);
			last = stateKey();
			const { token, enabled, minutes } = state.value;
			if (previousToken !== token || !enabled) scheduled = [];
			previousToken = token;
			if (!enabled || !token) {
				await wait(signal);
				continue;
			}
			try {
				const source = await account(ctx, token);
				// Roam has no TUI usage observer. Refresh without moving a known earlier deadline.
				let nextCheck = Date.now() + 15 * 60000;
				try {
					scheduled = (await source.credits(signal)).credits;
				} catch {
					signal.throwIfAborted();
					console.warn(
						"Codex reset credits unavailable. Keeping existing deadlines.",
					);
					nextCheck = Date.now() + 60000;
				}
				for (const credit of scheduled) {
					if (credit.account !== source.key) continue;
					const due = credit.expires - Number(minutes) * 60000;
					if (due > nextCheck) break;
					await wait(signal, due);
					signal.throwIfAborted();
					if (Date.now() >= credit.expires) continue;
					const current = await account(ctx, token);
					if (current.key !== credit.account) break;
					signal.throwIfAborted();
					const claim = { request: credit.request, expires: credit.expires };
					if (!(await registry.claim(claim, ctx))) continue;
					const latest = state.value;
					const dispatchSignal = ctx.abortSignal ?? signal;
					if (
						dispatchSignal.aborted ||
						!latest.enabled ||
						latest.token !== token ||
						latest.minutes !== minutes ||
						Date.now() < due
					) {
						// Only this pre-dispatch path knows no POST was attempted.
						await registry.releaseUndispatched(claim, BACKGROUND_CONTEXT);
						break;
					}
					if (!(await current.consume(credit, dispatchSignal)))
						throw new Error("Reset unconfirmed");
				}
				await wait(signal, nextCheck);
			} catch {
				if (!signal.aborted) {
					console.warn("Codex reset credit check or redemption failed.");
					await wait(signal, Date.now() + 60000);
				}
			}
		}
	});
	return {
		configure: async (settings: ResetSettings, ctx: RoamContext) => {
			const token = state.value.token;
			if (!token) throw new Error("Subscription required");
			if (settings.signIn !== state.value.signIn)
				throw new Error("Sign-in changed");
			return registry.save({ thing, settings }, ctx);
		},
		refresh: async (_: object, ctx: RoamContext) => {
			const token = state.value.token;
			try {
				const source = await account(ctx, token);
				const usage = await source.usage(
					ctx.abortSignal ?? AbortSignal.timeout(20000),
				);
				if (state.value.token !== token) throw new Error("Sign-in changed");
				cachedUsage = { token, summary: usage };
				if (state.value.enabled) wake();
				return usage;
			} catch {
				throw new Error(messages.message("quotaUnavailable").key);
			}
		},
		cached: async () => {
			const token = state.value.token;
			if (!token || !cachedUsage || cachedUsage.token !== token) return null;
			return cachedUsage.summary;
		},
	};
}
