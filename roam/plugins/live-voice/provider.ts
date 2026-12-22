import type { VoiceAuth } from "./auth.ts";
import type { VoiceEvent } from "./contract.ts";
import type { RecordingSubject } from "./recording-mention.ts";
import type { VoiceSettings } from "./settings.ts";
import type { VoiceToolbox } from "./tools.ts";
import type { Usage } from "@earendil-works/pi-roam/v1/worker";

export type VoiceContext = {
	settings: VoiceSettings;
	auth: VoiceAuth;
	refreshAuth: () => Promise<VoiceAuth>;
	signal: AbortSignal;
	instructions: string;
	context: string;
	/** The caller was passed here from another conversation. */
	arrived: boolean;
	tools: VoiceToolbox;
	offer?: string;
	/** `spoken`: what the caller asked, when `task` wraps it for the model. */
	delegate: (
		task: string,
		delegationId?: string,
		spoken?: string,
	) => Promise<string>;
	said: (role: "user" | "assistant", text: string) => void;
	/** Whether Pi has a spoken request in hand. */
	working: () => boolean;
	/** Gives Pi speech that no request carried. */
	overheard: (text: string) => void;
	spent: (model: string, usage: Usage) => void;
	emit: (event: VoiceEvent) => void;
	drain: () => Promise<void>;
	end: (error?: Error, partial?: string) => void;
};
export type VoiceSession = {
	audio: (pcm: Buffer) => void;
	data?: (data: string) => void;
	mute?: (muted: boolean) => void;
	/** Something the caller should hear about now. */
	announce?: (text: string) => void;
	/** What Pi said, and a summary of its thinking, before using a tool. */
	progress?: (text: string, reasoning: string) => void;
	background?: (text: string) => void;
	outcome?: (text: string, delegationId?: string) => void;
	busy?: (busy: boolean) => void;
	finish?: () => Promise<{ text: string; recording?: RecordingSubject }>;
	close: () => void | Promise<void>;
};
