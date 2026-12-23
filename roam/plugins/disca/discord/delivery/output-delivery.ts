import { isAbsolute, relative, resolve, sep } from "node:path";
import { realpath } from "node:fs/promises";
import type { DiscaConfig } from "../config.ts";
import {
	assertPublicDiscordPayload,
	type DiscordDeliveryEffect,
	type DiscordDeliveryRequest,
} from "./delivery-contract.ts";
import type { DiscordInbox } from "../inbox/inbox.ts";
import type { DiscordTurn } from "../inbox/turn-store.ts";
import { type DiscordOutputBlock, resolveMessageMentions } from "./output.ts";
import {
	type DiscordReceipts,
	isUncertainDiscordDelivery,
} from "./receipts.ts";
import type { DiscordDeliveryResult, DiscordToolInput } from "./send-schema.ts";

export interface DiscordSender {
	send(
		request: DiscordDeliveryRequest,
		nonce?: string,
		confirm?: (effect: DiscordDeliveryEffect) => void | Promise<void>,
	): Promise<DiscordDeliveryResult>;
	resolveChannel(
		destination: string | undefined,
		currentChannelId?: string,
	): Promise<string>;
	messageAuthorId(channelId: string, messageId: string): Promise<string>;
}

type Scope = Pick<DiscordTurn, "channelId" | "audience">;

export class DiscordOutput {
	private deliveryTail: Promise<unknown> = Promise.resolve();

	private readonly config: DiscaConfig;
	private readonly inbox: DiscordInbox;
	private readonly receipts: DiscordReceipts;
	private readonly sender: () => DiscordSender;
	private readonly report: (message: string) => void;

	constructor(
		config: DiscaConfig,
		inbox: DiscordInbox,
		receipts: DiscordReceipts,
		sender: () => DiscordSender,
		report: (message: string) => void,
	) {
		this.config = config;
		this.inbox = inbox;
		this.receipts = receipts;
		this.sender = sender;
		this.report = report;
	}

	flush(
		requestId: string,
		entryId: string,
		blocks: readonly DiscordOutputBlock[],
		signal?: AbortSignal,
	): Promise<void> {
		const scope = this.inbox.turns.scope(requestId);
		if (!scope) return Promise.resolve();
		return this.deliverBlocks(
			scope,
			requestId,
			`${requestId}:${entryId}`,
			blocks,
			signal,
		);
	}

	flushWorkshop(
		entryId: string,
		blocks: readonly DiscordOutputBlock[],
		signal?: AbortSignal,
	): Promise<void> {
		if (blocks.length === 0) return Promise.resolve();
		const scope = this.inbox.turns.lastScope();
		if (scope?.audience !== "room") {
			throw new Error(
				"No usable last Discord room. Use an explicit destination.",
			);
		}
		const key = `workshop:${entryId}`;
		return this.deliverBlocks(scope, key, key, blocks, signal);
	}

	private deliverBlocks(
		scope: Scope,
		orderKey: string,
		key: string,
		blocks: readonly DiscordOutputBlock[],
		signal?: AbortSignal,
	): Promise<void> {
		return this.order(async () => {
			this.receipts.assertNoUnresolvedSend(orderKey);
			for (const [index, block] of blocks.entries()) {
				signal?.throwIfAborted();
				try {
					const route =
						block.target === "c" ? undefined : this.inbox.route(block.target);
					if (route && route.channelId !== scope.channelId)
						throw new Error("Cross-channel reply handle.");
					await this.deliver(
						`${key}:${index}`,
						scope,
						{
							channelId: scope.channelId,
							message: block.content,
							replyToMessageId: route?.messageId,
							files: block.files.map((path) => ({ path })),
						},
						signal,
					);
				} catch (error) {
					this.report(
						`Discord block [${block.target}] not fully delivered: ${this.redactedErrorMessage(error)}`,
					);
					// A later block must not overtake an earlier send with an uncertain outcome.
					if (isUncertainDiscordDelivery(error)) {
						this.receipts.assertNoUnresolvedSend(orderKey);
						throw error;
					}
				}
			}
		});
	}

	sendFromTool(
		input: DiscordToolInput,
		taskId: string,
		signal?: AbortSignal,
	): Promise<DiscordDeliveryResult> {
		const scope = this.inbox.turns.active();
		return this.order(async () => {
			signal?.throwIfAborted();
			if (scope) this.receipts.assertNoUnresolvedSend(scope.requestId);
			const reply = input.replyTo ? this.inbox.route(input.replyTo) : undefined;
			const react = input.reaction
				? this.inbox.route(input.reaction.to)
				: undefined;
			const defaultChannelId =
				reply?.channelId ?? react?.channelId ?? scope?.channelId;
			const destination = input.channel?.trim();
			if (
				scope?.audience === "dm" &&
				destination &&
				!["current", scope.channelId].includes(destination)
			) {
				throw new Error(
					"A private Discord turn cannot send to another destination.",
				);
			}
			const channelId = await this.sender().resolveChannel(
				destination,
				defaultChannelId,
			);
			if (
				[reply, react].some(
					(route) =>
						route &&
						(route.channelId !== channelId ||
							(scope && route.channelId !== scope.channelId)),
				)
			) {
				throw new Error(
					"Reply and reaction handles must match the active and destination Discord channel.",
				);
			}
			const request: DiscordDeliveryRequest = {
				channelId,
				message: input.message,
				title: input.title,
				card: input.card,
				spec: input.spec,
				files: input.files ?? [],
				buttons: input.buttons,
				select: input.select,
				poll: input.poll,
				replyToMessageId: reply?.messageId,
				reaction:
					react && input.reaction
						? {
								channelId: react.channelId,
								messageId: react.messageId,
								emoji: input.reaction.emoji,
							}
						: undefined,
			};
			try {
				const result = await this.deliver(
					scope ? `${scope.requestId}:tool:${taskId}` : `tool:${taskId}`,
					scope,
					request,
					signal,
				);
				if (!result)
					throw new Error(
						"This call already has a Discord delivery receipt; not repeating it.",
					);
				return result;
			} catch (error) {
				throw new Error(this.redactedErrorMessage(error));
			}
		});
	}

	async drain(): Promise<void> {
		await this.deliveryTail.catch(() => {});
	}

	private async deliver(
		key: string,
		scope: Scope | undefined,
		request: DiscordDeliveryRequest,
		signal?: AbortSignal,
	) {
		if (scope?.audience === "dm" && scope.channelId !== request.channelId) {
			throw new Error(
				"A private Discord turn cannot send to another destination.",
			);
		}
		// Apply the same credential and private-path rule to marked text, rich payloads and stored control prompts.
		assertPublicDiscordPayload(
			this.config,
			JSON.stringify({
				...request,
				files: request.files.map((file) => file.description),
			}),
		);
		const mention = async (handle: string) => {
			const route = this.inbox.route(handle);
			if (route.channelId !== request.channelId)
				throw new Error("Cross-channel Discord author mention.");
			return await this.sender().messageAuthorId(
				route.channelId,
				route.messageId,
			);
		};
		if (request.message)
			request.message = await resolveMessageMentions(request.message, mention);
		if (request.title)
			request.title = await resolveMessageMentions(request.title, mention);
		request.files = await Promise.all(
			request.files.map(async (file) => ({
				...file,
				path: await this.resolveAttachment(file.path),
			})),
		);
		return await this.receipts.deliver(
			key,
			(nonce, confirm) => this.sender().send(request, nonce, confirm),
			signal,
		);
	}

	private async resolveAttachment(path: string): Promise<string> {
		const root = await realpath(this.config.projectRoot);
		const local = await realpath(resolve(root, path)).catch(() => undefined);
		if (!local) throw new Error("Discord attachment is unavailable.");
		const inside = relative(root, local);
		const parts = inside.split(sep);
		const stateRoot = await realpath(this.config.dataDir);
		const inState = relative(stateRoot, local);
		const privateConfig = await realpath(this.config.configPath).catch(
			() => this.config.configPath,
		);
		if (
			local === privateConfig ||
			!inside ||
			isAbsolute(inside) ||
			parts.includes("..") ||
			parts.some((part) => part.startsWith(".")) ||
			(!isAbsolute(inState) &&
				!inState.startsWith(`..${sep}`) &&
				inState !== "..")
		) {
			throw new Error(
				"Discord attachments must be non-hidden files inside the granted workspace, outside private state.",
			);
		}
		return local;
	}

	private redactedErrorMessage(error: unknown): string {
		const message =
			error instanceof Error
				? error.message
				: "Unexpected Discord delivery failure.";
		const token = this.config.token;
		return (token ? message.replaceAll(token, "[redacted]") : message).slice(
			0,
			500,
		);
	}

	private order<T>(operation: () => Promise<T>): Promise<T> {
		const result = this.deliveryTail.then(operation, operation);
		this.deliveryTail = result.catch(() => {});
		return result;
	}
}
