import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { nativeAudioClips } from "../voice-core/clips/token.ts";

const MAX_LAN_VOICE_DRAFT_BYTES = 64 * 1024;
const COMMAND_PREFIX = /^\s*[!/]/;

export interface LanVoiceDraftSelection {
	start: number;
	end: number;
}

export class LanVoiceDraftError extends Error {}
export class LanVoiceDraftConflictError extends LanVoiceDraftError {}

export class LanVoiceDraft {
	private readonly publish: (message: unknown) => void;
	private readonly sendMessage: (text: string) => void | Promise<void>;
	private text = "";
	private revision = 0;
	private sending = false;
	private readonly editor: () => ExtensionContext["ui"] | undefined;
	private mirrored = false;

	constructor(options: {
		ctx: ExtensionContext;
		syncEditor(): boolean;
		publish(message: unknown): void;
		sendMessage(text: string): void | Promise<void>;
	}) {
		this.publish = options.publish;
		this.sendMessage = options.sendMessage;
		this.editor = () =>
			options.ctx.hasUI && options.syncEditor() ? options.ctx.ui : undefined;
	}

	// Pi has no editor-change event. Poll only with a connected browser and
	// reconcile immediately before accepting any revision from that browser.
	sync(): void {
		const ui = this.editor();
		if (!ui || this.sending) return;
		const local = ui.getEditorText();
		if (local === this.text) {
			this.mirrored =
				!COMMAND_PREFIX.test(local) && nativeAudioClips(local).length > 0;
			return;
		}
		if (!this.mirrored && this.text) {
			this.mirrorToEditor();
			return;
		}
		if (
			Buffer.byteLength(local) > MAX_LAN_VOICE_DRAFT_BYTES ||
			COMMAND_PREFIX.test(local)
		) {
			this.mirrored = false;
			return;
		}
		const hasAudio = nativeAudioClips(local).length > 0;
		if (!hasAudio && !this.mirrored) return;
		this.mirrored = hasAudio;
		this.text = local;
		this.revision++;
		this.publish(this.snapshot(undefined, "update"));
	}

	private mirrorToEditor(): void {
		const ui = this.editor();
		if (!ui || COMMAND_PREFIX.test(this.text)) {
			this.mirrored = false;
			return;
		}
		const hasAudio = nativeAudioClips(this.text).length > 0;
		if (!this.mirrored && (!hasAudio || ui.getEditorText())) return;
		if (ui.getEditorText() !== this.text) ui.setEditorText(this.text);
		this.mirrored = hasAudio;
	}

	snapshot(
		sourceClientId?: string,
		reason?: "update" | "transcript" | "sent",
	): {
		type: "draft";
		text: string;
		revision: number;
		sourceClientId?: string;
		reason?: string;
	} {
		return {
			type: "draft",
			text: this.text,
			revision: this.revision,
			...(sourceClientId ? { sourceClientId } : {}),
			...(reason ? { reason } : {}),
		};
	}

	update(clientId: string, value: unknown, expectedRevision: unknown): number {
		this.assertRevision(expectedRevision);
		if (value === this.text) return this.revision;
		this.text = validatedDraft(value);
		this.mirrorToEditor();
		this.revision += 1;
		this.publish(this.snapshot(clientId, "update"));
		return this.revision;
	}

	insertTranscript(
		clientId: string,
		transcript: string,
		selection?: LanVoiceDraftSelection,
	): void {
		const clean = transcript.trim();
		if (!clean) return;
		this.sync();
		const start = boundedIndex(
			selection?.start,
			this.text.length,
			this.text.length,
		);
		const end = boundedIndex(selection?.end, this.text.length, start);
		const before = this.text.slice(0, Math.min(start, end));
		const after = this.text.slice(Math.max(start, end));
		const leftSpace = before && !/\s$/.test(before) ? " " : "";
		const rightSpace = after && !/^\s/.test(after) ? " " : "";
		this.text = validatedDraft(
			`${before}${leftSpace}${clean}${rightSpace}${after}`,
		);
		this.mirrorToEditor();
		this.revision += 1;
		this.publish(this.snapshot(clientId, "transcript"));
	}

	async send(
		clientId: string,
		value: unknown,
		expectedRevision: unknown,
	): Promise<void> {
		this.assertRevision(expectedRevision);
		if (this.sending)
			throw new LanVoiceDraftConflictError("A message is already being sent");
		const text = validatedDraft(value);
		if (!text.trim()) throw new LanVoiceDraftError("A message is required");
		const previous = this.text;
		this.text = text;
		const revision = this.revision;
		this.sending = true;
		try {
			await this.sendMessage(text);
		} finally {
			this.sending = false;
		}
		if (this.revision === revision && this.text === text) {
			this.text = "";
			const ui = this.editor();
			if (this.mirrored && ui?.getEditorText() === previous)
				ui.setEditorText("");
			this.mirrored = false;
		}
		this.revision += 1;
		this.publish({ type: "sent" });
		this.publish(this.snapshot(clientId, "sent"));
	}

	private assertRevision(value: unknown): void {
		this.sync();
		if (!Number.isInteger(value) || value !== this.revision)
			throw new LanVoiceDraftConflictError(
				"Draft changed on another device; review it and try again",
			);
	}
}

function validatedDraft(value: unknown): string {
	if (typeof value !== "string")
		throw new LanVoiceDraftError("Draft text is required");
	if (Buffer.byteLength(value) > MAX_LAN_VOICE_DRAFT_BYTES)
		throw new LanVoiceDraftError("Draft is too large");
	return value;
}

function boundedIndex(
	value: number | undefined,
	length: number,
	fallback: number,
): number {
	return typeof value === "number" &&
		Number.isInteger(value) &&
		value >= 0 &&
		value <= length
		? value
		: fallback;
}
