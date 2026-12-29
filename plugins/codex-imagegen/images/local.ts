import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { MAX_IMAGE_BYTES } from "../shared/request.ts";

function unwrap<T, E>(
	result: { ok: true; value: T } | { ok: false; error: E },
): T {
	if (!result.ok) throw result.error;
	return result.value;
}

export async function readLocalImage(
	value: string,
	env: ExecutionEnv,
	context: Context,
): Promise<Uint8Array> {
	const path = unwrap(
		await env.canonicalPath(
			unwrap(await env.absolutePath(value, context)),
			context,
		),
	);
	const info = unwrap(await env.fileInfo(path, context));
	if (info.kind !== "file")
		throw new Error(`edit image is not a file: ${value}`);
	if (info.size > MAX_IMAGE_BYTES)
		throw new Error(`edit image exceeds ${MAX_IMAGE_BYTES} bytes: ${value}`);
	return unwrap(await env.readBinaryFile(path, context));
}
