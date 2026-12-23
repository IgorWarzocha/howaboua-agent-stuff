import { uuidv7 } from "@earendil-works/pi-ai";
import { arch, release, type } from "node:os";

export interface ReviewParent {
	codexSessionId: string;
	threadId: string;
	turnId: string;
	rootTurnId?: string;
	responseId: string;
}

/** A fresh, tool-less review thread within the parent’s Codex session. */
export function reviewerWire(parent: ReviewParent) {
	const parentThreadId = parent.threadId;
	const ancestry = {
		parent_turn_id: parent.turnId,
		...(parent.rootTurnId && { root_turn_id: parent.rootTurnId }),
	};
	const threadId = uuidv7();
	const turnId = uuidv7();
	const windowId = `${threadId}:0`;
	const turnMetadata = JSON.stringify({
		session_id: parent.codexSessionId,
		thread_id: threadId,
		agent_name: "/root",
		turn_id: turnId,
		window_id: windowId,
		window_number: 0,
		context_window_id: uuidv7(),
		request_kind: "turn",
		turn_trigger: "guardian_review",
		parent_thread_id: parentThreadId,
		...ancestry,
		subagent_kind: "guardian",
		thread_source: "guardian_review",
		sandbox: "none",
		sandbox_mode: "danger-full-access",
		auto_review_enabled: false,
		node_repl_auto_review_required: false,
		node_repl_disabled: true,
		turn_started_at_unix_ms: Date.now(),
		history_ingest_requested: false,
		analytics_enabled: false,
	});
	return {
		threadId,
		promptCacheKey: `guardian:${parentThreadId}`,
		clientMetadata: {
			originator: "codex_cli_rs",
			...ancestry,
			session_id: parent.codexSessionId,
			thread_id: threadId,
			turn_id: turnId,
			"x-codex-window-id": windowId,
			"x-codex-turn-metadata": turnMetadata,
			"x-codex-parent-thread-id": parentThreadId,
			"x-openai-subagent": "guardian",
			parent_response_id: parent.responseId,
		},
		headers(outgoing: Headers): Headers {
			// Preserve actual configured headers, including residency. Parent routing,
			// attestation, tracing and feature claims do not belong to this fresh
			// one-shot standard-Responses thread.
			const headers = new Headers(outgoing);
			for (const key of [
				"x-codex-routing-hint",
				"x-codex-turn-state",
				"x-codex-beta-features",
				"x-oai-attestation",
				"x-codex-installation-id",
				"x-openai-internal-codex-responses-lite",
				"x-openai-memgen-request",
				"response-session-id",
				"openai-beta",
				"x-responsesapi-include-timing-metrics",
				"x-codex-inference-call-id",
				"traceparent",
				"tracestate",
				"baggage",
			]) {
				headers.delete(key);
			}
			headers.set("originator", "codex_cli_rs");
			// Identify the compatibility client without claiming an installed Rust build.
			headers.set(
				"user-agent",
				`codex_cli_rs (${type()} ${release()}; ${arch()}) pi-codex-guardian`.replace(
					/[^\x20-\x7e]/g,
					"_",
				),
			);
			headers.set("accept", "text/event-stream");
			headers.set("content-type", "application/json");
			headers.set("x-codex-exclude", "tools,usage.attribution");
			if (!headers.has("x-codex-exclude-stream-fields"))
				headers.set(
					"x-codex-exclude-stream-fields",
					"delta.sequence_number,reasoning.added.encrypted_content",
				);
			headers.set("x-codex-guardian", "reviewer");
			headers.set("x-openai-subagent", "guardian");
			headers.set("session-id", parent.codexSessionId);
			headers.set("thread-id", threadId);
			headers.set("x-client-request-id", threadId);
			headers.set("x-codex-window-id", windowId);
			headers.set("x-codex-turn-metadata", turnMetadata);
			headers.set("x-codex-parent-thread-id", parentThreadId);
			return headers;
		},
	};
}
