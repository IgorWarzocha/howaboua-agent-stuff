// Reads a pet as ChatGPT and Codex keep it: a folder with `pet.json` and its sheet.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { HarnessTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { HubCalls } from "../hub.ts";
import { isSheet } from "../pet.ts";
import { NO_PET } from "../tool-copy.ts";

type Env = NonNullable<
	Parameters<NonNullable<HarnessTool["execute"]>>[1]["env"]
>;
const MOST_BYTES = 8 * 1024 * 1024;
/** A call to the server holds less than a megabyte. */
const PART = 512 * 1024;

const text = (bytes: Buffer, from: number, to: number) =>
	bytes.toString("latin1", from, to);
/** Of a PNG or WebP. */
function sizeOf(bytes: Buffer) {
	if (bytes.length < 30) return;
	if (text(bytes, 1, 4) === "PNG")
		return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
	if (text(bytes, 0, 4) !== "RIFF" || text(bytes, 8, 12) !== "WEBP") return;
	switch (text(bytes, 12, 16)) {
		case "VP8X":
			return {
				width: bytes.readUIntLE(24, 3) + 1,
				height: bytes.readUIntLE(27, 3) + 1,
			};
		case "VP8L": {
			const bits = bytes.readUInt32LE(21);
			return {
				width: (bits & 0x3fff) + 1,
				height: ((bits >>> 14) & 0x3fff) + 1,
			};
		}
	}
	return;
}

/** Whether a picture is a sheet by itself. */
export const isPetSheet = (bytes: Buffer) => {
	const size = sizeOf(bytes);
	return !!size && isSheet(size);
};

async function read(path: string, env: Env, context: Context) {
	const found = await env.readBinaryFile(path, context);
	return found.ok ? Buffer.from(found.value) : undefined;
}

/** The sheet in a pet's folder. */
export async function sheetIn(folder: string, env: Env, context: Context) {
	const at = folder.replace(/\/+$/, "");
	const about = await read(`${at}/pet.json`, env, context);
	if (!about) throw new Error(NO_PET);
	const { spritesheetPath = "spritesheet.webp" } = JSON.parse(
		about.toString(),
	) as { spritesheetPath?: string };
	if (/^\/|\\|(^|\/)\.\.(\/|$)/.test(spritesheetPath)) throw new Error(NO_PET);
	const sheet = await read(`${at}/${spritesheetPath}`, env, context);
	if (!sheet || !isPetSheet(sheet)) throw new Error(NO_PET);
	return sheet;
}

/** Answers what the bot's picture is then. */
export async function keepPet(sheet: Buffer, hub: HubCalls, context: Context) {
	if (sheet.length > MOST_BYTES) throw new Error(NO_PET);
	let kept = "";
	for (let at = 0; at < sheet.length; at += PART)
		kept = await hub.pet(
			{
				data: sheet.subarray(at, at + PART).toString("base64"),
				first: at === 0,
				last: at + PART >= sheet.length,
			},
			context,
		);
	return kept;
}
