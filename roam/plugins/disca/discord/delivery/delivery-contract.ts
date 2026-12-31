import { statSync } from "node:fs";
import type { DiscaConfig } from "../config.ts";
import type { DiscordToolInput } from "./send-schema.ts";

export function assertPublicDiscordPayload(
	config: DiscaConfig,
	text: string,
): void {
	if (
		(config.token && text.includes(config.token)) ||
		[
			config.dataDir,
			config.assetsDir,
			config.configPath,
			config.projectRoot,
		].some((path) => path && path.length > 1 && text.includes(path))
	) {
		throw new Error(
			"Discord payload contains a credential or private local path.",
		);
	}
}

export type DiscordFileInput = NonNullable<DiscordToolInput["files"]>[number];
export type DiscordButtonInput = NonNullable<
	DiscordToolInput["buttons"]
>[number];
type DiscordSelectInput = NonNullable<DiscordToolInput["select"]>;
type DiscordPollInput = NonNullable<DiscordToolInput["poll"]>;

// Delivery receives resolved Discord IDs instead of tool destinations and message handles.
type Loose<T> = { [K in keyof T]: T[K] | undefined };
export type DiscordDeliveryRequest = Loose<
	Omit<
		DiscordToolInput,
		"channel" | "ownerRequest" | "replyTo" | "files" | "reaction"
	>
> & {
	channelId: string;
	replyToMessageId?: string | undefined;
	files: DiscordFileInput[];
	reaction?:
		| { channelId: string; messageId: string; emoji: string }
		| undefined;
};

export type DiscordDeliveryEffect =
	| { kind: "message"; id: string; text: string; fileCount: number }
	| { kind: "reaction"; messageId: string; emoji: string };

export class DiscordDeliveryFailure extends Error {
	readonly uncertain: boolean;
	readonly effects: readonly DiscordDeliveryEffect[];

	constructor(
		uncertain: boolean,
		effects: readonly DiscordDeliveryEffect[],
		stage: string,
	) {
		super(
			`Discord ${stage} ${uncertain ? "outcome is uncertain; check Discord before retrying" : "was rejected"}. Confirmed effects: ${
				effects
					.map((effect) =>
						effect.kind === "message"
							? `message ${effect.id}`
							: `reaction on ${effect.messageId}`,
					)
					.join(", ") || "none"
			}.`,
		);

		this.uncertain = uncertain;
		this.effects = effects;
	}
}

export function hasMessage(request: DiscordDeliveryRequest): boolean {
	return Boolean(
		request.spec ||
		request.message?.trim() ||
		request.title?.trim() ||
		request.files.length ||
		request.buttons?.length ||
		request.select ||
		request.poll,
	);
}

const BUTTON_URL = /^(?:https?:\/\/|discord:\/\/)/iu;

export function validateDiscordDelivery(
	request: DiscordDeliveryRequest,
	limits: { maxFileBytes: number; maxTotalBytes: number },
): void {
	if (!hasMessage(request) && !request.reaction) {
		throw new Error(
			"A message, file, interaction, poll, or reaction is required.",
		);
	}
	if (request.files.length > 10)
		throw new Error("Discord accepts at most 10 files.");
	if ((request.buttons?.length ?? 0) > 5)
		throw new Error("Discord accepts at most 5 buttons.");
	if (request.card && request.poll)
		throw new Error("A Discord card cannot contain a poll.");
	if (
		request.spec &&
		(request.message ||
			request.title ||
			request.card ||
			request.files.length ||
			request.buttons?.length ||
			request.select ||
			request.poll ||
			request.reaction)
	) {
		throw new Error(
			"A json-render spec cannot be combined with other message content or a reaction.",
		);
	}

	validateFiles(request.files, limits);
	validateButtons(request.buttons ?? []);
	if (request.select) validateSelect(request.select);
	if (request.poll) validatePoll(request.poll);
}

function validateFiles(
	files: DiscordFileInput[],
	limits: { maxFileBytes: number; maxTotalBytes: number },
): void {
	let total = 0;
	for (const file of files) {
		if (!("path" in file)) continue; // Things count against the same budget during preparation.
		const info = statSync(file.path, { throwIfNoEntry: false });
		if (!info?.isFile())
			throw new Error("Discord attachment must be an available regular file.");
		const size = info.size;
		if (limits.maxFileBytes > 0 && size > limits.maxFileBytes) {
			throw new Error("File exceeds the attachment limit.");
		}
		total += size;
	}
	if (limits.maxTotalBytes > 0 && total > limits.maxTotalBytes) {
		throw new Error("Files exceed the combined attachment limit.");
	}
}

function validateButtons(buttons: DiscordButtonInput[]): void {
	for (const button of buttons) {
		if (!button.label.trim())
			throw new Error("Discord button labels cannot be empty.");
		if (button.url && (button.prompt || button.modal)) {
			throw new Error(
				`Link button ${button.label} cannot also start a Pi turn.`,
			);
		}
		if (button.url && !BUTTON_URL.test(button.url.trim())) {
			throw new Error(
				`Link button ${button.label} needs an HTTP, HTTPS, or Discord URL.`,
			);
		}
	}
}

function validateSelect(select: DiscordSelectInput): void {
	if (select.options.length === 0 || select.options.length > 25) {
		throw new Error("A Discord select needs between 1 and 25 options.");
	}
	const minimum = select.minValues ?? 1;
	const maximum = select.maxValues ?? 1;
	if (
		minimum < 0 ||
		maximum < 1 ||
		minimum > maximum ||
		maximum > select.options.length
	) {
		throw new Error("Discord select minimum and maximum values are invalid.");
	}
}

function validatePoll(poll: DiscordPollInput): void {
	if (poll.answers.length < 2 || poll.answers.length > 10) {
		throw new Error("A Discord poll needs between 2 and 10 answers.");
	}
	const duration = poll.durationHours ?? 24;
	if (duration < 1 || duration > 24 * 32) {
		throw new Error(
			"Discord poll duration must be between 1 hour and 32 days.",
		);
	}
}
