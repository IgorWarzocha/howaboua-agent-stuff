/** Bind the draft to the turn actually sent, not the response ID or a later run. */
export function predictionSource(payload: unknown, turnId: string) {
	if (!payload || typeof payload !== "object" || !("input" in payload)) return;
	const metadata =
		"client_metadata" in payload ? payload.client_metadata : undefined;
	if (metadata != null && typeof metadata !== "object") return;
	const existing =
		metadata && "turn_id" in metadata ? metadata.turn_id : undefined;
	if (typeof existing === "string" && existing) turnId = existing;
	return {
		turnId,
		payload: { ...payload, client_metadata: { ...metadata, turn_id: turnId } },
	};
}

/** Codex thread/sample keeps the source's cache affinity, not its transport identity. */
export function predictionFork(
	source: string,
	uuidv7: () => string,
	sourceTurnId: string | undefined,
) {
	const threadId = uuidv7();
	const turnId = uuidv7();
	const windowId = threadId + ":0";
	const identity = {
		session_id: threadId,
		thread_id: threadId,
		turn_id: turnId,
		root_turn_id: turnId,
	};
	const projection = {
		"x-codex-window-id": windowId,
		"x-codex-turn-metadata": JSON.stringify({
			...identity,
			agent_name: "/root",
			window_id: windowId,
			window_number: 0,
			context_window_id: uuidv7(),
			request_kind: "turn",
			history_initialization: "warm_fork",
			forked_from_thread_id: source,
			prediction_source_thread_id: source,
			prediction_source_turn_id: sourceTurnId,
			thread_source: "composer_predictions",
			turn_trigger: "composer_predictions",
			generation_trigger: "composer_prediction",
			turn_started_at_unix_ms: Date.now(),
		}),
	};
	return {
		sessionId: threadId,
		headers: { "session-id": source, ...projection },
		onPayload(payload: unknown) {
			if (!payload || typeof payload !== "object")
				throw new Error("Missing Codex prediction request");
			// Replace the source turn's attribution, including any Guardian credit request.
			return {
				...payload,
				prompt_cache_key: source,
				client_metadata: {
					originator: "codex_cli_rs",
					...identity,
					...projection,
				},
			};
		},
	};
}
