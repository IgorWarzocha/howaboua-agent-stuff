import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	arr,
	described,
	obj,
	opt,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { downloadFromDiscord } from "../gateway/attachments.ts";
import type { ServerEmoji } from "../server-emoji.ts";

const MAX_PICTURE_BYTES = 1024 * 1024;

/** The server's own emoji: their names, and their pictures when asked. */
export function emojiDrawerTool(
	assetsDir: string | undefined,
	available: () => readonly ServerEmoji[],
) {
	async function picture(
		{ id, name, animated, url }: ServerEmoji,
		signal?: AbortSignal,
	) {
		if (!assetsDir) throw new Error("Emoji pictures need a working folder.");
		const folder = join(assetsDir, "emoji");
		const path = join(folder, `${name}-${id}.${animated ? "gif" : "png"}`);
		if (!(await stat(path).catch(() => undefined))) {
			const bytes = await downloadFromDiscord(url, MAX_PICTURE_BYTES, signal);
			await mkdir(folder, { recursive: true, mode: 0o700 });
			await writeFile(path, bytes, { mode: 0o600 });
		}
		return path;
	}
	return defineTool({
		name: "emoji_drawer",
		direct: true,
		scope: "main",
		description: assetsDir
			? "This server’s own emoji. {} lists their names, look saves pictures you can open"
			: "This server’s own emoji. {} lists their names",
		parameters: obj({
			look: opt(
				described(arr(str({ max: 34 }), { min: 1, max: 20 }), "Emoji names"),
			),
		}),
		structuredOutputSchema: unknown(),
		replay: "safe",
		async execute({ look }, _api, context) {
			const emoji = available();
			if (!look) {
				const servers = Map.groupBy(emoji, ({ server }) => server);
				const listed = [...servers].map(([server, items]) => ({
					server,
					emoji: items.map(({ name }) => `:${name}:`),
				}));
				const text = listed
					.map((item) => `${item.server}: ${item.emoji.join(" ")}`)
					.join("\n");
				return {
					output: [{ type: "text", text: text || "No emoji of its own yet." }],
					structuredOutput: listed,
				};
			}
			const pictures = await Promise.all(
				look.map(async (written) => {
					const name = written.replaceAll(":", "");
					const found = emoji.find((item) => item.name === name);
					if (!found) return { name, problem: "Not on this server" };
					try {
						return { name, path: await picture(found, context.abortSignal) };
					} catch (error) {
						context.abortSignal?.throwIfAborted();
						return {
							name,
							problem: error instanceof Error ? error.message : "No picture",
						};
					}
				}),
			);
			return {
				output: [
					{
						type: "text",
						text: pictures
							.map((item) => `:${item.name}: ${item.path ?? item.problem}`)
							.join("\n"),
					},
				],
				structuredOutput: pictures,
			};
		},
	});
}
