import type { GrokVoiceSection } from "../../settings.ts";
import { VOICE_TOOLS } from "../prompt.ts";

export type GrokSessionConfig = Pick<
	GrokVoiceSection,
	"voice" | "speed" | "language" | "reasoning" | "silenceSeconds" | "webSearch"
>;

export interface GrokFunction {
	type: "function";
	name: string;
	description: string;
	parameters: unknown;
}

export function sessionConfiguration(
	config: GrokSessionConfig,
	tools: readonly GrokFunction[],
	instructions: string,
): Record<string, unknown> {
	return {
		instructions,
		voice: config.voice,
		tools: [
			...VOICE_TOOLS,
			...tools,
			...(config.webSearch ? [{ type: "web_search" }] : []),
		],
		tool_choice: "auto",
		reasoning: { effort: config.reasoning },
		audio: {
			input: {
				format: { type: "audio/pcm", rate: 24000 },
				...(config.language === "auto"
					? {}
					: { transcription: { language_hint: config.language } }),
			},
			output: {
				format: { type: "audio/pcm", rate: 24000 },
				speed: config.speed,
			},
		},
	};
}

export function effectiveSessionConfiguration(
	configuration: Record<string, unknown>,
	muted: boolean,
	piBusy: boolean,
	silenceSeconds: number,
): Record<string, unknown> {
	return {
		...configuration,
		turn_detection: {
			type: "server_vad",
			idle_timeout_ms:
				!muted && !piBusy && silenceSeconds ? silenceSeconds * 1000 : null,
		},
	};
}
