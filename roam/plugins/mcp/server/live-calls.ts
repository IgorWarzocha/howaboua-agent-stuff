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

interface LiveCall {
	readonly request: AbortController;
	/** Settles with the next question, or with how the call ended. */
	turn: PromiseWithResolvers<McpCallRound>;
	answers: PromiseWithResolvers<Readonly<Record<string, JsonObject>>>;
}

const QUESTION = "question";

// A question returns control to Durable. Only the turn waiting on the server can stop the request.
function waitForTurn({ request, turn }: LiveCall, signal?: AbortSignal) {
	if (!signal) return turn.promise;
	const stop = () => request.abort(signal.reason);
	if (signal.aborted) stop();
	else signal.addEventListener("abort", stop, { once: true });
	return turn.promise.finally(() => signal.removeEventListener("abort", stop));
}

export class LiveCalls {
	readonly #calls = new Map<string, LiveCall>();

	start(
		connection: McpConnection,
		tool: string,
		args: JsonObject,
		signal?: AbortSignal,
	): Promise<McpCallRound> {
		const id = randomUUID();
		const call: LiveCall = {
			request: new AbortController(),
			turn: Promise.withResolvers(),
			answers: Promise.withResolvers(),
		};
		this.#calls.set(id, call);
		const pending = waitForTurn(call, signal);
		void callToolRound(connection, tool, args, undefined, {
			callId: id,
			signal: call.request.signal,
		})
			.finally(() => {
				this.#calls.delete(id);
			})
			.then(
				(round) => call.turn.resolve(roundData(round)),
				(error: unknown) => call.turn.reject(error),
			);
		return pending;
	}

	async ask(
		params: unknown,
		{ callId, signal }: InputContext,
	): Promise<JsonObject> {
		// Earlier servers don't say which call asks. With one open there is no doubt.
		const id =
			callId ??
			(this.#calls.size === 1 ? this.#calls.keys().next().value : undefined);
		if (id === undefined) return { action: "cancel" };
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
		signal?: AbortSignal,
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
		const pending = waitForTurn(call, signal);
		answers.resolve(responses);
		return pending;
	}
}
