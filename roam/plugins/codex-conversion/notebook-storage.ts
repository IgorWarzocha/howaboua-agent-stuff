import { createHash } from "node:crypto";
import {
	arr,
	BACKGROUND_CONTEXT,
	checkValue,
	map,
	obj,
	str,
	type Static,
} from "@earendil-works/pi-roam/v1";
import {
	defineDocFamily,
	type ConversationId,
	type Harness,
} from "@earendil-works/pi-roam/v1/worker";
import { type Runtime, toBytes } from "psychoscript";

// Private snapshots and immutable binding groups belong to Durable, not the
// worker's filesystem. Only a published revision/profile carries blob copies.
const Data = defineDocFamily<{ text: string }, null>({
	kind: "howaboua.pcc.notebook.data",
	version: 1,
	family: true,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	checkpointWhen: () => true,
	initial: () => ({ text: "" }),
});
const Envelope = obj({
	data: str(),
	aliases: map(str()),
	pinned: arr(str()),
	released: arr(str()),
	store: map(str()),
	blobs: map(str()),
	keys: arr(str()),
});
export type SavedKernel = Static<typeof Envelope>;
function validKernel(value: unknown): value is SavedKernel {
	return checkValue(Envelope, value) === undefined;
}
function validStore(value: unknown): value is Record<string, string> {
	return checkValue(map(str()), value) === undefined;
}
export function decodeKernel(encoded: string) {
	const value: unknown = JSON.parse(encoded);
	if (!validKernel(value)) throw new Error("Invalid Psychoscript checkpoint");
	return value;
}

const MAX_BLOB_BYTES = 128 * 1024 * 1024;
function digest(bytes: Uint8Array | string) {
	return createHash("sha256").update(bytes).digest("hex");
}

export class NotebookStorage implements Runtime.SessionStore {
	readonly #id: ConversationId;
	readonly #durable: Harness;
	readonly #key: string;
	readonly #knownKeys = new Set<string>();
	#writes = 0;
	#reads = 0;
	#bytesWritten = 0;

	constructor(durable: Harness, id: ConversationId, identity: string) {
		this.#durable = durable;
		this.#id = id;
		this.#key = digest(identity);
	}
	async #read(key: string) {
		return this.#durable.commit(
			async (tx) => (await tx.doc(Data, this.#id, key, null)).text,
			BACKGROUND_CONTEXT,
		);
	}
	async #write(key: string, text: string) {
		await this.#durable.commit(async (tx) => {
			(await tx.doc(Data, this.#id, key, null)).text = text;
		}, BACKGROUND_CONTEXT);
	}
	readCheckpoint() {
		return this.#read("session-" + this.#key);
	}
	writeCheckpoint(value: string) {
		return this.#write("session-" + this.#key, value);
	}
	async readStore() {
		const text = await this.#read("store-" + this.#key);
		if (!text) return {};
		const entries: unknown = JSON.parse(text);
		if (!validStore(entries)) throw new Error("Invalid notebook store");
		return entries;
	}
	writeStore(entries: Record<string, string>) {
		return this.#write("store-" + this.#key, JSON.stringify(entries));
	}
	async clearSession() {
		await this.#durable.commit(async (tx) => {
			for (const key of ["session-", "store-"])
				(await tx.doc(Data, this.#id, key + this.#key, null)).text = "";
		}, BACKGROUND_CONTEXT);
	}
	async put(bytes: Uint8Array) {
		if (bytes.byteLength > MAX_BLOB_BYTES)
			throw new Error("Psychoscript binding group exceeds the storage limit");
		const key = digest(bytes);
		if (!this.#knownKeys.has(key)) {
			await this.#write("blob-" + key, Buffer.from(bytes).toString("base64"));
			this.#writes++;
			this.#bytesWritten += bytes.byteLength;
			this.#knownKeys.add(key);
		}
		return key;
	}
	async get(key: string) {
		if (!/^[a-f0-9]{64}$/.test(key))
			throw new Error("Invalid Psychoscript blob key");
		const bytes = Buffer.from(await this.#read("blob-" + key), "base64");
		if (!bytes.length || digest(bytes) !== key)
			throw new Error("Missing or corrupt offloaded binding group");
		this.#knownKeys.add(key);
		this.#reads++;
		return bytes;
	}
	stats() {
		return {
			writes: this.#writes,
			reads: this.#reads,
			bytesWritten: this.#bytesWritten,
			keys: this.#knownKeys.size,
		};
	}
	async import(saved: SavedKernel) {
		for (const key of saved.keys) {
			const raw = Object.hasOwn(saved.blobs, key)
				? saved.blobs[key]
				: undefined;
			if (!raw)
				throw new Error("Missing offloaded binding in notebook snapshot");
			const bytes = Buffer.from(raw, "base64");
			if (digest(bytes) !== key) throw new Error("Corrupt notebook snapshot");
			await this.put(bytes);
		}
	}
	async portable(saved: SavedKernel) {
		const blobs: Record<string, string> = {};
		for (const key of saved.keys)
			blobs[key] = (await this.get(key)).toString("base64");
		return JSON.stringify({ ...saved, blobs });
	}
}

export function captureKernel(
	session: Runtime.Session,
	aliases: Map<string, string>,
	pinned: Set<string>,
	released: Set<string>,
	store: Record<string, string>,
): SavedKernel {
	const snapshot = session.save({ maxBytes: MAX_BLOB_BYTES });
	// Idle save permits lost placeholders that would throw only after restore.
	if (snapshot.records.some(({ t }) => t === "Lost" || t === "LostNative"))
		throw new Error(
			"Checkpoint not saved: live-only Psychoscript values or host functions cannot be restored. Release them or replace them with data and retry.",
		);
	return {
		data: Buffer.from(toBytes(snapshot)).toString("base64"),
		keys: [...(snapshot.header.session?.storeKeys ?? [])],
		aliases: Object.fromEntries(aliases),
		pinned: [...pinned].sort(),
		released: [...released].sort(),
		store,
		blobs: {},
	};
}
