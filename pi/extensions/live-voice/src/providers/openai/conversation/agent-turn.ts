import type { AssistantMessage } from "@earendil-works/pi-ai";
import type {
	RealtimeDelegationHandoff,
	RealtimePiInputBehavior,
} from "../../../voice-core/openai/handoff.ts";

interface AgentTurnCallbacks {
	completedOutputs(): number;
	hasPendingOutput(): boolean;
	onListening(): void;
	onEndCall(): void;
}

/** Routes Pi output and owns public Realtime end-of-call playback. */
export class ConversationAgentTurn {
	private readonly handoff: RealtimeDelegationHandoff;
	private readonly callbacks: AgentTurnCallbacks;
	private ending = false;
	private endingOutput = 0;

	constructor(
		handoff: RealtimeDelegationHandoff,
		callbacks: AgentTurnCallbacks,
	) {
		this.handoff = handoff;
		this.callbacks = callbacks;
	}

	get isEnding(): boolean {
		return this.ending;
	}

	get finalOutputTarget(): number {
		return this.endingOutput;
	}

	requestEnd(): void {
		if (this.ending) return;
		this.ending = true;
		this.endingOutput = this.callbacks.completedOutputs() + 1;
		this.handoff.clear();
		this.callbacks.onEndCall();
	}

	interruptEnding(): void {
		this.ending = false;
	}

	activateDelegation(id: string): void {
		this.handoff.activate(id);
	}

	agentStarted(): void {
		this.handoff.agentStarted();
	}

	piInput(
		input: unknown,
		streamingBehavior?: RealtimePiInputBehavior,
	): boolean {
		return this.handoff.piInput(input, streamingBehavior);
	}

	piUserMessage(message: unknown): boolean {
		return this.handoff.piUserMessage(message);
	}

	streamAgentDelta(delta: string): void {
		if (!this.ending) this.handoff.stream(delta);
	}

	resumeAgentWork(): void {
		if (!this.ending) this.handoff.flushProgress();
	}

	agentProgress(content: string, reasoningSummary?: string): void {
		if (!this.ending) this.handoff.progress(content, reasoningSummary);
	}

	agentResult(
		content: string,
		stopReason: AssistantMessage["stopReason"],
	): void {
		if (this.ending) return;
		if (stopReason !== "stop") {
			this.handoff.progress(content);
			return;
		}
		this.handoff.result(content);
	}

	settleAgentTurn(): void {
		if (this.ending) {
			this.handoff.clear();
			return;
		}
		this.handoff.settle();
		if (!this.callbacks.hasPendingOutput()) this.callbacks.onListening();
	}
}
