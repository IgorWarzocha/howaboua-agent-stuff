import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { tooLong, USER_REFUSED } from "./shared/refusals.js";
import { runsShell } from "./shared/rules.js";

// What fits on a screen, so nobody approves a part they never saw.
const MAX_SHOWN = 4_000;
const MAX_LINES = 40;

/** Characters that could hide or restyle what the agent wrote. */
const visible = (text: string) =>
	text.replace(/[\p{Cc}\p{Cf}]/gu, (character) =>
		character === "\n" || character === "\t"
			? character
			: `\\u{${character.codePointAt(0)?.toString(16)}}`,
	);

/** Asks the person at the terminal, one call at a time. */
export class Approvals {
	private queue: Promise<unknown> = Promise.resolve();

	/** Why the call may not run, undefined when the user said yes. */
	ask(
		ctx: ExtensionContext,
		call: { readonly tool: string; readonly text: string },
		because: string,
		signal: AbortSignal,
	): Promise<string | undefined> {
		const answer = this.queue.then(() => this.show(ctx, call, because, signal));
		this.queue = answer.catch(() => undefined);
		return answer;
	}

	private async show(
		ctx: ExtensionContext,
		{ text, tool }: { readonly tool: string; readonly text: string },
		because: string,
		signal: AbortSignal,
	): Promise<string | undefined> {
		if (!ctx.hasUI)
			return "This call needs the user's approval, and nobody can answer here. Nothing ran.";
		const shown = visible(text);
		if (shown.length > MAX_SHOWN || shown.split("\n").length > MAX_LINES)
			return tooLong(text.length);
		signal.throwIfAborted();
		const allowed = await ctx.ui.confirm(
			runsShell(tool) ? "Run this command?" : `Run ${visible(tool)}?`,
			because ? `${shown}\n\n${visible(because)}` : shown,
			{ signal },
		);
		signal.throwIfAborted();
		return allowed ? undefined : USER_REFUSED;
	}
}
