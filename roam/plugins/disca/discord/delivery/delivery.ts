import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { basename, extname } from "node:path";
import {
	AttachmentBuilder,
	ContainerBuilder,
	DiscordAPIError,
	HTTPError,
	FileBuilder,
	MediaGalleryBuilder,
	MediaGalleryItemBuilder,
	type MessageCreateOptions,
	MessageFlags,
	TextDisplayBuilder,
} from "discord.js";
import type { DiscaConfig } from "../config.ts";
import {
	type DiscordActionRow,
	prepareDiscordComponents,
} from "./delivery-components.ts";
import {
	type DiscordDeliveryEffect,
	DiscordDeliveryFailure,
	type DiscordDeliveryRequest,
	hasMessage,
	type DiscordFileInput,
	validateDiscordDelivery,
} from "./delivery-contract.ts";
import type { DiscordDeliveryResult } from "./send-schema.ts";
import type { DiscordInteractionStore } from "../interactions/interaction-store.ts";
import { prepareJsonCard } from "./json-card.ts";
import { splitDiscordMessage } from "./text.ts";

interface PreparedFile {
	input: DiscordFileInput;
	name: string;
	attachment: AttachmentBuilder;
}

const IMAGE_EXTENSION = /^\.(?:avif|gif|jpe?g|png|webp)$/iu;

/** Discord SDK operations scoped to one validated destination. Preparing a reaction makes no external mutation. */
export interface DiscordDeliveryChannel {
	post(payload: MessageCreateOptions): Promise<{ id: string }>;
	prepareReaction(
		messageId: string,
		emoji: string,
	): Promise<() => Promise<unknown>>;
}

export async function sendDiscordDelivery(
	channel: DiscordDeliveryChannel,
	store: DiscordInteractionStore,
	config: DiscaConfig,
	request: DiscordDeliveryRequest,
	nonce = randomBytes(12).toString("hex"),
	confirm?: (effect: DiscordDeliveryEffect) => void | Promise<void>,
): Promise<DiscordDeliveryResult> {
	validateDiscordDelivery(request, {
		maxFileBytes: config.maxAttachmentBytes,
		maxTotalBytes: config.maxTotalAttachmentBytes,
	});
	const effects: DiscordDeliveryEffect[] = [];
	const record = async (effect: DiscordDeliveryEffect) => {
		effects.push(effect);
		await confirm?.(effect);
	};
	const operation = async <T>(
		stage: string,
		run: () => Promise<T>,
	): Promise<T> => {
		try {
			return await run();
		} catch (error) {
			const rejected =
				(error instanceof DiscordAPIError || error instanceof HTTPError) &&
				error.status >= 400 &&
				error.status < 500;
			throw new DiscordDeliveryFailure(!rejected, effects, stage);
		}
	};

	const prepared = await prepareMessages(request, store, config, nonce);
	let reacted = false;
	const messageIds: string[] = [];
	try {
		if (request.reaction) {
			const { messageId, emoji } = request.reaction;
			const react = await channel.prepareReaction(messageId, emoji);
			await operation("reaction", async () => {
				await react();
				await record({ kind: "reaction", messageId, emoji });
			});
			reacted = true;
		}
		for (const payload of prepared.payloads) {
			await operation("message send", async () => {
				const sent = await channel.post(payload);
				messageIds.push(sent.id);
				await record({
					kind: "message",
					id: sent.id,
					text: payload.content ?? formatDeliveryText(request),
					fileCount: request.files.length,
				});
				store.attach(prepared.tokens, sent.id);
			});
		}
	} catch (error) {
		store.delete(prepared.tokens);
		throw error;
	}
	return {
		messageId: messageIds.at(-1),
		messageIds,
		sentFiles: messageIds.length ? request.files.length : 0,
		sentText: Boolean(
			messageIds.length &&
			(request.spec || request.message?.trim() || request.title?.trim()),
		),
		reacted,
	};
}

async function prepareMessages(
	request: DiscordDeliveryRequest,
	store: DiscordInteractionStore,
	config: DiscaConfig,
	nonce: string,
): Promise<{ payloads: MessageCreateOptions[]; tokens: string[] }> {
	if (!hasMessage(request)) return { payloads: [], tokens: [] };
	if (request.spec) {
		const prepared = prepareJsonCard(request.spec, request.channelId, store);
		return {
			tokens: prepared.tokens,
			payloads: [
				{
					...prepared.payload,
					nonce,
					enforceNonce: true,
					allowedMentions: { parse: [], repliedUser: false },
					...(request.replyToMessageId
						? {
								reply: {
									messageReference: request.replyToMessageId,
									failIfNotExists: true,
								},
							}
						: {}),
				},
			],
		};
	}
	if (isPlainText(request)) {
		return {
			tokens: [],
			payloads: splitDiscordMessage(request.message ?? "").map(
				(content, index) => ({
					content,
					nonce: childNonce(nonce, index),
					enforceNonce: true,
					allowedMentions: { parse: ["users"], repliedUser: false },
					...(index === 0 && request.replyToMessageId
						? {
								reply: {
									messageReference: request.replyToMessageId,
									failIfNotExists: true,
								},
							}
						: {}),
				}),
			),
		};
	}
	const files = await prepareFiles(request.files, config);
	const components = prepareDiscordComponents(request, store);
	try {
		const payload = request.card
			? buildCardPayload(request, files, components.rows, nonce)
			: buildMessagePayload(request, files, components.rows, nonce);
		// Discord builders defer bounds checking until serialized.
		Object.assign(payload, {
			components: payload.components?.map((component) =>
				"toJSON" in component ? component.toJSON() : component,
			),
		});
		return { payloads: [payload], tokens: components.tokens };
	} catch (error) {
		store.delete(components.tokens);
		throw error;
	}
}

function isPlainText(request: DiscordDeliveryRequest): boolean {
	return Boolean(
		request.message?.trim() &&
		!request.title?.trim() &&
		!request.card &&
		request.files.length === 0 &&
		!request.buttons?.length &&
		!request.select &&
		!request.poll,
	);
}

function buildMessagePayload(
	request: DiscordDeliveryRequest,
	files: PreparedFile[],
	rows: DiscordActionRow[],
	nonce: string,
): MessageCreateOptions {
	const content = formatDeliveryText(request);
	if (content.length > 2_000) {
		throw new Error(
			"Discord messages with files or interactions must fit 2,000 characters.",
		);
	}
	return {
		nonce,
		enforceNonce: true,
		...(content ? { content } : {}),
		...(files.length > 0
			? { files: files.map((file) => file.attachment) }
			: {}),
		...(rows.length > 0 ? { components: rows } : {}),
		...(request.poll
			? {
					poll: {
						question: { text: request.poll.question },
						answers: request.poll.answers.map((answer) => ({ text: answer })),
						duration: request.poll.durationHours ?? 24,
						allowMultiselect: request.poll.allowMultiselect ?? false,
					},
				}
			: {}),
		allowedMentions: { parse: ["users"], repliedUser: false },
		...(request.replyToMessageId
			? {
					reply: {
						messageReference: request.replyToMessageId,
						failIfNotExists: true,
					},
				}
			: {}),
	};
}

function buildCardPayload(
	request: DiscordDeliveryRequest,
	files: PreparedFile[],
	rows: DiscordActionRow[],
	nonce: string,
): MessageCreateOptions {
	const container = new ContainerBuilder().setAccentColor(0x8b7cf6);
	const text = formatDeliveryText(request);
	if (text.length > 2_000)
		throw new Error("Discord rich messages must fit 2,000 characters.");
	if (text)
		container.addTextDisplayComponents(
			new TextDisplayBuilder().setContent(text),
		);
	const images = files.filter((file) =>
		IMAGE_EXTENSION.test(extname(file.name)),
	);
	if (images.length > 0) {
		const gallery = new MediaGalleryBuilder().addItems(
			...images.map((file) => {
				const item = new MediaGalleryItemBuilder().setURL(
					`attachment://${file.name}`,
				);
				if (file.input.description) item.setDescription(file.input.description);
				if (file.input.spoiler) item.setSpoiler(true);
				return item;
			}),
		);
		container.addMediaGalleryComponents(gallery);
	}
	for (const file of files.filter(
		(item) => !IMAGE_EXTENSION.test(extname(item.name)),
	)) {
		container.addFileComponents(
			new FileBuilder()
				.setURL(`attachment://${file.name}`)
				.setSpoiler(file.input.spoiler),
		);
	}
	for (const row of rows) container.addActionRowComponents(row);

	return {
		nonce,
		enforceNonce: true,
		flags: MessageFlags.IsComponentsV2,
		components: [container],
		files: files.map((file) => file.attachment),
		allowedMentions: { parse: ["users"], repliedUser: false },
		...(request.replyToMessageId
			? {
					reply: {
						messageReference: request.replyToMessageId,
						failIfNotExists: true,
					},
				}
			: {}),
	};
}

async function prepareFiles(
	files: DiscordFileInput[],
	config: DiscaConfig,
): Promise<PreparedFile[]> {
	const names = new Set<string>();
	const prepared: PreparedFile[] = [];
	const maxFileBytes = config.maxAttachmentBytes || 10 * 1024 * 1024;
	let budget = config.maxTotalAttachmentBytes || 25 * 1024 * 1024;
	for (const [index, input] of files.entries()) {
		const limit = Math.min(maxFileBytes, budget);
		let original: string;
		let content: Buffer;
		if ("path" in input) {
			original = basename(input.path);
			content = await readFileAttachment(input.path, limit);
		} else {
			const media = await input.readMedia();
			original = media.format === "wav" ? "audio.wav" : `image.${media.format}`;
			if (media.data.length > 4 * Math.ceil(limit / 3))
				throw new Error("Discord attachment exceeds the byte limit.");
			content = Buffer.from(media.data, "base64");
			if (!content.length) throw new Error("Media Thing is empty.");
		}
		const name = uniqueName(
			input.spoiler ? `SPOILER_${original}` : original,
			index,
			names,
		);

		if (content.length > limit)
			throw new Error("Discord attachment exceeds the byte limit.");
		if (config.token && content.includes(config.token))
			throw new Error("Discord attachment contains a credential.");
		budget -= content.length;
		const attachment = new AttachmentBuilder(content, { name });
		if (input.description) attachment.setDescription(input.description);
		prepared.push({ input, name, attachment });
	}
	return prepared;
}

async function readFileAttachment(
	path: string,
	limit: number,
): Promise<Buffer> {
	const handle = await open(
		path,
		constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
	);
	try {
		const info = await handle.stat();

		if (!info.isFile() || info.size > limit)
			throw new Error(
				"Discord attachment exceeds the byte limit or is not a file.",
			);
		// Read no more than the preflight size, plus a byte to detect growth during preparation.
		const bytes = Buffer.allocUnsafe(info.size + 1);
		let offset = 0;
		while (offset < bytes.length) {
			const { bytesRead } = await handle.read(
				bytes,
				offset,
				bytes.length - offset,
				offset,
			);
			if (bytesRead === 0) break;
			offset += bytesRead;
		}
		if (offset !== info.size)
			throw new Error("Discord attachment changed during preparation.");
		return bytes.subarray(0, offset);
	} finally {
		await handle.close();
	}
}

function uniqueName(name: string, index: number, used: Set<string>): string {
	if (!used.has(name)) {
		used.add(name);
		return name;
	}
	const extension = extname(name);
	const stem = name.slice(0, name.length - extension.length);
	let suffix = index + 1;
	while (used.has(`${stem}-${suffix}${extension}`)) suffix += 1;
	const value = `${stem}-${suffix}${extension}`;
	used.add(value);
	return value;
}

function formatDeliveryText(request: DiscordDeliveryRequest): string {
	return [
		request.title?.trim() ? `# ${request.title.trim()}` : "",
		request.message?.trim() ?? "",
	]
		.filter(Boolean)
		.join("\n\n");
}

function childNonce(nonce: string, index: number): string {
	return createHash("sha256")
		.update(`${nonce}:${index}`)
		.digest("hex")
		.slice(0, 24);
}
