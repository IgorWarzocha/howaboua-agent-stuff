// Keeps one server connected: tries again after a failure, waits where a person has to sign in first.
import {
	McpAuthRequiredError,
	McpOAuthAuthorizationRequiredError,
	type OAuthChallenge,
	parseWwwAuthenticate,
} from "@earendil-works/pi-roam/v1/server";
import {
	type Context,
	untilAborted,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import type { McpStatus } from "../contract.ts";
import { messages } from "../messages.ts";
import type { LinkSource, Opening } from "./link-source.ts";
import { type InputContext, McpConnection } from "../shared/connection.ts";
import { errorMessage, type JsonObject, pause } from "../shared/protocol.ts";

const TIMEOUT_MS = 60_000;
const FIRST_PAUSE_MS = 1_000;
const MAX_PAUSE_MS = 60_000;

export interface ConnectParts {
	readonly source: LinkSource;
	readonly ask: (params: unknown, context: InputContext) => Promise<JsonObject>;
	readonly setStatus: (status: McpStatus) => void;
	/** Lists what the server offers. The connection counts as up once it resolves. */
	readonly onOpen: (
		connection: McpConnection,
		signal: AbortSignal,
	) => Promise<void>;
	readonly onClose: () => void;
}

export class Connector {
	readonly #parts: ConnectParts;
	/** What the server last asked a sign-in for. */
	challenge: OAuthChallenge = {};
	#restart = () => {};

	constructor(parts: ConnectParts) {
		this.#parts = parts;
	}

	/** Ends the current attempt or connection. The next one starts at once. */
	restart(): void {
		this.#restart();
	}

	async run(context: Context): Promise<void> {
		let wait = FIRST_PAUSE_MS;
		let failed: Extract<McpStatus, { kind: "failed" }> | undefined;
		while (context.abortSignal?.aborted !== true) {
			const { cancel, context: round } = withCancel(context);
			const signal = round.abortSignal ?? new AbortController().signal;
			this.#restart = cancel;
			this.#parts.setStatus({
				kind: "connecting",
				problem: failed?.problem ?? null,
			});
			const startedAt = Date.now();
			failed = await this.#attempt(round, signal);
			if (signal.aborted) {
				wait = FIRST_PAUSE_MS;
				failed = undefined;
				continue;
			}
			if (failed) this.#parts.setStatus(failed);
			if (Date.now() - startedAt > MAX_PAUSE_MS) wait = FIRST_PAUSE_MS;
			await pause(wait, signal);
			wait = signal.aborted ? FIRST_PAUSE_MS : Math.min(MAX_PAUSE_MS, wait * 2);
			cancel();
		}
	}

	async #attempt(
		context: Context,
		signal: AbortSignal,
	): Promise<Extract<McpStatus, { kind: "failed" }> | undefined> {
		const { ask, onClose, onOpen, setStatus, source } = this.#parts;
		const saved = source.saved.value;
		if (saved.target === null) {
			await untilAborted(context);
			return undefined;
		}
		const block = source.blocked();
		if (block) {
			setStatus({ kind: "failed", problem: block.problem });
			await untilAborted(context);
			return undefined;
		}
		let provider: Opening["provider"];
		try {
			const opening = await source.open(
				saved,
				(challenge) => {
					this.challenge = challenge;
				},
				context,
			);
			({ provider } = opening);
			const { fetch, transport } = opening;
			signal.throwIfAborted();
			const connection = await McpConnection.open({
				server: saved.label,
				client: { name: "pi", title: "Pi", version: "1" },
				transport,
				...(fetch ? { fetch } : {}),
				timeoutMs: saved.timeoutMs || TIMEOUT_MS,
				apps: true,
				answerQuestion: ask,
				signal,
			});
			try {
				await onOpen(connection, signal);
				signal.throwIfAborted();
				setStatus({ kind: "connected" });
				await ended(AbortSignal.any([connection.closed, signal]));
			} finally {
				onClose();
				await connection.close();
			}
			return failure(messages.message("closed"), "");
		} catch (error) {
			if (signal.aborted) return undefined;
			if (error instanceof McpAuthRequiredError)
				this.challenge = parseWwwAuthenticate(error.wwwAuthenticate);
			else if (!(error instanceof McpOAuthAuthorizationRequiredError))
				return failure(messages.message("connectFailed"), errorMessage(error));
			setStatus({
				kind: "signIn",
				problem: {
					message: messages.message(
						saved.values ? "valuesRefused" : "signInNeeded",
					),
					details: errorMessage(error),
				},
			});
			await untilAborted(context);
			return undefined;
		} finally {
			// Tokens the server already rotated are saved before anything else starts.
			await provider?.settled();
		}
	}
}

/** An address in the details loses the login it may carry. */
function failure(
	message: ReturnType<typeof messages.message>,
	details: string,
): Extract<McpStatus, { kind: "failed" }> {
	return {
		kind: "failed",
		problem: {
			message,
			details: details.replaceAll(
				/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/?#@]+@/gi,
				"$1",
			),
		},
	};
}

function ended(signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) resolve();
		else signal.addEventListener("abort", () => resolve(), { once: true });
	});
}
