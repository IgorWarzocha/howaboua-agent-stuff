import { Buffer } from "node:buffer";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import { readKnownImageThing } from "../shared/roam-media/images.ts";
import { chord, type ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { NativeMedia, ResolveMedia } from "../shared/media.ts";

const fileLimit = 16 * 1024 * 1024;
const cacheLimit = 32 * 1024 * 1024;
const formats = {
	".png": ["image", "image/png"],
	".jpg": ["image", "image/jpeg"],
	".jpeg": ["image", "image/jpeg"],
	".webp": ["image", "image/webp"],
	".heic": ["image", "image/heic"],
	".wav": ["audio", "audio/wav"],
	".mp3": ["audio", "audio/mp3"],
	".m4a": ["audio", "audio/m4a"],
	".aac": ["audio", "audio/aac"],
	".ogg": ["audio", "audio/ogg"],
	".flac": ["audio", "audio/flac"],
	".aiff": ["audio", "audio/aiff"],
	".mp4": ["video", "video/mp4"],
	".mov": ["video", "video/mov"],
	".webm": ["video", "video/webm"],
	".mpeg": ["video", "video/mpeg"],
} as const;

function checkSize(size: number) {
	if (size === 0 || size > fileLimit)
		throw new Error(
			"Media file must be non-empty and at most 16 MiB. Trim or compress larger files",
		);
}

async function readMediaFile(
	env: ExecutionEnv,
	path: string,
	context: Context,
) {
	context.abortSignal?.throwIfAborted();
	const opened = await env.openBinaryReader(path, undefined, context);
	if (!opened.ok) throw opened.error;
	const reader = opened.value;
	try {
		const info = await reader.info(context);
		if (!info.ok) throw info.error;
		const { size } = info.value;
		checkSize(size);
		const result = await reader.read(0, size + 1, context);
		if (!result.ok) throw result.error;
		if (result.value.length !== size)
			throw new Error(
				"Media file changed while being read. Retry with a stable file",
			);
		return result.value;
	} finally {
		await reader.close(BACKGROUND_CONTEXT);
	}
}

function record(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

// Only host-recorded outcomes carry references. Never interpret printed content or arguments.
function* references(name: string, message: Parameters<ResolveMedia>[0]) {
	const { details, toolName } = message;
	if (!record(details)) return;
	if (toolName === name && !message.isError)
		yield details["googleInteractionsMedia"];
	if (toolName !== "exec" && toolName !== "wait" && toolName !== "codemode")
		return;
	if (!Array.isArray(details["calls"])) return;
	for (const call of details["calls"]) {
		if (
			!record(call) ||
			(toolName === "codemode"
				? call["status"] !== "ok"
				: call["failed"] !== false)
		)
			continue;
		const subject = call["subject"];
		if (!record(subject)) continue;
		if (
			call["name"] === name ||
			(call["name"] === "howaboua__pcc__settings__view_media" &&
				subject["providerTool"] === name)
		)
			yield subject["googleInteractionsMedia"];
	}
}

// One worker serves several conversations. A fork has a fresh ProviderDoc identity.
export function mediaCache(name: string) {
	const entries = new Map<
		string,
		{ media: NativeMedia; bytes: number; sessionId: string }
	>();
	let bytes = 0;
	async function attachFile(
		env: ExecutionEnv,
		path: string,
		sessionId: string,
		context: Context,
	) {
		if (!path.trim()) throw new Error("Provide a media file path");
		const filename = path.slice(
			Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1,
		);
		const dot = filename.lastIndexOf(".");
		const ext = dot > 0 ? filename.slice(dot).toLowerCase() : "";
		if (!Object.hasOwn(formats, ext))
			throw new Error(
				"Unsupported media format. Use PNG, JPEG, WebP, HEIC, WAV, MP3, M4A, AAC, OGG, FLAC, AIFF, MP4, MOV, WebM or MPEG",
			);
		const [type, mime_type] = formats[ext as keyof typeof formats];
		const content = await readMediaFile(env, path, context);
		context.abortSignal?.throwIfAborted();
		return attach(
			{ type, mime_type, data: Buffer.from(content).toString("base64") },
			filename,
			content.length,
			sessionId,
		);
	}
	async function attachImage(id: string, sessionId: string, context: Context) {
		const image = await chord((ctx) => readKnownImageThing(id, ctx), context);
		context.abortSignal?.throwIfAborted();
		if (!image) throw new Error("Image not found or unreadable: " + id);
		if (image.format === "gif" || image.format === "svg")
			throw new Error("Use PNG, JPEG or WebP for Gemini");
		const size = Buffer.byteLength(image.data, "base64");
		checkSize(size);
		return attach(
			{ type: "image", mime_type: "image/" + image.format, data: image.data },
			image.name || id,
			size,
			sessionId,
		);
	}
	function attach(
		media: NativeMedia,
		filename: string,
		size: number,
		sessionId: string,
	) {
		while (entries.size >= 8 || bytes + size > cacheLimit) {
			const first = entries.entries().next().value;
			if (!first) break;
			entries.delete(first[0]);
			bytes -= first[1].bytes;
		}
		const ref = crypto.randomUUID();
		entries.set(ref, {
			media,
			bytes: size,
			sessionId,
		});
		bytes += size;
		const text = "Media file (" + media.type + "): " + filename;
		return {
			output: [{ type: "text" as const, text }],
			structuredOutput: text,
			details: { googleInteractionsMedia: ref },
		};
	}
	function resolveMedia(sessionId: string | undefined): ResolveMedia {
		return (message, seen) => {
			const blocks: ReturnType<ResolveMedia> = [];
			for (const ref of references(name, message)) {
				if (typeof ref !== "string" || seen.has(ref)) continue;
				seen.add(ref);
				const entry = entries.get(ref);
				blocks.push(
					entry && entry.sessionId === sessionId
						? entry.media
						: {
								type: "text",
								text: "Media attachment expired. Call view_media again to inspect it.",
							},
				);
			}
			return blocks;
		};
	}
	return { attachFile, attachImage, resolveMedia };
}
