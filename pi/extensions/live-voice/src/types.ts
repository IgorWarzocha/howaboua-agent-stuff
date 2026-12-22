import type { VoiceHandoffChannel } from "./voice-core/handoff-contract.ts";
export type { VoiceHandoffChannel };
import type {
	ExtensionAPI,
	ExtensionContext,
	Theme,
} from "@earendil-works/pi-coding-agent";
import type { SettingItem } from "@earendil-works/pi-tui";
import type {
	LanVoiceProviderBridge,
	UnifiedLanControllerHandle,
	UnifiedLanStatus,
} from "./lan/bridge.ts";

import type {
	VoiceProviderId,
	NativeAudioSection,
	VoiceContextSection,
	OpenAIVoiceSection,
	GeminiVoiceSection,
	GrokVoiceSection,
} from "./voice-core/settings.ts";
export {
	VOICE_PROVIDERS,
	type VoiceProviderId,
	VOICE_PROVIDER_LABELS,
	OPENAI_VOICE_MODELS,
	type OpenAIVoiceModel,
	OPENAI_VOICE_MODEL_OPTIONS,
	OPENAI_LIVE_VOICES,
	OPENAI_SPEECH_EAGERNESS_LEVELS,
	OPENAI_REALTIME_VOICES,
	type OpenAIRealtimeVoice,
	OPENAI_V3_VOICES,
	type OpenAIV3Voice,
	OPENAI_VOICE_CHOICES,
	VOICE_CONTEXT_REASONING_LEVELS,
	type VoiceContextReasoning,
	type VoiceContextSection,
	type VoiceContextModel,
	type OpenAIContextModelSetting,
	type OpenAIVoiceSection,
	GROK_VOICES,
	GROK_MODELS,
	GROK_SPEEDS,
	type GrokVoiceSection,
	GEMINI_LIVE_MODEL,
	GEMINI_TRANSCRIBE_MODEL,
	GEMINI_VOICE_AUDITION_URL,
	GEMINI_THINKING_LEVELS,
	GEMINI_ACTIVITY_DETECTION,
	GEMINI_SPEECH_START_SENSITIVITIES,
	GEMINI_SPEECH_END_SENSITIVITIES,
	GEMINI_ACTIVITY_HANDLING,
	GEMINI_TURN_COVERAGE,
	type GeminiVoiceSection,
	type NativeAudioSection,
} from "./voice-core/settings.ts";

export type VoiceAudioTransport = "webrtc" | "pcm24";

type DictationShortcutMode = "push" | "toggle";

export interface VoiceShortcutsConfig {
	clips: string;
	voice: string;
	dictation: string;
	dictationMode: DictationShortcutMode;
	mute: string;
	server: string;
}

export interface VoiceLanSection {
	customWebApp: boolean;
	customWebAppPath?: string | undefined;
	port?: number | undefined;
}

export interface VoiceConfig {
	nativeAudio: NativeAudioSection;
	provider: VoiceProviderId;
	shortcuts: VoiceShortcutsConfig;
	lan: VoiceLanSection;
	context: VoiceContextSection;
	openai: OpenAIVoiceSection;
	grok: GrokVoiceSection;
	gemini: GeminiVoiceSection;
}

export interface RealtimeVoicePromptReport {
	id: string;
	active: boolean;
	prompt: string;
}

export interface TransferredVoiceControls {
	readonly inputMuted: boolean;
	setInputMuted(muted: boolean): void;
	stop(): Promise<void>;
	stopCall?(): Promise<void>;
	startCall?(): Promise<void>;
	sendText(text: string): Promise<void>;
	rpc(body: Record<string, unknown>): Promise<unknown>;
	onSessionEvent(listener: (event: string, data: unknown) => void): () => void;
}

export interface VoiceLanServiceStatus {
	running: boolean;
	urls: string[];
}

export type VoiceRemoteAppUpdate =
	| { state: unknown; event?: never; data?: never }
	| { event: string; data: unknown; state?: never };

export interface VoiceRemoteAppProvider {
	id: string;
	root: string;
	snapshot(): unknown;
	subscribe(listener: (update: VoiceRemoteAppUpdate) => void): () => void;
}

export interface VoiceRemoteAppMessage {
	type: "app.event" | "app.state";
	app: string;
	event?: string | undefined;
	data: unknown;
}

export interface VoiceRemoteStaticAsset {
	contentType: string;
	path: string;
}

export type VoiceRemoteAppRoute =
	| { kind: "none" }
	| { kind: "missing" }
	| { kind: "redirect"; location: string }
	| { kind: "asset"; asset: VoiceRemoteStaticAsset };

export interface VoiceRemoteAppsHost {
	apps(): Array<{ id: string; path: string }>;
	route(path: string): VoiceRemoteAppRoute;
	snapshot(): VoiceRemoteAppMessage | undefined;
	onMessage(listener: (message: VoiceRemoteAppMessage) => void): () => void;
}

export type VoiceShortcutAction =
	| "voice"
	| "dictate-toggle"
	| "dictate-start"
	| "dictate-finish"
	| "mute";

export type VoicePiEventName =
	| "session_start"
	| "session_tree"
	| "session_shutdown"
	| "session_info_changed"
	| "session_before_compact"
	| "session_compact"
	| "input"
	| "agent_start"
	| "agent_end"
	| "agent_settled"
	| "turn_start"
	| "turn_end"
	| "message_start"
	| "message_update"
	| "message_end"
	| "tool_call"
	| "tool_result"
	| "tool_execution_start"
	| "tool_execution_update"
	| "tool_execution_end"
	| "model_select"
	| "thinking_level_select"
	| "ui_prompt_start"
	| "ui_prompt_end";

export interface VoiceProviderRuntimeDeps {
	pi: ExtensionAPI;
	getGlobalConfig(): VoiceConfig;
	getEffectiveConfig(ctx?: ExtensionContext): VoiceConfig;
	writeGlobalConfig(
		config: VoiceConfig,
	): { ok: true } | { ok: false; error: string };
	getConfigPath(): string;
	getContext(): ExtensionContext | undefined;
	remoteApps: VoiceRemoteAppsHost;
	lan: UnifiedLanControllerHandle;
}

export interface VoiceProviderRuntime {
	readonly provider: VoiceProviderId;
	readonly audioTransport: VoiceAudioTransport;
	createLanBridge(): LanVoiceProviderBridge;
	handleLocal(ctx: ExtensionContext): Promise<void>;
	handleDictate(ctx: ExtensionContext): Promise<void>;
	handleCancel(ctx: ExtensionContext): Promise<void>;
	handleMute(ctx: ExtensionContext): Promise<void> | void;
	handleStop(ctx: ExtensionContext): Promise<void>;
	handleSetup(ctx: ExtensionContext): Promise<void>;
	handleShortcut(
		action: VoiceShortcutAction,
		ctx: ExtensionContext,
	): Promise<void>;
	handleTerminalInput?(
		data: string,
		ctx: ExtensionContext,
	): { consume?: boolean } | undefined;
	handlePromptAnnouncement(report: RealtimeVoicePromptReport): void;
	handlePiEvent(
		eventName: VoicePiEventName,
		event: unknown,
		ctx: ExtensionContext,
	): Promise<void> | void;
	handoffStatus(): { active: boolean; busy: boolean };
	handoffDepart(channel: VoiceHandoffChannel): Promise<void>;
	handoffArrive(
		channel: VoiceHandoffChannel,
		continuity: string,
	): Promise<void>;
	isBusy(): boolean;
	isActive(): boolean;
	formatStatus(config: VoiceConfig): string;
	dispose(): Promise<void>;
}

export type VoiceSettingsTab =
	| "Voice"
	| "Context"
	| "LAN / Tools"
	| "Shortcuts"
	| "Help";

export interface ProviderSettingField extends SettingItem {
	tab: "Voice" | "Context" | "LAN / Tools";
	rebuildOnChange?: boolean | undefined;
	apply?(
		value: string,
		config: VoiceConfig,
	): VoiceConfig | Promise<VoiceConfig | undefined> | undefined;
}

export interface ProviderSettingsContext {
	pi: ExtensionAPI;
	ctx: ExtensionContext;
	theme: Theme;
	tui: { requestRender(): void };
	getConfig(): VoiceConfig;
	saveConfig(next: VoiceConfig): boolean;
	reportError(error: unknown): void;
	setInSubmenu(inSubmenu: boolean): void;
	getRuntimeIfLoaded(): VoiceProviderRuntime | undefined;
	ensureRuntime(): Promise<VoiceProviderRuntime>;
	getLanStatus(): UnifiedLanStatus;
	setLanEnabled(enabled: boolean): Promise<UnifiedLanStatus>;
}

export interface ProviderSettingsDescriptor {
	readonly provider: VoiceProviderId;
	readonly label: string;
	readonly subtitle: string;
	buildFields(
		config: VoiceConfig,
		context: ProviderSettingsContext,
	): ProviderSettingField[];
	buildToolsSummary?(context: ProviderSettingsContext): string[];
	buildDetails?(
		config: VoiceConfig,
		context: ProviderSettingsContext,
	): string[];
	buildHelpLines(
		config: VoiceConfig,
		context: ProviderSettingsContext,
	): string[];
}

export interface HostSettingsIdentity {
	provider: VoiceProviderId;
	configPath: string;
}

export interface HostSettingsModelEntry {
	provider: string;
	modelId: string;
}

export interface HostSettingsOptions {
	/** Use the host Pi SDK's getAgentDir(), never a project directory. */
	agentDir: string;
	/** Host Pi model registry's available catalog. */
	models: HostSettingsModelEntry[];
	/** Provider slice to inspect or patch; defaults to the configured active provider. */
	provider?: VoiceProviderId | undefined;
	patch?: Record<string, unknown> | undefined;
	/** Required for writes; echo the identity from the last read. */
	identity?: HostSettingsIdentity | undefined;
}

export interface HostSettingsResult {
	config: Record<string, unknown>;
	scope: "Global";
	identity: HostSettingsIdentity;
	activeProvider?: VoiceProviderId | undefined;
	[catalogKey: string]: unknown;
}
