import {
	type Context,
	mayMake,
	type Reference,
	type Workspace,
} from "@earendil-works/pi-roam/v1";
import {
	DocumentKind,
	type DocumentId,
	DOCUMENT_BYTES_MAX,
} from "@earendil-works/pi-roam/v1/markdown-documents";
import { chord, type ImageProcessor } from "@earendil-works/pi-roam/v1/worker";
import {
	getThingWith,
	makeAsAgents,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { parseWavHeader } from "../shared/audio/wav.ts";
import { resolveThingKind } from "../shared/roam-media/access.ts";
import { AudioKind } from "../shared/roam-media/audio-kind.ts";
import { readKnownAudioThing } from "../shared/roam-media/audio.ts";
import {
	ImagegenImageKindRef,
	GrokImageKindRef,
	readKnownImageThing,
} from "../shared/roam-media/images.ts";

export const MAX_TRANSFER_BYTES = 16 * 1024 * 1024;

function checkSize(size: number) {
	if (!size || size > MAX_TRANSFER_BYTES)
		throw new Error("Transfer requires a non-empty file up to 16 MiB.");
}

// Do not send private Thing names, IDs or generation metadata to a website.
export async function readUpload(id: string, context: Context) {
	context.abortSignal?.throwIfAborted();
	return chord(async (ctx) => {
		const kind = await resolveThingKind(id, ctx);
		if (kind === DocumentKind.name) {
			const ref = await getThingWith(
				DocumentKind,
				id as DocumentId,
				"read",
				ctx,
			);
			const { markdown } = await ref.readText({}, ctx);
			checkSize(Buffer.byteLength(markdown));
			return {
				name: "document.md",
				mime: "text/markdown",
				data: Buffer.from(markdown).toString("base64"),
			};
		}
		if (!kind) throw new Error("Thing unavailable or unreadable.");
		const media =
			kind === AudioKind.name
				? await readKnownAudioThing(id, ctx, kind)
				: await readKnownImageThing(id, ctx, kind);
		if (!media || media.format === "svg")
			throw new Error(
				"Upload a readable PNG, JPEG, WebP, GIF, WAV or Markdown Thing.",
			);
		checkSize(Buffer.byteLength(media.data, "base64"));
		const { data, format } = media;
		const audio = format === "wav";
		return {
			name: (audio ? "audio." : "image.") + format,
			mime: (audio ? "audio/" : "image/") + format,
			data,
		};
	}, context);
}

function raster(bytes: Buffer) {
	if (
		bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) &&
		bytes.subarray(-8).equals(Buffer.from("49454e44ae426082", "hex"))
	)
		return "png";
	if (
		bytes[0] === 255 &&
		bytes[1] === 216 &&
		bytes[2] === 255 &&
		bytes.at(-2) === 255 &&
		bytes.at(-1) === 217
	)
		return "jpeg";
	if (/^GIF8[79]a$/.test(bytes.toString("latin1", 0, 6)) && bytes.at(-1) === 59)
		return "gif";
	if (
		bytes.toString("latin1", 0, 4) === "RIFF" &&
		bytes.toString("latin1", 8, 12) === "WEBP" &&
		bytes.readUInt32LE(4) === bytes.length - 8
	)
		return "webp";
	return undefined;
}

function documentText(bytes: Buffer, mime: string) {
	if (
		!["text/markdown", "text/plain", "text/x-markdown"].includes(mime) ||
		bytes.length > DOCUMENT_BYTES_MAX
	)
		throw new Error(
			"Document downloads require plain text or Markdown up to 2 MiB.",
		);
	let text: string;
	try {
		text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		throw new Error("Download is not valid UTF-8 text.");
	}
	if (
		!text.trim() ||
		/\p{Cc}/u.test(text.replace(/[\t\r\n]/g, "")) ||
		/<(?:!|\?|\/?[a-z][\w-]*(?:[\s/>]|$))/i.test(text) ||
		/^\s*%PDF-/i.test(text)
	)
		throw new Error(
			"Use UTF-8 plain text or Markdown without HTML tags, including in code examples.",
		);
	return text;
}

async function saveImage(
	here: Reference<typeof Workspace>,
	bytes: Buffer,
	format: NonNullable<ReturnType<typeof raster>>,
	images: ImageProcessor,
	ctx: Parameters<typeof makeAsAgents>[4],
) {
	const makes = here.makes?.value ?? [];
	const primary = mayMake(makes, ImagegenImageKindRef);
	if (!primary && (format === "gif" || !mayMake(makes, GrokImageKindRef)))
		throw new Error("Cannot create this Image in this session.");
	const decoded = await images.prepare(bytes, "image/" + format, {
		maxWidth: 8192,
		maxHeight: 8192,
		maxBytes: 4 * Math.ceil(MAX_TRANSFER_BYTES / 3),
	});
	if (!decoded || decoded.resized)
		throw new Error("Image cannot be decoded or exceeds 8192 pixels per side.");
	ctx.abortSignal?.throwIfAborted();
	const name = "Browser image";
	const data = bytes.toString("base64");
	const thing =
		primary || format === "gif"
			? await makeAsAgents(
					here,
					undefined,
					ImagegenImageKindRef,
					{ name, input: { format, data } },
					ctx,
				)
			: await makeAsAgents(
					here,
					undefined,
					GrokImageKindRef,
					{
						name,
						input: { format: format === "jpeg" ? "jpg" : format, data },
					},
					ctx,
				);
	return { kind: "image" as const, thing };
}

type DownloadOptions = {
	as?: "document";
	mime: string;
	images: ImageProcessor;
};

export async function saveDownload(
	here: Reference<typeof Workspace>,
	input: Uint8Array,
	context: Context,
	options: DownloadOptions,
) {
	context.abortSignal?.throwIfAborted();
	checkSize(input.byteLength);
	const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
	const mime = options.mime.split(";")[0]!.trim().toLowerCase();
	const makes = here.makes?.value ?? [];
	return chord(async (ctx) => {
		if (options.as === "document") {
			if (!mayMake(makes, DocumentKind))
				throw new Error("Cannot create a Document in this session.");
			const markdown = documentText(bytes, mime);
			const thing = await makeAsAgents(
				here,
				undefined,
				DocumentKind,
				{ name: "Browser download", input: { markdown } },
				ctx,
			);
			return { kind: "document" as const, thing };
		}
		const format = raster(bytes);
		const generic = !mime || mime === "application/octet-stream";
		if (format && (generic || mime === "image/" + format)) {
			return saveImage(here, bytes, format, options.images, ctx);
		}
		const wav = parseWavHeader(bytes);
		if (
			wav?.dataSize &&
			bytes.readUInt32LE(4) === bytes.length - 8 &&
			[8, 16, 24, 32].includes(wav.bitsPerSample) &&
			wav.dataSize % ((wav.channels * wav.bitsPerSample) / 8) === 0 &&
			(generic ||
				["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"].includes(
					mime,
				))
		) {
			if (!mayMake(makes, AudioKind))
				throw new Error("Cannot create Audio in this session.");
			const thing = await makeAsAgents(
				here,
				undefined,
				AudioKind,
				{
					name: "Browser audio",
					input: {
						format: "wav",
						data: bytes.toString("base64"),
						durationSeconds: wav.durationSeconds,
					},
				},
				ctx,
			);
			return { kind: "audio" as const, thing };
		}
		throw new Error(
			"Expected PNG, JPEG, GIF, WebP or PCM WAV with matching content type. For text or Markdown use as:document.",
		);
	}, context);
}
