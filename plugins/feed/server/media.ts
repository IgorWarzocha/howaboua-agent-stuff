// Content-addressed media storage beside Roam's data directory (mode 0o700/0o600).
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { epochNow, invalid } from "@earendil-works/pi-roam/v1";
import { MAX_MEDIA_BYTES, type MediaRef } from "../contract.ts";
import type { RoamContext } from "../plugin.ts";
import type { StoreEnv } from "./types.ts";

const ID_PATTERN = /^[a-f0-9]{64}$/;
const ALLOWED_MIME_PREFIXES = ["image/", "video/", "audio/"];

const mediaDir = (dataDir: string) => join(dataDir, "howaboua.feed", "media");

function isAllowedMime(mime: string): boolean {
	const normalized = mime.trim().toLowerCase();
	if (!normalized || normalized.length > 128) return false;
	return ALLOWED_MIME_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export async function uploadMedia(
	env: StoreEnv,
	uploaderId: string,
	input: { mime: string; alt?: string; dataBase64: string },
	ctx: RoamContext,
): Promise<MediaRef> {
	const mime = input.mime.trim().toLowerCase();
	if (!isAllowedMime(mime)) {
		throw invalid(
			"args",
			`Unsupported media type "${mime}". Allowed: image/*, video/*, audio/*`,
		);
	}
	const buf = Buffer.from(input.dataBase64, "base64");
	if (buf.length === 0) throw invalid("args", "Media file is empty");
	if (buf.length > MAX_MEDIA_BYTES) {
		throw invalid(
			"args",
			`Media exceeds ${Math.round(MAX_MEDIA_BYTES / (1024 * 1024))} MiB limit`,
		);
	}
	const id = createHash("sha256").update(buf).digest("hex");
	const dir = mediaDir(env.runtime().dataDir);
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const tmp = join(dir, `${id}.${randomUUID()}.tmp`);
	const target = join(dir, id);
	await writeFile(tmp, buf, { mode: 0o600 });
	await rename(tmp, target);
	const ref = {
		id,
		mime,
		alt: (input.alt ?? "").slice(0, 1_000),
		size: buf.length,
	};
	await env.tx(async (tx) => {
		const existing = await tx.get(env.tables.media, { id });
		if (!existing) {
			tx.put(env.tables.media, { ...ref, uploaderId, createdAt: epochNow() });
		} else if (existing.uploaderId !== uploaderId) {
			tx.put(env.tables.mediaUploads, {
				mediaId: id,
				uploaderId,
				createdAt: epochNow(),
			});
		}
	}, ctx);
	return ref;
}

export async function readMediaFile(
	dataDir: string,
	id: string,
): Promise<Uint8Array> {
	if (!ID_PATTERN.test(id)) throw invalid("args", "Invalid media id");
	const data = await readFile(join(mediaDir(dataDir), id)).catch(
		() => undefined,
	);
	if (!data) throw invalid("args", "Media not found");
	return new Uint8Array(data);
}
