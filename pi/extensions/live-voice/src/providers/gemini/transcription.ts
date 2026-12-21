import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type { GeminiVoiceSection } from "../../types.ts";

function readVocabulary(): string[] {
	const path = join(getAgentDir(), "pi-live-voice-vocabulary.txt");
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch {
		throw new Error(
			`Cannot read ${path}. Create it with one term per line or turn off Custom vocabulary.`,
		);
	}
	const terms = new Set<string>();
	for (const line of text.split(/\r?\n/)) {
		const term = line.trim();
		if (!term) continue;
		terms.add(term);
		if (terms.size > 1000)
			throw new Error(
				`Gemini accepts up to 1,000 distinct terms. Shorten ${path}.`,
			);
	}
	return [...terms];
}

export function geminiInputTranscription(
	config: Pick<GeminiVoiceSection, "customVocabulary" | "smartDictation">,
	use: "conversation" | "dictation",
) {
	const terms = config.customVocabulary ? readVocabulary() : [];
	return {
		...(terms.length ? { customVocabulary: terms } : {}),
		...(use === "dictation" && config.smartDictation ? { mode: "SMART" } : {}),
	};
}
