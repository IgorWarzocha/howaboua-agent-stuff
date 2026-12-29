import { basename, extname } from "node:path";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { MAX_MEDIA_BYTES } from "../contract.ts";

const EXT_MIME: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".svg": "image/svg+xml",
	".mp4": "video/mp4",
	".webm": "video/webm",
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".ogg": "audio/ogg",
};

function mimeForPath(filePath: string): string {
	const ext = extname(filePath).toLowerCase();
	return EXT_MIME[ext] ?? "application/octet-stream";
}

function checkMediaSize(size: number, filePath: string): void {
	if (size > MAX_MEDIA_BYTES) {
		throw new Error(
			`Media file exceeds ${Math.round(MAX_MEDIA_BYTES / (1024 * 1024))} MiB: ${filePath}`,
		);
	}
}

export async function readLocalMedia(
	filePath: string,
	env: ExecutionEnv,
	context: Context,
): Promise<{
	mime: string;
	alt: string;
	dataBase64: string;
}> {
	const mime = mimeForPath(filePath);
	if (
		!mime.startsWith("image/") &&
		!mime.startsWith("video/") &&
		!mime.startsWith("audio/")
	) {
		throw new Error(`Unsupported media file extension: ${filePath}`);
	}
	const absolute = await env.absolutePath(filePath, context);
	if (!absolute.ok) throw absolute.error;
	const path = await env.canonicalPath(absolute.value, context);
	if (!path.ok) throw path.error;
	const info = await env.fileInfo(path.value, context);
	if (!info.ok) throw info.error;
	if (info.value.kind !== "file")
		throw new Error(`Not a media file: ${filePath}`);
	checkMediaSize(info.value.size, filePath);
	const bytes = await env.readBinaryFile(path.value, context);
	if (!bytes.ok) throw bytes.error;
	const buf = bytes.value;
	if (buf.length === 0) throw new Error(`Media file is empty: ${filePath}`);
	checkMediaSize(buf.length, filePath);
	return {
		mime,
		alt: basename(filePath),
		dataBase64: Buffer.from(buf).toString("base64"),
	};
}
