// The sheets of animated bots: files beside Roam's own data. Pages ask for them over their own connection: Roam has no
// cookies, so a plain address couldn't tell who is asking.
import { createHash } from "node:crypto";
import {
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { invalid, type SessionId } from "@earendil-works/pi-roam/v1";
import { petFace } from "../pet.ts";
import { NO_PET } from "../tool-copy.ts";

const MOST_BYTES = 8 * 1024 * 1024;
/** Nobody has it as their picture yet right after it came. */
const NEW_MS = 24 * 3_600_000;
const NAME = /^[a-f0-9]{64}$/;
const folder = (dataDir: string) => join(dataDir, "bots", "pets");
const arriving = new Map<SessionId, Buffer[]>();

/** Takes a sheet in parts. The last one answers what the bot's picture is then. */
export async function takePet(
	session: SessionId,
	{ data, first, last }: { data: string; first: boolean; last: boolean },
	dataDir: string,
	faces: readonly string[],
) {
	const parts = first ? [] : (arriving.get(session) ?? []);
	parts.push(Buffer.from(data, "base64"));
	arriving.set(session, parts);
	if (parts.reduce((sum, { length }) => sum + length, 0) > MOST_BYTES) {
		arriving.delete(session);
		throw invalid("args", NO_PET);
	}
	if (!last) return "";
	arriving.delete(session);
	const sheet = Buffer.concat(parts);
	const name = createHash("sha256").update(sheet).digest("hex");
	const at = folder(dataDir);
	await mkdir(at, { recursive: true, mode: 0o700 });
	await writeFile(join(at, `${name}.new`), sheet, { mode: 0o600 });
	await rename(join(at, `${name}.new`), join(at, name));
	for (const other of await readdir(at)) {
		if (other === name || faces.includes(petFace(other))) continue;
		const { mtimeMs } = await stat(join(at, other));
		if (Date.now() - mtimeMs > NEW_MS) await rm(join(at, other));
	}
	return petFace(name);
}

export async function readPet(name: string, dataDir: string) {
	const sheet = NAME.test(name)
		? await readFile(join(folder(dataDir), name)).catch(() => undefined)
		: undefined;
	if (!sheet) throw invalid("args", "That picture is gone");
	return new Uint8Array(sheet);
}
