import {
	arr,
	bool,
	described,
	int,
	num,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";

import type { ResolvedImage } from "../../shared/roam-media/images.ts";

const BUTTON_STYLES = new Set([
	"primary",
	"secondary",
	"success",
	"danger",
] as const);

const fileOptions = obj({
	description: opt(str()),
	spoiler: opt(bool()),
});

const button = obj({
	label: str(),
	prompt: opt(described(str(), "What you receive on click")),
	style: opt(oneOf("primary", "secondary", "success", "danger")),
	url: opt(str()),
	modal: opt(
		obj({
			title: str(),
			label: str(),
			prompt: opt(
				described(str(), "What you receive before the submitted text"),
			),
			placeholder: opt(str()),
			required: opt(bool()),
		}),
	),
});

const discordToolSchema = obj({
	ownerRequest: opt(str()),
	channel: opt(
		described(
			str(),
			"current (default), #name, channel ID, dm or dm:<user-id>",
		),
	),
	replyTo: opt(described(str(), "mN message handle")),
	message: opt(str()),
	title: opt(str()),
	card: opt(described(bool(), "Discord card layout")),
	spec: opt(
		described(
			str(),
			"Standalone json-render chat spec as JSON; Button value or id becomes click prompt",
		),
	),
	buttons: opt(arr(button, { max: 5 })),
	select: opt(
		obj({
			placeholder: str(),
			options: arr(
				obj({
					label: str(),
					prompt: opt(described(str(), "What you receive when selected")),
					description: opt(str()),
				}),
				{ min: 1, max: 25 },
			),
			minValues: opt(int({ min: 0, max: 25 })),
			maxValues: opt(int({ min: 1, max: 25 })),
		}),
	),
	poll: opt(
		obj({
			question: str(),
			answers: arr(str(), { min: 2, max: 10 }),
			durationHours: opt(int({ min: 1, max: 24 * 32 })),
			allowMultiselect: opt(bool()),
		}),
	),
	reaction: opt(
		obj({
			to: described(str(), "mN message handle"),
			emoji: described(str(), "The character, or :name: of a server emoji"),
		}),
	),
});

/** Compact standing parameter shape; `{}` returns the full rich-attachment guide. */
export const discordSendParameters = obj({
	channel: opt(str()),
	ownerRequest: opt(str()),
	replyTo: opt(str()),
	message: opt(str()),
	reaction: opt(obj({ to: str(), emoji: str() })),
	title: opt(str()),
	card: opt(bool()),
	spec: opt(str()),
	files: opt(unknown()),
	buttons: opt(unknown()),
	select: opt(unknown()),
	poll: opt(unknown()),
});

export const DISCORD_SEND_USAGE = [
	"discord_send(args) — rich Discord post, reaction, or DM.",
	"Outside Discord, choose a channel or a saved reply or reaction handle. There is no current channel. Never forward private context.",
	"Only for a verified owner DM explicitly asking for a server post: { ownerRequest: 'mN' (their current request), channel: '#name' or ID they specified, message: plain text up to 2000 characters }. One post, no mentions or extras.",
	"Common: { channel?: 'current'|'#name'|id|'dm'|'dm:<id>', replyTo?: 'mN', message?: string, reaction?: { to: 'mN', emoji: '👍'|':name:' } }",
	"Rich: { title?: string, card?: boolean, spec?: '<json-render JSON>', files?: [{ image: Image Thing ID, audio: Audio Thing ID or path: workspace file, description?, spoiler? }] (one source each, <=10 total) }",
	"Controls: { buttons?: [{ label, prompt?, style?: 'primary'|'secondary'|'success'|'danger', url?, modal?: { title, label, prompt?, placeholder?, required? } }] (<=5), select?: { placeholder, options: [{ label, prompt?, description? }] (1..25), minValues?, maxValues? }, poll?: { question, answers: string[] (2..10), durationHours? (1..768), allowMultiselect? } }",
].join("\n");

type Media = ResolvedImage | { format: "wav"; data: string };
type DiscordFile = Static<typeof fileOptions> &
	({ path: string } | { readMedia: () => Promise<Media> });

export type DiscordToolInput = Static<typeof discordToolSchema> & {
	files?: DiscordFile[];
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);
const isIntIn = (v: unknown, min: number, max: number): v is number =>
	typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const optStr = (rec: Record<string, unknown>, key: string, label: string) => {
	const value = rec[key];
	if (value === undefined) return undefined;
	if (typeof value !== "string") throw new Error(`${label} must be a string`);
	return value;
};
const optBool = (rec: Record<string, unknown>, key: string, label: string) => {
	const value = rec[key];
	if (value === undefined) return undefined;
	if (typeof value !== "boolean") throw new Error(`${label} must be a boolean`);
	return value;
};

export function parseDiscordToolInput(
	raw: Static<typeof discordSendParameters>,
	readMedia: (kind: "audio" | "image", id: string) => Promise<Media>,
): DiscordToolInput {
	const out: DiscordToolInput = {
		...(raw.ownerRequest !== undefined
			? { ownerRequest: raw.ownerRequest }
			: {}),
		...(raw.channel !== undefined ? { channel: raw.channel } : {}),
		...(raw.replyTo !== undefined ? { replyTo: raw.replyTo } : {}),
		...(raw.message !== undefined ? { message: raw.message } : {}),
		...(raw.title !== undefined ? { title: raw.title } : {}),
		...(raw.card !== undefined ? { card: raw.card } : {}),
		...(raw.spec !== undefined ? { spec: raw.spec } : {}),
		...(raw.reaction !== undefined ? { reaction: raw.reaction } : {}),
	};
	if (raw.files !== undefined) {
		if (!Array.isArray(raw.files) || raw.files.length > 10)
			throw new Error("files must be an array of at most 10 file objects");
		out.files = raw.files.map((item) => {
			if (!isRecord(item)) throw new Error("Expected a file object");
			const path = optStr(item, "path", "file.path");
			const audio = optStr(item, "audio", "file.audio");
			const image = optStr(item, "image", "file.image");

			const description = optStr(item, "description", "file.description");
			const spoiler = optBool(item, "spoiler", "file.spoiler");
			const options = {
				...(description !== undefined ? { description } : {}),
				...(spoiler !== undefined ? { spoiler } : {}),
			};
			if (image?.trim() && path === undefined && audio === undefined)
				return { ...options, readMedia: () => readMedia("image", image) };
			if (audio?.trim() && path === undefined && image === undefined)
				return { ...options, readMedia: () => readMedia("audio", audio) };
			if (path?.trim() && image === undefined && audio === undefined)
				return { ...options, path };
			throw new Error(
				"Each file needs exactly one workspace path, Image Thing ID or Audio Thing ID.",
			);
		});
	}
	if (raw.buttons !== undefined) {
		if (!Array.isArray(raw.buttons) || raw.buttons.length > 5)
			throw new Error("buttons must be an array of at most 5 buttons");
		out.buttons = raw.buttons.map((item) => {
			if (!isRecord(item) || typeof item["label"] !== "string")
				throw new Error("Each button needs a string label");
			const prompt = optStr(item, "prompt", "button.prompt");
			const style = optStr(item, "style", "button.style");
			if (style !== undefined && !BUTTON_STYLES.has(style as never))
				throw new Error(
					"button.style must be primary, secondary, success, or danger",
				);
			const url = optStr(item, "url", "button.url");
			let modal: NonNullable<DiscordToolInput["buttons"]>[number]["modal"];
			const rawModal = item["modal"];
			if (rawModal !== undefined) {
				if (
					!isRecord(rawModal) ||
					typeof rawModal["title"] !== "string" ||
					typeof rawModal["label"] !== "string"
				)
					throw new Error("button.modal needs string title and label");
				const modalPrompt = optStr(rawModal, "prompt", "button.modal.prompt");
				const placeholder = optStr(
					rawModal,
					"placeholder",
					"button.modal.placeholder",
				);
				const required = optBool(rawModal, "required", "button.modal.required");
				modal = {
					title: rawModal["title"],
					label: rawModal["label"],
					...(modalPrompt !== undefined ? { prompt: modalPrompt } : {}),
					...(placeholder !== undefined ? { placeholder } : {}),
					...(required !== undefined ? { required } : {}),
				};
			}
			return {
				label: item["label"],
				...(prompt !== undefined ? { prompt } : {}),
				...(style !== undefined
					? {
							style: style as "primary" | "secondary" | "success" | "danger",
						}
					: {}),
				...(url !== undefined ? { url } : {}),
				...(modal ? { modal } : {}),
			};
		});
	}
	if (raw.select !== undefined) {
		const rawSelect = raw.select;
		if (
			!isRecord(rawSelect) ||
			typeof rawSelect["placeholder"] !== "string" ||
			!Array.isArray(rawSelect["options"]) ||
			rawSelect["options"].length < 1 ||
			rawSelect["options"].length > 25
		)
			throw new Error("select needs placeholder and 1..25 options");
		const options = rawSelect["options"].map((optItem) => {
			if (!isRecord(optItem) || typeof optItem["label"] !== "string")
				throw new Error("Each select option needs a string label");
			const prompt = optStr(optItem, "prompt", "select option prompt");
			const description = optStr(
				optItem,
				"description",
				"select option description",
			);
			return {
				label: optItem["label"],
				...(prompt !== undefined ? { prompt } : {}),
				...(description !== undefined ? { description } : {}),
			};
		});
		const minValues = rawSelect["minValues"];
		if (minValues !== undefined && !isIntIn(minValues, 0, 25))
			throw new Error("select.minValues must be an integer 0..25");
		const maxValues = rawSelect["maxValues"];
		if (maxValues !== undefined && !isIntIn(maxValues, 1, 25))
			throw new Error("select.maxValues must be an integer 1..25");
		out.select = {
			placeholder: rawSelect["placeholder"],
			options,
			...(minValues !== undefined ? { minValues } : {}),
			...(maxValues !== undefined ? { maxValues } : {}),
		};
	}
	if (raw.poll !== undefined) {
		const rawPoll = raw.poll;
		if (
			!isRecord(rawPoll) ||
			typeof rawPoll["question"] !== "string" ||
			!Array.isArray(rawPoll["answers"]) ||
			rawPoll["answers"].length < 2 ||
			rawPoll["answers"].length > 10 ||
			!rawPoll["answers"].every((a) => typeof a === "string")
		)
			throw new Error("poll needs question and 2..10 string answers");
		const durationHours = rawPoll["durationHours"];
		if (durationHours !== undefined && !isIntIn(durationHours, 1, 24 * 32))
			throw new Error("poll.durationHours must be an integer 1..768");
		const allowMultiselect = optBool(
			rawPoll,
			"allowMultiselect",
			"poll.allowMultiselect",
		);
		out.poll = {
			question: rawPoll["question"],
			answers: rawPoll["answers"] as string[],
			...(durationHours !== undefined ? { durationHours } : {}),
			...(allowMultiselect !== undefined ? { allowMultiselect } : {}),
		};
	}
	return out;
}

const deliveryResultSchema = obj({
	messageId: opt(str()),
	messageIds: arr(str()),
	sentFiles: num(),
	sentText: bool(),
	reacted: bool(),
});

export type DiscordDeliveryResult = Omit<
	Static<typeof deliveryResultSchema>,
	"messageId"
> & { messageId?: string | undefined };
