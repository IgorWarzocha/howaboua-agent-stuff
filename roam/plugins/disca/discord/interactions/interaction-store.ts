import { randomBytes } from "node:crypto";

export type DiscordInteractionAction =
	| { type: "prompt"; prompt: string }
	| {
			type: "modal";
			title: string;
			label: string;
			prompt: string;
			placeholder?: string | undefined;
			required: boolean;
	  }
	| { type: "select"; options: Readonly<Record<string, string>> };

const INTERACTION_TTL_MS = 7 * 24 * 60 * 60 * 1_000;
const MAX_CONTROLS = 4_096;
const MAX_ACTION_CODE_UNITS = 64 * 1024;
const MAX_STORED_CODE_UNITS = 4 * 1024 * 1024;

interface StoredControl {
	channelId: string;
	messageId?: string;
	expires: number;
	action: string;
}

/** A control is visible only to the connection, channel and message that issued it. */
export class DiscordInteractionStore {
	private readonly controls = new Map<string, StoredControl>();
	private storedCodeUnits = 0;
	private closed = false;

	create(channelId: string, action: DiscordInteractionAction): string {
		if (this.closed) throw new Error("Discord controls are closed.");
		const serialized = JSON.stringify(action);
		if (serialized.length > MAX_ACTION_CODE_UNITS)
			throw new Error("Discord control action is too large.");

		const now = Date.now();
		// Map insertion order gives us oldest-first expiry and eviction without a second index.
		for (const [token, control] of this.controls) {
			if (
				control.expires > now &&
				this.controls.size < MAX_CONTROLS &&
				this.storedCodeUnits + serialized.length <= MAX_STORED_CODE_UNITS
			)
				break;
			this.remove(token, control);
		}
		let token: string;
		do {
			token = randomBytes(12).toString("base64url");
		} while (this.controls.has(token));
		this.controls.set(token, {
			channelId,
			expires: now + INTERACTION_TTL_MS,
			action: serialized,
		});
		this.storedCodeUnits += serialized.length;
		return token;
	}

	attach(tokens: string[], messageId: string): void {
		for (const token of tokens) {
			const control = this.controls.get(token);
			if (control) control.messageId = messageId;
		}
	}

	peek(
		token: string,
		channelId: string,
		messageId?: string,
	): DiscordInteractionAction | undefined {
		const control = this.controls.get(token);
		if (!control) return undefined;
		if (control.expires <= Date.now()) {
			this.remove(token, control);
			return undefined;
		}
		if (
			control.channelId !== channelId ||
			!messageId ||
			control.messageId !== messageId
		)
			return undefined;
		// JSON is only written by create(); parse a fresh copy so callers cannot mutate the stored action.
		return JSON.parse(control.action) as DiscordInteractionAction;
	}

	delete(tokens: string[]): void {
		for (const token of tokens) {
			const control = this.controls.get(token);
			if (control) this.remove(token, control);
		}
	}

	close(): void {
		this.closed = true;
		this.controls.clear();
		this.storedCodeUnits = 0;
	}

	private remove(token: string, control: StoredControl): void {
		this.controls.delete(token);
		this.storedCodeUnits -= control.action.length;
	}
}
