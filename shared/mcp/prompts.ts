// Prompts a server offers: templates the person picks, filled in and sent as their message.
import type { McpConnection, RequestOptions } from "./connection.ts";
import { isObject } from "./protocol.ts";

interface PromptArgument {
	readonly name: string;
	readonly title: string;
	readonly description?: string;
	readonly required: boolean;
}

export interface Prompt {
	readonly name: string;
	readonly title?: string;
	readonly description?: string;
	readonly arguments: readonly PromptArgument[];
}

export async function listPrompts(
	connection: McpConnection,
	options: RequestOptions = {},
): Promise<Prompt[]> {
	if (!connection.capabilities.prompts) return [];
	const listed = await connection.list("prompts/list", "prompts", options);
	return listed.flatMap((value): Prompt[] => {
		if (!isObject(value) || typeof value["name"] !== "string") return [];
		const { name, title, description, arguments: args } = value;
		return [
			{
				name,
				...(typeof title === "string" ? { title } : {}),
				...(typeof description === "string" ? { description } : {}),
				arguments: (Array.isArray(args) ? args : []).flatMap(
					(arg: unknown): PromptArgument[] =>
						isObject(arg) && typeof arg["name"] === "string"
							? [
									{
										name: arg["name"],
										title:
											typeof arg["title"] === "string"
												? arg["title"]
												: arg["name"],
										...(typeof arg["description"] === "string"
											? { description: arg["description"] }
											: {}),
										required: arg["required"] === true,
									},
								]
							: [],
				),
			},
		];
	});
}

/** The prompt as one message of text. Turns written for the assistant keep their speaker. */
export async function promptText(
	connection: McpConnection,
	name: string,
	args: Readonly<Record<string, string>>,
	options: RequestOptions = {},
): Promise<string> {
	const { messages } = await connection.request(
		"prompts/get",
		{ name, arguments: args },
		options,
	);
	const parts = (Array.isArray(messages) ? messages : []).flatMap(
		(message: unknown): string[] => {
			if (!isObject(message) || !isObject(message["content"])) return [];
			const { type, text, resource, uri } = message["content"];
			const said =
				type === "text" && typeof text === "string"
					? text
					: type === "resource" &&
						  isObject(resource) &&
						  typeof resource["text"] === "string"
						? resource["text"]
						: type === "resource_link" && typeof uri === "string"
							? uri
							: undefined;
			if (said === undefined) return [];
			return [message["role"] === "assistant" ? `Assistant: ${said}` : said];
		},
	);
	if (parts.length === 0) throw new Error("The prompt has no text");
	return parts.join("\n\n");
}
