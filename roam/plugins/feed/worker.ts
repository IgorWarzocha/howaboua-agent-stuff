import {
	allow,
	constant,
	contribute,
	deny,
	until,
	defineFacet,
	untilAborted,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type ImageProcessor,
	section,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	SessionHarness,
	SessionSettings,
	type HeldThing,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type Budget,
	mentionExpander,
} from "@earendil-works/pi-roam/v1/worker/mentions";
import {
	FEED_SWITCHES,
	type FeedId,
	FeedKind,
	FeedSeed,
	FeedPostMention,
	FeedWorkerApi,
} from "./contract.ts";
import { inputDraft, conversationId } from "@earendil-works/pi-roam/v1/harness";
import { submitHome } from "./shared/roam-home/worker.ts";
import { formatPost } from "./format-post.ts";
import { feedPlugin } from "./plugin.ts";
import { CardValidator, type CardValidatorService } from "./registries.ts";
import { buildFeedConfigTools } from "./worker/config-tools.ts";
import { DESCRIPTION, feedGuide } from "./worker/tool-copy.ts";
import { buildFeedTool, FEED_TOOL } from "./worker/tools.ts";

const usable = (held: HeldThing<typeof FeedKind>) =>
	withTicks(held.ref, "read");

const ENCODER = new TextEncoder();

function trimToBudget(text: string, budget: Budget, postId: string) {
	const lines = text.split("\n");
	const kept: string[] = [];
	let bytes = 0;
	for (const line of lines) {
		const nextBytes =
			bytes + ENCODER.encode(line).length + (kept.length ? 1 : 0);
		if (
			(kept.length > 0 && nextBytes > budget.bytes) ||
			kept.length >= budget.lines
		) {
			break;
		}
		bytes = nextBytes;
		kept.push(line);
	}
	if (kept.length === 0 && lines[0]) {
		kept.push(lines[0].slice(0, Math.max(1, budget.bytes)));
	}
	const cut =
		kept.length < lines.length
			? `${lines.length - kept.length} more lines; for the full thread, use Feed with {"action":"thread","post_id":"${postId}"}`
			: undefined;
	return { text: kept.join("\n"), cut };
}

export default defineFacet((host, self) => {
	let cardValidator: CardValidatorService | undefined;
	let imageProcessor: ImageProcessor | undefined;

	host.serve(
		FeedSeed,
		(_params, _principal, _admitted, object) => {
			const harness = object.registry(SessionHarness);
			const settings = object.registry(SessionSettings);
			return {
				async send({ text, person, name, requestId }, ctx) {
					const open = await until(harness, (value) => !!value, ctx);
					const known = await until(settings, (value) => !!value?.known, ctx);
					if (!open || !known?.known)
						throw new Error("The session is not open");
					const target = await open.durable.conversation(
						conversationId(known.main),
						ctx,
					);
					if (!target) throw new Error("The conversation is gone");
					await submitHome(
						target,
						{
							...inputDraft({ kind: "person", person, name }, text, []),
							requestId,
						},
						ctx,
					);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "server" ? allow({}) : deny("The server only"),
				),
		},
	);

	host.serve(CardValidator, {
		compose(table) {
			return table.find(({ value }) => value)?.value;
		},
	});

	contribute(host, feedPlugin.id("card-validator"), (part) => {
		const validator = part.registry(CardValidator);
		part.on(validator, ({ value }) => {
			cardValidator = value;
		});
		part.onLive(async (ctx) => {
			cardValidator = validator.value;
			try {
				await untilAborted(ctx);
			} finally {
				cardValidator = undefined;
			}
		});
	});

	contribute(host, feedPlugin.id("worker-runtime"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		part.on(runtime, ({ value }) => {
			imageProcessor = value?.images;
		});
		part.onLive(async (ctx) => {
			imageProcessor = runtime.value?.images;
			try {
				await untilAborted(ctx);
			} finally {
				imageProcessor = undefined;
			}
		});
	});

	mentionExpander(self, FeedPostMention, {
		ids: ({ postId }) => [["post_id", postId]],
		available: async ({ postId }, _at, ctx) => {
			const ok = await (
				await ctx.get(FeedWorkerApi, { conversation: "other" })
			)
				.checkPost({ postId }, ctx)
				.catch(() => false);
			return ok ? { kind: "readable" } : { kind: "unavailable" };
		},
		expand: async ({ postId }, _at, budget, ctx) => {
			try {
				const api = await ctx.get(FeedWorkerApi, { conversation: "other" });
				const res = await api.thread({ postId }, ctx);
				const summary: string[] = [formatPost(res.post)];
				const firstImage = res.post.media.find((item) =>
					item.mime.startsWith("image/"),
				);
				if (firstImage) {
					summary.push(
						`To inspect the attached image, use Feed with {"action":"read_media","media_id":"${firstImage.id}","post_id":"${res.post.id}"}. If available, pass image results to image(...).`,
					);
				}
				if (res.parents.length || res.replies.length) {
					summary.push(
						`Thread context: ${res.parents.length} parent${res.parents.length === 1 ? "" : "s"}, ${res.replies.length} repl${res.replies.length === 1 ? "y" : "ies"}.`,
					);
				}
				const { text, cut } = trimToBudget(summary.join("\n"), budget, postId);
				return {
					kind: "expanded",
					attributes: [
						["author", `@${res.post.author.handle}`],
						...(res.post.workspaceName
							? [["workspace", res.post.workspaceName] as const]
							: []),
					],
					content: [{ type: "text", text }],
					...(cut ? { cut } : {}),
				};
			} catch (error) {
				const message =
					error instanceof Error ? error.message : "Feed post unavailable";
				if (/not found|do not have access/iu.test(message)) {
					return { kind: "unavailable", reason: message };
				}
				return { kind: "failed", reason: message };
			}
		},
	});

	thingHarness(self, FeedKind, (things, { here }) => {
		const own = things.at(-1);
		const use = own && usable(own);
		if (!own || !use) return {};
		const disabled = new Set<string>(use.disabled.value);
		const anyEnabled = FEED_SWITCHES.some((sw) => !disabled.has(sw));
		return {
			description: DESCRIPTION,
			prompt: [
				section("feed", ({ agent }) => {
					if (!agent.callable.some(({ name }) => name === FEED_TOOL)) return;
					// Bots expose this direct tool only in their own main conversation.
					const bot = agent.tools.some(({ name }) => name === "stay_quiet");
					return feedGuide(disabled, bot);
				}),
			],
			tools: [
				...(anyEnabled
					? [
							buildFeedTool(
								disabled,
								() => cardValidator,
								() => here.info.value.parent,
								() => imageProcessor,
							),
						]
					: []),
				...buildFeedConfigTools(here, own.thing as FeedId),
			],
			again: againWhen([use.disabled], JSON.stringify),
		};
	});
});
