const MAX_CACHED_BLOBS = 120;

const idle = new Map<string, string>();
const active = new Map<string, { users: number; url: string | undefined }>();
const inflight = new Map<string, Promise<string>>();

export function getCachedMediaUrl(id: string): string | undefined {
	return active.get(id)?.url ?? idle.get(id);
}

export function retainMedia(id: string) {
	let entry = active.get(id);
	if (!entry) {
		entry = { users: 0, url: idle.get(id) };
		idle.delete(id);
		active.set(id, entry);
	}
	entry.users++;
	return () => {
		if (--entry.users > 0) return;
		active.delete(id);
		if (entry.url) storeBlobUrl(id, entry.url);
	};
}

function storeBlobUrl(id: string, url: string) {
	// A fetch may finish after its last consumer has gone away.
	const entry = active.get(id);
	if (entry) {
		entry.url = url;
		return;
	}
	idle.set(id, url);
	while (idle.size > MAX_CACHED_BLOBS) {
		const oldest = idle.entries().next();
		if (oldest.done) break;
		const [oldId, oldUrl] = oldest.value;
		idle.delete(oldId);
		URL.revokeObjectURL(oldUrl);
	}
}

export async function loadMediaUrl(
	id: string,
	mime: string,
	fetcher: () => Promise<Uint8Array>,
): Promise<string> {
	const hit = getCachedMediaUrl(id);
	if (hit) return hit;
	const pending = inflight.get(id);
	if (pending) return pending;
	const promise = fetcher()
		.then((bytes) => {
			const url = URL.createObjectURL(
				new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }),
			);
			storeBlobUrl(id, url);
			return url;
		})
		.finally(() => {
			inflight.delete(id);
		});
	inflight.set(id, promise);
	return promise;
}
