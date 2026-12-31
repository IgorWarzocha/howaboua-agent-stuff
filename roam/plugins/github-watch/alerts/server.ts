import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
	arr,
	contribute,
	forbidden,
	invalid,
	method,
	nul,
	obj,
	PersonId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { githubWatchPlugin, type RoamFacetHost } from "../plugin.ts";
import type { FeedBridgeService } from "../shared/roam-feed-actors/bridge.ts";
import { eligible, projects } from "./access.ts";
import { control, RepositoryAlerts, route, status } from "./contract.ts";
import { Alerts, check, next } from "./state.ts";
import { hour, interval, normalizeRepo } from "./scan.ts";

const Store = githubWatchPlugin.local("repository-alert-store", {
	version: 1,
	params: {},
	members: {
		rules: arr(obj(status)),
		add: method(obj({ ...route, person: PersonId }), nul()),
		control: method(obj(control), nul()),
	},
});
const key = "global";
export function serveRepositoryAlerts(
	host: RoamFacetHost,
	feed: () => FeedBridgeService | undefined,
) {
	host.serve(Store, (_params, self) => {
		const docs = self.document(Alerts);
		const state = docs.at(key);
		let running: { id: string; controller: AbortController } | undefined;
		self.onLive(async (ctx) => {
			while (!ctx.abortSignal?.aborted) {
				const now = Date.now();
				const rule = next(state.value, now);
				if (rule) {
					const controller = new AbortController();
					running = { id: rule.id, controller };
					const signal = ctx.abortSignal
						? AbortSignal.any([controller.signal, ctx.abortSignal])
						: controller.signal;
					const job = withAbortSignal(signal, ctx);
					try {
						let claimed = false;
						await docs.change(
							key,
							(draft) => {
								const item = next(draft, now);
								if (item?.id !== rule.id) return;
								item.due = now + interval;
								draft.calls = draft.calls.filter((at) => at > now - hour);
								draft.calls.push(now);
								claimed = true;
							},
							job,
						);
						if (claimed)
							await check(
								rule,
								async (apply) => {
									await docs.change(
										key,
										(draft) => {
											const item = draft.rules.find((r) => r.id === rule.id);
											if (item && !item.paused && !signal.aborted)
												apply(item, draft);
										},
										job,
									);
								},
								feed,
								ctx,
								job,
							);
					} catch (error) {
						if (!signal.aborted)
							console.error("GitHub repository alert state unavailable", error);
					} finally {
						running = undefined;
					}
				}
				await delay(15000, undefined, { signal: ctx.abortSignal }).catch(
					() => {},
				);
			}
		});
		return {
			rules: self.derive([state], ([s]) =>
				s.rules.map(
					({
						repo,
						events,
						workspace,
						bot,
						id,
						destination,
						botName,
						paused,
						checked,
						error,
					}) => ({
						repo,
						events,
						workspace,
						bot,
						id,
						destination,
						botName,
						paused,
						checked,
						...(error ? { error } : {}),
					}),
				),
			),
			add: async (input, ctx) => {
				const repo = normalizeRepo(input.repo);
				if (!repo)
					throw invalid("args", "Enter owner/repository on github.com.");
				const { destination, bots } = await eligible(
					input.person,
					input.workspace,
					feed(),
					ctx,
				);
				const bot = bots.find((bot) => bot.id === input.bot);
				if (!bot) throw forbidden("Bot unavailable");
				const id = randomUUID();
				await docs.change(
					key,
					(draft) => {
						if (draft.rules.length >= 8)
							throw invalid("args", "Up to eight repository alerts per Pi.");
						if (draft.rules.some((r) => r.repo === repo))
							throw invalid("args", "This repository already has an alert.");
						draft.rules.push({
							...input,
							repo,
							destination,
							botName: bot.name,
							id,
							paused: false,
							checked: 0,
							due: 0,
						});
					},
					ctx,
				);
				return null;
			},
			control: async ({ id, action }, ctx) => {
				if (action !== "resume" && running?.id === id)
					running.controller.abort();
				await docs.change(
					key,
					(draft) => {
						const item = draft.rules.find((r) => r.id === id);
						if (!item) return;
						if (action === "remove")
							draft.rules = draft.rules.filter((r) => r.id !== id);
						else if (action === "pause") item.paused = true;
						else if (item.paused) {
							item.paused = false;
							item.due = 0;
						}
					},
					ctx,
				);
				return null;
			},
		};
	});
	contribute(host, githubWatchPlugin.id("repository-alert-poller"), (part) => {
		part.get(Store, {});
	});
	host.serve(
		RepositoryAlerts,
		(_params, principal, _admitted, self) => {
			if (principal.kind !== "person") throw forbidden("People only");
			const store = self.get(Store, {});
			const person = principal.person;
			return {
				rules: store.rules,
				projects: (_input, ctx) => projects(ctx),
				bots: async ({ workspace }, ctx) =>
					(await eligible(person, workspace, feed(), ctx)).bots,
				add: (input, ctx) => store.add({ ...input, person }, ctx),
				control: (input, ctx) => store.control(input, ctx),
			};
		},
		{ admit: admitOwner },
	);
}
