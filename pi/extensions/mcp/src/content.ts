// Server output as Pi shows it to the model: long text cut, the rest saved to a file.
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type CallToolResult,
	limitMcpContent,
	type LlmContent,
	toMcpModelContent,
} from "@earendil-works/pi-mcp";

export async function saveOutput(
	data: string | Uint8Array,
	extension: string,
): Promise<string> {
	const folder = join(tmpdir(), "pi-mcp");
	await mkdir(folder, { recursive: true, mode: 0o700 });
	const path = join(folder, randomUUID() + extension);
	await writeFile(path, data, { mode: 0o600 });
	return path;
}

export async function resultContent(
	server: string,
	result: CallToolResult,
): Promise<LlmContent[]> {
	const content = await toMcpModelContent(server, result, { saveOutput });
	return (await limitMcpContent(content, saveOutput)).content;
}

export async function textContent(text: string): Promise<LlmContent[]> {
	return (await limitMcpContent([{ type: "text", text }], saveOutput)).content;
}
