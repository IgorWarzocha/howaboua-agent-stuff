// The servers' prompts as commands, `/<server>:<prompt>`.
import type {
	ExtensionAPI,
	ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import type { McpConnection } from "./shared/connection.ts";
import { errorMessage } from "./shared/protocol.ts";
import { follow } from "./shared/subscriptions.ts";
import { listPrompts, type Prompt, promptText } from "./shared/prompts.ts";

export class PromptCommands {
	readonly #pi: ExtensionAPI;
	/** Commands stay registered once made. What they do follows the server. */
	readonly #prompts = new Map<
		string,
		{ readonly connection: McpConnection; readonly prompt: Prompt }
	>();
	readonly #registered = new Set<string>();

	constructor(pi: ExtensionAPI) {
		this.#pi = pi;
	}

	attach(connection: McpConnection): void {
		if (!connection.capabilities.prompts) return;
		const refresh = () => void this.#refresh(connection).catch(() => undefined);
		connection.onNotification("notifications/prompts/list_changed", refresh);
		refresh();
		if (connection.capabilities.prompts.listChanged)
			void follow(
				connection,
				{ promptsListChanged: true },
				connection.closed,
				refresh,
			);
	}

	async #refresh(connection: McpConnection): Promise<void> {
		const prompts = await listPrompts(connection);
		for (const [command, known] of this.#prompts)
			if (known.connection.server === connection.server)
				this.#prompts.delete(command);
		for (const prompt of prompts) {
			const command = `${connection.server}:${prompt.name.replaceAll(/\s+/g, "-")}`;
			this.#prompts.set(command, { connection, prompt });
			if (this.#registered.has(command)) continue;
			this.#registered.add(command);
			this.#pi.registerCommand(command, {
				description:
					prompt.description ??
					prompt.title ??
					`Prompt from ${connection.server}`,
				handler: async (typed, ctx) => {
					const current = this.#prompts.get(command);
					if (!current) {
						ctx.ui.notify(`/${command} is no longer offered`, "warning");
						return;
					}
					try {
						await this.#send(current.connection, current.prompt, typed, ctx);
					} catch (error) {
						ctx.ui.notify(errorMessage(error), "error");
					}
				},
			});
		}
	}

	async #send(
		connection: McpConnection,
		prompt: Prompt,
		typed: string,
		ctx: ExtensionCommandContext,
	): Promise<void> {
		const args: Record<string, string> = {};
		const [first] = prompt.arguments;
		// Typed text fills the first argument. The others are asked for.
		if (first && typed.trim()) args[first.name] = typed.trim();
		for (const argument of prompt.arguments) {
			if (args[argument.name] !== undefined) continue;
			const value = await ctx.ui.input(
				`${argument.title}${argument.required ? "" : " (optional)"}${argument.description ? `: ${argument.description}` : ""}`,
			);
			if (value === undefined) return;
			if (value) args[argument.name] = value;
			else if (argument.required)
				throw new Error(`${argument.title} is required`);
		}
		this.#pi.sendUserMessage(await promptText(connection, prompt.name, args), {
			deliverAs: "followUp",
		});
	}
}
