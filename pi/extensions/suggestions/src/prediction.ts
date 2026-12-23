import { randomUUID } from "node:crypto";
import {
	type Api,
	type AssistantMessage,
	getSupportedThinkingLevels,
	type Message,
	type Model,
	type ModelThinkingLevel,
} from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readInstructions, type SuggestionConfig } from "./config.js";
import { type ConversationSnapshot, conversationUpdate } from "./context.js";
import type { LastRequest } from "./replay.js";
import { cleanupSessionResources } from "./session-resources.js";
import { draftOf } from "./shared/draft.js";
import { draftInstructions } from "./shared/instructions.js";

interface PredictionSession {
	id: string;
	provider: string;
	model: string;
	window: string;
	instructions: string;
	seen: string[];
	messages: Message[];
}

class RequestFailed extends Error {
	constructor() {
		super("The suggestion model request failed.");
	}
}

/** Private, append-only model conversation; never written into the user's chat. */
export class Predictions {
	private session: PredictionSession | undefined;
	private generation = 0;

	reset(): void {
		this.generation++;
		const previous = this.session;
		this.session = undefined;
		if (previous) cleanupSessionResources(previous.id);
	}

	private sync(snapshot: ConversationSnapshot): void {
		const current = this.session;
		if (
			current &&
			(current.window !== snapshot.window ||
				current.seen.some((key, index) => snapshot.turns[index]?.key !== key))
		)
			this.reset();
	}

	async predict(
		ctx: ExtensionContext,
		selection: SuggestionConfig["model"],
		snapshot: ConversationSnapshot,
		last: LastRequest,
		signal: AbortSignal,
		onUsage: (message: AssistantMessage) => void,
		useChatModelAsFallback = false,
		onFallback: (model: Model<Api> | undefined) => void = () => {},
	): Promise<{ text: string; commit(): void } | undefined> {
		this.sync(snapshot);
		const instructions = readInstructions().trim();
		if (this.session && this.session.instructions !== instructions)
			this.reset();
		if (
			!selection ||
			(ctx.model?.provider === selection.provider &&
				ctx.model.id === selection.id)
		) {
			const reply =
				ctx.model && (await last.repeat(ctx, ctx.model, instructions, signal));
			if (reply) onUsage(reply);
			if (signal.aborted) return undefined;
			// A failed repeat still leaves the private conversation to try.
			if (reply && reply.stopReason !== "error") {
				const text = draftOf(reply);
				return text ? { text, commit: () => {} } : undefined;
			}
		}
		if (!selection) {
			const chat = this.chatModel(ctx);
			return this.request(
				ctx,
				chat,
				this.chatReasoning(chat, "low"),
				snapshot,
				instructions,
				signal,
				onUsage,
			);
		}
		const model = ctx.modelRegistry
			.getAvailable()
			.find(
				(model) =>
					model.provider === selection.provider && model.id === selection.id,
			);
		if (model) {
			if (!getSupportedThinkingLevels(model).includes(selection.reasoning))
				throw new Error(
					"The selected suggestion reasoning level is unavailable.",
				);
			try {
				const result = await this.request(
					ctx,
					model,
					selection.reasoning,
					snapshot,
					instructions,
					signal,
					onUsage,
				);
				if (result && !signal.aborted) onFallback(undefined);
				return result;
			} catch (error) {
				if (
					!(error instanceof RequestFailed) ||
					!useChatModelAsFallback ||
					signal.aborted
				)
					throw error;
			}
		} else if (!useChatModelAsFallback) {
			throw new Error("The selected suggestion model is unavailable.");
		}
		if (signal.aborted) return undefined;
		if (
			ctx.model?.provider === selection.provider &&
			ctx.model.id === selection.id
		)
			throw new Error(
				"The suggestion model is already the current chat model; no fallback retry was made.",
			);
		const fallback = this.chatModel(ctx);
		const reasoning = this.chatReasoning(fallback, selection.reasoning);
		onFallback(fallback);
		return this.request(
			ctx,
			fallback,
			reasoning,
			snapshot,
			instructions,
			signal,
			onUsage,
		);
	}

	private chatModel(ctx: ExtensionContext): Model<Api> {
		const chat = ctx.model;
		if (!chat)
			throw new Error(
				"No current chat model is selected for suggestions. Choose a chat model or change /suggestions.",
			);
		const available = ctx.modelRegistry
			.getAvailable()
			.find(
				(entry) => entry.provider === chat.provider && entry.id === chat.id,
			);
		if (!available)
			throw new Error(
				"The current chat model is unavailable for suggestions. Check provider access or change /suggestions.",
			);
		return available;
	}

	private chatReasoning(
		model: Model<Api>,
		wanted: ModelThinkingLevel,
	): ModelThinkingLevel {
		const levels = getSupportedThinkingLevels(model);
		// Reasoning-required chat models need their lowest supported level, not off.
		const reasoning = levels.includes(wanted) ? wanted : levels[0];
		if (reasoning === undefined)
			throw new Error(
				"The current chat model has no supported reasoning level. Choose another chat model or change /suggestions.",
			);
		return reasoning;
	}

	private async request(
		ctx: ExtensionContext,
		model: Model<Api>,
		reasoning: ModelThinkingLevel,
		snapshot: ConversationSnapshot,
		instructions: string,
		signal: AbortSignal,
		onUsage: (message: AssistantMessage) => void,
	): Promise<{ text: string; commit(): void } | undefined> {
		if (signal.aborted) return undefined;
		const previous = this.session;
		const generation = this.generation;
		// A failed primary attempt must not retire a working fallback conversation.
		const session =
			previous?.provider === model.provider && previous.model === model.id
				? previous
				: {
						id: randomUUID(),
						provider: model.provider,
						model: model.id,
						window: snapshot.window,
						instructions,
						seen: [],
						messages: [],
					};
		try {
			if (session.seen.length === snapshot.turns.length) return undefined;
			const update: Message = {
				role: "user",
				content: conversationUpdate(snapshot, session.seen.length),
				timestamp: Date.now(),
			};
			const reply = await (async () => {
				try {
					return await ctx.modelRegistry
						.streamSimple(
							model,
							{
								systemPrompt: draftInstructions(instructions),
								messages: [...session.messages, update],
							},
							{
								signal,
								...(reasoning === "off" ? {} : { reasoning }),
								maxTokens: 1024,
								cacheRetention: "short",
								sessionId: session.id,
							},
						)
						.result();
				} catch (error) {
					if (error instanceof Error && error.name === "AbortError")
						throw new Error("The suggestion request was cancelled.");
					throw new RequestFailed();
				}
			})();
			onUsage(reply);
			if (signal.aborted) return undefined;
			if (reply.stopReason === "error") throw new RequestFailed();
			if (reply.stopReason === "aborted")
				throw new Error("The suggestion request did not complete.");
			const text = draftOf(reply);
			if (!text) return undefined;
			if (this.generation !== generation || this.session !== previous)
				return undefined;
			if (session !== previous) {
				this.reset();
				this.session = session;
			}
			return {
				text,
				commit: () => {
					if (this.session !== session || signal.aborted) return;
					// Preserve provider reply metadata and thinking for exact continuation.
					session.messages.push(update, reply);
					session.seen = snapshot.turns.map((turn) => turn.key);
				},
			};
		} finally {
			if (this.session !== session) cleanupSessionResources(session.id);
		}
	}
}
