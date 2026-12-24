import type { CodexToolAudioItem } from "./codex-audio/tool-details.ts";

export interface AudiogenAuth {
	token: string;
	accountId: string;
}

export type AudiogenAction =
	| "generate"
	| "extend"
	| "result"
	| "list"
	| "voices"
	| "voice"
	| "create_voice";

export interface ProvidedFilePayload {
	file_id: string;
	download_url: string;
	file_name?: string | null | undefined;
	mime_type?: string | null | undefined;
}

export interface AudiogenHost {
	readonly defaultOutputDir: string;
	readonly loginMessage: string;
	readonly attachAudio?: boolean | undefined;
	readonly fetch?: typeof fetch | undefined;
	getAuth(): Promise<AudiogenAuth>;
	readFile(path: string, signal?: AbortSignal): Promise<Uint8Array>;
	writeFile(
		path: string,
		data: Uint8Array,
		signal?: AbortSignal,
	): Promise<string>;
	exists(path: string, signal?: AbortSignal): Promise<boolean>;
}

export interface AudiogenRunResult {
	text: string;
	paths: string[];
	taskId?: string | undefined;
	voiceId?: string | undefined;
	audioItems: CodexToolAudioItem[];
}
