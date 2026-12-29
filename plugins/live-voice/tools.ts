import {
	checkValue,
	type JsonValue,
	type Schema,
	type SessionId,
	type Static,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { voicePlugin } from "./plugin.ts";
import type { VoiceSettings } from "./settings.ts";

type Provider = VoiceSettings["provider"];

/** Who is on the call, and where. `signal` ends with the call. */
export type VoiceToolCall = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly person: string;
	readonly signal: AbortSignal;
};

/** A function the voice model runs itself, without asking Pi. */
export type VoiceTool = {
	readonly name: string;
	readonly description: string;
	readonly parameters: Schema<JsonValue>;
	/** Left out: every provider that takes functions. */
	readonly providers?: readonly Provider[];
	readonly execute: (
		args: JsonValue,
		call: VoiceToolCall,
	) => JsonValue | Promise<JsonValue>;
};

/** Tools for calls. Contribute to it on the session worker. */
export const VoiceTools = voicePlugin.registry<
	readonly VoiceTool[],
	readonly VoiceTool[]
>("tools", { version: 1 });

/** Types a tool's arguments by its parameters. */
export function voiceTool<R extends JsonValue>(
	tool: Omit<VoiceTool, "parameters" | "execute"> & {
		readonly parameters: Schema<R>;
		readonly execute: (
			args: R,
			call: VoiceToolCall,
		) => JsonValue | Promise<JsonValue>;
	},
): VoiceTool {
	// `toolbox` checks arguments against `parameters` before this runs.
	return tool as unknown as VoiceTool;
}

const RESERVED = {
	openai: ["send_task", "end_call", "web_search"],
	grok: [
		"send_task",
		"end_the_call",
		"stay_quiet",
		"work_landed",
		"web_search",
	],
	gemini: ["send_task", "end_the_call"],
} satisfies Record<Provider, string[]>;

/** Why `tool` can't be offered, or undefined. */
export function voiceToolProblem(
	tool: VoiceTool,
	others: readonly VoiceTool[],
) {
	if (!/^[A-Za-z0-9_-]{1,64}$/.test(tool.name))
		return "Voice tool names need 1 to 64 letters, digits, underscores or hyphens";
	const providers = tool.providers ?? (["openai", "grok", "gemini"] as const);
	if (providers.some((provider) => RESERVED[provider].includes(tool.name)))
		return "Voice tool name is reserved: " + tool.name;
	if (others.some(({ name }) => name === tool.name))
		return "Voice tool name is taken: " + tool.name;
	return undefined;
}

export type VoiceToolbox = ReturnType<typeof toolbox>;

/** The tools one call offers, fixed when it starts. */
export function toolbox(
	tools: readonly VoiceTool[],
	provider: Provider,
	call: VoiceToolCall,
) {
	const offered = new Map(
		tools
			.filter(({ providers }) => !providers || providers.includes(provider))
			.map((tool) => [tool.name, tool]),
	);
	return {
		definitions: [...offered.values()].map(
			({ name, description, parameters }) => ({
				name,
				description,
				parameters: parameters as Static<typeof parameters> & object,
			}),
		),
		async execute(
			name: string,
			args: unknown,
			_callId: string,
			signal: AbortSignal,
		): Promise<JsonValue> {
			const tool = offered.get(name);
			if (!tool) throw new Error("Unknown voice tool: " + name);
			const problem = checkValue(tool.parameters, args);
			if (problem) throw new Error("Invalid arguments " + String(problem));
			const ended = AbortSignal.any([call.signal, signal]);
			ended.throwIfAborted();
			const stopped = Promise.withResolvers<never>();
			const stop = () => stopped.reject(ended.reason);
			ended.addEventListener("abort", stop, { once: true });
			try {
				return await Promise.race([
					tool.execute(args as JsonValue, { ...call, signal: ended }),
					stopped.promise,
				]);
			} finally {
				ended.removeEventListener("abort", stop);
			}
		},
	};
}
