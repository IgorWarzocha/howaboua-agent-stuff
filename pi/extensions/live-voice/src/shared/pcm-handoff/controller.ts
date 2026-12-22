import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { PcmHandoffCapture } from "../../voice-core/pcm-handoff/departure.ts";
import type { RealtimeAudio } from "../../voice-core/pcm-audio.ts";

interface PcmHandoffState {
	status: string;
	muted: boolean;
	piBusy: boolean;
}

export interface PcmHandoffController<
	Config,
	Prepared extends { context: string },
> {
	onHandoffState: ((state: PcmHandoffState) => void) | undefined;
	state(): PcmHandoffState;
	reserveHandoffArrival(): { signal: AbortSignal; release(): void };
	captureHandoffAudio(): PcmHandoffCapture;
	prepareHandoff(
		ctx: ExtensionContext,
		config: Config,
		signal: AbortSignal,
	): Promise<Prepared>;
	start(
		ctx: ExtensionContext,
		config: Config,
		audio: RealtimeAudio,
		arrival: {
			prepared: Prepared;
			alternateVoice: boolean;
			inputMuted: boolean;
			signal: AbortSignal;
		},
	): Promise<void>;
	stopWithAudio(audio: RealtimeAudio): Promise<void>;
	mute(muted: boolean): void;
	sendText(ctx: ExtensionContext, text: string): Promise<void>;
}
