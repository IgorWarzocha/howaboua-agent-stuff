// Questions of earlier protocol revisions, asked while a call is open. The call waits here in memory: a restart
// ends it, and the agent is told to call again.
import { randomUUID } from "node:crypto";
import { invalid } from "@earendil-works/pi-roam/v1";
import type { McpCallRound } from "../contract.ts";
import type { InputContext, McpConnection } from "../shared/connection.ts";
import { type JsonObject, pause } from "../shared/protocol.ts";
import { callToolRound } from "../shared/tool-calls.ts";
import { roundData } from "./call-data.ts";

const QUESTION_MS = 60 * 60_000;
/** How long an ended call's outcome is kept for whoever asks for it. */
const KEPT_MS = 60_000;

interface LiveCall {
	/** Settles with the next question, or with how the call ended. */
	turn: PromiseWithResolvers<McpCallRound>;
	answers: PromiseWithResolvers<Readonly<Record<string, JsonObject>>>;
}

const QUESTION = "question";

export class LiveCalls {
	readonly #calls = new Map<string, LiveCall>();
	readonly #active = new Set<string>();

	start(
		connection: McpConnection,
		tool: string,
		args: JsonObject,
	): Promise<McpCallRound> {
		const id = randomUUID();
		const call: LiveCall = {
			turn: Promise.withResolvers(),
			answers: Promise.withResolvers(),
		};
		this.#calls.set(id, call);
		this.#active.add(id);
		void callToolRound(connection, tool, args, undefined, { callId: id })
			.finally(() => {
				this.#active.delete(id);
				setTimeout(() => this.#calls.delete(id), KEPT_MS).unref();
			})
			.then(
				(round) => call.turn.resolve(roundData(round)),
				(error: unknown) => call.turn.reject(error),
			);
		return call.turn.promise;
	}

	async ask(
		params: unknown,
		{ callId, signal }: InputContext,
	): Promise<JsonObject> {
		// Earlier servers don't say which call asks. With one open there is no doubt.
		const id =
			callId ??
			(this.#active.size === 1
				? this.#active.values().next().value
				: undefined);
		if (id === undefined || !this.#active.has(id)) return { action: "cancel" };
		const call = this.#calls.get(id);
		if (!call) return { action: "cancel" };
		const { answers } = call;
		call.turn.resolve({
			kind: "live",
			call: id,
			requests: { [QUESTION]: { method: "elicitation/create", params } },
		});
		const given = await Promise.race([
			answers.promise,
			pause(QUESTION_MS, signal).then(() => undefined),
		]);
		return given?.[QUESTION] ?? { action: "cancel" };
	}

	answer(
		id: string,
		responses: Readonly<Record<string, JsonObject>>,
	): Promise<McpCallRound> {
		const call = this.#calls.get(id);
		if (!call)
			throw invalid(
				"args",
				"mcp: the call ended while it waited for the answer. Call the tool again",
			);
		const { answers } = call;
		call.turn = Promise.withResolvers();
		call.answers = Promise.withResolvers();
		answers.resolve(responses);
		return call.turn.promise;
	}
}
