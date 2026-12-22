import type { VoiceAuth } from "./auth.ts";
import type { VoiceEvent } from "./contract.ts";
import type { VoiceSettings } from "./settings.ts";

export type VoiceContext = {
	settings: VoiceSettings;
	auth: VoiceAuth;
	refreshAuth: () => Promise<VoiceAuth>;
	signal: AbortSignal;
	instructions: string;
	context: string;
	offer?: string;
	delegate: (task: string, delegationId?: string) => Promise<string>;
	emit: (event: VoiceEvent) => void;
	drain: () => Promise<void>;
	end: (error?: Error, partial?: string) => void;
};
export type VoiceSession = {
	audio: (pcm: Buffer) => void;
	data?: (data: string) => void;
	mute?: (muted: boolean) => void;
	speakProgress?: (text: string) => void;
	background?: (text: string) => void;
	outcome?: (text: string, delegationId?: string) => void;
	busy?: (busy: boolean) => void;
	finish?: () => Promise<string>;
	close: () => void | Promise<void>;
};
