// ../../scripts/codex-transport.ts
import { isDeepStrictEqual as isDeepStrictEqual3 } from "node:util";
import {
  registerSessionResourceCleanup as registerSessionResourceCleanup2
} from "@earendil-works/pi-roam/v1/worker";

// ../../../shared/codex-provider/configuration-updates.ts
function isUpdate(item) {
  return !!item && typeof item === "object" && !Array.isArray(item) && "type" in item && item.type === "configuration_update";
}
function collapseConfigurationUpdates(items) {
  const input = [];
  for (const item of items) {
    if (isUpdate(item) && isUpdate(input.at(-1)))
      input.pop();
    input.push(item);
  }
  return input;
}

// ../../../shared/codex-provider/transport/reasoning-updates.ts
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function effectiveCodexEffort(body) {
  const reasoning = body.input.findLast(isUpdate)?.["reasoning"];
  return isObject(reasoning) && typeof reasoning["effort"] === "string" ? reasoning["effort"] : body.reasoning?.effort;
}
function startingEffort(messages, model) {
  for (const message of messages)
    if (message.role === "assistant" && message.provider === model.provider && message.api === model.api && message.model === model.id && message.stopReason !== "error" && message.stopReason !== "aborted" && message.providerThinkingLevel !== undefined)
      return message.providerThinkingLevel;
  return;
}
function normalizeCodexConfigurationUpdates(body, supportsEffortUpdates = true) {
  if (!body.input.some(isUpdate))
    return body;
  if (!supportsEffortUpdates)
    return { ...body, input: body.input.filter((item) => !isUpdate(item)) };
  if (body["truncation"] === "auto" || Array.isArray(body["context_management"]) && body["context_management"].length > 0) {
    throw new Error("GPT-6 reasoning updates cannot use automatic truncation or server automatic compaction; use an explicit compaction_trigger");
  }
  const input = collapseConfigurationUpdates(body.input);
  return { ...body, input };
}

// ../../../shared/codex-provider/codex-request.ts
var PARENT_HEADER = "x-codex-parent-thread-id";
var SUBAGENT_HEADER = "x-openai-subagent";
var TURN_METADATA_HEADER = "x-codex-turn-metadata";
var CODEX_RESPONSE_EXCLUSIONS = {
  "x-codex-exclude": "tools,usage.attribution",
  "x-codex-exclude-stream-fields": "delta.sequence_number,reasoning.added.encrypted_content"
};
function routingHint(modelId, serviceTier) {
  const hint = `model=${modelId}${serviceTier === undefined ? "" : `;tier=${serviceTier}`}`;
  return hint.length <= 512 && /^[\x20-\x7e]+$/.test(hint) ? hint : undefined;
}

// ../../../shared/codex-provider/transport/model-identity.ts
function isCodexTransportModel(model) {
  return model?.api === "openai-codex-responses";
}
function supportsCodexReasoningUpdates(model) {
  return isCodexTransportModel(model) && model.compat?.supportsMidConvoEffort === true;
}

// ../../../shared/codex-provider/transport/openai-codex/diagnostic-timing.ts
var NUMERIC_TIMING_KEYS = [
  "responsesapi_chat_runner_streaming_token_batch_size",
  "websocket_output_text_delta_tbt_ms",
  "websocket_output_text_delta_count",
  "pre_inference_ms",
  "client_tool_pause_total_ms",
  "total_turn_time_s",
  "xapi_validation_time_s",
  "num_engine_calls",
  "engine_total_prompt_tokens_total",
  "first_sampled_message_ttft_ms",
  "num_sampled_tokens_total",
  "engine_queue_max_ms",
  "engine_iapi_ttft_total_ms",
  "engine_service_ttft_total_ms",
  "engine_iapi_sampling_total_ms",
  "engine_service_sampling_total_ms",
  "engine_iapi_inference_total_ms",
  "engine_service_inference_total_ms",
  "engine_iapi_tbt_across_engine_calls_ms",
  "engine_service_tbt_across_engine_calls_ms",
  "engine_service_minus_iapi_tbt_across_engine_calls_ms",
  "engine_service_total_ms",
  "responsesapi_duration_excl_client_tools_ms",
  "responses_duration_excl_engine_wait_and_sampling_ms",
  "responses_duration_excl_engine_wait_and_sampling_iapi_ms",
  "responses_duration_excl_engine_and_client_tool_time_ms"
];
var STRING_TIMING_VALUES = {
  timing_scope: ["logical_turn", "response"],
  "critical_path.scope": ["response"],
  "critical_path.coverage": ["missing_harness_boundary"],
  "critical_path.boundary_type": ["missing_harness_boundary"]
};
var CODEX_BACKEND_TIMING_KEYS = [
  ...NUMERIC_TIMING_KEYS,
  ...Object.keys(STRING_TIMING_VALUES)
];
function count(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}
var sessionRequestOrdinals = new Map;
var requestCounterProcessId = crypto.randomUUID();
function createCodexRequestTiming(record, now = () => performance.now(), sessionId) {
  if (!record)
    now = () => 0;
  const requestId = record ? crypto.randomUUID() : "";
  const requestStart = now();
  let attempt = 0;
  let sessionRequestOrdinal;
  return {
    requestId,
    get sessionRequestOrdinal() {
      return sessionRequestOrdinal;
    },
    requestCounterProcessId,
    get nextAttempt() {
      return attempt + 1;
    },
    start(lane, transport, measureOutput = true) {
      if (lane !== "prewarm" && sessionId && sessionRequestOrdinal === undefined) {
        sessionRequestOrdinal = (sessionRequestOrdinals.get(sessionId) ?? 0) + 1;
        sessionRequestOrdinals.set(sessionId, sessionRequestOrdinal);
      }
      const started = now();
      const attemptNumber = ++attempt;
      let sendMs = null;
      let firstEventMs = null;
      let firstVisibleTextMs = null;
      let completionMs = null;
      let outputTokens = null;
      let reasoningTokens = null;
      let finished = false;
      const backend = record ? Object.fromEntries(CODEX_BACKEND_TIMING_KEYS.map((key) => [key, "missing"])) : {};
      return {
        attempt: attemptNumber,
        sent() {
          sendMs = now() - started;
        },
        observe(value) {
          if (!record)
            return;
          if (!value || typeof value !== "object")
            return;
          const event = value;
          const elapsed = now() - started;
          firstEventMs ??= elapsed;
          if (event.type === "response.output_text.delta" && typeof event["delta"] === "string" && event["delta"].length > 0)
            firstVisibleTextMs ??= elapsed;
          if (event.type === "response.completed" || event.type === "response.done" || event.type === "response.incomplete" || event.type === "response.failed") {
            completionMs = elapsed;
            const usage = event.response?.usage;
            outputTokens = measureOutput ? count(usage?.output_tokens) : null;
            reasoningTokens = measureOutput ? count(usage?.output_tokens_details?.reasoning_tokens) : null;
          }
          if (event.type === "responsesapi.websocket_timing") {
            const metrics = event["timing_metrics"];
            if (!metrics || typeof metrics !== "object")
              return;
            for (const key of NUMERIC_TIMING_KEYS) {
              const value = metrics[key];
              backend[key] = value === null ? null : typeof value === "number" && Number.isFinite(value) ? value : "missing";
            }
            for (const [key, allowed] of Object.entries(STRING_TIMING_VALUES)) {
              const [root, nested] = key.split(".");
              let value = metrics[root ?? ""];
              if (nested)
                value = value && typeof value === "object" ? value[nested] : undefined;
              backend[key] = value === undefined ? "missing" : value === null ? null : typeof value === "string" && allowed.includes(value) ? value : "other";
            }
          }
        },
        finish(outcome) {
          if (finished)
            return;
          finished = true;
          const ended = now();
          const duration = completionMs !== null && sendMs !== null ? completionMs - sendMs : 0;
          record?.({
            type: "timing",
            lane,
            transport,
            requestId,
            sessionRequestOrdinal,
            requestCounterProcessId,
            attempt: attemptNumber,
            outcome,
            requestElapsedMs: ended - requestStart,
            attemptElapsedMs: ended - started,
            sendMs,
            firstEventMs,
            firstVisibleTextMs,
            completionMs,
            outputTokens,
            reasoningTokens,
            outputTokensPerSecond: outcome === "completed" && outputTokens !== null && duration > 0 ? outputTokens * 1000 / duration : null,
            backend
          });
        }
      };
    }
  };
}

// ../../../shared/codex-provider/transport/openai-codex/diagnostic-request.ts
import { createHash } from "node:crypto";

// ../../../shared/codex-provider/responses-lite.ts
function isResponsesLiteCompatibleBody(value) {
  return isRecord(value) && typeof value["model"] === "string" && Array.isArray(value["input"]);
}
function isResponsesLiteRequest(body) {
  return body.instructions === undefined && body.tools === undefined && isRecord(body.input[0]) && body.input[0]["type"] === "additional_tools";
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function applyResponsesLiteWebSocketMetadata(body) {
  return {
    ...body,
    client_metadata: {
      ...body.client_metadata ?? {},
      ws_request_header_x_openai_internal_codex_responses_lite: "true"
    }
  };
}

// ../../../shared/codex-provider/transport/openai-codex/diagnostic-request.ts
var INSTRUCTION_TEXT_BLOCK_BYTES = 1024;
function fingerprint(value) {
  return createHash("sha256").update(JSON.stringify(value ?? null)).digest("hex");
}
function instructionItemDiagnostics(item) {
  const content = typeof item === "string" ? item : item && typeof item === "object" && "content" in item ? item.content : undefined;
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.flatMap((part) => part && typeof part === "object" && "type" in part && part.type === "input_text" && "text" in part && typeof part.text === "string" ? [part.text] : []).join("") : "";
  const bytes = Buffer.from(text, "utf8");
  const textBlockFingerprints = [];
  for (let offset = 0;offset < bytes.length; offset += INSTRUCTION_TEXT_BLOCK_BYTES) {
    textBlockFingerprints.push(createHash("sha256").update(bytes.subarray(offset, offset + INSTRUCTION_TEXT_BLOCK_BYTES)).digest("hex"));
  }
  return {
    fingerprint: fingerprint(item),
    textBytes: bytes.length,
    textBlockFingerprints
  };
}
function codexRequestDiagnostics(body, headers, headersSent = true) {
  const metadata = body.client_metadata;
  const kind = metadata?.["x-openai-subagent"] ?? headers.get("x-openai-subagent");
  const guardianReviewer = headers.get("x-codex-guardian") === "reviewer";
  const effort = effectiveCodexEffort(body);
  const tier = body.service_tier;
  const lite = isResponsesLiteRequest(body);
  const first = body.input[0];
  const leadingInstructions = [];
  if (body.instructions === undefined) {
    for (const item of body.input.slice(lite ? 1 : 0)) {
      if (!item || typeof item !== "object" || !("role" in item) || item.role !== "developer")
        break;
      leadingInstructions.push(item);
    }
  }
  return {
    instructionsFingerprint: fingerprint(body.instructions ?? leadingInstructions),
    instructionItems: (body.instructions === undefined ? leadingInstructions : [body.instructions]).map(instructionItemDiagnostics),
    toolsFingerprint: fingerprint(lite ? first?.["tools"] : body.tools),
    cacheKeyFingerprint: fingerprint(body.prompt_cache_key),
    routingFingerprint: fingerprint([
      "x-codex-routing-hint",
      "originator",
      "openai-beta",
      "x-openai-internal-codex-responses-lite"
    ].map((name) => [name, headers.get(name)])),
    optionsFingerprint: fingerprint({
      model: body.model,
      reasoning: body.reasoning,
      text: body.text,
      tool_choice: body.tool_choice,
      parallel_tool_calls: body.parallel_tool_calls,
      service_tier: body.service_tier,
      access_programs: body.access_programs,
      prompt_cache_retention: body["prompt_cache_retention"],
      store: body.store,
      temperature: body.temperature,
      include: body.include,
      max_output_tokens: body["max_output_tokens"],
      truncation: body["truncation"],
      responsesLite: lite
    }),
    headersSent,
    reasoningEffort: effort && [
      "none",
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
      "disabled"
    ].includes(effort) ? effort : effort ? "other" : "unset",
    serviceTier: tier && ["auto", "default", "flex", "priority", "ultrafast"].includes(tier) ? tier : tier ? "other" : "unset",
    accessProgram: body.access_programs?.cyber === "standard" || body.access_programs?.cyber === "daybreak_blue" || body.access_programs?.cyber === "daybreak_red" ? body.access_programs.cyber : "unset",
    responsesLite: isResponsesLiteRequest(body),
    routingHint: headers.has("x-codex-routing-hint") ? "present" : guardianReviewer ? "guardian_suppressed" : "absent",
    guardianReviewer,
    parentThreadLinked: Boolean(metadata?.["x-codex-parent-thread-id"] || headers.get("x-codex-parent-thread-id")),
    subagentKind: kind && ["collab_spawn", "explorer", "reviewer", "general"].includes(kind) ? kind : kind ? "other" : "none"
  };
}

// ../../../shared/codex-provider/transport/openai-codex/transport-recovery.ts
import {
  appendAssistantMessageDiagnostic as appendAssistantMessageDiagnostic2,
  createAssistantMessageDiagnostic,
  createAssistantMessageEventStream
} from "@earendil-works/pi-roam/v1/worker";

// ../../../shared/codex-provider/transport/openai-codex/constants.ts
var DEFAULT_CODEX_BASE_URL = "https://chatgpt.com/backend-api";
var OPENAI_BETA_RESPONSES_WEBSOCKETS = "responses_websockets=2026-02-06";
var RESPONSES_LITE_HEADER = "x-openai-internal-codex-responses-lite";
var DEFAULT_STREAM_MAX_RETRIES = 5;
var MAX_STREAM_MAX_RETRIES = 100;
var DEFAULT_STREAM_IDLE_TIMEOUT_MS = 300000;
var DEFAULT_WEBSOCKET_FALLBACK_COOLDOWN_MS = 300000;
var INITIAL_STREAM_RETRY_DELAY_MS = 200;
var MAX_BACKOFF_RETRY_DELAY_MS = 60000;
var DEFAULT_WEBSOCKET_CONNECT_TIMEOUT_MS = 15000;
var DEFAULT_WEBSOCKET_CLOSE_TIMEOUT_MS = 5000;
var CODEX_RESPONSE_STATUSES = new Set([
  "completed",
  "incomplete",
  "failed",
  "cancelled",
  "queued",
  "in_progress"
]);
var WEBSOCKET_MESSAGE_TOO_BIG_CLOSE_CODE = 1009;

// ../../../shared/codex-provider/transport/openai-codex/errors.ts
class NonRetryableProviderError extends Error {
}
function audioRejection(status, error) {
  if (status !== undefined && status !== 400 || !isRecord2(error))
    return;
  switch (error["code"]) {
    case "audio_too_large":
      if (typeof error["message"] === "string" && error["message"].trim() === "The combined audio input is too large.")
        return "combined_limit";
      return "invalid_audio";
    case "audio_too_short":
    case "invalid_audio":
    case "invalid_audio_data":
    case "invalid_audio_format":
    case "missing_audio_sample_rate":
      return "invalid_audio";
  }
  return;
}
function codexErrorMessage(code, message) {
  if (message?.trim())
    return message;
  if (code === "audio_too_large")
    return "Audio input exceeded the supported size or duration limit.";
  if (code === "bio_policy")
    return "This content was flagged for possible biological risk.";
  if (code === "flex_unavailable")
    return "Flex capacity unavailable.";
  if (code === "misalignment_policy_violation")
    return "This request was blocked due to a misalignment policy violation.";
  if (code === "policy_capacity_unavailable")
    return "Policy-restricted capacity is unavailable. Please try again later.";
  if (code === "server_is_overloaded")
    return "Selected model is at capacity. Please try a different model.";
  return message;
}
function httpDateDelay(value) {
  const rfc850 = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d\d)-([A-Z][a-z]{2})-(\d\d) (\d\d:\d\d:\d\d GMT)$/.exec(value);
  const asctime = /^([A-Z][a-z]{2}) ([A-Z][a-z]{2}) ( [1-9]|\d\d) (\d\d:\d\d:\d\d) (\d{4})$/.exec(value);
  let canonical = value;
  if (rfc850) {
    const [, , day, month, year, time] = rfc850;
    const century = Number(year) >= 70 ? "19" : "20";
    canonical = `${value.slice(0, 3)}, ${day} ${month} ${century}${year} ${time}`;
  } else if (asctime) {
    const [, weekday, month, day, time, year] = asctime;
    canonical = `${weekday}, ${day?.replace(" ", "0")} ${month} ${year} ${time} GMT`;
  }
  if (canonical.length !== 29)
    return;
  const date = new Date(canonical);
  if (date.getTime() < 0 || date.toUTCString() !== canonical)
    return;
  return Math.max(0, date.getTime() - Date.now());
}
function headerValue(value) {
  return value && !/[^\t\x20-\x7e]/u.test(value) ? value.trim() : undefined;
}
function codexRetryAfterDeadline(header) {
  const value = headerValue(header);
  if (!value)
    return;
  const delayMs = /^\d+$/.test(value) ? Number(value) * 1000 : httpDateDelay(value);
  if (delayMs === undefined)
    return;
  const deadline = performance.now() + delayMs;
  return deadline <= Number.MAX_SAFE_INTEGER ? deadline : undefined;
}
var TERMINAL_RATE_LIMIT_PATTERN = /GoUsageLimitError|FreeUsageLimitError|Monthly usage limit reached|usage_limit_reached|usage_not_included|available balance|insufficient_quota|credit_balance_exhausted|organization_usage_limit_exceeded|api_key_spend_limit_exceeded|project_spend_limit_exceeded|organization_spend_limit_exceeded|spend_limit_reached|out of budget|quota exceeded/i;
function isRecord2(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function asNumber(value) {
  if (typeof value === "number" && Number.isFinite(value))
    return value;
  if (typeof value !== "string" || !value.trim())
    return;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}
function asString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
function parseJsonObject(value) {
  try {
    return JSON.parse(value);
  } catch {
    return;
  }
}
function extractJsonObjectFromMessage(message) {
  const start = message.indexOf("{");
  if (start < 0)
    return;
  for (let end = message.length;end > start; end -= 1) {
    const candidate = message.slice(start, end).trim();
    const parsed = parseJsonObject(candidate);
    if (parsed !== undefined)
      return parsed;
  }
  return;
}
function normalizeCodexErrorEnvelope(value) {
  if (!isRecord2(value))
    return;
  const error = isRecord2(value["error"]) ? value["error"] : undefined;
  const headers = isRecord2(value["headers"]) ? value["headers"] : undefined;
  return {
    status_code: asNumber(value["status_code"]),
    error: error ? {
      code: asString(error["code"]),
      type: asString(error["type"]),
      message: asString(error["message"]),
      plan_type: asString(error["plan_type"]),
      resets_at: asNumber(error["resets_at"]),
      resets_in_seconds: asNumber(error["resets_in_seconds"])
    } : undefined,
    headers
  };
}
function header(headers, name) {
  if (!headers)
    return;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name.toLowerCase())
      return asString(value) ?? (typeof value === "number" ? String(value) : undefined);
  }
  return;
}
function formatReset(seconds, resetsAt) {
  const remaining = seconds ?? (resetsAt ? Math.max(0, Math.round(resetsAt - Date.now() / 1000)) : undefined);
  if (remaining === undefined)
    return;
  const minutes = Math.max(0, Math.round(remaining / 60));
  if (minutes < 90)
    return `Resets in ~${minutes}m.`;
  const hours = Math.round(minutes / 60 * 10) / 10;
  return `Resets in ~${hours}h.`;
}
function formatLimitUsage(headers, prefix, label) {
  const primary = header(headers, `${prefix}Primary-Used-Percent`);
  const secondary = header(headers, `${prefix}Secondary-Used-Percent`);
  if (!primary && !secondary)
    return;
  const parts = [
    primary ? `5h ${primary}%` : undefined,
    secondary ? `weekly ${secondary}%` : undefined
  ].filter(Boolean);
  return `${label}: ${parts.join(", ")}.`;
}
function formatCodexUsageLimitError(value) {
  const envelope = normalizeCodexErrorEnvelope(typeof value === "string" ? parseJsonObject(value) ?? extractJsonObjectFromMessage(value) : value);
  if (!envelope)
    return;
  const code = envelope.error?.code ?? envelope.error?.type ?? "";
  if (!isTerminalRateLimitError(`${code} ${envelope.error?.message ?? ""}`))
    return;
  const plan = envelope.error?.plan_type ? ` (${envelope.error.plan_type.toLowerCase()} plan)` : "";
  const reset = formatReset(envelope.error?.resets_in_seconds ?? asNumber(header(envelope.headers, "X-Codex-Primary-Reset-After-Seconds")), envelope.error?.resets_at ?? asNumber(header(envelope.headers, "X-Codex-Primary-Reset-At")));
  const activeLimit = header(envelope.headers, "X-Codex-Active-Limit");
  const main = formatLimitUsage(envelope.headers, "X-Codex-", activeLimit ? `Current ${activeLimit}` : "Current limit");
  const extraName = header(envelope.headers, "X-Codex-Bengalfox-Limit-Name");
  const extra = formatLimitUsage(envelope.headers, "X-Codex-Bengalfox-", extraName ? `Extra ${extraName}` : "Extra limit");
  return [`Codex usage limit reached${plan}.`, reset, main, extra].filter(Boolean).join(" ");
}
function isTerminalRateLimitError(errorText) {
  return TERMINAL_RATE_LIMIT_PATTERN.test(errorText);
}
function isRetryableStreamStatus(status) {
  return (status < 200 || status >= 300) && status !== 400 && status !== 401 && status !== 429;
}
function buildProviderErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  const code = isRecord2(error) ? asString(error["code"]) : undefined;
  if (code === "invalid_prompt") {
    return "OpenAI blocked this request (invalid_prompt - reason unknown).";
  }
  const usageLimitMessage = formatCodexUsageLimitError(message);
  if (usageLimitMessage)
    return usageLimitMessage;
  if (/^(?:WebSocket (?:error|closed|connect timeout|idle timeout)|WebSocket stream closed before response\.completed|Stream closed before response\.completed)/.test(message)) {
    return boundedProviderErrorText(`Connection error: ${message}`);
  }
  return boundedProviderErrorText(message);
}
function boundedProviderErrorText(text) {
  const maxChars = 4000;
  if (text.length <= maxChars)
    return text;
  const excerpt = `${text.slice(0, maxChars)} `.slice(0, -1);
  return `${excerpt}... [truncated ${text.length - maxChars} chars]`;
}
function createErrorMessage(message, error, aborted) {
  message.stopReason = aborted ? "aborted" : "error";
  message.errorMessage = buildProviderErrorMessage(error);
  return message;
}
async function readErrorResponseText(response, signal) {
  if (!signal)
    return response.text();
  const reader = response.body?.getReader();
  if (!reader)
    return "";
  const decoder = new TextDecoder;
  let text = "";
  const cancel = () => {
    reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted)
    cancel();
  try {
    while (true) {
      const chunk = await reader.read();
      if (signal.aborted)
        throw new Error("Request was aborted");
      if (chunk.done)
        break;
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
function parseCodexErrorBody(raw, status, headers, fallbackMessage) {
  let message = raw || fallbackMessage;
  let friendlyMessage;
  let code;
  let audio;
  if (status === 403) {
    const encoded = header(headers, "x-error-json");
    const decoded = encoded ? parseJsonObject(Buffer.from(encoded, "base64").toString("utf8")) : undefined;
    const error = isRecord2(decoded) && isRecord2(decoded["error"]) ? decoded["error"] : undefined;
    code = asString(error?.["code"]);
  }
  try {
    const parsed = JSON.parse(raw);
    friendlyMessage = formatCodexUsageLimitError({
      ...parsed,
      status_code: status,
      headers
    });
    const err = parsed?.error;
    if (err) {
      audio = audioRejection(status, err);
      code = err.code || code || err.type;
      if (!friendlyMessage && isTerminalRateLimitError(`${code ?? ""} ${err.message ?? ""}`)) {
        const plan = err.plan_type ? ` (${err.plan_type.toLowerCase()} plan)` : "";
        const mins = err.resets_at ? Math.max(0, Math.round((err.resets_at * 1000 - Date.now()) / 60000)) : undefined;
        const when = mins !== undefined ? ` Try again in ~${mins} min.` : "";
        friendlyMessage = `You have hit your ChatGPT usage limit${plan}.${when}`.trim();
      }
      message = friendlyMessage || codexErrorMessage(code, err.message) || message;
    }
    if (status === 403) {
      code = asString(parsed?.detail?.code) ?? code;
      message = asString(parsed?.detail?.message) ?? message;
    }
  } catch {}
  return {
    message: boundedProviderErrorText(message),
    friendlyMessage,
    ...code ? { code } : {},
    ...audio ? { audio } : {}
  };
}
async function parseErrorResponse(response, signal) {
  const raw = await readErrorResponseText(response, signal);
  return parseCodexErrorBody(raw, response.status, Object.fromEntries(response.headers.entries()), response.statusText || "Request failed");
}

// ../../../shared/codex-auth/account.ts
function claim(value) {
  return typeof value === "string" && value.trim() ? value : undefined;
}
function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function authClaims(token) {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1])
    return;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    const auth = record(payload) && payload["https://api.openai.com/auth"];
    return record(auth) ? auth : undefined;
  } catch {
    return;
  }
}
function codexIdentity(token) {
  const auth = authClaims(token);
  return {
    accountId: claim(auth?.["chatgpt_account_id"]),
    userId: claim(auth?.["chatgpt_user_id"]) ?? claim(auth?.["user_id"]),
    fedramp: auth?.["chatgpt_account_is_fedramp"] === true
  };
}
function chatgptAccountId(token) {
  return codexIdentity(token).accountId;
}

// scripts/worker-runtime.mjs
import * as os from "node:os";
import { WebSocket } from "ws";
import { HttpsProxyAgent } from "https-proxy-agent";
import { getProxyForUrl } from "proxy-from-env";
var osInfo = { current: os };
var osInfoReady = Promise.resolve();
var loadWebSocket = async () => ({ WebSocket });
var loadProxyAgent = async () => ({ HttpsProxyAgent });
var getProxyFromEnv = async () => getProxyForUrl;
// ../../../shared/codex-provider/transport/openai-codex/header-record.ts
function headersToRecord(headers) {
  return Object.fromEntries(headers.entries());
}

// ../../../shared/codex-provider/transport/openai-codex/headers.ts
function extractAccountId(token) {
  const accountId = chatgptAccountId(token);
  if (!accountId)
    throw new Error("Failed to extract accountId from token");
  return accountId;
}
function resolveCodexUrl(baseUrl) {
  const raw = baseUrl && baseUrl.trim().length > 0 ? baseUrl : DEFAULT_CODEX_BASE_URL;
  const normalized = raw.replace(/\/+$/, "");
  if (normalized.endsWith("/codex/responses"))
    return normalized;
  if (normalized.endsWith("/codex"))
    return `${normalized}/responses`;
  return `${normalized}/codex/responses`;
}
function resolveCodexWebSocketUrl(baseUrl) {
  const url = new URL(resolveCodexUrl(baseUrl));
  if (url.protocol === "https:")
    url.protocol = "wss:";
  if (url.protocol === "http:")
    url.protocol = "ws:";
  return url.toString();
}
var lastRequestTimestamp = -Infinity;
var requestSequence = 0;
function createCodexRequestId() {
  const random = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(random);
  } else {
    for (let index = 0;index < random.length; index++) {
      random[index] = Math.floor(Math.random() * 256);
    }
  }
  const timestamp = Date.now();
  if (timestamp > lastRequestTimestamp) {
    requestSequence = random[6] * 16777216 + random[7] * 65536 + random[8] * 256 + random[9];
    lastRequestTimestamp = timestamp;
  } else {
    requestSequence = requestSequence + 1 >>> 0;
    if (requestSequence === 0)
      lastRequestTimestamp++;
  }
  const bytes = new Uint8Array(16);
  bytes[0] = lastRequestTimestamp / 1099511627776 & 255;
  bytes[1] = lastRequestTimestamp / 4294967296 & 255;
  bytes[2] = lastRequestTimestamp / 16777216 & 255;
  bytes[3] = lastRequestTimestamp / 65536 & 255;
  bytes[4] = lastRequestTimestamp / 256 & 255;
  bytes[5] = lastRequestTimestamp & 255;
  bytes[6] = 112 | requestSequence >>> 28 & 15;
  bytes[7] = requestSequence >>> 20 & 255;
  bytes[8] = 128 | requestSequence >>> 14 & 63;
  bytes[9] = requestSequence >>> 6 & 255;
  bytes[10] = (requestSequence & 63) << 2 | random[10] & 3;
  bytes.set(random.subarray(11), 11);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
}
function buildBaseCodexHeaders(modelHeaders, additionalHeaders, accountId, token, userAgent, routingRequest, defaults) {
  const os = osInfo.current;
  const headers = new Headers({
    ...defaults,
    "User-Agent": userAgent ?? (os ? `pi (${os.platform()} ${os.release()}; ${os.arch()})` : "pi (browser)")
  });
  for (const [key, value] of Object.entries(modelHeaders ?? {})) {
    headers.set(key, value);
  }
  for (const [key, value] of Object.entries(additionalHeaders ?? {})) {
    if (value === null) {
      headers.delete(key);
    } else {
      headers.set(key, value);
    }
  }
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("chatgpt-account-id", accountId);
  headers.set("originator", "codex_cli_rs");
  if (headers.get("x-codex-guardian") === "reviewer") {
    headers.delete("x-codex-routing-hint");
  } else if (routingRequest) {
    const hint = routingHint(routingRequest.model, routingRequest.service_tier);
    headers.delete("x-codex-routing-hint");
    if (hint)
      headers.set("x-codex-routing-hint", hint);
  }
  return headers;
}
function buildCodexModelDiscoveryHeaders(modelHeaders, additionalHeaders, accountId, token, userAgent) {
  const headers = buildBaseCodexHeaders(modelHeaders, additionalHeaders, accountId, token, userAgent);
  headers.set("OpenAI-Beta", "responses=experimental");
  headers.set("accept", "application/json");
  headers.delete("content-type");
  return headers;
}
function buildSSEHeaders(modelHeaders, additionalHeaders, accountId, token, sessionId, responsesLite = false, routingRequest, userAgent) {
  const headers = buildBaseCodexHeaders(modelHeaders, additionalHeaders, accountId, token, userAgent, routingRequest, { ...CODEX_RESPONSE_EXCLUSIONS, "OpenAI-Beta": "responses=experimental" });
  headers.set("accept", "text/event-stream");
  headers.set("content-type", "application/json");
  if (responsesLite)
    headers.set(RESPONSES_LITE_HEADER, "true");
  if (sessionId) {
    headers.set("session-id", headers.get("session-id") ?? sessionId);
    headers.set("thread-id", sessionId);
    headers.set("x-client-request-id", sessionId);
  }
  return headers;
}
function buildWebSocketHeaders(modelHeaders, additionalHeaders, accountId, token, requestId, routingRequest, userAgent) {
  const headers = buildBaseCodexHeaders(modelHeaders, additionalHeaders, accountId, token, userAgent, routingRequest, {
    ...CODEX_RESPONSE_EXCLUSIONS,
    "x-responsesapi-include-timing-metrics": "true"
  });
  headers.delete("accept");
  headers.delete("content-type");
  headers.delete("OpenAI-Beta");
  headers.delete("openai-beta");
  headers.set("OpenAI-Beta", OPENAI_BETA_RESPONSES_WEBSOCKETS);
  headers.set("x-client-request-id", requestId);
  headers.set("session-id", headers.get("session-id") ?? requestId);
  headers.set("thread-id", requestId);
  return headers;
}

// ../../../shared/codex-provider/transport/openai-codex/diagnostic-failure.ts
function record2(value) {
  return value && typeof value === "object" ? value : undefined;
}
function safeCode(value) {
  return typeof value === "string" && /^[a-z0-9_.-]{1,64}$/i.test(value) ? value : undefined;
}
function statusCode(value) {
  const parsed = typeof value === "string" && /^\d{3}$/.test(value) ? Number(value) : value;
  return typeof parsed === "number" && Number.isInteger(parsed) && parsed >= 100 && parsed <= 599 ? parsed : undefined;
}
function category(description) {
  if (/abort/i.test(description))
    return "aborted";
  if (/401|403|unauthori[sz]ed|forbidden|authentication|token expired/i.test(description))
    return "authentication";
  if (/websocket_connection_limit_reached|connection limit/i.test(description))
    return "connection_limit";
  if (/1009|message too big/i.test(description))
    return "message_too_big";
  if (/previous_response_not_found|previous response.*not found/i.test(description))
    return "previous_response_missing";
  if (/server_is_overloaded|policy_capacity_unavailable|slow_down|overload/i.test(description))
    return "overload";
  if (/rate.?limit|429/i.test(description))
    return "rate_limit";
  if (/timed? out|timeout/i.test(description))
    return "timeout";
  if (/protocol|invalid response|unhandled.*status/i.test(description))
    return "protocol";
  if (/websocket|socket|connection|network|fetch/i.test(description))
    return "connection";
  if (description)
    return "transport";
  return "unknown";
}
function codexDiagnosticsFailure(error) {
  const outer = record2(error);
  const payload = record2(outer?.["payload"]);
  const response = record2(payload?.["response"]);
  const responseError = record2(response?.["error"]);
  const code = safeCode(outer?.["code"]) ?? safeCode(payload?.["code"]) ?? safeCode(responseError?.["code"]) ?? safeCode(responseError?.["type"]);
  const status = statusCode(outer?.["status"]) ?? statusCode(payload?.["status"]) ?? statusCode(responseError?.["status"]);
  const description = [
    error instanceof Error ? error.name : undefined,
    error instanceof Error ? error.message : typeof error === "string" ? error : undefined,
    code,
    status
  ].filter((value) => value !== undefined).join(" ");
  return {
    category: category(description),
    ...code ? { code } : {},
    ...status !== undefined ? { status } : {}
  };
}
function noThrowCodexDiagnosticsSink(sink) {
  if (!sink)
    return;
  return (event) => {
    try {
      sink(event);
    } catch {}
  };
}

// ../../../shared/codex-provider/transport/openai-codex/sse.ts
var REQUEST_COMPRESSION_ZSTD_LEVEL = 3;
function compressRequestBodyZstd(bodyJson) {
  const zlib = process.getBuiltinModule?.("node:zlib");
  if (!zlib || typeof zlib.zstdCompressSync !== "function")
    return null;
  try {
    const compressed = zlib.zstdCompressSync(bodyJson, {
      params: {
        [zlib.constants.ZSTD_c_compressionLevel]: REQUEST_COMPRESSION_ZSTD_LEVEL
      }
    });
    return new Uint8Array(compressed.buffer, compressed.byteOffset, compressed.byteLength);
  } catch {
    return null;
  }
}
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Request was aborted"));
      return;
    }
    let settled = false;
    const onAbort = () => {
      if (settled)
        return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("Request was aborted"));
    };
    const timeout = setTimeout(() => {
      if (settled)
        return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted)
      onAbort();
  });
}
function normalizeTimeoutMs(value, optionName) {
  if (value === undefined)
    return;
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid ${optionName}: ${String(value)}`);
  }
  return Math.floor(value);
}
function combineAbortSignals(signals) {
  const controller = new AbortController;
  const listeners = [];
  for (const signal of signals) {
    if (!signal)
      continue;
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    const listener = () => controller.abort(signal.reason);
    signal.addEventListener("abort", listener);
    listeners.push({ signal, listener });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      for (const { signal, listener } of listeners)
        signal.removeEventListener("abort", listener);
    }
  };
}
function createSSESetupTimeout(timeoutMs) {
  const controller = new AbortController;
  let error;
  const timeout = setTimeout(() => {
    error = new Error(`Codex SSE setup timed out after ${timeoutMs}ms`);
    controller.abort(error);
  }, timeoutMs);
  return {
    signal: controller.signal,
    clear: () => clearTimeout(timeout),
    error: () => error
  };
}
async function finishChunkedBody(reader, signal) {
  const cancel = () => {
    reader.cancel().catch(() => {});
  };
  const timer = setTimeout(cancel, 100);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    let remaining = `data: [DONE]\r
\r
`.length;
    while (!signal?.aborted) {
      const { done, value } = await reader.read();
      if (done)
        return;
      if (!value.length || value.length > remaining)
        break;
      remaining -= value.length;
    }
    cancel();
  } catch {} finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
async function* parseSSE(response, signal, idleTimeoutMs) {
  if (!response.body)
    return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder;
  let buffer = "";
  let offset = 0;
  let pendingCR = false;
  let completed = false;
  let waitingSince = performance.now();
  const onAbort = () => {
    reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    while (true) {
      if (signal?.aborted) {
        throw new Error("Request was aborted");
      }
      let idleTimer;
      const read = reader.read();
      const { done, value } = idleTimeoutMs === undefined || idleTimeoutMs <= 0 ? await read : await Promise.race([
        read,
        new Promise((_resolve, reject) => {
          idleTimer = setTimeout(() => reject(new Error(`Codex SSE stream idle timeout after ${idleTimeoutMs}ms`)), Math.max(0, idleTimeoutMs - (performance.now() - waitingSince)));
        })
      ]).finally(() => {
        if (idleTimer)
          clearTimeout(idleTimer);
      });
      if (signal?.aborted) {
        throw new Error("Request was aborted");
      }
      let incoming = done ? decoder.decode() : decoder.decode(value, { stream: true });
      if (pendingCR) {
        if (incoming.length > 0) {
          incoming = incoming.charCodeAt(0) === 10 ? `
${incoming.slice(1)}` : `
${incoming}`;
          pendingCR = false;
        } else if (done) {
          incoming = `
`;
          pendingCR = false;
        }
      }
      if (incoming.length > 0) {
        if (!done && incoming.charCodeAt(incoming.length - 1) === 13) {
          pendingCR = true;
          incoming = incoming.slice(0, -1);
        }
        if (incoming.includes("\r")) {
          incoming = incoming.replace(/\r\n/g, `
`).replace(/\r/g, `
`);
        }
        if (incoming.length > 0) {
          if (offset > 0 && offset === buffer.length) {
            buffer = incoming;
            offset = 0;
          } else {
            buffer += incoming;
          }
        }
      }
      if (done) {
        if (pendingCR) {
          buffer += `
`;
          pendingCR = false;
        }
        if (offset < buffer.length && buffer.slice(offset).trim()) {
          buffer += `

`;
        }
      }
      let idx = buffer.indexOf(`

`, offset);
      while (idx !== -1) {
        const chunk = buffer.slice(offset, idx);
        offset = idx + 2;
        let singleData;
        let dataLines;
        let lineStart = 0;
        while (lineStart <= chunk.length) {
          const lineEnd = chunk.indexOf(`
`, lineStart);
          const end = lineEnd === -1 ? chunk.length : lineEnd;
          if (end - lineStart >= 5 && chunk.startsWith("data:", lineStart)) {
            const lineData = chunk.slice(lineStart + 5, end).trim();
            if (dataLines) {
              dataLines.push(lineData);
            } else if (singleData !== undefined) {
              dataLines = [singleData, lineData];
            } else {
              singleData = lineData;
            }
          }
          if (lineEnd === -1)
            break;
          lineStart = lineEnd + 1;
        }
        const data = dataLines ? dataLines.join(`
`).trim() : singleData?.trim();
        if (data && data !== "[DONE]") {
          try {
            const event = JSON.parse(data);
            completed = event?.type === "response.completed";
            yield event;
          } catch {}
          waitingSince = performance.now();
        }
        idx = buffer.indexOf(`

`, offset);
      }
      if (offset === buffer.length) {
        buffer = "";
        offset = 0;
      } else if (offset >= 64 * 1024) {
        buffer = buffer.slice(offset);
        offset = 0;
      }
      if (done)
        break;
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (completed && !signal?.aborted && response.headers.get("transfer-encoding")?.toLowerCase() === "chunked") {
      finishChunkedBody(reader, signal);
    } else {
      onAbort();
      reader.releaseLock();
    }
  }
}

// ../../../shared/codex-provider/transport/request-provenance.ts
import { isDeepStrictEqual } from "node:util";
var customBlocks = new WeakMap;
var wireBlocks = new WeakMap;
function recordCustomProjection(block, projected) {
  const proof = customBlocks.get(block);
  if (proof)
    wireBlocks.set(projected, proof);
}
function standingInstructionBlock(text) {
  const block = { type: "input_text", text };
  wireBlocks.set(block, { source: "instructions", text });
  return block;
}
function singleBlock(item) {
  if (!item || typeof item !== "object" || !("content" in item))
    return;
  const content = item.content;
  if (!Array.isArray(content) || content.length !== 1)
    return;
  const block = content[0];
  return block && typeof block === "object" ? block : undefined;
}
function retainReplayProvenance(item, clone) {
  const block = singleBlock(item);
  const proof = block && wireBlocks.get(block);
  const copy = proof && singleBlock(clone);
  if (copy)
    wireBlocks.set(copy, proof);
  return clone;
}
function requestItemSource(item) {
  const block = singleBlock(item);
  const proof = block && wireBlocks.get(block);
  if (!proof)
    return;
  const content = [{ type: "input_text", text: proof.text }];
  const expected = proof.source !== "instructions" ? { role: "user", content } : { type: "message", role: "developer", content };
  return isDeepStrictEqual(item, expected) ? proof.source : undefined;
}

// ../../../shared/codex-audio/inline-audio.ts
var MAX_PROMPT_AUDIO_INPUT_BYTES = 50 * 1024 * 1024;
var MAX_PROMPT_AUDIO_BASE64_BYTES = Math.ceil(MAX_PROMPT_AUDIO_INPUT_BYTES / 3) * 4;
function canonicalAudioMime(mime) {
  switch (mime.toLowerCase()) {
    case "audio/wav":
    case "audio/x-wav":
    case "audio/wave":
    case "audio/vnd.wave":
      return "audio/wav";
    case "audio/mpeg":
    case "audio/mp3":
      return "audio/mpeg";
    case "audio/mp4":
    case "audio/m4a":
    case "audio/x-m4a":
      return "audio/mp4";
    case "audio/webm":
      return "audio/webm";
    case "audio/ogg":
      return "audio/ogg";
    case "audio/pcm":
      return "audio/pcm";
    default:
      return;
  }
}
function validAudioBase64(payload) {
  if (payload.length % 4 !== 0 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(payload))
    return false;
  if (payload.endsWith("=="))
    return /[AQgw]==$/.test(payload);
  if (payload.endsWith("="))
    return /[AEIMQUYcgkosw048]=$/.test(payload);
  return true;
}
var GPT_63_ASTRA_ID = /^gpt-6\.3-astra(?:$|[-@])/i;
function isAstraAudioModel(id) {
  const leaf = id?.split("/").at(-1)?.trim();
  return !!leaf && GPT_63_ASTRA_ID.test(leaf);
}

// ../../../pi/extensions/codex-wire/src/audio/estimates.ts
var MAX_AUDIO_SECONDS = 20 * 60;
var AUDIO_TOKENS_PER_SECOND = 10;
var MAX_AUDIO_CONTEXT_TOKENS = MAX_AUDIO_SECONDS * AUDIO_TOKENS_PER_SECOND;
var RESPONSES_AUDIO_SAMPLE_RATE = 24000;
function normalizedSamples(seconds) {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0)
    return;
  const scaled = seconds * RESPONSES_AUDIO_SAMPLE_RATE;
  const nearest = Math.round(scaled);
  return nearest / RESPONSES_AUDIO_SAMPLE_RATE === seconds ? nearest : Math.ceil(scaled);
}
function tokensForSamples(samples) {
  return Math.ceil(samples / (RESPONSES_AUDIO_SAMPLE_RATE / AUDIO_TOKENS_PER_SECOND));
}
function estimateAudioContextTokens(durationSeconds, encodedBytes) {
  const samples = normalizedSamples(durationSeconds);
  if (encodedBytes !== undefined) {
    return samples !== undefined ? tokensForSamples(samples) : Math.min(MAX_AUDIO_CONTEXT_TOKENS, Math.ceil(encodedBytes / 4));
  }
  return samples === undefined ? MAX_AUDIO_CONTEXT_TOKENS : Math.min(MAX_AUDIO_CONTEXT_TOKENS, tokensForSamples(samples));
}
function estimateHydratedAudioBytes(durationSeconds) {
  const samples = normalizedSamples(durationSeconds);
  return 2 * (samples ?? MAX_AUDIO_SECONDS * RESPONSES_AUDIO_SAMPLE_RATE);
}
function inlineAudioEstimates(encodedBytes, probe) {
  const durationSeconds = probe?.source === "probed" ? probe.durationSeconds : undefined;
  const samples = normalizedSamples(durationSeconds);
  return {
    contextTokens: estimateAudioContextTokens(probe?.source === "available" ? undefined : probe?.durationSeconds, encodedBytes),
    toolTokens: samples === undefined ? Math.ceil(encodedBytes / 4) : tokensForSamples(samples),
    hydratedBytes: estimateHydratedAudioBytes(durationSeconds)
  };
}

// ../../../pi/extensions/codex-wire/src/audio/mp4.ts
function* boxes(bytes) {
  for (let offset = 0;offset < bytes.length; ) {
    let size = bytes.readUInt32BE(offset);
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    const header = size === 1 ? 16 : 8;
    if (size === 1)
      size = Number(bytes.readBigUInt64BE(offset + 8));
    else if (!size)
      size = bytes.length - offset;
    if (size < header || offset + size > bytes.length)
      throw new RangeError("Incomplete MP4 box");
    yield { type, data: bytes.subarray(offset + header, offset + size) };
    offset += size;
  }
}
function child(parent, type) {
  for (const box of boxes(parent))
    if (box.type === type)
      return box.data;
  throw new RangeError("Missing MP4 box: " + type);
}
function timeOffset(header) {
  if (header[0] === 0)
    return 12;
  if (header[0] === 1)
    return 20;
  throw new RangeError("Unsupported MP4 header version");
}
function descriptor(data, offset, tag) {
  if (data[offset++] !== tag)
    throw new RangeError("Missing MPEG descriptor");
  let size = 0;
  for (let i = 0;i < 4; i++) {
    const byte = data.readUInt8(offset++);
    size = size * 128 + (byte & 127);
    if (byte < 128) {
      if (offset + size > data.length)
        break;
      return data.subarray(offset, offset + size);
    }
  }
  throw new RangeError("Invalid MPEG descriptor length");
}
function aacFrameTiming(table) {
  const description = child(table, "stsd");
  if (description.readUInt32BE(4) !== 1)
    return;
  const audio = child(description.subarray(8), "mp4a");
  const stream = descriptor(child(audio.subarray(28), "esds"), 4, 3);
  const decoder = descriptor(stream, 3, 4);
  const config = descriptor(decoder, 13, 5).readUInt16BE();
  const objectType = config >> 11;
  if (objectType < 1 || objectType > 3)
    return;
  const rates = [
    96000,
    88200,
    64000,
    48000,
    44100,
    32000,
    24000,
    22050,
    16000,
    12000,
    11025,
    8000,
    7350
  ];
  const rate = rates[config >> 7 & 15];
  return rate ? { samples: config & 4 ? 960 : 1024, rate } : undefined;
}
function audioTrack(movie) {
  let audio;
  for (const track of boxes(movie)) {
    if (track.type !== "trak")
      continue;
    const media = child(track.data, "mdia");
    if (child(media, "hdlr").toString("latin1", 8, 12) !== "soun")
      continue;
    if (audio)
      return;
    const header = child(track.data, "tkhd");
    audio = { id: header.readUInt32BE(timeOffset(header)), media };
  }
  return audio;
}
function measureMp4(bytes) {
  let track;
  let fragments;
  let needsMedia = false;
  let mediaBytes = 0;
  for (const { type, data } of boxes(bytes)) {
    if (type === "moov") {
      if (track)
        return;
      track = audioTrack(data);
      if (!track)
        return;
    } else if (type === "moof") {
      if (!track || needsMedia)
        return;
      needsMedia = true;
      fragments ??= 0;
      for (const fragment of boxes(data)) {
        if (fragment.type !== "traf" || child(fragment.data, "tfhd").readUInt32BE(4) !== track.id)
          continue;
        for (const run of boxes(fragment.data))
          if (run.type === "trun")
            fragments += run.data.readUInt32BE(4);
      }
    } else if (type === "mdat") {
      needsMedia = false;
      mediaBytes += data.length;
    }
  }
  if (!track || needsMedia || !mediaBytes)
    return;
  const { media } = track;
  if (fragments === undefined) {
    const timing = child(media, "mdhd");
    const offset = timeOffset(timing);
    const rate = timing.readUInt32BE(offset);
    const ticks = timing[0] === 1 ? Number(timing.readBigUInt64BE(offset + 4)) : timing.readUInt32BE(offset + 4);
    return rate && ticks && ticks !== 4294967295 && Number.isSafeInteger(ticks) ? ticks / rate : undefined;
  }
  const table = child(child(media, "minf"), "stbl");
  const timing = aacFrameTiming(table);
  if (!timing)
    return;
  for (const { type, data } of boxes(table)) {
    if (type !== "stsz" && type !== "stz2")
      continue;
    const frames = fragments + data.readUInt32BE(8);
    return frames && frames <= mediaBytes ? frames * timing.samples / timing.rate : undefined;
  }
  return;
}
function probeMp4DurationSeconds(bytes) {
  try {
    return measureMp4(bytes);
  } catch (error) {
    if (error instanceof RangeError)
      return;
    throw error;
  }
}

// ../../../pi/extensions/codex-wire/src/audio/webm.ts
function vint(data, offset, id = false) {
  const first = data.readUInt8(offset);
  const width = Math.clz32(first) - 23;
  if (width > (id ? 4 : 8))
    throw new RangeError("Invalid WebM integer");
  const mask = 255 >> width;
  let value = id ? first : first & mask;
  let unknown = value === mask;
  for (let i = 1;i < width; i++) {
    const next = data.readUInt8(offset + i);
    value = value * 256 + next;
    unknown &&= next === 255;
  }
  return { value, width, unknown };
}
var SEGMENT = 408125543;
var TRACKS = 374648427;
var CLUSTER = 524531317;
function* elements(data, flattenClusters = false) {
  for (let offset = 0;offset < data.length; ) {
    const id = vint(data, offset, true);
    offset += id.width;
    const size = vint(data, offset);
    offset += size.width;
    let end = offset + size.value;
    if (size.unknown && id.value === SEGMENT)
      end = data.length;
    if (flattenClusters && id.value === CLUSTER && size.unknown)
      continue;
    if (end > data.length)
      throw new RangeError("Incomplete WebM element");
    const body = data.subarray(offset, end);
    if (flattenClusters && id.value === CLUSTER)
      yield* elements(body);
    else
      yield { id: id.value, data: body };
    offset = end;
  }
}
function audioTrack2(tracks) {
  let track;
  for (const entry of elements(tracks)) {
    if (entry.id !== 174)
      continue;
    let number;
    let audio = false;
    let codec;
    for (const { id, data } of elements(entry.data)) {
      if (id === 215)
        number = data.readUIntBE(0, data.length);
      if (id === 131)
        audio = data.readUIntBE(0, data.length) === 2;
      if (id === 134 && data.length <= 8)
        codec = data.toString("latin1");
    }
    if (!audio)
      continue;
    if (codec !== "A_OPUS" && codec !== "A_VORBIS" || !number || track)
      return;
    track = { number, codec };
  }
  return track;
}
function declaredDuration(info) {
  let scale = 1e6;
  let ticks = 0;
  for (const { id, data } of elements(info)) {
    if (id === 2807729)
      scale = data.readUIntBE(0, data.length);
    if (id === 17545 && data.length === 4)
      ticks = data.readFloatBE();
    if (id === 17545 && data.length === 8)
      ticks = data.readDoubleBE();
  }
  const seconds = ticks * scale / 1e9;
  return seconds > 0 && Number.isFinite(seconds) ? seconds : undefined;
}
function packetSamples(block, track) {
  const number = vint(block, 0);
  if (number.value !== track)
    return 0;
  if (block.readUInt8(number.width + 2) & 6)
    throw new RangeError("Laced block");
  const toc = block.readUInt8(number.width + 3);
  const config = toc >> 3;
  const frame = config < 12 ? [480, 960, 1920, 2880][config % 4] : config < 16 ? 480 << config % 2 : 120 << config % 4;
  const code = toc & 3;
  const count = code === 3 ? block.readUInt8(number.width + 4) & 63 : code === 0 ? 1 : 2;
  if (!frame || !count || frame * count > 5760)
    throw new RangeError("Invalid Opus packet");
  return frame * count;
}
function probeWebmDurationSeconds(bytes) {
  try {
    let samples = 0;
    let track;
    let declared;
    for (const segment of elements(bytes)) {
      if (segment.id !== SEGMENT)
        continue;
      for (const { id, data } of elements(segment.data, true)) {
        if (id === 357149030)
          declared = declaredDuration(data);
        if (id === TRACKS) {
          track = audioTrack2(data);
          if (!track)
            return;
        }
        if (id !== 163 && id !== 160)
          continue;
        if (!track)
          return;
        if (track.codec === "A_VORBIS")
          return declared;
        if (id === 163)
          samples += packetSamples(data, track.number);
        else {
          for (const part of elements(data))
            if (part.id === 161)
              samples += packetSamples(part.data, track.number);
        }
      }
    }
    return samples ? samples / 48000 : undefined;
  } catch (error) {
    if (error instanceof RangeError)
      return;
    throw error;
  }
}

// ../../../pi/extensions/codex-wire/src/audio/duration.ts
function probeAudio(bytes, mimeType, format) {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mimeType === "audio/wav")
    return wavDuration(data);
  let durationSeconds;
  switch (mimeType) {
    case "audio/pcm":
      if (format && data.length % 2 === 0)
        durationSeconds = data.length / (2 * format.sample_rate);
      break;
    case "audio/mp4":
      durationSeconds = probeMp4DurationSeconds(data);
      break;
    case "audio/webm":
      durationSeconds = probeWebmDurationSeconds(data);
      break;
    case "audio/ogg":
      durationSeconds = probeOggDurationSeconds(data);
      break;
    case "audio/mpeg":
      durationSeconds = probeMp3DurationSeconds(data);
      break;
  }
  return durationSeconds === undefined ? undefined : { durationSeconds, source: "probed" };
}
function wavFormat(data) {
  if (data.length < 16)
    return;
  let encoding = data.readUInt16LE();
  if (encoding === 65534) {
    if (data.toString("hex", 26, 40) !== "000000001000800000aa00389b71")
      return;
    encoding = data.readUInt16LE(24);
  }
  if (encoding !== 1 && encoding !== 3)
    return;
  const rate = data.readUInt32LE(4);
  const stride = data.readUInt16LE(12);
  if (!rate || !stride)
    return;
  const bits = data.readUInt16LE(14);
  const consistent = (encoding !== 3 || bits === 32 || bits === 64) && data.readUInt16LE(2) * Math.ceil(bits / 8) === stride && data.readUInt32LE(8) === rate * stride;
  return {
    rate,
    stride,
    consistent,
    pcm16: data.length === 16 && encoding === 1 && bits === 16
  };
}
function wavDuration(bytes) {
  if (bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WAVE")
    return;
  const riffSize = bytes.readUInt32LE(4);
  let format;
  for (let offset = 12;offset + 8 <= bytes.length; ) {
    const type = bytes.toString("latin1", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    offset += 8;
    const data = bytes.subarray(offset, offset + size);
    if (type === "fmt ") {
      format = wavFormat(data);
      if (!format)
        return;
    } else if (type === "data" && format) {
      const { rate, stride, consistent, pcm16 } = format;
      const durationSeconds = Math.floor(data.length / stride) / rate;
      let source = "available";
      if (consistent && data.length && data.length % stride === 0) {
        const streamed = size === 4294967295 && riffSize === 4294967295;
        const complete = size === data.length && offset + size <= riffSize + 8;
        if (streamed || complete)
          source = "probed";
        else if (pcm16 && offset === 44 && size === data.length && riffSize === bytes.length - 12)
          source = "recovered";
      }
      return { durationSeconds, source };
    }
    offset += size + size % 2;
  }
  return;
}
function probeOggDurationSeconds(bytes) {
  if (bytes.length < 36 || bytes.toString("latin1", 0, 4) !== "OggS")
    return;
  const start = 27 + bytes.readUInt8(26);
  let rate;
  if (bytes.toString("latin1", start, start + 8) === "OpusHead")
    rate = 48000;
  else if (start + 16 <= bytes.length && bytes[start] === 1 && bytes.toString("latin1", start + 1, start + 7) === "vorbis")
    rate = bytes.readUInt32LE(start + 12);
  else
    return;
  const end = bytes.lastIndexOf("OggS");
  if (!rate || end <= 0 || end + 27 > bytes.length || bytes[end + 4] !== 0 || bytes.readUInt32LE(end + 14) !== bytes.readUInt32LE(14))
    return;
  const segments = bytes.readUInt8(end + 26);
  let pageEnd = end + 27 + segments;
  for (let i = end + 27;i < end + 27 + segments; i++)
    pageEnd += bytes[i] ?? 0;
  if (pageEnd !== bytes.length)
    return;
  const granule = Number(bytes.readBigInt64LE(end + 6));
  return granule > 0 && Number.isSafeInteger(granule) ? granule / rate : undefined;
}
var MPEG1_LAYER3_BITRATES = [
  0,
  32,
  40,
  48,
  56,
  64,
  80,
  96,
  112,
  128,
  160,
  192,
  224,
  256,
  320
];
var MPEG2_LAYER3_BITRATES = [
  0,
  8,
  16,
  24,
  32,
  40,
  48,
  56,
  64,
  80,
  96,
  112,
  128,
  144,
  160
];
function layer3Frame(bytes, pos) {
  const header = bytes.readUInt32BE(pos);
  if (header >>> 21 !== 2047 || (header >> 17 & 3) !== 1)
    return;
  const version = header >> 19 & 3;
  if (version === 1)
    return;
  const mpeg1 = version === 3;
  const baseRate = [44100, 48000, 32000][header >> 10 & 3];
  const kbps = (mpeg1 ? MPEG1_LAYER3_BITRATES : MPEG2_LAYER3_BITRATES)[header >> 12 & 15];
  if (!baseRate || !kbps)
    return;
  const rate = baseRate / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const samples = mpeg1 ? 1152 : 576;
  const padding = header >> 9 & 1;
  const size = Math.floor(samples * kbps * 125 / rate) + padding;
  if (pos + size > bytes.length)
    return;
  return { rate, samples, size };
}
function probeMp3DurationSeconds(bytes) {
  let pos = 0;
  if (bytes.length >= 10 && bytes.toString("latin1", 0, 3) === "ID3") {
    let size = 0;
    for (let i = 6;i < 10; i++)
      size = size << 7 | bytes.readUInt8(i) & 127;
    pos = 10 + size;
  }
  const limit = Math.min(bytes.length - 4, pos + 4096);
  while (pos <= limit && !layer3Frame(bytes, pos))
    pos++;
  if (pos > limit)
    return;
  let frames = 0;
  let rate = 0;
  let samples = 0;
  while (pos + 4 <= bytes.length) {
    if (bytes.length - pos === 128 && bytes.toString("latin1", pos, pos + 3) === "TAG")
      break;
    const frame = layer3Frame(bytes, pos);
    if (!frame || rate && rate !== frame.rate)
      return;
    if (!frames) {
      const mono = bytes.readUInt8(pos + 3) >> 6 === 3;
      const sideInfo = frame.samples === 1152 ? mono ? 17 : 32 : mono ? 9 : 17;
      const xing = pos + 4 + sideInfo;
      const tag = bytes.toString("latin1", xing, xing + 4);
      if ((tag === "Xing" || tag === "Info") && xing + 12 <= pos + frame.size && bytes.readUInt32BE(xing + 4) & 1) {
        const declared = bytes.readUInt32BE(xing + 8);
        if (declared)
          return declared * frame.samples / frame.rate;
      }
    }
    frames++;
    rate = frame.rate;
    samples += frame.samples;
    pos += frame.size;
  }
  return frames ? samples / rate : undefined;
}

// ../../../shared/codex-audio/tool-details.ts
function isValidInlinePcmFormat(value) {
  if (!isRecord3(value) || value["type"] !== "audio/pcm")
    return false;
  const rate = value["sample_rate"];
  return typeof rate === "number" && Number.isInteger(rate) && rate >= 8000 && rate <= 48000 && Object.keys(value).length === 2;
}
function toResponsesInputAudioItem(item) {
  if ("file_id" in item) {
    return { type: "input_audio", file_id: item.file_id };
  }
  return {
    type: "input_audio",
    audio_url: item.audio_url,
    ...item.format ? { format: item.format } : {}
  };
}
function toolAudioFromDetails(details) {
  if (!isRecord3(details))
    return [];
  const raw = details["codexAudio"];
  if (!Array.isArray(raw))
    return [];
  const items = [];
  for (const entry of raw) {
    const parsed = parseCodexToolAudioItem(entry);
    if (parsed)
      items.push(parsed);
  }
  return items;
}
function orderedToolBlocks(content, clips) {
  const slots = new Map;
  for (const clip of clips) {
    const index = Math.min(clip.contentIndex ?? content.length, content.length);
    const slot = slots.get(index);
    if (slot)
      slot.push(clip);
    else
      slots.set(index, [clip]);
  }
  const blocks = [];
  for (const [index, block] of content.entries()) {
    const slot = slots.get(index);
    if (slot)
      blocks.push(...slot);
    blocks.push(block);
  }
  return blocks.concat(slots.get(content.length) ?? []);
}
function isResponsesInputAudioItem(value) {
  if (!isRecord3(value) || value["type"] !== "input_audio")
    return false;
  if (typeof value["file_id"] === "string" && value["file_id"].length > 0)
    return value["audio_url"] === undefined && value["format"] === undefined;
  if (typeof value["audio_url"] === "string" && value["audio_url"].length > 0) {
    return value["file_id"] === undefined && (value["format"] === undefined || isValidInlinePcmFormat(value["format"]));
  }
  return false;
}
function parseCodexToolAudioItem(value) {
  if (!isResponsesInputAudioItem(value))
    return;
  const { contentIndex, durationSeconds, label } = value;
  return {
    ...toResponsesInputAudioItem(value),
    ...typeof contentIndex === "number" && Number.isSafeInteger(contentIndex) && contentIndex >= 0 ? { contentIndex } : {},
    ...typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0 ? { durationSeconds } : {},
    ...typeof label === "string" && label.trim() ? { label } : {}
  };
}
function isRecord3(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
// ../../../pi/extensions/codex-wire/src/audio/hosts.ts
function supportsAudioInput(model) {
  if (!model)
    return false;
  if (Array.isArray(model.input) && model.input.includes("audio"))
    return true;
  return isAstraAudioModel(model.id);
}
// ../../../pi/extensions/codex-wire/src/audio.ts
var MAX_HYDRATED_AUDIO_BYTES = 64 * 1024 * 1024;
var UNSUPPORTED_AUDIO_INPUT_PLACEHOLDER = "audio content omitted because you do not support audio input";
var AUDIO_PROCESSING_ERROR_PLACEHOLDER = "audio content omitted because it could not be processed";
var AUDIO_TOO_LARGE_PLACEHOLDER = "audio content omitted because it exceeded the supported size limit; use a smaller audio file";
var UNSUPPORTED_AUDIO_FORMAT_PLACEHOLDER = "audio content omitted because its format is not supported; use wav, mp3, m4a, webm, or ogg";
var AUDIO_BUDGET_OMITTED_PLACEHOLDER = "[Audio omitted to fit the combined audio limit.]";
function invalidDataUrl(reason) {
  return {
    ok: false,
    reason: "invalid_data_url",
    placeholder: AUDIO_PROCESSING_ERROR_PLACEHOLDER,
    error: "invalid audio data URL: " + reason
  };
}
function tooLarge(size) {
  return {
    ok: false,
    reason: "too_large",
    placeholder: AUDIO_TOO_LARGE_PLACEHOLDER,
    error: `audio input is too large (${size} bytes; max ${MAX_PROMPT_AUDIO_INPUT_BYTES} bytes)`
  };
}
function prepareInlineAudioDataUrl(audioUrl, format) {
  if (!/^data:/i.test(audioUrl))
    return invalidDataUrl("audio input must be a data URL");
  const comma = audioUrl.indexOf(",");
  if (comma < 0)
    return invalidDataUrl("missing payload separator");
  const header = audioUrl.slice(5, comma);
  const rawMime = header.split(";", 1)[0];
  if (!rawMime)
    return invalidDataUrl("missing media type");
  const mimeType = canonicalAudioMime(rawMime);
  if (!mimeType || mimeType === "audio/pcm" && !isValidInlinePcmFormat(format)) {
    return {
      ok: false,
      reason: "unsupported_format",
      placeholder: UNSUPPORTED_AUDIO_FORMAT_PLACEHOLDER,
      error: "unsupported audio format"
    };
  }
  if (!/;base64(?:;|$)/i.test(header))
    return invalidDataUrl("audio payload is not base64 encoded");
  const payload = audioUrl.slice(comma + 1);
  if (payload.length > MAX_PROMPT_AUDIO_BASE64_BYTES)
    return tooLarge(payload.length);
  if (!payload)
    return invalidDataUrl("audio payload is empty");
  if (!validAudioBase64(payload))
    return invalidDataUrl("invalid base64 payload");
  const bytes = Buffer.from(payload, "base64");
  if (bytes.byteLength > MAX_PROMPT_AUDIO_INPUT_BYTES)
    return tooLarge(bytes.byteLength);
  if (mimeType === "audio/pcm" && bytes.length % 2)
    return invalidDataUrl("incomplete PCM16 frame");
  const canonicalUrl = header === mimeType + ";base64" && audioUrl.startsWith("data:") ? audioUrl : `data:${mimeType};base64,${payload}`;
  const probe = probeAudio(bytes, mimeType, format);
  const durationSeconds = probe?.durationSeconds;
  return {
    ok: true,
    audioUrl: canonicalUrl,
    mimeType,
    bytes,
    ...inlineAudioEstimates(canonicalUrl.length, probe),
    ...durationSeconds !== undefined ? { durationSeconds } : {},
    ...mimeType === "audio/pcm" && format ? { format } : {}
  };
}

// ../../../shared/codex-provider/transport/openai-responses/native-items.ts
function legacyNamespaceToolCall(call) {
  if (call.namespace !== "history" && call.namespace !== "notes" || call.name !== call.namespace || typeof call.arguments["action"] !== "string")
    return call;
  const actions = call.namespace === "history" ? ["list_windows", "list_items", "read_item", "search_contents"] : [
    "list_files_by_prefix",
    "read_file",
    "search_contents",
    "append_to_file",
    "write_file"
  ];
  if (!actions.includes(call.arguments["action"]))
    return call;
  const { action, ...args } = call.arguments;
  return { ...call, name: action, arguments: args };
}
function recordedResponsesNamespace(block) {
  if (!("responsesNamespace" in block))
    return;
  const namespace = block.responsesNamespace;
  if (typeof namespace !== "string" || !namespace || namespace !== block.namespace)
    throw new Error("Invalid persisted Responses namespace provenance");
  return namespace;
}
function encryptedOutputFromWebRunLike(value) {
  if (!value || typeof value !== "object")
    return;
  const encryptedOutput = value["encrypted_output"];
  return typeof encryptedOutput === "string" && encryptedOutput.trim() ? encryptedOutput : undefined;
}
function encryptedWebRunOutputFromDetails(details) {
  if (!details || typeof details !== "object")
    return;
  const record = details;
  return encryptedOutputFromWebRunLike(record["webRun"]);
}
function encryptedToolOutputFromDetails(details) {
  if (!details || typeof details !== "object")
    return;
  const record = details;
  return encryptedWebRunOutputFromDetails(details) ?? encryptedOutputFromWebRunLike(record["codexHistoryNotes"]);
}
function opaqueToolOutputsFromDetails(details) {
  if (!details || typeof details !== "object")
    return [];
  const record = details;
  const notes = record["codexHistoryNotes"];
  const outputs = record["protectedOutputs"] ?? (notes && typeof notes === "object" && "cachedOutputs" in notes ? notes.cachedOutputs : record["codeMode"] === true ? record["opaqueOutputs"] : undefined);
  if (!Array.isArray(outputs))
    return [];
  return outputs.map((item) => {
    if (!item || typeof item !== "object")
      throw new Error("Invalid protected tool output");
    const value = item;
    if (typeof value["resultId"] !== "string" || typeof value["name"] !== "string" || typeof value["encryptedOutput"] !== "string" || !value["encryptedOutput"].trim())
      throw new Error("Invalid protected tool output");
    return {
      resultId: value["resultId"],
      name: value["name"],
      encryptedOutput: value["encryptedOutput"]
    };
  });
}
function isImageGenerationCallBlock(block) {
  return block.type === "image_generation_call" && typeof block.item === "object" && block.item !== null && block.item["type"] === "image_generation_call";
}
function isWebSearchCallBlock(block) {
  return block.type === "web_search_call" && typeof block.item === "object" && block.item !== null && block.item["type"] === "web_search_call";
}
function sanitizeImageGenerationCallItem(item) {
  if (!item || typeof item !== "object")
    return;
  const candidate = item;
  if (candidate["type"] !== "image_generation_call")
    return;
  if (typeof candidate["id"] !== "string" || candidate["id"] === "")
    return;
  if (typeof candidate["status"] !== "string" || candidate["status"] === "")
    return;
  if (!(typeof candidate["result"] === "string" || candidate["result"] === null))
    return;
  return {
    type: "image_generation_call",
    id: candidate["id"],
    status: candidate["status"],
    result: candidate["result"],
    ...typeof candidate["revised_prompt"] === "string" ? { revised_prompt: candidate["revised_prompt"] } : {}
  };
}
function sanitizeWebSearchCallItem(item) {
  if (!item || typeof item !== "object")
    return;
  const candidate = item;
  if (candidate["type"] !== "web_search_call")
    return;
  if (typeof candidate["id"] !== "string" || candidate["id"] === "")
    return;
  return {
    type: "web_search_call",
    id: candidate["id"],
    ...typeof candidate["status"] === "string" ? { status: candidate["status"] } : {},
    ...candidate["action"] !== undefined ? { action: candidate["action"] } : {},
    ...candidate["results"] !== undefined ? { results: candidate["results"] } : {}
  };
}
function imageDetailForResponses(block) {
  const detail = block && typeof block === "object" ? block["detail"] : undefined;
  return detail === "high" || detail === "original" ? detail : "auto";
}

// ../../../shared/codex-provider/transport/openai-responses/input-content.ts
function sanitizeSurrogates(text) {
  return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
}
var projectedImageSources = new WeakMap;
function getProjectedImageSource(item) {
  return projectedImageSources.get(item);
}
function projectInputBlock(block, allowAudio) {
  if (block.type === "text")
    return { type: "input_text", text: sanitizeSurrogates(block.text) };
  if (block.type === "image") {
    const imageUrl = `data:${block.mimeType};base64,${block.data}`;
    const part = {
      type: "input_image",
      detail: imageDetailForResponses(block),
      image_url: imageUrl
    };
    projectedImageSources.set(part, {
      source: block,
      mimeType: block.mimeType,
      data: block.data,
      imageUrl
    });
    return part;
  }
  if (!allowAudio)
    return { type: "input_text", text: UNSUPPORTED_AUDIO_INPUT_PLACEHOLDER };
  if (block.type === "input_audio")
    return toResponsesInputAudioItem(block);
  if (typeof block.data !== "string" || typeof block.mimeType !== "string") {
    return { type: "input_text", text: AUDIO_PROCESSING_ERROR_PLACEHOLDER };
  }
  return {
    type: "input_audio",
    audio_url: /^data:/i.test(block.data) ? block.data : `data:${block.mimeType};base64,${block.data}`,
    ...isValidInlinePcmFormat(block.format) ? { format: block.format } : {}
  };
}
function projectToolOutput(msg, custom, allowAudio) {
  const opaque = opaqueToolOutputsFromDetails(msg.details);
  if (opaque.length && custom)
    throw new Error("Protected results require a native tool output");
  const encrypted = opaque.length ? undefined : encryptedToolOutputFromDetails(msg.details);
  const parts = [];
  if (encrypted) {
    const hint = msg.details?.codexHistoryNotes?.attachment_hint;
    if (typeof hint === "string")
      parts.push({ type: "input_text", text: sanitizeSurrogates(hint) });
    parts.push({ type: "encrypted_content", encrypted_content: encrypted });
  }
  const content = msg.content;
  const clips = toolAudioFromDetails(msg.details);
  const hasAudio = clips.length > 0 || content.some((block) => block.type === "audio");
  if (hasAudio) {
    for (const block of orderedToolBlocks(content, clips)) {
      if (encrypted && block.type === "text")
        continue;
      parts.push(projectInputBlock(block, allowAudio));
    }
  } else if (!encrypted) {
    const text = msg.content.filter((block) => block.type === "text").map((block) => block.text).join(`
`);
    if (!opaque.length && !msg.content.some((block) => block.type === "image")) {
      return sanitizeSurrogates(text || "(see attached image)");
    }
    if (text)
      parts.push({ type: "input_text", text: sanitizeSurrogates(text) });
  }
  for (const item of opaque) {
    parts.push({
      type: "input_text",
      text: `Result ${item.resultId} (${item.name})`
    }, { type: "encrypted_content", encrypted_content: item.encryptedOutput });
  }
  if (!hasAudio) {
    for (const block of content) {
      if (block.type === "image")
        parts.push(projectInputBlock(block, allowAudio));
    }
  }
  return parts;
}

// ../../../shared/codex-provider/transport/openai-responses/shared.ts
import {
  getSystemMessageText,
  renderSystemMessageUpdate,
  resolveTranscript,
  resolveTranscriptTools
} from "@earendil-works/pi-roam/v1/worker";

// ../../../shared/codex-provider/transport/constrained-sampling.ts
class UnsupportedStrictJsonSchemaError extends Error {
}
var UNSUPPORTED_STRICT_SCHEMA_KEYS = [
  "$ref",
  "$defs",
  "definitions",
  "allOf",
  "oneOf",
  "patternProperties",
  "dependentSchemas",
  "dependencies",
  "unevaluatedProperties",
  "propertyNames",
  "contains",
  "prefixItems",
  "not",
  "if",
  "then",
  "else"
];
function isJsonSchemaObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isStructuredSchema(schema) {
  if (!isJsonSchemaObject(schema))
    return false;
  const types = typeof schema.type === "string" ? [schema.type] : Array.isArray(schema.type) ? schema.type : [];
  return types.includes("object") || types.includes("array") || schema.properties !== undefined || schema.items !== undefined;
}
function schemaAllowsNull(schema) {
  if (!isJsonSchemaObject(schema))
    return false;
  if (schema.type === "null" || Array.isArray(schema.type) && schema.type.includes("null"))
    return true;
  if (schema.const === null || Array.isArray(schema.enum) && schema.enum.includes(null))
    return true;
  return Array.isArray(schema.anyOf) && schema.anyOf.some((variant) => schemaAllowsNull(variant));
}
function makeJsonSchemaNodeStrict(schema) {
  if (!isJsonSchemaObject(schema)) {
    throw new UnsupportedStrictJsonSchemaError("boolean schemas are unsupported");
  }
  for (const key of UNSUPPORTED_STRICT_SCHEMA_KEYS) {
    if (schema[key] !== undefined) {
      throw new UnsupportedStrictJsonSchemaError(`${key} schemas are unsupported`);
    }
  }
  if (schema.anyOf !== undefined) {
    if (!Array.isArray(schema.anyOf) || schema.anyOf.length === 0) {
      throw new UnsupportedStrictJsonSchemaError("anyOf must contain at least one schema");
    }
    for (const variant of schema.anyOf) {
      if (isStructuredSchema(variant)) {
        throw new UnsupportedStrictJsonSchemaError("object and array unions are unsupported");
      }
      makeJsonSchemaNodeStrict(variant);
    }
  }
  if (schema.items !== undefined) {
    if (Array.isArray(schema.items)) {
      throw new UnsupportedStrictJsonSchemaError("tuple schemas are unsupported");
    }
    makeJsonSchemaNodeStrict(schema.items);
  }
  const isObjectSchema = schema.type === "object";
  if (schema.properties !== undefined && !isObjectSchema) {
    throw new UnsupportedStrictJsonSchemaError("properties require type object");
  }
  if (!isObjectSchema)
    return;
  if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) {
    throw new UnsupportedStrictJsonSchemaError("schema-valued or true additionalProperties is unsupported");
  }
  if (schema.properties !== undefined && !isJsonSchemaObject(schema.properties)) {
    throw new UnsupportedStrictJsonSchemaError("object properties must be a schema map");
  }
  if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some((key) => typeof key !== "string"))) {
    throw new UnsupportedStrictJsonSchemaError("object required must be a string array");
  }
  const properties = schema.properties ?? {};
  const propertyNames = Object.keys(properties);
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  if ([...required].some((key) => !propertyNames.includes(key))) {
    throw new UnsupportedStrictJsonSchemaError("required contains an unknown property");
  }
  for (const [key, property] of Object.entries(properties)) {
    makeJsonSchemaNodeStrict(property);
    if (!required.has(key) && !schemaAllowsNull(property)) {
      properties[key] = { anyOf: [property, { type: "null" }] };
    }
  }
  schema.required = propertyNames;
  schema.additionalProperties = false;
}
function makeStrictJsonSchema(schema) {
  const cloned = structuredClone(schema);
  if (!isJsonSchemaObject(cloned)) {
    throw new UnsupportedStrictJsonSchemaError("root schema must have type object");
  }
  makeJsonSchemaNodeStrict(cloned);
  if (cloned.type !== "object") {
    throw new UnsupportedStrictJsonSchemaError("root schema must have type object");
  }
  return cloned;
}
function getJsonSchemaToolParameters(tool, strict) {
  return strict === true ? makeStrictJsonSchema(tool.parameters) : tool.parameters;
}
function resolveJsonSchemaStrictSampling(tool, supportsStrictMode) {
  const config = tool.constrainedSampling;
  if (!config || config.type !== "json_schema")
    return;
  if (supportsStrictMode) {
    try {
      makeStrictJsonSchema(tool.parameters);
      return true;
    } catch (error) {
      if (!(error instanceof UnsupportedStrictJsonSchemaError))
        throw error;
      if (config.strict !== "require")
        return;
      throw new Error(`Tool "${tool.name}" requires JSON-schema constrained sampling, but ${error.message}.`);
    }
  }
  if (config.strict === "require") {
    throw new Error(`Tool "${tool.name}" requires JSON-schema constrained sampling, but strict tools are unsupported.`);
  }
  return;
}
function getGrammarToolInput(toolName, arguments_, inputProperty) {
  const input = arguments_[inputProperty];
  if (typeof input !== "string") {
    throw new Error(`Grammar tool call "${toolName}" requires argument "${inputProperty}" to be a string.`);
  }
  return input;
}
function appendGrammarToolInputJsonDelta(buffer, inputProperty, inputDelta) {
  if (buffer.closed) {
    throw new Error(`grammar tool input for property "${inputProperty}" changed after it was closed`);
  }
  if (inputDelta.length === 0)
    return;
  buffer.input += inputDelta;
  return grammarToolInputJsonStart(buffer, inputProperty) + JSON.stringify(inputDelta).slice(1, -1);
}
function closeGrammarToolInputJson(buffer, inputProperty, finalInput) {
  if (buffer.closed) {
    if (finalInput === undefined || finalInput === buffer.input)
      return;
    throw new Error(`grammar tool input for property "${inputProperty}" changed after it was closed`);
  }
  if (finalInput !== undefined && !finalInput.startsWith(buffer.input)) {
    throw new Error(`grammar tool input for property "${inputProperty}" changed non-monotonically`);
  }
  const rest = finalInput === undefined ? "" : finalInput.slice(buffer.input.length);
  if (finalInput !== undefined)
    buffer.input = finalInput;
  buffer.closed = true;
  return `${grammarToolInputJsonStart(buffer, inputProperty)}${JSON.stringify(rest).slice(1, -1)}"}`;
}
function grammarToolInputJsonStart(buffer, inputProperty) {
  if (buffer.started)
    return "";
  buffer.started = true;
  return `{${JSON.stringify(inputProperty)}:"`;
}
function inferGrammarInputProperty(tool) {
  const schema = tool.parameters;
  if (schema.type !== "object") {
    throw new Error("grammar constrained sampling requires an object parameter schema");
  }
  if (!Array.isArray(schema.required) || schema.required.length !== 1 || typeof schema.required[0] !== "string") {
    throw new Error("grammar constrained sampling requires exactly one required string property");
  }
  const inputProperty = schema.required[0];
  if (!schema.properties?.[inputProperty]) {
    throw new Error(`grammar constrained sampling requires a properties entry for ${inputProperty}`);
  }
  if (schema.properties[inputProperty]?.type !== "string") {
    throw new Error(`grammar constrained sampling property ${inputProperty} must have type string`);
  }
  return inputProperty;
}
function resolveGrammarConstrainedSampling(tool, supportsOpenAIGrammarTools) {
  const config = tool.constrainedSampling;
  if (!config || config.type !== "grammar")
    return;
  if (!supportsOpenAIGrammarTools)
    return;
  const larkDefinition = config.variants.openai_lark;
  const regexDefinition = config.variants.openai_regex;
  const hasLarkDefinition = typeof larkDefinition === "string" && larkDefinition.trim().length > 0;
  const hasRegexDefinition = typeof regexDefinition === "string" && regexDefinition.trim().length > 0;
  if (!hasLarkDefinition && !hasRegexDefinition) {
    throw new Error(`Tool "${tool.name}" cannot use grammar constrained sampling: no supported grammar variant was provided.`);
  }
  try {
    return {
      format: hasLarkDefinition ? "lark" : "regex",
      definition: hasLarkDefinition ? larkDefinition : regexDefinition,
      inputProperty: inferGrammarInputProperty(tool)
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Tool "${tool.name}" cannot use grammar constrained sampling: ${message}.`);
  }
}
function createGrammarToolInputProperties(tools, supportsOpenAIGrammarTools) {
  const properties = new Map;
  for (const tool of tools ?? []) {
    const grammar = resolveGrammarConstrainedSampling(tool, supportsOpenAIGrammarTools);
    if (grammar)
      properties.set(tool.name, grammar.inputProperty);
  }
  return properties;
}

// ../../../shared/codex-provider/transport/openai-responses/signatures.ts
function shortHash(str) {
  let h1 = 3735928559;
  let h2 = 1103547991;
  for (let i = 0;i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ h1 >>> 16, 2246822507) ^ Math.imul(h2 ^ h2 >>> 13, 3266489909);
  h2 = Math.imul(h2 ^ h2 >>> 16, 2246822507) ^ Math.imul(h1 ^ h1 >>> 13, 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}
function encodeTextSignatureV1(id, phase) {
  const payload = {
    v: 1,
    id
  };
  if (phase)
    payload.phase = phase;
  return JSON.stringify(payload);
}
function parseTextSignature(signature) {
  if (!signature)
    return;
  if (signature.startsWith("{")) {
    try {
      const parsed = JSON.parse(signature);
      if (parsed.v === 1 && typeof parsed.id === "string") {
        return parsed.phase === "commentary" || parsed.phase === "partial_answer" || parsed.phase === "final_answer" ? { id: parsed.id, phase: parsed.phase } : { id: parsed.id };
      }
    } catch {}
  }
  return { id: signature };
}

// ../../../shared/codex-provider/transport/protected-delivery-protocol.ts
var REMOTE_DELIVERY_RECEIVER = "_pi_remote_delivery";
function isEncryptedFunctionOutput(item) {
  return isRecord4(item) && item["type"] === "function_call_output" && Array.isArray(item["output"]) && item["output"].some((part) => isRecord4(part) && part["type"] === "encrypted_content");
}
function isOriginalExecCall(item) {
  return isRecord4(item) && item["type"] === "custom_tool_call" && item["name"] === "exec" && (item["namespace"] === undefined || item["namespace"] === "" || item["namespace"] === "functions");
}
function assertRemoteDeliveryPairs(input) {
  const encrypted = new Set;
  let relayed = 0;
  for (let index = 0;index < input.length; index++) {
    const output = input[index];
    if (!isEncryptedFunctionOutput(output))
      continue;
    const id = output["call_id"];
    const call = input.slice(0, index).find((item) => isRecord4(item) && item["call_id"] === id && (item["type"] === "function_call" || isOriginalExecCall(item)));
    const key = JSON.stringify(output);
    if (typeof id !== "string" || !id || !call || encrypted.has(key))
      throw new Error("Invalid encrypted Remote output ancestry or duplicate");
    if (isRecord4(call) && call["type"] === "function_call" && call["name"] === "exec")
      throw new Error("Encrypted Remote output does not match its recorded custom exec call");
    encrypted.add(key);
    if (isOriginalExecCall(call)) {
      const calls = input.flatMap((item, at) => isRecord4(item) && item["call_id"] === id && (item["type"] === "function_call" || item["type"] === "custom_tool_call") ? [at] : []);
      const receipts = input.flatMap((item, at) => isRecord4(item) && item["call_id"] === id && item["type"] === "custom_tool_call_output" ? [at] : []);
      const [callIndex] = calls;
      const [receiptIndex] = receipts;
      if (calls.length !== 1 || receipts.length !== 1 || callIndex === undefined || receiptIndex === undefined || callIndex >= receiptIndex || receiptIndex >= index)
        throw new Error("Encrypted Remote output is missing its original exec receipt or order");
      relayed++;
    }
  }
  const seen = new Set;
  for (let index = 0;index < input.length; index++) {
    const call = input[index];
    if (!isRecord4(call) || !(call["name"] === REMOTE_DELIVERY_RECEIVER || typeof call["call_id"] === "string" && call["call_id"].startsWith("host_delivery_")))
      continue;
    const id = call["call_id"];
    const output = input[index + 1];
    if (call["type"] !== "function_call" || call["name"] !== REMOTE_DELIVERY_RECEIVER || typeof id !== "string" || !/^host_delivery_[a-f0-9]{32}$/.test(id) || seen.has(id) || !isRecord4(output) || output["type"] !== "function_call_output" || output["call_id"] !== id)
      throw new Error("Invalid Remote delivery pair or order");
    seen.add(id);
    index++;
  }
  return seen.size + relayed;
}
function isRecord4(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ../../../shared/codex-provider/transport/openai-responses/tool-history.ts
function isRecord5(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function callId(item) {
  return isRecord5(item) && typeof item["call_id"] === "string" ? item["call_id"] : undefined;
}
function callFamily(item) {
  if (!isRecord5(item))
    return;
  if (item["type"] === "function_call" || item["type"] === "local_shell_call")
    return "function";
  if (item["type"] === "custom_tool_call")
    return "custom";
  if (item["type"] === "tool_search_call")
    return "search";
  return;
}
function outputFamily(item) {
  if (!isRecord5(item))
    return;
  if (item["type"] === "function_call_output")
    return "function";
  if (item["type"] === "custom_tool_call_output")
    return "custom";
  if (item["type"] === "tool_search_output" && item["execution"] !== "server" && typeof item["call_id"] === "string")
    return "search";
  return;
}
function syntheticOutputId(prefix, call) {
  const sourceId = call["id"];
  return typeof sourceId === "string" && sourceId !== "" ? `${prefix}_${shortHash(`${prefix}:${sourceId}`)}` : undefined;
}
function syntheticOutput(call, family, id) {
  if (family === "custom") {
    const outputId = syntheticOutputId("ctco", call);
    return {
      type: "custom_tool_call_output",
      ...outputId ? { id: outputId } : {},
      call_id: id,
      output: "aborted"
    };
  }
  if (family === "search") {
    const outputId = syntheticOutputId("tso", call);
    return {
      type: "tool_search_output",
      ...outputId ? { id: outputId } : {},
      call_id: id,
      status: "completed",
      execution: "client",
      tools: []
    };
  }
  const outputId = syntheticOutputId("fco", call);
  return {
    type: "function_call_output",
    ...outputId ? { id: outputId } : {},
    call_id: id,
    output: "aborted"
  };
}
function normalizeResponsesToolHistory(input) {
  assertRemoteDeliveryPairs(input);
  const calls = new Map;
  const validCalls = new Set;
  const droppedCalls = new Set;
  for (let index = 0;index < input.length; index++) {
    const item = input[index];
    const family = callFamily(item);
    const id = callId(item);
    if (!family || id === undefined)
      continue;
    if (id === "" || !isRecord5(item) || calls.has(id)) {
      droppedCalls.add(index);
      continue;
    }
    calls.set(id, { family, id, index });
    validCalls.add(index);
  }
  const matchedCalls = new Set;
  const droppedOutputs = new Set;
  for (let index = 0;index < input.length; index++) {
    const item = input[index];
    const family = outputFamily(item);
    const id = callId(item);
    if (!family)
      continue;
    const call = id === undefined ? undefined : calls.get(id);
    if (call && call.index < index && isOriginalExecCall(input[call.index]) && isEncryptedFunctionOutput(item))
      continue;
    if (!call || call.family !== family || call.index >= index || matchedCalls.has(call.id)) {
      droppedOutputs.add(index);
      continue;
    }
    matchedCalls.add(call.id);
  }
  let normalized;
  for (let index = 0;index < input.length; index++) {
    const item = input[index];
    const family = callFamily(item);
    const drop = droppedCalls.has(index) || droppedOutputs.has(index);
    if (drop) {
      normalized ??= input.slice(0, index);
      continue;
    }
    if (normalized)
      normalized.push(item);
    const id = callId(item);
    if (!family || !validCalls.has(index) || !isRecord5(item) || id === undefined)
      continue;
    if (matchedCalls.has(id))
      continue;
    normalized ??= input.slice(0, index + 1);
    normalized.push(syntheticOutput(item, family, id));
  }
  return normalized ?? input;
}

// ../../../shared/codex-provider/transport/openai-responses/message-history.ts
var NON_VISION_USER_IMAGE_PLACEHOLDER = "(image omitted: model does not support images)";
var NON_VISION_TOOL_IMAGE_PLACEHOLDER = "(tool image omitted: model does not support images)";
function replaceImagesWithPlaceholder(content, placeholder, preservePositions = false) {
  const result = [];
  let previousWasPlaceholder = false;
  for (const block of content) {
    if (block.type === "image") {
      if (preservePositions || !previousWasPlaceholder) {
        result.push({ type: "text", text: placeholder });
      }
      previousWasPlaceholder = true;
      continue;
    }
    result.push(block);
    previousWasPlaceholder = block.text === placeholder;
  }
  return result;
}
function downgradeUnsupportedImages(messages, model) {
  if (model.input.includes("image"))
    return messages;
  return messages.map((msg) => {
    if (msg.role === "user" && Array.isArray(msg.content)) {
      return {
        ...msg,
        content: replaceImagesWithPlaceholder(msg.content, NON_VISION_USER_IMAGE_PLACEHOLDER)
      };
    }
    if (msg.role === "toolResult") {
      return {
        ...msg,
        content: replaceImagesWithPlaceholder(msg.content, NON_VISION_TOOL_IMAGE_PLACEHOLDER, toolAudioFromDetails(msg.details).some((clip) => clip.contentIndex !== undefined))
      };
    }
    return msg;
  });
}
function normalizeResponsesMessageHistory(messages, model, normalizeToolCallId) {
  const toolCallIdMap = new Map;
  const imageAwareMessages = downgradeUnsupportedImages(messages, model);
  const transformed = imageAwareMessages.map((msg) => {
    if (msg.role === "user")
      return msg;
    if (msg.role === "toolResult") {
      const normalizedId = toolCallIdMap.get(msg.toolCallId);
      return normalizedId && normalizedId !== msg.toolCallId ? { ...msg, toolCallId: normalizedId } : msg;
    }
    if (msg.role === "assistant") {
      const assistantMsg = msg;
      const isSameModel = assistantMsg.provider === model.provider && assistantMsg.api === model.api && assistantMsg.model === model.id;
      const transformedContent = assistantMsg.content.flatMap((block) => {
        if (isImageGenerationCallBlock(block))
          return block;
        if (isWebSearchCallBlock(block))
          return block;
        if (block.type === "thinking") {
          if (!isSameModel)
            return [];
          if (block.redacted || block.thinkingSignature)
            return block;
          if (!block.thinking || block.thinking.trim() === "")
            return [];
          return block;
        }
        if (block.type === "text")
          return isSameModel ? block : { type: "text", text: block.text };
        if (block.type === "toolCall") {
          let normalizedToolCall = block;
          if (!isSameModel && block.thoughtSignature) {
            normalizedToolCall = { ...block };
            delete normalizedToolCall.thoughtSignature;
          }
          if (!isSameModel && normalizeToolCallId) {
            const normalizedId = normalizeToolCallId(block.id, model, assistantMsg);
            if (normalizedId !== block.id) {
              toolCallIdMap.set(block.id, normalizedId);
              normalizedToolCall = { ...normalizedToolCall, id: normalizedId };
            }
          }
          return normalizedToolCall;
        }
        return block;
      });
      return {
        ...assistantMsg,
        content: transformedContent
      };
    }
    return msg;
  });
  const result = [];
  let pendingToolCalls = [];
  let existingToolResultIds = new Set;
  const insertSyntheticToolResults = () => {
    if (pendingToolCalls.length === 0)
      return;
    for (const toolCall of pendingToolCalls) {
      if (!existingToolResultIds.has(toolCall.id)) {
        result.push({
          role: "toolResult",
          toolCallId: toolCall.id,
          toolName: toolCall.name,
          content: [{ type: "text", text: "aborted" }],
          isError: true,
          timestamp: Date.now()
        });
        existingToolResultIds.add(toolCall.id);
      }
    }
    pendingToolCalls = [];
    existingToolResultIds = new Set;
  };
  for (const msg of transformed) {
    if (msg.role === "assistant") {
      insertSyntheticToolResults();
      if (msg.stopReason === "error" || msg.stopReason === "aborted")
        continue;
      const toolCalls = msg.content.filter((block) => block.type === "toolCall");
      if (toolCalls.length > 0) {
        const seen = new Set;
        pendingToolCalls = toolCalls.filter((toolCall) => {
          if (seen.has(toolCall.id))
            return false;
          seen.add(toolCall.id);
          return true;
        });
        existingToolResultIds = new Set;
      }
      result.push(msg);
      continue;
    }
    if (msg.role === "toolResult") {
      if (!pendingToolCalls.some((toolCall) => toolCall.id === msg.toolCallId) || existingToolResultIds.has(msg.toolCallId))
        continue;
      existingToolResultIds.add(msg.toolCallId);
      result.push(msg);
      continue;
    }
    if (msg.role === "user") {
      insertSyntheticToolResults();
      result.push(msg);
      continue;
    }
    result.push(msg);
  }
  insertSyntheticToolResults();
  return result;
}

// ../../../shared/codex-provider/responses-lite-model.ts
function isGpt6ModelId(id) {
  return /^(?:gpt-6-(?:astra|sol|luna)|gpt-6\.1-(?:sol|terra)|gpt-6\.2-(?:sol|astra)|gpt-6\.3-astra)$/i.test(id?.split("/").at(-1) ?? "");
}
function supportsResponsesLiteModel(model) {
  const modelId = typeof model === "string" ? model : model?.id;
  if (!modelId)
    return false;
  const id = modelId.includes("/") ? modelId.split("/").pop() ?? modelId : modelId;
  return isGpt6ModelId(id) || /^(?:gpt-5\.6-(?:luna|terra|sol)|gpt-daybreak-(?:blue|red)-latest)$/.test(id.toLowerCase());
}
// ../../../shared/codex-provider/transport/openai-responses/tool-call-provenance.ts
function customInputProperty(block, source, execDeclaration, toolkitExecResults) {
  if ("responsesCustomInputProperty" in block) {
    const property = block.responsesCustomInputProperty;
    if (property === null)
      return;
    if (typeof property !== "string" || !property)
      throw new Error("Invalid persisted Responses custom-call provenance");
    return property;
  }
  if (block.name !== "exec" || source.api !== "openai-responses" && source.api !== "openai-codex-responses")
    return;
  const parts = block.id.split("|");
  const [callId, itemId] = parts;
  if (itemId?.startsWith("ctc_")) {
    const inputs = Object.entries(block.arguments);
    const input = inputs[0];
    if (inputs.length !== 1 || !input || typeof input[1] !== "string")
      throw new Error("Invalid persisted custom exec input");
    return input[0];
  }
  if (!callId || itemId !== "" || parts.length !== 2 || block.namespace !== undefined && block.namespace !== "functions" || Object.keys(block.arguments).length !== 1 || typeof block.arguments["code"] !== "string")
    return;
  const declaredGrammar = execDeclaration?.constrainedSampling && execDeclaration.constrainedSampling.type === "grammar";
  if (execDeclaration && !declaredGrammar)
    return;
  const liteModel = supportsResponsesLiteModel(source.model);
  const toolkitResult = toolkitExecResults.has(block.id);
  if (liteModel && (source.api === "openai-codex-responses" || declaredGrammar || toolkitResult) || declaredGrammar && toolkitResult)
    return "code";
  return;
}
function responsesCustomInputProperties(messages) {
  const toolkitExecResults = new Set;
  for (const message of messages) {
    if (message.role !== "toolResult" || message.toolName !== "exec")
      continue;
    const details = message.details;
    if (details && typeof details === "object" && "codeMode" in details && details.codeMode === true && "cellId" in details && typeof details.cellId === "string")
      toolkitExecResults.add(message.toolCallId);
  }
  const properties = new Map;
  let execDeclaration;
  for (const message of messages) {
    if (message.role === "system" && message.timestamp > 0) {
      if (message.toolsRemoved?.some((tool) => tool.name === "exec"))
        execDeclaration = undefined;
      for (const tool of message.toolsAdded ?? []) {
        if (tool.name === "exec")
          execDeclaration = tool;
      }
    } else if (message.role === "assistant") {
      for (const block of message.content) {
        if (block.type !== "toolCall")
          continue;
        const property = customInputProperty(block, message, execDeclaration, toolkitExecResults);
        if (property !== undefined)
          properties.set(block.id, property);
      }
    }
  }
  return properties;
}

// ../../../shared/codex-provider/transport/openai-responses/stream/output-items.ts
import {
  ToolCallArgumentsStream
} from "@earendil-works/pi-roam/v1/worker";

// ../../../shared/codex-provider/transport/openai-responses/stream/tool-deltas.ts
function closeCustomInput(state, finalInput) {
  return sendCustomInput(state, closeGrammarToolInputJson(state.jsonBuffer, state.property, finalInput));
}
function sendCustomInput(state, delta) {
  state.block.arguments = { [state.property]: state.jsonBuffer.input };
  if (state.unsent === "")
    return delta;
  const sent = state.unsent + (delta ?? "");
  state.unsent = "";
  return sent;
}
function applyResponsesToolDelta(event, state) {
  const { output, stream, outputStates } = state;
  if (event.type === "response.custom_tool_call_input.delta") {
    const state = outputStates.get(event.output_index);
    if (state?.kind === "custom_tool_call") {
      const delta = sendCustomInput(state, appendGrammarToolInputJsonDelta(state.jsonBuffer, state.property, event.delta));
      if (delta !== undefined)
        stream.push({
          type: "toolcall_delta",
          contentIndex: state.blockIndex,
          delta,
          partial: output
        });
    }
    return true;
  }
  if (event.type === "response.custom_tool_call_input.done") {
    const state = outputStates.get(event.output_index);
    if (state?.kind === "custom_tool_call") {
      const delta = closeCustomInput(state, event.input);
      if (delta !== undefined)
        stream.push({
          type: "toolcall_delta",
          contentIndex: state.blockIndex,
          delta,
          partial: output
        });
    }
    return true;
  }
  if (event.type === "response.function_call_arguments.delta") {
    const state = outputStates.get(event.output_index);
    if (state?.kind === "function_call") {
      state.block.arguments = state.arguments.append(event.delta);
      stream.push({
        type: "toolcall_delta",
        contentIndex: state.blockIndex,
        delta: event.delta,
        partial: output
      });
    }
  } else if (event.type === "response.function_call_arguments.done") {
    const state = outputStates.get(event.output_index);
    if (state?.kind === "function_call") {
      const replaced = state.arguments.replace(event.arguments);
      state.block.arguments = replaced.arguments;
      if (replaced.delta)
        stream.push({
          type: "toolcall_delta",
          contentIndex: state.blockIndex,
          delta: replaced.delta,
          partial: output
        });
    }
  } else
    return false;
  return true;
}

// ../../../shared/codex-provider/transport/openai-responses/stream/output-items.ts
function startResponsesOutputItem(event, state) {
  const { output, stream, outputStates, options } = state;
  const blockIndex = () => output.content.length - 1;
  const item = event.item;
  if (item.type === "custom_tool_call") {
    const customItem = item;
    const input = customItem.input ?? "";
    const property = options?.grammarToolInputProperties?.get(customItem.name) ?? "input";
    const currentBlock = {
      type: "toolCall",
      id: `${customItem.call_id}|${customItem.id ?? ""}`,
      name: customItem.name,
      arguments: { [property]: input },
      responsesCustomInputProperty: property,
      ...customItem.namespace !== undefined ? { namespace: customItem.namespace } : {}
    };
    output.content.push(currentBlock);
    const jsonBuffer = { input: "", started: false, closed: false };
    outputStates.set(event.output_index, {
      kind: "custom_tool_call",
      blockIndex: blockIndex(),
      block: currentBlock,
      property,
      jsonBuffer,
      unsent: appendGrammarToolInputJsonDelta(jsonBuffer, property, input) ?? ""
    });
    stream.push({
      type: "toolcall_start",
      contentIndex: blockIndex(),
      partial: output
    });
  } else if (item.type === "reasoning") {
    const currentBlock = { type: "thinking", thinking: "" };
    output.content.push(currentBlock);
    outputStates.set(event.output_index, {
      kind: "reasoning",
      blockIndex: blockIndex(),
      block: currentBlock,
      summaryParts: new Map,
      contentParts: new Map,
      maxSummaryIndex: -Infinity,
      maxContentIndex: -Infinity,
      activeSource: null,
      inSync: true
    });
    stream.push({
      type: "thinking_start",
      contentIndex: blockIndex(),
      partial: output
    });
  } else if (item.type === "message") {
    const currentBlock = { type: "text", text: "" };
    output.content.push(currentBlock);
    outputStates.set(event.output_index, {
      kind: "message",
      blockIndex: blockIndex(),
      block: currentBlock,
      parts: new Map,
      maxPartIndex: -Infinity,
      inSync: true
    });
    stream.push({
      type: "text_start",
      contentIndex: blockIndex(),
      partial: output
    });
  } else if (item.type === "function_call") {
    const namespace = item.namespace;
    const args = new ToolCallArgumentsStream;
    const currentBlock = {
      type: "toolCall",
      id: `${item.call_id}|${item.id ?? ""}`,
      name: item.name,
      arguments: item.arguments ? args.append(item.arguments) : {},
      ...namespace !== undefined ? { namespace } : {}
    };
    output.content.push(currentBlock);
    outputStates.set(event.output_index, {
      kind: "function_call",
      blockIndex: blockIndex(),
      block: currentBlock,
      arguments: args
    });
    stream.push({
      type: "toolcall_start",
      contentIndex: blockIndex(),
      partial: output
    });
  }
}
function finishResponsesOutputItem(event, state) {
  const { output, stream, outputStates, options } = state;
  const blockIndex = () => output.content.length - 1;
  const item = event.item;
  const customItem = item.type === "custom_tool_call" ? item : undefined;
  const customState = customItem ? outputStates.get(event.output_index) : undefined;
  const customInput = customItem?.input ?? (customState?.kind === "custom_tool_call" ? customState.jsonBuffer.input : "");
  options?.onOutputItemDone?.(customItem ? { ...customItem, input: customInput } : item);
  if (customItem) {
    const state = customState;
    if (state?.kind === "custom_tool_call") {
      const delta = closeCustomInput(state, customItem.input);
      if (delta !== undefined)
        stream.push({
          type: "toolcall_delta",
          contentIndex: state.blockIndex,
          delta,
          partial: output
        });
    }
    const property = state?.kind === "custom_tool_call" ? state.property : options?.grammarToolInputProperties?.get(customItem.name) ?? "input";
    const toolCall = state?.kind === "custom_tool_call" ? {
      ...state.block,
      arguments: { [property]: customInput },
      ...customItem.namespace !== undefined ? { namespace: customItem.namespace } : {}
    } : {
      type: "toolCall",
      id: `${customItem.call_id}|${customItem.id ?? ""}`,
      name: customItem.name,
      arguments: { [property]: customInput },
      responsesCustomInputProperty: property,
      ...customItem.namespace !== undefined ? { namespace: customItem.namespace } : {}
    };
    if (state?.kind !== "custom_tool_call") {
      output.content.push(toolCall);
      stream.push({
        type: "toolcall_start",
        contentIndex: blockIndex(),
        partial: output
      });
    } else
      output.content[state.blockIndex] = toolCall;
    const toolCallIndex = state?.kind === "custom_tool_call" ? state.blockIndex : blockIndex();
    stream.push({
      type: "toolcall_end",
      contentIndex: toolCallIndex,
      toolCall,
      partial: output
    });
    outputStates.delete(event.output_index);
  } else if (item.type === "reasoning") {
    let state = outputStates.get(event.output_index);
    if (!state || state.kind !== "reasoning") {
      const currentBlock = { type: "thinking", thinking: "" };
      output.content.push(currentBlock);
      state = {
        kind: "reasoning",
        blockIndex: blockIndex(),
        block: currentBlock,
        summaryParts: new Map,
        contentParts: new Map,
        maxSummaryIndex: -Infinity,
        maxContentIndex: -Infinity,
        activeSource: null,
        inSync: true
      };
      outputStates.set(event.output_index, state);
      stream.push({
        type: "thinking_start",
        contentIndex: state.blockIndex,
        partial: output
      });
    }
    const summaryText = item.summary?.map((summary) => summary.text).join(`

`) || "";
    const contentText = item.content?.map((content) => content.text).join(`

`) || "";
    state.block.thinking = summaryText || contentText || state.block.thinking;
    state.block.thinkingSignature = JSON.stringify(item);
    stream.push({
      type: "thinking_end",
      contentIndex: state.blockIndex,
      content: state.block.thinking,
      partial: output
    });
    outputStates.delete(event.output_index);
  } else if (item.type === "message") {
    let state = outputStates.get(event.output_index);
    if (!state || state.kind !== "message") {
      const currentBlock = { type: "text", text: "" };
      output.content.push(currentBlock);
      state = {
        kind: "message",
        blockIndex: blockIndex(),
        block: currentBlock,
        parts: new Map,
        maxPartIndex: -Infinity,
        inSync: true
      };
      outputStates.set(event.output_index, state);
      stream.push({
        type: "text_start",
        contentIndex: state.blockIndex,
        partial: output
      });
    }
    state.block.text = item.content.map((content) => content.type === "output_text" ? content.text : content.refusal).join("");
    state.block.textSignature = encodeTextSignatureV1(item.id, item.phase ?? undefined);
    stream.push({
      type: "text_end",
      contentIndex: state.blockIndex,
      content: state.block.text,
      partial: output
    });
    outputStates.delete(event.output_index);
  } else if (item.type === "function_call") {
    const state = outputStates.get(event.output_index);
    const namespace = item.namespace;
    const args = state?.kind === "function_call" ? state.arguments : new ToolCallArgumentsStream;
    if (item.arguments)
      args.replace(item.arguments);
    const parsed = args.finish();
    let toolCall;
    if (state?.kind === "function_call") {
      Object.assign(state.block, parsed);
      if (namespace !== undefined)
        state.block.namespace = namespace;
      toolCall = state.block;
    } else {
      toolCall = {
        type: "toolCall",
        id: `${item.call_id}|${item.id ?? ""}`,
        name: item.name,
        ...parsed,
        ...namespace !== undefined ? { namespace } : {}
      };
      output.content.push(toolCall);
      stream.push({
        type: "toolcall_start",
        contentIndex: blockIndex(),
        partial: output
      });
    }
    if (!item.id)
      toolCall.responsesCustomInputProperty = null;
    const toolCallIndex = state?.kind === "function_call" ? state.blockIndex : blockIndex();
    stream.push({
      type: "toolcall_end",
      contentIndex: toolCallIndex,
      toolCall,
      partial: output
    });
    outputStates.delete(event.output_index);
  } else if (item.type === "image_generation_call") {
    const imageGenerationCall = sanitizeImageGenerationCallItem(item);
    if (imageGenerationCall) {
      output.content.push({
        type: "image_generation_call",
        item: imageGenerationCall
      });
    }
    outputStates.delete(event.output_index);
  } else if (item.type === "web_search_call") {
    const webSearchCall = sanitizeWebSearchCallItem(item);
    if (webSearchCall) {
      output.content.push({
        type: "web_search_call",
        item: webSearchCall
      });
    }
    outputStates.delete(event.output_index);
  }
}

// ../../../shared/codex-provider/transport/openai-responses/stream/content-deltas.ts
var renderReasoningParts = (parts) => Array.from(parts.entries()).sort(([a], [b]) => a - b).map(([, part]) => part.text).join(`

`);
var renderMessageText = (parts) => Array.from(parts.entries()).sort(([a], [b]) => a - b).map(([, part]) => part.text).join("");
function applyResponsesContentDelta(event, state) {
  const { output, stream, outputStates } = state;
  const emitAppendedDelta = (eventType, contentIndex, previous, next) => {
    if (next.startsWith(previous)) {
      const delta = next.slice(previous.length);
      if (delta.length > 0) {
        stream.push({ type: eventType, contentIndex, delta, partial: output });
      }
    }
  };
  if (event.type === "response.reasoning_summary_part.added") {
    const itemState = outputStates.get(event.output_index);
    if (itemState?.kind === "reasoning") {
      const existed = itemState.summaryParts.has(event.summary_index);
      const hadParts = itemState.summaryParts.size > 0;
      itemState.summaryParts.set(event.summary_index, {
        text: event.part.text
      });
      if (event.summary_index > itemState.maxSummaryIndex) {
        itemState.maxSummaryIndex = event.summary_index;
      }
      if (existed || hadParts || event.part.text.length > 0 || itemState.activeSource === "content") {
        itemState.inSync = false;
      }
    }
  } else if (event.type === "response.reasoning_summary_text.delta") {
    const itemState = outputStates.get(event.output_index);
    if (itemState?.kind === "reasoning") {
      const existed = itemState.summaryParts.has(event.summary_index);
      const hadParts = itemState.summaryParts.size > 0;
      const summaryPart = itemState.summaryParts.get(event.summary_index) ?? {
        text: ""
      };
      summaryPart.text += event.delta;
      itemState.summaryParts.set(event.summary_index, summaryPart);
      if (itemState.inSync && (itemState.activeSource === null || itemState.activeSource === "summary") && event.summary_index >= itemState.maxSummaryIndex) {
        itemState.maxSummaryIndex = event.summary_index;
        itemState.activeSource = "summary";
        const appended = !existed && hadParts ? `

${event.delta}` : event.delta;
        if (appended.length > 0) {
          itemState.block.thinking += appended;
          stream.push({
            type: "thinking_delta",
            contentIndex: itemState.blockIndex,
            delta: appended,
            partial: output
          });
        }
      } else {
        if (event.summary_index > itemState.maxSummaryIndex) {
          itemState.maxSummaryIndex = event.summary_index;
        }
        const previousThinking = itemState.block.thinking;
        const nextThinking = renderReasoningParts(itemState.summaryParts);
        itemState.block.thinking = nextThinking;
        itemState.activeSource = "summary";
        itemState.inSync = true;
        emitAppendedDelta("thinking_delta", itemState.blockIndex, previousThinking, nextThinking);
      }
    }
  } else if (event.type === "response.reasoning_summary_part.done") {
    const itemState = outputStates.get(event.output_index);
    if (itemState?.kind === "reasoning") {
      itemState.summaryParts.set(event.summary_index, {
        text: event.part.text
      });
      if (event.summary_index > itemState.maxSummaryIndex) {
        itemState.maxSummaryIndex = event.summary_index;
      }
      itemState.block.thinking = renderReasoningParts(itemState.summaryParts);
      itemState.activeSource = "summary";
      itemState.inSync = true;
    }
  } else if (event.type === "response.reasoning_text.delta") {
    const itemState = outputStates.get(event.output_index);
    if (itemState?.kind === "reasoning") {
      const existed = itemState.contentParts.has(event.content_index);
      const hadParts = itemState.contentParts.size > 0;
      const contentPart = itemState.contentParts.get(event.content_index) ?? {
        text: ""
      };
      contentPart.text += event.delta;
      itemState.contentParts.set(event.content_index, contentPart);
      if (itemState.inSync && (itemState.activeSource === null || itemState.activeSource === "content") && event.content_index >= itemState.maxContentIndex) {
        itemState.maxContentIndex = event.content_index;
        itemState.activeSource = "content";
        const appended = !existed && hadParts ? `

${event.delta}` : event.delta;
        if (appended.length > 0) {
          itemState.block.thinking += appended;
          stream.push({
            type: "thinking_delta",
            contentIndex: itemState.blockIndex,
            delta: appended,
            partial: output
          });
        }
      } else {
        if (event.content_index > itemState.maxContentIndex) {
          itemState.maxContentIndex = event.content_index;
        }
        const previousThinking = itemState.block.thinking;
        const nextThinking = renderReasoningParts(itemState.contentParts);
        itemState.block.thinking = nextThinking;
        itemState.activeSource = "content";
        itemState.inSync = true;
        emitAppendedDelta("thinking_delta", itemState.blockIndex, previousThinking, nextThinking);
      }
    }
  } else if (event.type === "response.content_part.added") {
    const itemState = outputStates.get(event.output_index);
    if (itemState?.kind === "message" && (event.part.type === "output_text" || event.part.type === "refusal")) {
      const existed = itemState.parts.has(event.content_index);
      const text = event.part.type === "output_text" ? event.part.text : event.part.refusal;
      itemState.parts.set(event.content_index, {
        type: event.part.type,
        text
      });
      if (event.content_index > itemState.maxPartIndex) {
        itemState.maxPartIndex = event.content_index;
      }
      if (existed || text.length > 0) {
        itemState.inSync = false;
      }
    }
  } else if (event.type === "response.output_text.delta" || event.type === "response.refusal.delta") {
    const expectedType = event.type === "response.output_text.delta" ? "output_text" : "refusal";
    const itemState = outputStates.get(event.output_index);
    if (itemState?.kind === "message") {
      const messagePart = itemState.parts.get(event.content_index) ?? {
        type: expectedType,
        text: ""
      };
      if (messagePart.type === expectedType) {
        messagePart.text += event.delta;
        itemState.parts.set(event.content_index, messagePart);
        if (itemState.inSync && event.content_index >= itemState.maxPartIndex) {
          itemState.maxPartIndex = event.content_index;
          if (event.delta.length > 0) {
            itemState.block.text += event.delta;
            stream.push({
              type: "text_delta",
              contentIndex: itemState.blockIndex,
              delta: event.delta,
              partial: output
            });
          }
        } else {
          if (event.content_index > itemState.maxPartIndex) {
            itemState.maxPartIndex = event.content_index;
          }
          const previousText = itemState.block.text;
          const nextText = renderMessageText(itemState.parts);
          itemState.block.text = nextText;
          itemState.inSync = true;
          emitAppendedDelta("text_delta", itemState.blockIndex, previousText, nextText);
        }
      }
    }
  } else
    return false;
  return true;
}

// ../../../shared/codex-provider/transport/openai-responses/stream/completion.ts
import {
  appendAssistantMessageDiagnostic,
  calculateCost
} from "@earendil-works/pi-roam/v1/worker";
function completeResponsesOutput(event, state, model) {
  const { output, outputStates, options } = state;
  const response = event.response;
  if (response?.id)
    output.responseId = response.id;
  if (response && "input_transformations" in response)
    recordReasoningRemovals(output, response.input_transformations);
  if (response?.usage) {
    const inputDetails = response.usage.input_tokens_details;
    const cachedTokens = inputDetails?.cached_tokens || 0;
    const cacheWriteTokens = inputDetails?.cache_write_tokens || 0;
    output.usage = {
      input: Math.max(0, (response.usage.input_tokens || 0) - cachedTokens - cacheWriteTokens),
      output: response.usage.output_tokens || 0,
      cacheRead: cachedTokens,
      cacheWrite: cacheWriteTokens,
      totalTokens: response.usage.total_tokens || 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
    };
    output.usage.reasoning = response.usage.output_tokens_details?.reasoning_tokens || 0;
  }
  calculateCost(model, output.usage);
  if (options?.applyServiceTierPricing) {
    const serviceTier = options.resolveServiceTier ? options.resolveServiceTier(response?.service_tier, options.serviceTier) : response?.service_tier ?? options.serviceTier;
    options.applyServiceTierPricing(output.usage, serviceTier);
  }
  const incompleteDetails = response?.incomplete_details;
  const incompleteReason = typeof incompleteDetails?.reason === "string" ? incompleteDetails.reason : undefined;
  const rawStopReason = incompleteReason ? `${response?.status}.${incompleteReason}` : response?.status;
  if (rawStopReason !== undefined)
    output.rawStopReason = rawStopReason;
  const mappedStop = mapStopReason(response?.status, incompleteReason);
  output.stopReason = mappedStop.stopReason;
  if (mappedStop.errorMessage === undefined)
    delete output.errorMessage;
  else
    output.errorMessage = mappedStop.errorMessage;
  if (output.content.some((block) => block.type === "toolCall") && output.stopReason === "stop") {
    output.stopReason = "toolUse";
  }
  if ([...outputStates.values()].some((state) => state.kind === "function_call" || state.kind === "custom_tool_call")) {
    output.stopReason = "error";
    output.errorMessage = "Invalid Responses tool stream: response ended with an unfinished tool call";
  }
}
function recordReasoningRemovals(output, transformations) {
  if (!Array.isArray(transformations))
    return;
  const removals = [];
  const reasons = new Set;
  for (const item of transformations) {
    if (!item || typeof item !== "object")
      continue;
    const { type, action, reason } = item;
    if (type !== "reasoning" || action !== "removed" || reason === "turn_boundary")
      continue;
    if (typeof reason === "string" && !reasons.has(reason)) {
      reasons.add(reason);
      removals.push({ type, reason });
    } else {
      removals.push({ type });
    }
  }
  if (removals.length > 0)
    appendAssistantMessageDiagnostic(output, {
      type: "openai_input_transformations",
      timestamp: Date.now(),
      details: { transformations: removals }
    });
}
function mapStopReason(status, incompleteReason) {
  if (!status)
    return { stopReason: "pending" };
  switch (status) {
    case "completed":
      return { stopReason: "stop" };
    case "incomplete":
      if (incompleteReason === "max_output_tokens")
        return { stopReason: "length" };
      return {
        stopReason: "error",
        errorMessage: incompleteReason ? `Response incomplete: ${incompleteReason}` : "Response incomplete without a provider reason"
      };
    case "failed":
    case "cancelled":
      return { stopReason: "error" };
    case "in_progress":
    case "queued":
      return { stopReason: "pending" };
    default:
      throw new Error(`Unhandled stop reason: ${status}`);
  }
}

// ../../../shared/codex-provider/transport/openai-responses/stream.ts
async function processResponsesStream(openaiStream, output, stream, model, options) {
  const outputStates = new Map;
  const completedToolCallIds = new Set;
  const rejectToolCalls = (message) => {
    output.stopReason = "error";
    output.errorMessage = `Invalid Responses tool stream: ${message}`;
  };
  const state = { output, stream, outputStates, options };
  const cleanedStream = async function* () {
    try {
      yield* openaiStream;
    } finally {
      const incompleteToolCallIndexes = [...outputStates.values()].filter((state) => state.kind === "function_call" || state.kind === "custom_tool_call").map((state) => state.blockIndex).sort((left, right) => right - left);
      for (const index of incompleteToolCallIndexes)
        output.content.splice(index, 1);
    }
  }();
  for await (const event of cleanedStream) {
    if (event.type === "response.output_item.added" || event.type === "response.output_item.done") {
      const item = event.item;
      const state = outputStates.get(event.output_index);
      if (event.type === "response.output_item.added" ? state !== undefined : state && state.kind !== item.type) {
        rejectToolCalls("conflicting output items");
        return;
      }
      if (item.type === "function_call" || item.type === "custom_tool_call") {
        if (!Number.isInteger(event.output_index) || event.output_index < 0) {
          rejectToolCalls("missing or invalid output_index");
          return;
        }
        if (completedToolCallIds.has(item.call_id) || (state?.kind === "function_call" || state?.kind === "custom_tool_call") && (state.block.id !== `${item.call_id}|${item.id ?? ""}` || state.block.name !== item.name)) {
          rejectToolCalls("duplicate or mismatched tool call");
          return;
        }
        if (event.type === "response.output_item.done")
          completedToolCallIds.add(item.call_id);
      }
    }
    if (applyResponsesToolDelta(event, state) || applyResponsesContentDelta(event, state))
      continue;
    if (event.type === "response.created") {
      output.responseId = event.response.id;
    } else if (event.type === "response.output_item.added") {
      startResponsesOutputItem(event, state);
    } else if (event.type === "response.output_item.done") {
      finishResponsesOutputItem(event, state);
    } else if (event.type === "response.completed" || event.type === "response.incomplete") {
      completeResponsesOutput(event, state, model);
    } else if (event.type === "error") {
      const details = [event.code, event.message].filter(Boolean).join(": ");
      throw new Error(details || "Unknown error");
    } else if (event.type === "response.failed") {
      const error = event.response?.error;
      const details = event.response?.incomplete_details;
      const msg = error ? `${error.code || "unknown"}: ${error.message || "no message"}` : details?.reason ? `incomplete: ${details.reason}` : "Unknown error (no error details in response)";
      throw new Error(msg);
    }
  }
}

// ../../../shared/codex-provider/transport/openai-responses/shared.ts
var TOOL_UPDATE_HINT = "This is an incremental tools update. Previously declared tools remain available for direct calls unless explicitly marked unavailable. If a tool is redefined here, its latest definition replaces the earlier one.";
var CODEX_TOOL_CALL_PROVIDERS = new Set([
  "openai",
  "openai-codex",
  "opencode"
]);
function normalizeResponsesId(part) {
  const sanitized = part.replace(/[^a-zA-Z0-9_-]/g, "_");
  const normalized = sanitized.length > 64 ? sanitized.slice(0, 64) : sanitized;
  return normalized.replace(/_+$/, "");
}
function parseResponsesThinkingSignature(signature) {
  try {
    return JSON.parse(signature);
  } catch {
    return;
  }
}
function convertResponsesMessages(model, context, allowedToolCallProviders, options) {
  const normalizedContext = options?.normalizedContext ?? resolveTranscript(context, options?.supportsMidConvoSystemMessages);
  const messages = [];
  const allowAudio = supportsAudioInput(model);
  const customInputs = responsesCustomInputProperties(context.messages);
  const customCallIds = new Set;
  const buildForeignResponsesItemId = (itemId, prefix) => {
    const normalized = `${prefix}_${shortHash(itemId)}`;
    return normalized.length > 64 ? normalized.slice(0, 64) : normalized;
  };
  const normalizeToolCallId = (id, _targetModel, source) => {
    const property = customInputs.get(id);
    const remember = (normalized) => {
      if (property !== undefined)
        customInputs.set(normalized, property);
      return normalized;
    };
    if (!allowedToolCallProviders.has(model.provider))
      return remember(normalizeResponsesId(id));
    if (!id.includes("|"))
      return remember(normalizeResponsesId(id));
    const [callId, itemId] = id.split("|");
    const normalizedCallId = normalizeResponsesId(callId);
    const isForeignToolCall = source.provider !== model.provider || source.api !== model.api;
    const prefix = property === undefined ? "fc" : "ctc";
    let normalizedItemId = isForeignToolCall ? buildForeignResponsesItemId(itemId ?? "", prefix) : normalizeResponsesId(itemId ?? "");
    if (!normalizedItemId.startsWith(prefix + "_"))
      normalizedItemId = normalizeResponsesId(`${prefix}_${normalizedItemId}`);
    return remember(`${normalizedCallId}|${normalizedItemId}`);
  };
  const transformedMessages = normalizeResponsesMessageHistory(normalizedContext.messages, model, normalizeToolCallId);
  const transcriptTools = options?.transcriptTools ?? resolveTranscriptTools(normalizedContext.messages, options?.supportsAdditionalTools || options?.supportsToolSearch ? "additions" : "none");
  const anchoredToolNames = new Set;
  let declarationIndex = 0;
  for (const message of normalizedContext.messages) {
    if (message.role !== "system")
      continue;
    if (declarationIndex++ < transcriptTools.foldedSystemMessages)
      continue;
    for (const tool of message.toolsAdded ?? [])
      anchoredToolNames.add(tool.name);
  }
  let toolsDeclared = transcriptTools.requestTools.length > 0;
  const appendSystemToolAdditions = (message, seed) => {
    const tools = message.toolsAdded ?? [];
    if (tools.length === 0)
      return;
    if (options?.supportsAdditionalTools) {
      if (toolsDeclared)
        messages.push({
          type: "message",
          role: "developer",
          content: [{ type: "input_text", text: TOOL_UPDATE_HINT }]
        });
      toolsDeclared = true;
      messages.push({
        type: "additional_tools",
        role: "developer",
        tools: convertResponsesTools(tools, options.toolOptions)
      });
      return;
    }
    if (!options?.supportsToolSearch)
      return;
    const names = tools.map((tool) => tool.name);
    const searchCallId = `pi_tool_load_${shortHash(`${seed}:${names.join(",")}`)}`;
    messages.push({
      type: "tool_search_call",
      call_id: searchCallId,
      execution: "client",
      status: "completed",
      arguments: { query: names.join(" "), limit: names.length }
    });
    messages.push({
      type: "tool_search_output",
      call_id: searchCallId,
      execution: "client",
      status: "completed",
      tools: convertResponsesTools(tools, {
        ...options.toolOptions,
        toolSearchResult: true
      })
    });
  };
  const includeSystemPrompt = options?.includeSystemPrompt ?? true;
  const compat = model.compat;
  const instructionRole = model.reasoning && compat?.supportsDeveloperRole !== false ? "developer" : "system";
  let effort;
  const changeEffort = (next) => {
    if (effort !== undefined && next !== undefined && next !== effort)
      messages.push({
        type: "configuration_update",
        reasoning: { effort: next }
      });
    effort = next ?? effort;
  };
  let msgIndex = 0;
  let sourceIndex = 0;
  let systemIndex = 0;
  for (const msg of transformedMessages) {
    const isLeadingSystemMessage = sourceIndex++ === 0 && msg.role === "system";
    if (msg.role === "system") {
      if (systemIndex++ >= transcriptTools.foldedSystemMessages)
        appendSystemToolAdditions(msg, `system:${msgIndex}`);
      if (!isLeadingSystemMessage || includeSystemPrompt) {
        const text = isLeadingSystemMessage ? getSystemMessageText(msg) : renderSystemMessageUpdate(msg);
        if (text.length > 0)
          messages.push({
            role: instructionRole,
            content: sanitizeSurrogates(text)
          });
      }
    } else if (msg.role === "user") {
      if (typeof msg.content === "string") {
        messages.push({
          role: "user",
          content: [
            { type: "input_text", text: sanitizeSurrogates(msg.content) }
          ]
        });
      } else {
        const content = msg.content.map((item) => {
          const block = projectInputBlock(item, allowAudio);
          recordCustomProjection(item, block);
          return block;
        });
        if (content.length > 0)
          messages.push({ role: "user", content });
      }
    } else if (msg.role === "assistant") {
      const output = [];
      const isSameProviderAndApi = msg.provider === model.provider && msg.api === model.api;
      const isSameModel = isSameProviderAndApi && msg.model === model.id;
      const isDifferentModel = isSameProviderAndApi && msg.model !== model.id;
      if (options?.effort !== undefined && isSameModel)
        changeEffort(msg.providerThinkingLevel);
      let textBlockIndex = 0;
      for (const block of msg.content) {
        if (isImageGenerationCallBlock(block)) {
          const imageGenerationCall = sanitizeImageGenerationCallItem(block.item);
          if (imageGenerationCall)
            output.push(imageGenerationCall);
        } else if (isWebSearchCallBlock(block)) {
          const webSearchCall = sanitizeWebSearchCallItem(block.item);
          if (webSearchCall)
            output.push(webSearchCall);
        } else if (block.type === "thinking") {
          const thinkingItem = block.thinkingSignature ? parseResponsesThinkingSignature(block.thinkingSignature) : undefined;
          if (thinkingItem)
            output.push(thinkingItem);
        } else if (block.type === "text") {
          const parsedSignature = parseTextSignature(block.textSignature);
          const fallbackMessageId = textBlockIndex === 0 ? `msg_pi_${msgIndex}` : `msg_pi_${msgIndex}_${textBlockIndex}`;
          textBlockIndex++;
          let msgId = parsedSignature?.id ?? fallbackMessageId;
          if (msgId.length > 64)
            msgId = `msg_${shortHash(msgId)}`;
          output.push({
            type: "message",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: sanitizeSurrogates(block.text),
                annotations: []
              }
            ],
            status: "completed",
            id: msgId,
            ...parsedSignature?.phase ? { phase: parsedSignature.phase } : {}
          });
        } else if (block.type === "toolCall") {
          const wireCall = legacyNamespaceToolCall(block);
          const [callId, itemIdRaw] = block.id.split("|");
          const customInputProperty = customInputs.get(block.id);
          if (customInputProperty !== undefined && callId !== undefined)
            customCallIds.add(callId);
          let itemId = itemIdRaw;
          if (customInputProperty !== undefined && itemId?.startsWith("fc_")) {
            itemId = `ctc_${itemId.slice(3)}`;
          }
          const itemIdPrefix = customInputProperty === undefined ? "fc_" : "ctc_";
          if (isDifferentModel || !itemId?.startsWith(itemIdPrefix))
            itemId = undefined;
          const namespace = recordedResponsesNamespace(block) ?? (isSameModel || anchoredToolNames.has(block.name) ? block.namespace : undefined);
          const replayedCall = {
            ...itemId ? { id: itemId } : {},
            call_id: callId,
            name: wireCall.name,
            status: "completed",
            ...namespace !== undefined ? { namespace } : {}
          };
          output.push(customInputProperty === undefined ? {
            type: "function_call",
            ...replayedCall,
            arguments: JSON.stringify(wireCall.arguments)
          } : {
            type: "custom_tool_call",
            ...replayedCall,
            input: sanitizeSurrogates(getGrammarToolInput(block.name, wireCall.arguments, customInputProperty))
          });
        }
      }
      if (output.length > 0)
        messages.push(...output);
    } else if (msg.role === "toolResult") {
      const [callId = ""] = msg.toolCallId.split("|");
      const custom = customCallIds.has(callId);
      messages.push({
        type: custom ? "custom_tool_call_output" : "function_call_output",
        call_id: callId,
        output: projectToolOutput(msg, custom, allowAudio)
      });
    }
    msgIndex++;
  }
  changeEffort(options?.effort);
  return normalizeResponsesToolHistory(messages);
}
function convertResponsesTools(tools, options) {
  const defaultStrict = options?.strict === undefined ? false : options.strict;
  const supportsStrictMode = options?.supportsStrictMode ?? true;
  const supportsOpenAIGrammarTools = options?.supportsOpenAIGrammarTools ?? false;
  return tools.map((tool) => {
    const grammar = resolveGrammarConstrainedSampling(tool, supportsOpenAIGrammarTools);
    if (grammar)
      return {
        type: "custom",
        name: tool.name,
        description: tool.description,
        format: {
          type: "grammar",
          syntax: grammar.format,
          definition: grammar.definition
        },
        ...options?.toolSearchResult ? { defer_loading: true } : {}
      };
    const constrainedStrict = resolveJsonSchemaStrictSampling(tool, supportsStrictMode);
    const strict = constrainedStrict ?? defaultStrict;
    const functionTool = {
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: getJsonSchemaToolParameters(tool, strict === true),
      ...options?.toolSearchResult ? { defer_loading: true } : {}
    };
    if (supportsStrictMode)
      functionTool.strict = strict;
    return functionTool;
  });
}

// ../../../shared/codex-provider/transport/openai-codex/usage.ts
import {
  calculateCost as calculateCost2
} from "@earendil-works/pi-roam/v1/worker";
function readServiceTier(value) {
  return value === "auto" || value === "default" || value === "flex" || value === "scale" || value === "priority" || value === "fast" || value === "ultrafast" ? value : undefined;
}
function codexUltrafastCostMultiplier(modelId, now = Date.now()) {
  if (modelId === "gpt-6.2-sol" || modelId === "gpt-6.2-astra") {
    return now < Date.parse("2027-03-01T08:00:00Z") ? 3 : 6;
  }
  return modelId === "gpt-6-astra" || modelId === "gpt-6.1-sol" ? 6 : undefined;
}
function getServiceTierCostMultiplier(model, serviceTier) {
  switch (serviceTier) {
    case "ultrafast":
      return codexUltrafastCostMultiplier(model.id) ?? 1;
    case "flex":
      return 0.5;
    case "priority":
    case "fast":
      return model.id === "gpt-5.5" ? 2.5 : 2;
    default:
      return 1;
  }
}
function applyServiceTierPricing(usage, serviceTier, model) {
  const multiplier = getServiceTierCostMultiplier(model, serviceTier);
  if (multiplier === 1)
    return;
  usage.cost.input *= multiplier;
  usage.cost.output *= multiplier;
  usage.cost.cacheRead *= multiplier;
  usage.cost.cacheWrite *= multiplier;
  usage.cost.total = usage.cost.input + usage.cost.output + usage.cost.cacheRead + usage.cost.cacheWrite;
}
function resolveCodexServiceTier(responseServiceTier, requestServiceTier) {
  if (responseServiceTier === "default" && (requestServiceTier === "flex" || requestServiceTier === "priority" || requestServiceTier === "ultrafast")) {
    return requestServiceTier;
  }
  return responseServiceTier ?? requestServiceTier;
}
function finalizeUsage(output) {
  output.usage.cost.total = output.usage.cost.input + output.usage.cost.output + output.usage.cost.cacheRead + output.usage.cost.cacheWrite;
}
function priceGeneratedPrewarm(model, prewarm, tier) {
  const usage = {
    input: prewarm.inputTokens,
    cacheRead: prewarm.cachedInputTokens,
    cacheWrite: prewarm.cacheWriteInputTokens,
    output: prewarm.outputTokens ?? 0,
    totalTokens: prewarm.inputTokens + prewarm.cachedInputTokens + prewarm.cacheWriteInputTokens + (prewarm.outputTokens ?? 0),
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  };
  calculateCost2(model, usage);
  applyServiceTierPricing(usage, tier, model);
  return usage;
}

// ../../../shared/codex-provider/transport/openai-codex/stream-events.ts
var WEBSOCKET_CONNECTION_LIMIT_REACHED_CODE = "websocket_connection_limit_reached";
var PREVIOUS_RESPONSE_NOT_FOUND_CODE = "previous_response_not_found";
var SERVER_DIRECTED_CODEX_ERROR_CODES = new Set([
  "server_is_overloaded",
  "policy_capacity_unavailable"
]);
var RATE_LIMIT_MESSAGE_RETRY_CODES = new Set([
  "rate_limit_exceeded",
  "slow_down"
]);
var BACKOFF_CODEX_ERROR_CODES = new Set([
  WEBSOCKET_CONNECTION_LIMIT_REACHED_CODE,
  PREVIOUS_RESPONSE_NOT_FOUND_CODE,
  "rate_limit_exceeded",
  "slow_down"
]);
var FATAL_CODEX_ERROR_CODES = new Set([
  "api_key_spend_limit_exceeded",
  "bio_policy",
  "budget_reached",
  "context_length_exceeded",
  "credit_balance_exhausted",
  "cyber_policy",
  "flex_unavailable",
  "insufficient_quota",
  "invalid_prompt",
  "invalid_request",
  "invalid_request_error",
  "misalignment_policy_violation",
  "organization_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
  "project_spend_limit_exceeded",
  "spend_limit_reached",
  "usage_not_included",
  "usage_limit_reached"
]);

class CodexApiError extends Error {
  audio;
  code;
  payload;
  retryPolicy;
  retryable;
  retryAfter;
  status;
  constructor(message, options) {
    super(message);
    this.name = "CodexApiError";
    this.audio = options?.audio;
    this.code = options?.code;
    this.payload = options?.payload;
    this.retryPolicy = options?.retryPolicy ?? "never";
    this.retryAfter = options?.retryAfter ?? (options?.retryDelayMs !== undefined ? performance.now() + options.retryDelayMs : undefined);
    this.retryable = this.retryPolicy === "backoff" || this.retryPolicy === "server_directed" && this.retryAfter !== undefined;
    this.status = options?.status;
  }
}

class CodexRetryableStreamError extends Error {
  constructor(message) {
    super(message);
    this.name = "CodexRetryableStreamError";
  }
}

class CodexProtocolError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "CodexProtocolError";
  }
}
function isRetryableCodexStreamError(error) {
  if (error instanceof CodexApiError)
    return error.retryable;
  return !(error instanceof CodexProtocolError);
}
function isCodexApiError(error) {
  return error instanceof CodexApiError;
}
function isCodexConnectionLimitError(error) {
  return error instanceof CodexApiError && (error.code === WEBSOCKET_CONNECTION_LIMIT_REACHED_CODE || /^(?:Codex error: )?Responses websocket connection limit reached \(60 minutes\)/i.test(error.message));
}
function codexAudioRejection(error) {
  return error instanceof CodexApiError ? error.audio : undefined;
}
function isCodexServerDirectedError(error) {
  return error instanceof CodexApiError && error.retryPolicy === "server_directed";
}
function codexStreamRetryAfterDeadline(error) {
  return error instanceof CodexApiError ? error.retryAfter : undefined;
}
function codexStreamRetryDelay(error) {
  return error instanceof CodexApiError && error.retryAfter !== undefined ? Math.max(0, error.retryAfter - performance.now()) : undefined;
}
function httpRetryPolicy(code, message, status) {
  if (isTerminalCodexRejection(code, status))
    return "never";
  if (code && FATAL_CODEX_ERROR_CODES.has(code))
    return "never";
  if (status === 429) {
    return isTerminalRateLimitError(`${code ?? ""} ${message}`) ? "never" : "server_directed";
  }
  if (code && SERVER_DIRECTED_CODEX_ERROR_CODES.has(code)) {
    return "server_directed";
  }
  if (code === "slow_down" && status === 503)
    return "backoff";
  return isRetryableStreamStatus(status) ? "backoff" : "never";
}
function createCodexHttpError(message, code, status, retryAfter, audio) {
  const retryPolicy = httpRetryPolicy(code, message, status);
  return new CodexApiError(message, {
    audio,
    ...code ? { code } : {},
    status,
    retryAfter: retryPolicy === "never" ? undefined : retryAfter,
    retryPolicy
  });
}
function assertSuccessfulCodexOutput(output) {
  if (output.stopReason === "pending") {
    throw new CodexRetryableStreamError("Responses stream ended with a pending result");
  }
  if (output.stopReason === "aborted" || output.stopReason === "error") {
    throw new CodexProtocolError(output.errorMessage || "Responses stream ended without a successful result");
  }
}
function assertSuccessfulCodexStatus(status) {
  if (status === "completed")
    return;
  if (!status || status === "queued" || status === "in_progress") {
    throw new CodexRetryableStreamError("Responses stream ended with a pending result");
  }
  if (status === "failed" || status === "cancelled") {
    throw new CodexProtocolError("Responses stream ended without a successful result");
  }
  throw new CodexProtocolError(`Unhandled Codex response status: ${status}`);
}
function isRecord6(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function recordStatus(record) {
  const status = record?.["status"] ?? record?.["status_code"] ?? record?.["statusCode"];
  const parsed = typeof status === "string" && /^\d+$/.test(status) ? Number(status) : status;
  return typeof parsed === "number" && Number.isInteger(parsed) ? parsed : undefined;
}
function eventStatus(event) {
  const eventError = isRecord6(event["error"]) ? event["error"] : undefined;
  const response = isRecord6(event.response) ? event.response : undefined;
  const responseError = isRecord6(response?.["error"]) ? response["error"] : undefined;
  return recordStatus(event) ?? recordStatus(eventError) ?? recordStatus(responseError) ?? recordStatus(response);
}
function isTerminalCodexRejection(code, status) {
  if (status === undefined) {
    return code === "content_policy_violation" || code === "inference_hook_denied" || code === "invalid_access_program" || code === "unsupported_access_program" || code === "access_program_not_enabled" || code === "model_not_found";
  }
  if (status === 400) {
    return code === "content_policy_violation" || code === "model_not_found" || code === "budget_reached";
  }
  if (status === 403) {
    return code === "inference_hook_denied" || code === "access_program_not_enabled" || code === "invalid_workspace_selected" || code === "codex_workspace_access_denied" || code === "model_not_found";
  }
  return status === 404 && code === "model_not_found";
}
function streamRetryPolicy(code, message, status, defaultRetryable) {
  if (isTerminalCodexRejection(code, status))
    return "never";
  if ((code === "rate_limit_exceeded" || status === 429) && isTerminalRateLimitError(`${code ?? ""} ${message ?? ""}`)) {
    return "never";
  }
  if (code && FATAL_CODEX_ERROR_CODES.has(code))
    return "never";
  if (code && SERVER_DIRECTED_CODEX_ERROR_CODES.has(code)) {
    return "server_directed";
  }
  if (status === 429)
    return "server_directed";
  if (code && BACKOFF_CODEX_ERROR_CODES.has(code))
    return "backoff";
  if (status !== undefined) {
    return isRetryableStreamStatus(status) ? "backoff" : "never";
  }
  return defaultRetryable ? "backoff" : "never";
}
function codexApiRetryDelayMs(code, message) {
  if (!code || !RATE_LIMIT_MESSAGE_RETRY_CODES.has(code) || !message) {
    return;
  }
  const match = /try again in\s*(\d+(?:\.\d+)?)\s*(s|ms|seconds?)/i.exec(message);
  if (!match?.[1] || !match[2])
    return;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value < 0)
    return;
  const delayMs = match[2].toLowerCase() === "ms" ? value : value * 1000;
  return Number.isFinite(delayMs) ? delayMs : undefined;
}
function streamRetryAfterDeadline(headers) {
  if (!isRecord6(headers))
    return;
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value !== "string" && typeof value !== "number")
      continue;
    if (name.toLowerCase() === "retry-after")
      return codexRetryAfterDeadline(String(value));
  }
  return;
}
function streamFailureOptions(event, error, code, message) {
  const status = eventStatus(event);
  const audio = audioRejection(status, error ?? event);
  const retryPolicy = audio ? "never" : streamRetryPolicy(code, message, status, true);
  const retryAfter = retryPolicy !== "never" ? streamRetryAfterDeadline(error?.["headers"]) ?? streamRetryAfterDeadline(event["headers"]) : undefined;
  return {
    audio,
    code,
    payload: event,
    retryPolicy,
    status,
    retryAfter,
    retryDelayMs: retryPolicy === "backoff" && retryAfter === undefined ? codexApiRetryDelayMs(code, message) : undefined
  };
}
function extractCodexEventError(event, nested) {
  return {
    code: typeof event.code === "string" ? event.code : typeof nested?.["code"] === "string" ? nested["code"] : typeof nested?.["type"] === "string" ? nested["type"] : undefined,
    message: typeof event.message === "string" ? event.message : typeof nested?.["message"] === "string" ? nested["message"] : undefined
  };
}
async function* mapCodexEvents(events, output, onProviderStreamEvent) {
  let sawTerminalResponse = false;
  for await (const event of events) {
    try {
      await onProviderStreamEvent?.(event);
    } catch (error) {
      throw new CodexProtocolError(`Provider stream observer failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    const type = typeof event.type === "string" ? event.type : undefined;
    if (!type)
      continue;
    if (type === "error") {
      const error = isRecord6(event["error"]) ? event["error"] : undefined;
      const { code, message } = extractCodexEventError(event, error);
      throw new CodexApiError(`Codex error: ${codexErrorMessage(code, message) || code || JSON.stringify(event)}`, streamFailureOptions(event, error, code, message));
    }
    if (type === "response.failed") {
      const error = isRecord6(event.response?.error) ? event.response.error : undefined;
      const code = typeof error?.["code"] === "string" ? error["code"] : typeof error?.["type"] === "string" ? error["type"] : undefined;
      const message = typeof error?.["message"] === "string" ? error["message"] : undefined;
      throw new CodexApiError(codexErrorMessage(code, message) || "Codex response failed", streamFailureOptions(event, error, code, message));
    }
    if (type === "response.done" || type === "response.completed" || type === "response.incomplete") {
      sawTerminalResponse = true;
      const response = event.response;
      if (output && typeof response?.["end_turn"] === "boolean")
        output.endTurn = response["end_turn"];
      yield {
        ...event,
        type: "response.completed",
        response: response ? { ...response, status: normalizeCodexStatus(response.status) } : response
      };
      return;
    }
    yield event;
  }
  if (!sawTerminalResponse) {
    throw new Error("Stream closed before response.completed");
  }
}
function normalizeCodexStatus(status) {
  if (typeof status !== "string")
    return;
  return CODEX_RESPONSE_STATUSES.has(status) ? status : undefined;
}
function responseStreamOptions(options, model) {
  return {
    serviceTier: options?.serviceTier,
    ...options?.grammarToolInputProperties ? { grammarToolInputProperties: options.grammarToolInputProperties } : {},
    ...options?.onOutputItemDone ? { onOutputItemDone: options.onOutputItemDone } : {},
    resolveServiceTier: resolveCodexServiceTier,
    applyServiceTierPricing: (usage, serviceTier) => applyServiceTierPricing(usage, serviceTier, model)
  };
}
async function processMappedCodexResponsesStream(events, output, stream, model, options) {
  await processResponsesStream(options?.audioRecovery?.waitForOutput(events) ?? events, output, stream, model, responseStreamOptions(options, model));
}
async function processCodexResponsesStream(events, output, stream, model, options) {
  await processMappedCodexResponsesStream(mapCodexEvents(events, output, (event) => options?.onProviderStreamEvent?.(event, model)), output, stream, model, options);
}

// ../../../shared/codex-provider/transport/openai-codex/turn-state.ts
var CODEX_TURN_STATE_HEADER = "x-codex-turn-state";
function withCodexTurnState(body, turnState) {
  const current = turnState?.current();
  return current ? {
    ...body,
    client_metadata: {
      ...body.client_metadata ?? {},
      [CODEX_TURN_STATE_HEADER]: current
    }
  } : body;
}
function withCodexTurnStateHeader(headers, turnState) {
  const attemptHeaders = new Headers(headers);
  const current = turnState?.current();
  if (current)
    attemptHeaders.set(CODEX_TURN_STATE_HEADER, current);
  return attemptHeaders;
}
function createCodexTurnState() {
  let value;
  let prewarmed = false;
  const capture = (next) => {
    if (value !== undefined || !next?.trim())
      return;
    value = next.trim();
  };
  return {
    current: () => value,
    capture,
    capturePrewarm(next) {
      capture(next);
      if (value !== undefined)
        prewarmed = true;
    },
    beginTurn() {
      if (prewarmed) {
        prewarmed = false;
        return;
      }
      value = undefined;
    },
    reset() {
      value = undefined;
      prewarmed = false;
    }
  };
}
function extractCodexTurnStateFromWebSocketEvent(event) {
  if (!event || typeof event !== "object")
    return;
  const type = event.type;
  if (type !== "response.metadata" && type !== "codex.response.metadata")
    return;
  const headers = event.headers;
  if (!headers || typeof headers !== "object" || Array.isArray(headers))
    return;
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === CODEX_TURN_STATE_HEADER && typeof value === "string" && value.trim())
      return value.trim();
  }
  return;
}

// ../../../shared/codex-provider/transport/openai-codex/types.ts
function createInitialAssistantMessage(model, providerThinkingLevel) {
  return {
    role: "assistant",
    content: [],
    api: "openai-codex-responses",
    provider: model.provider,
    model: model.id,
    ...providerThinkingLevel === undefined ? {} : { providerThinkingLevel },
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
    },
    stopReason: "pending",
    timestamp: Date.now()
  };
}

// ../../../shared/codex-provider/transport/openai-codex/websocket-session-cache.ts
import { createHash as createHash2 } from "node:crypto";

// ../../../shared/codex-provider/transport/openai-codex/websocket-size.ts
var messageLimits = new WeakMap;
var MAX_U64 = (1n << 64n) - 1n;
function captureWebSocketMessageLimit(socket, value) {
  if (typeof value !== "string" || !/^\+?\d+$/.test(value))
    return;
  const limit = BigInt(value);
  if (limit <= MAX_U64)
    messageLimits.set(socket, limit);
}

class WebSocketMessageTooBigError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "WebSocketMessageTooBigError";
  }
}
function sendWebSocketRequest(socket, json, onRequestBytes) {
  const limit = messageLimits.get(socket);
  if (limit !== undefined || onRequestBytes) {
    const bytes = Buffer.byteLength(json, "utf8");
    onRequestBytes?.(bytes);
    if (limit !== undefined && bytes > limit) {
      throw new WebSocketMessageTooBigError(`WebSocket message too big: ${bytes} bytes, limit ${limit} bytes`);
    }
  }
  socket.send(json);
}

// ../../../shared/codex-provider/transport/openai-codex/websocket-proxy.ts
var MAX_WEBSOCKET_HANDSHAKE_ERROR_BYTES = 64 * 1024;
var websocketHandshakeErrors = new WeakMap;
var handshakeCatalogTags = new WeakMap;
function takeHandshakeCatalogTag(socket) {
  const tag = handshakeCatalogTags.get(socket);
  handshakeCatalogTags.delete(socket);
  return tag;
}
function firstHeaderValue(value) {
  return Array.isArray(value) ? value[0] : value;
}
function normalizeNodeHeaders(headers) {
  const record = {};
  for (const [key, value] of Object.entries(headers)) {
    record[key] = Array.isArray(value) ? value.join(", ") : value;
  }
  return record;
}
function consumeWebSocketHandshakeError(socket) {
  const error = websocketHandshakeErrors.get(socket);
  if (error)
    websocketHandshakeErrors.delete(socket);
  return error;
}
var PROXY_ENV_KEYS = new Set([
  "all_proxy",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "npm_config_http_proxy",
  "npm_config_https_proxy",
  "npm_config_no_proxy",
  "npm_config_proxy"
]);
async function createWebSocket(url, headers, env, signal, resolvedProxy) {
  const [{ WebSocket }, proxy] = await Promise.all([
    loadWebSocket(),
    resolvedProxy === undefined ? resolveWebSocketProxyForTarget(url, env) : resolvedProxy
  ]);
  const tunnel = proxy ? await createProxyTunnel(proxy) : undefined;
  if (signal?.aborted) {
    tunnel?.close();
    throw new Error("Request was aborted");
  }
  try {
    const socket = new WebSocket(url, { headers, agent: tunnel?.agent });
    socket.once("upgrade", (response) => {
      const tag = firstHeaderValue(response.headers["x-models-etag"]);
      if (tag)
        handshakeCatalogTags.set(socket, tag);
      captureWebSocketMessageLimit(socket, response.headers["x-codex-websocket-max-message-bytes"]);
    });
    socket.once("unexpected-response", (_request, response) => {
      const status = response.statusCode ?? 0;
      const retryAfter = codexRetryAfterDeadline(firstHeaderValue(response.headers["retry-after"]));
      const normalizedHeaders = normalizeNodeHeaders(response.headers);
      const chunks = [];
      let totalBytes = 0;
      let finished = false;
      const finish = (aborted = false) => {
        if (finished)
          return;
        finished = true;
        response.removeListener("data", onData);
        response.removeListener("end", onEnd);
        response.removeListener("close", onEnd);
        response.removeListener("error", onEnd);
        socket.removeListener("close", onSocketClose);
        signal?.removeEventListener("abort", onAbort);
        if (!aborted) {
          const raw = Buffer.concat(chunks).toString("utf8");
          const fallbackMessage = `Unexpected server response: ${status}`;
          if (status >= 100 && status <= 599) {
            const info = parseCodexErrorBody(raw, status, normalizedHeaders, fallbackMessage);
            websocketHandshakeErrors.set(socket, createCodexHttpError(info.friendlyMessage || info.message, info.code, status, retryAfter));
          } else {
            websocketHandshakeErrors.set(socket, new Error(fallbackMessage));
          }
        }
        response.destroy();
        socket.terminate();
      };
      const onData = (chunk) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
        const remaining = MAX_WEBSOCKET_HANDSHAKE_ERROR_BYTES - totalBytes;
        if (remaining > 0) {
          chunks.push(buffer.length > remaining ? buffer.subarray(0, remaining) : buffer);
          totalBytes += Math.min(buffer.length, remaining);
        }
        if (totalBytes >= MAX_WEBSOCKET_HANDSHAKE_ERROR_BYTES)
          finish();
      };
      const onEnd = () => finish();
      const onSocketClose = () => finish(true);
      const onAbort = () => finish(true);
      response.on("data", onData);
      response.once("end", onEnd);
      response.once("close", onEnd);
      response.once("error", onEnd);
      socket.once("close", onSocketClose);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted)
        onAbort();
    });
    socket.on("error", () => {});
    if (tunnel)
      socket.once("close", tunnel.close);
    return socket;
  } catch (error) {
    tunnel?.close();
    throw error;
  }
}
async function createProxyTunnel(proxy) {
  const { HttpsProxyAgent } = await loadProxyAgent();
  const url = new URL(proxy);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("WebSocket proxy URL must use HTTP or HTTPS");
  }
  const lifetime = new AbortController;
  const options = { signal: lifetime.signal, keepAlive: false };
  const agent = url.protocol === "https:" ? new HttpsProxyAgent(url, options) : new HttpsProxyAgent(url, options);
  return {
    agent,
    close() {
      lifetime.abort();
      agent.destroy();
    }
  };
}
function proxyTargetUrl(url) {
  return url.replace(/^wss:/, "https:").replace(/^ws:/, "http:");
}
function scopedProxyEnv(env) {
  const scoped = new Map;
  for (const [key, value] of Object.entries(env ?? {})) {
    const normalized = key.toLowerCase();
    if (PROXY_ENV_KEYS.has(normalized))
      scoped.set(normalized, value);
  }
  return scoped;
}
function withScopedProxyEnv(env, run) {
  if (typeof process === "undefined")
    return run();
  const scoped = scopedProxyEnv(env);
  if (scoped.size === 0)
    return run();
  const previous = new Map;
  for (const [key, value] of scoped.entries()) {
    const upper = key.toUpperCase();
    previous.set(key, process.env[key]);
    previous.set(upper, process.env[upper]);
    delete process.env[key];
    delete process.env[upper];
    process.env[key] = value;
  }
  try {
    return run();
  } finally {
    for (const [key, value] of previous.entries()) {
      if (value === undefined)
        delete process.env[key];
      else
        process.env[key] = value;
    }
  }
}
function resolveWebSocketProxyForTargetSync(getProxyForUrl, url, env) {
  const proxy = withScopedProxyEnv(env, () => getProxyForUrl(proxyTargetUrl(url)));
  return proxy || undefined;
}
async function resolveWebSocketProxyForTarget(url, env) {
  return resolveWebSocketProxyForTargetSync(await getProxyFromEnv(), url, env);
}

// ../../../shared/codex-provider/transport/openai-codex/websocket-connection.ts
import { randomUUID } from "node:crypto";
function getWebSocketReadyState(socket) {
  return typeof socket.readyState === "number" ? socket.readyState : undefined;
}
function isWebSocketReusable(socket) {
  const readyState = getWebSocketReadyState(socket);
  return readyState === undefined || readyState === 1;
}
var socketDiagnostics = new WeakMap;
var socketRequestOrdinals = new WeakMap;
function nextWebSocketRequestOrdinal(socket) {
  const ordinal = (socketRequestOrdinals.get(socket) ?? 0) + 1;
  socketRequestOrdinals.set(socket, ordinal);
  return ordinal;
}
function webSocketDiagnosticId(socket) {
  return socketDiagnostics.get(socket)?.id;
}
function observeWebSocketDiagnostics(socket, diagnostics, created = false) {
  const record = noThrowCodexDiagnosticsSink(diagnostics);
  const existing = socketDiagnostics.get(socket);
  if (existing) {
    if (record)
      existing.record = record;
    return;
  }
  if (!record)
    return;
  const diagnostic = {
    id: randomUUID(),
    record,
    clientClosed: false,
    closed: false
  };
  socketDiagnostics.set(socket, diagnostic);
  record({
    type: "connection",
    socketId: diagnostic.id,
    phase: created ? "created" : "observed",
    initiator: created ? "client" : "peer_or_unknown"
  });
  const closed = (event) => {
    diagnostic.closed = true;
    socket.removeEventListener("close", closed);
    const rawCode = event && typeof event === "object" && "code" in event ? event.code : undefined;
    const code = typeof rawCode === "number" && Number.isInteger(rawCode) && rawCode >= 1000 && rawCode <= 4999 ? rawCode : undefined;
    diagnostic.record({
      type: "connection",
      socketId: diagnostic.id,
      phase: "closed",
      initiator: diagnostic.clientClosed ? "client" : "peer_or_unknown",
      closeCode: code,
      closeReason: code === 1000 ? "normal" : code === 1001 ? "going_away" : code === 1009 ? "message_too_big" : code === 1006 ? "abnormal" : "other"
    });
  };
  socket.addEventListener("close", closed);
}
function closeWebSocketSilently(socket, code = 1000, reason = "done") {
  const diagnostic = socketDiagnostics.get(socket);
  if (diagnostic && !diagnostic.clientClosed && !diagnostic.closed) {
    diagnostic.clientClosed = true;
    const cause = [
      "done",
      "connect_error",
      "aborted",
      "connect_timeout",
      "session_shutdown",
      "session_reset",
      "release",
      "stale_socket"
    ].includes(reason) ? reason : "other";
    diagnostic.record({
      type: "connection",
      socketId: diagnostic.id,
      phase: "client_close",
      initiator: "client",
      cause,
      closeCode: code
    });
  }
  try {
    socket.close(code, reason);
  } catch {}
}
function nestedWebSocketError(error) {
  const wrapped = new Error(`WebSocket error: ${error.message}`, {
    cause: error
  });
  wrapped.name = "WebSocketError";
  const code = error.code;
  if (typeof code === "string" || typeof code === "number")
    wrapped.code = code;
  return wrapped;
}
function webSocketHttpStatus(value, seen = new Set) {
  if (!value || typeof value !== "object" || seen.has(value))
    return;
  seen.add(value);
  const record = value;
  for (const candidate of [
    record["status"],
    record["statusCode"],
    record["status_code"],
    record["code"]
  ]) {
    const parsed = typeof candidate === "string" && /^\d+$/.test(candidate) ? Number(candidate) : candidate;
    if (typeof parsed === "number" && Number.isInteger(parsed) && parsed >= 100 && parsed <= 599)
      return parsed;
  }
  return webSocketHttpStatus(record["error"], seen) ?? webSocketHttpStatus(record["cause"], seen) ?? webSocketHttpStatus(record["response"], seen);
}
function webSocketStatus(error) {
  const structured = webSocketHttpStatus(error);
  if (structured !== undefined)
    return structured;
  const message = error instanceof Error ? error.message : String(error);
  const match = /^(?:WebSocket error:\s*)?(?:Unexpected server response:\s*|HTTP(?:\/\d(?:\.\d)?)?\s+|WebSocket (?:handshake|upgrade)\b[^\n]*?\b)(\d{3})(?:\s+[^\n]*)?$/i.exec(message.trim());
  return match?.[1] ? Number(match[1]) : undefined;
}
function isWebSocketUpgradeRequiredError(error) {
  return webSocketStatus(error) === 426;
}
function isPermanentWebSocketError(error) {
  const status = webSocketStatus(error);
  return status === 400 || status === 429 && codexStreamRetryAfterDeadline(error) === undefined;
}
function isWebSocketUnauthorizedError(error) {
  return webSocketStatus(error) === 401;
}
function isWebSocketConnectionError(error) {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  const description = `${error instanceof Error ? `${error.name} ${error.message}` : String(error)} ${typeof code === "string" ? code : ""}`;
  return /websocket|socket|connection|network|fetch|timed? out|timeout|\b(?:ECONNRESET|ECONNREFUSED|ECONNABORTED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|EPIPE|ETIMEDOUT)\b/i.test(description);
}
function extractWebSocketError(event) {
  if (event && typeof event === "object") {
    const message = "message" in event ? event.message : undefined;
    if (typeof message === "string" && message.length > 0) {
      const error = new Error(message, { cause: event });
      const nestedError = "error" in event ? event.error : undefined;
      const code = "code" in event ? event.code : nestedError && typeof nestedError === "object" && "code" in nestedError ? nestedError.code : undefined;
      if (typeof code === "string" || typeof code === "number")
        error.code = code;
      error.status = webSocketHttpStatus(event);
      return error;
    }
    const nestedError = "error" in event ? event.error : undefined;
    if (nestedError instanceof Error && nestedError.message.length > 0)
      return nestedWebSocketError(nestedError);
    if (nestedError && typeof nestedError === "object" && "message" in nestedError) {
      const nestedMessage = nestedError.message;
      if (typeof nestedMessage === "string" && nestedMessage.length > 0)
        return nestedWebSocketError(new Error(nestedMessage));
    }
  }
  return new Error("WebSocket error");
}

class WebSocketCloseError extends Error {
  code;
  reason;
  constructor(message, options) {
    super(message);
    this.name = "WebSocketCloseError";
    this.code = options?.code;
    this.reason = options?.reason;
  }
}
function isWebSocketSizeClose(error) {
  return error instanceof WebSocketCloseError && error.code === WEBSOCKET_MESSAGE_TOO_BIG_CLOSE_CODE;
}
function extractWebSocketCloseError(event) {
  if (event && typeof event === "object") {
    const code = "code" in event ? event.code : undefined;
    const reason = "reason" in event ? event.reason : undefined;
    const codeText = typeof code === "number" ? ` ${code}` : "";
    let reasonText = typeof reason === "string" && reason.length > 0 ? ` ${reason}` : "";
    if (!reasonText && code === WEBSOCKET_MESSAGE_TOO_BIG_CLOSE_CODE) {
      reasonText = " message too big";
    }
    return new WebSocketCloseError(`WebSocket closed${codeText}${reasonText}`.trim(), {
      code: typeof code === "number" ? code : undefined,
      reason: typeof reason === "string" && reason.length > 0 ? reason : undefined
    });
  }
  return new WebSocketCloseError("WebSocket closed");
}
async function connectWebSocket(url, headers, signal, connectTimeoutMs = DEFAULT_WEBSOCKET_CONNECT_TIMEOUT_MS, env, diagnostics, resolvedProxy) {
  const wsHeaders = headersToRecord(headers);
  delete wsHeaders["OpenAI-Beta"];
  const socket = await createWebSocket(url, wsHeaders, env, signal, resolvedProxy);
  observeWebSocketDiagnostics(socket, diagnostics, true);
  return new Promise((resolve, reject) => {
    let settled = false;
    let timeout;
    const onOpen = () => {
      if (settled)
        return;
      settled = true;
      cleanup();
      resolve(socket);
    };
    const onError = (event) => {
      if (settled)
        return;
      settled = true;
      cleanup();
      const handshakeError = consumeWebSocketHandshakeError(socket);
      closeWebSocketSilently(socket, 1000, "connect_error");
      reject(handshakeError ?? extractWebSocketError(event));
    };
    const onClose = (event) => {
      if (settled)
        return;
      settled = true;
      cleanup();
      reject(consumeWebSocketHandshakeError(socket) ?? extractWebSocketCloseError(event));
    };
    const onAbort = () => {
      if (settled)
        return;
      settled = true;
      cleanup();
      closeWebSocketSilently(socket, 1000, "aborted");
      reject(new Error("Request was aborted"));
    };
    const cleanup = () => {
      if (timeout)
        clearTimeout(timeout);
      socket.removeEventListener("open", onOpen);
      socket.removeEventListener("error", onError);
      socket.removeEventListener("close", onClose);
      signal?.removeEventListener("abort", onAbort);
    };
    socket.addEventListener("open", onOpen);
    socket.addEventListener("error", onError);
    socket.addEventListener("close", onClose);
    signal?.addEventListener("abort", onAbort);
    if (connectTimeoutMs > 0) {
      timeout = setTimeout(() => {
        if (settled)
          return;
        settled = true;
        cleanup();
        closeWebSocketSilently(socket, 1000, "connect_timeout");
        reject(new Error(`WebSocket connect timeout after ${connectTimeoutMs}ms`));
      }, connectTimeoutMs);
    }
    if (signal?.aborted)
      onAbort();
  });
}

// ../../../shared/codex-provider/transport/openai-codex/session-continuity.ts
import { isDeepStrictEqual as isDeepStrictEqual2 } from "node:util";

// ../../../shared/codex-provider/transport/openai-codex/continuation-diagnostics.ts
var WEBSOCKET_REQUEST_CHANGE_REASONS = {
  model: "model_changed",
  instructions: "instructions_changed",
  tools: "tools_changed",
  tool_choice: "tool_choice_changed",
  parallel_tool_calls: "parallel_tool_calls_changed",
  reasoning: "reasoning_changed",
  store: "store_changed",
  stream: "stream_changed",
  include: "include_changed",
  service_tier: "service_tier_changed",
  prompt_cache_key: "prompt_cache_key_changed",
  text: "text_changed",
  temperature: "temperature_changed",
  access_programs: "access_programs_changed"
};
var WEBSOCKET_CONTINUATION_DECISIONS = [
  "disabled",
  "no_session_cache_entry",
  "no_continuation",
  "body_mismatch",
  "input_shorter_than_baseline",
  "input_prefix_mismatch",
  "missing_previous_response_id",
  "delta",
  ...Object.values(WEBSOCKET_REQUEST_CHANGE_REASONS)
];
var RESPONSE_ITEM_TYPES = [
  "additional_tools",
  "message",
  "agent_message",
  "reasoning",
  "local_shell_call",
  "function_call",
  "function_call_output",
  "custom_tool_call",
  "custom_tool_call_output",
  "tool_search_call",
  "tool_search_output",
  "web_search_call",
  "image_generation_call",
  "compaction",
  "context_compaction",
  "configuration_update",
  "compaction_trigger",
  "other",
  "none"
];
function continuationItemType(item) {
  if (!item || typeof item !== "object")
    return "other";
  const value = item;
  if (value["type"] === undefined && typeof value["role"] === "string" && ["user", "assistant", "system", "developer"].includes(value["role"]))
    return "message";
  return RESPONSE_ITEM_TYPES.find((type) => type !== "none" && type === value["type"]) ?? "other";
}

// ../../../shared/codex-provider/transport/openai-codex/websocket-continuation.ts
function requestBodyForWebSocketContinuationComparison(body) {
  const {
    input: _input,
    previous_response_id: _previousResponseId,
    client_metadata: _clientMetadata,
    ...rest
  } = body;
  return rest;
}
function responseInputSlicesEqual(a, aStart, b, bStart, length, responseTurnId) {
  for (let index = 0;index < length; index++) {
    if (!responsesValuesEqual(a[aStart + index], b[bStart + index], false, responseTurnId))
      return false;
  }
  return true;
}
function responseInputsEqual(a, b) {
  const left = a ?? [];
  const right = b ?? [];
  if (left.length !== right.length)
    return false;
  return responseInputSlicesEqual(left, 0, right, 0, left.length);
}
function onlyEchoesTurnId(record, responseTurnId) {
  if (typeof responseTurnId === "string" && responseTurnId && (record["type"] === "message" && record["role"] === "assistant" || record["type"] === "function_call" || record["type"] === "custom_tool_call")) {
    const metadata = record["metadata"];
    if (metadata && typeof metadata === "object" && !Array.isArray(metadata) && "turn_id" in metadata && Object.hasOwn(metadata, "turn_id") && metadata.turn_id === responseTurnId) {
      for (const field in metadata) {
        if (field !== "turn_id" && Object.hasOwn(metadata, field))
          return false;
      }
      return true;
    }
  }
  return false;
}
function comparableResponseField(record, key) {
  if (key === "internal_chat_message_metadata_passthrough")
    return false;
  if (key === "logprobs" && record["type"] === "output_text" && Array.isArray(record[key]) && record[key].length === 0)
    return false;
  if (key === "status" && record[key] === "completed" && (record["type"] === "function_call" || record["type"] === "custom_tool_call"))
    return false;
  const value = record[key];
  return value !== undefined && typeof value !== "function" && typeof value !== "symbol";
}
function responsesValuesEqual(a, b, arrayItem = false, responseTurnId) {
  if (typeof a === "function" || typeof a === "symbol")
    a = undefined;
  if (typeof b === "function" || typeof b === "symbol")
    b = undefined;
  if (typeof a === "number" && !Number.isFinite(a))
    a = null;
  if (typeof b === "number" && !Number.isFinite(b))
    b = null;
  if (arrayItem) {
    a ??= null;
    b ??= null;
  }
  if (a === b)
    return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object")
    return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    for (let index = 0;index < a.length; index++) {
      if (!responsesValuesEqual(a[index], b[index], true))
        return false;
    }
    return true;
  }
  const left = a;
  const right = b;
  let leftCount = 0;
  for (const key in left) {
    if (!Object.hasOwn(left, key) || !comparableResponseField(left, key))
      continue;
    if (key === "metadata" && right[key] === undefined && onlyEchoesTurnId(left, responseTurnId))
      continue;
    leftCount++;
    if (!Object.hasOwn(right, key) || !comparableResponseField(right, key) || !responsesValuesEqual(left[key], right[key]))
      return false;
  }
  let rightCount = 0;
  for (const key in right) {
    if (!Object.hasOwn(right, key) || !comparableResponseField(right, key))
      continue;
    if (++rightCount > leftCount)
      return false;
  }
  return rightCount === leftCount;
}
function requestBodyMismatch(previous, current) {
  const before = requestBodyForWebSocketContinuationComparison(previous);
  const after = requestBodyForWebSocketContinuationComparison(current);
  if (responsesValuesEqual(before, after))
    return;
  for (const [field, reason] of Object.entries(WEBSOCKET_REQUEST_CHANGE_REASONS)) {
    if (!responsesValuesEqual(before[field], after[field]))
      return reason;
  }
  return "body_mismatch";
}
function getFunctionCallId(item) {
  return item && typeof item === "object" && (item.type === "function_call" || item.type === "custom_tool_call") && typeof item.call_id === "string" ? item.call_id : undefined;
}
function getFunctionCallOutputId(item) {
  return item && typeof item === "object" && (item.type === "function_call_output" || item.type === "custom_tool_call_output") && typeof item.call_id === "string" ? item.call_id : undefined;
}
function getPendingToolOutputDelta(body, continuation) {
  const pendingCallIds = continuation.lastResponseItems.map(getFunctionCallId).filter((id) => id !== undefined);
  if (pendingCallIds.length === 0)
    return;
  const pending = new Set(pendingCallIds);
  const currentInput = body.input ?? [];
  let firstOutputIndex;
  for (const [index, item] of currentInput.entries()) {
    const callId = getFunctionCallOutputId(item);
    if (!callId || !pending.has(callId))
      continue;
    firstOutputIndex ??= index;
    pending.delete(callId);
  }
  return pending.size === 0 && firstOutputIndex !== undefined ? currentInput.slice(firstOutputIndex) : undefined;
}
function getCachedWebSocketInputDelta(body, continuation, validatedPrefix) {
  const bodyMismatch = requestBodyMismatch(continuation.lastRequestBody, body);
  if (bodyMismatch)
    return { decision: bodyMismatch };
  const currentInput = body.input ?? [];
  const requestInput = continuation.lastRequestBody.input ?? [];
  const responseItems = continuation.lastResponseItems;
  const baselineLength = requestInput.length + responseItems.length;
  if (validatedPrefix && validatedPrefix.input === currentInput && validatedPrefix.baselineRequestInput === requestInput && validatedPrefix.baselineResponseItems === responseItems && validatedPrefix.prefixLength === baselineLength && currentInput.length >= baselineLength) {
    return { delta: currentInput.slice(baselineLength), decision: "delta" };
  }
  const baselineItem = (index) => index < requestInput.length ? requestInput[index] : responseItems[index - requestInput.length];
  if (currentInput.length < baselineLength) {
    return {
      decision: "input_shorter_than_baseline",
      mismatch: {
        previousItemType: continuationItemType(baselineItem(currentInput.length)),
        currentItemType: "none"
      }
    };
  }
  for (let index = 0;index < baselineLength; index++) {
    const previous = baselineItem(index);
    const current = currentInput[index];
    if (responsesValuesEqual(previous, current, false, index < requestInput.length ? undefined : continuation.lastRequestBody.client_metadata?.["turn_id"]))
      continue;
    const pendingToolOutputDelta = getPendingToolOutputDelta(body, continuation);
    if (pendingToolOutputDelta) {
      return { delta: pendingToolOutputDelta, decision: "delta" };
    }
    return {
      decision: "input_prefix_mismatch",
      mismatch: {
        previousItemType: continuationItemType(previous),
        currentItemType: continuationItemType(current)
      }
    };
  }
  return { delta: currentInput.slice(baselineLength), decision: "delta" };
}
function buildCachedWebSocketRequestBody(continuation, body, validatedPrefix) {
  if (!continuation) {
    return { body, decision: "no_continuation" };
  }
  const { delta, decision, mismatch } = getCachedWebSocketInputDelta(body, continuation, validatedPrefix);
  if (!delta) {
    return { body, decision, ...mismatch ? { mismatch } : {} };
  }
  if (!continuation.lastResponseId) {
    return { body, decision: "missing_previous_response_id" };
  }
  return {
    body: {
      ...body,
      previous_response_id: continuation.lastResponseId,
      input: delta
    },
    decision: "delta"
  };
}

// ../../../shared/codex-provider/transport/openai-codex/session-continuity.ts
var canonicalSessions = new Map;
var canonicalSessionLanes = new Map;
function matchesLane(state, url, accountId, model) {
  return state.url === url && state.accountId === accountId && state.requestBody.model === model;
}
function retainInputProvenance(source, copy) {
  for (const [index, item] of source.entries())
    retainReplayProvenance(item, copy[index]);
}
function compactionRequestInput(input) {
  const first = input[0];
  const toolsPrefix = first && typeof first === "object" && first.type === "additional_tools" ? 1 : 0;
  return input.filter((item, index) => {
    if (index < toolsPrefix)
      return false;
    const source = requestItemSource(item);
    return source !== "custom" && !(index === toolsPrefix && source === "instructions");
  });
}
function validateCanonicalInput(state, preparedInput, reconstructedRequestInput = state.reconstructedRequestInput) {
  const minimumInputLength = reconstructedRequestInput.length + state.responseItems.length;
  if (preparedInput.length < minimumInputLength) {
    return "input_shorter_than_baseline";
  }
  if (!responseInputSlicesEqual(preparedInput, 0, reconstructedRequestInput, 0, reconstructedRequestInput.length)) {
    return "request_prefix_mismatch";
  }
  if (!responseInputSlicesEqual(state.responseItems, 0, preparedInput, reconstructedRequestInput.length, state.responseItems.length, state.requestBody.client_metadata?.["turn_id"])) {
    return "response_prefix_mismatch";
  }
  return "validated";
}
function compactionRequestInputFromMapped(rawInput, clonedInput) {
  const first = rawInput[0];
  const toolsPrefix = first && typeof first === "object" && first.type === "additional_tools" ? 1 : 0;
  const result = [];
  for (let index = toolsPrefix;index < rawInput.length; index++) {
    const source = requestItemSource(rawInput[index]);
    if (source !== "custom" && !(index === toolsPrefix && source === "instructions")) {
      result.push(clonedInput[index]);
    }
  }
  return result;
}
function recordCanonicalSessionResponse(args) {
  if (!args.sessionId)
    return;
  if (args.token && !canonicalSessionTokenMatches(args.sessionId, args.token))
    return;
  const reconstructedRequestInput = (args.reconstructedRequestBody ?? args.requestBody).input;
  const previous = canonicalSessions.get(args.sessionId);
  const prefix = args.validatedPrefix;
  if (previous && prefix && matchesLane(previous, args.url, args.accountId, args.requestBody.model) && reconstructedRequestInput === args.requestBody.input && previous.requestBody.input === previous.reconstructedRequestInput && prefix.input === args.requestBody.input && prefix.baselineRequestInput === previous.requestBody.input && prefix.baselineResponseItems === previous.responseItems && prefix.prefixLength === previous.requestBody.input.length + previous.responseItems.length && args.requestBody.input.length >= prefix.prefixLength) {
    const previousRequestLen = previous.requestBody.input.length;
    const clonedInput = [];
    for (let index = 0;index < prefix.prefixLength; index++) {
      const rawItem = args.requestBody.input[index];
      const reused = index < previousRequestLen ? previous.requestBody.input[index] : previous.responseItems[index - previousRequestLen];
      if (requestItemSource(rawItem) === requestItemSource(reused) && isDeepStrictEqual2(rawItem, reused)) {
        clonedInput.push(reused);
      } else {
        clonedInput.push(retainReplayProvenance(rawItem, structuredClone(rawItem)));
      }
    }
    if (args.requestBody.input.length > prefix.prefixLength) {
      const clonedTail = structuredClone(args.requestBody.input.slice(prefix.prefixLength));
      for (let index = 0;index < clonedTail.length; index++) {
        const rawIndex = prefix.prefixLength + index;
        clonedInput.push(retainReplayProvenance(args.requestBody.input[rawIndex], clonedTail[index]));
      }
    }
    const { input: _input, ...bodyWithoutInput } = args.requestBody;
    const clonedBody = {
      ...structuredClone(bodyWithoutInput),
      input: clonedInput
    };
    const snapshot = {
      accountId: args.accountId,
      url: args.url,
      requestBody: clonedBody,
      reconstructedRequestInput: clonedInput,
      compactionRequestInput: compactionRequestInputFromMapped(args.requestBody.input, clonedInput),
      responseItems: structuredClone(args.responseItems)
    };
    canonicalSessions.set(args.sessionId, snapshot);
    return snapshot;
  }
  const snapshot = {
    accountId: args.accountId,
    url: args.url,
    ...structuredClone({
      requestBody: args.requestBody,
      reconstructedRequestInput,
      compactionRequestInput: compactionRequestInput(reconstructedRequestInput),
      responseItems: args.responseItems
    })
  };
  retainInputProvenance(args.requestBody.input, snapshot.requestBody.input);
  canonicalSessions.set(args.sessionId, snapshot);
  return snapshot;
}
function captureCanonicalSessionToken(sessionId) {
  if (!sessionId)
    return;
  let lane = canonicalSessionLanes.get(sessionId);
  if (!lane) {
    lane = { identity: Symbol(), requestSequence: 0 };
    canonicalSessionLanes.set(sessionId, lane);
  }
  lane.requestSequence++;
  return {
    laneIdentity: lane.identity,
    requestSequence: lane.requestSequence
  };
}
function canonicalSessionTokenMatches(sessionId, token) {
  const lane = canonicalSessionLanes.get(sessionId);
  return lane?.identity === token.laneIdentity && token.requestSequence === lane.requestSequence;
}
function resolveCanonicalSessionRequest(sessionId, url, accountId, preparedBody) {
  const state = sessionId ? canonicalSessions.get(sessionId) : undefined;
  if (!state)
    return { body: preparedBody };
  if (!matchesLane(state, url, accountId, preparedBody.model)) {
    return { body: preparedBody, canonicalHistory: "identity_mismatch" };
  }
  const canonicalHistory = validateCanonicalInput(state, preparedBody.input);
  if (canonicalHistory !== "validated" || preparedBody.previous_response_id) {
    return { body: preparedBody, canonicalHistory };
  }
  const body = state.requestBody.input === state.reconstructedRequestInput ? preparedBody : {
    ...preparedBody,
    input: [
      ...state.requestBody.input,
      ...preparedBody.input.slice(state.reconstructedRequestInput.length)
    ]
  };
  return {
    body,
    canonicalHistory,
    validatedPrefix: {
      input: body.input,
      baselineRequestInput: state.requestBody.input,
      baselineResponseItems: state.responseItems,
      prefixLength: state.requestBody.input.length + state.responseItems.length
    }
  };
}
function clearCanonicalSessions(sessionId) {
  if (sessionId) {
    canonicalSessions.delete(sessionId);
    canonicalSessionLanes.delete(sessionId);
    return;
  }
  canonicalSessions.clear();
  canonicalSessionLanes.clear();
}

// ../../../shared/codex-provider/transport/openai-codex/websocket-session-cache.ts
var websocketSessionCache = new Map;
var websocketPreparations = new Map;
var connectingSessions = new Map;
var websocketSseFallbackSessions = new Map;
var retiringWebSockets = new Map;
var CONTINUATION_HEADERS = new Set([
  "openai-beta",
  "thread-id",
  "x-client-request-id",
  "x-codex-routing-hint",
  "x-codex-turn-metadata"
]);
function routeIdentityHeaders(headers) {
  return [...headers.entries()].filter(([name]) => !CONTINUATION_HEADERS.has(name.toLowerCase())).sort(([left], [right]) => left.localeCompare(right));
}
async function websocketRouteKey(url, headers, accountId, env) {
  const proxy = await resolveWebSocketProxyForTarget(url, env);
  const handshakeIdentity = JSON.stringify([
    accountId,
    new URL(url).href,
    proxy ?? null,
    routeIdentityHeaders(headers)
  ]);
  return {
    key: createHash2("sha256").update(handshakeIdentity).digest("base64url"),
    proxy: proxy ?? null
  };
}
function isWebSocketSseFallbackActive(sessionId) {
  if (!sessionId)
    return false;
  const until = websocketSseFallbackSessions.get(sessionId);
  if (until === undefined)
    return false;
  if (until === Number.POSITIVE_INFINITY || performance.now() < until) {
    return true;
  }
  websocketSseFallbackSessions.delete(sessionId);
  return false;
}
function recordWebSocketSseFallback(sessionId, options) {
  if (!sessionId)
    return;
  const existing = websocketSseFallbackSessions.get(sessionId);
  const nextUntil = options?.until ?? Number.POSITIVE_INFINITY;
  if (existing !== undefined && existing >= nextUntil)
    return;
  websocketSseFallbackSessions.set(sessionId, nextUntil);
}
function closeReleasedWebSocket(socket, sessionId, closeAfter) {
  if (!closeAfter) {
    closeWebSocketSilently(socket, 1000, "release");
    return;
  }
  retiringWebSockets.set(socket, sessionId);
  const close = () => {
    if (retiringWebSockets.delete(socket))
      closeWebSocketSilently(socket, 1000, "release");
  };
  closeAfter.then(close, close);
}
function abortWebSocketPreparations(sessionId) {
  const preparations = sessionId ? [websocketPreparations.get(sessionId)] : [...websocketPreparations.values()];
  for (const controller of preparations)
    controller?.abort();
}
function closeWebSocketSessions(sessionId, cause = "session_shutdown") {
  for (const [socket, owner] of retiringWebSockets) {
    if (sessionId && owner !== sessionId)
      continue;
    retiringWebSockets.delete(socket);
    closeWebSocketSilently(socket, 1000, cause);
  }
  abortWebSocketPreparations(sessionId);
  const closeEntry = (entry) => {
    closeWebSocketSilently(entry.socket, 1000, cause);
  };
  if (sessionId) {
    for (const entry of websocketSessionCache.get(sessionId)?.values() ?? [])
      closeEntry(entry);
    websocketSessionCache.delete(sessionId);
    return;
  }
  for (const routeEntries of websocketSessionCache.values()) {
    for (const entry of routeEntries.values())
      closeEntry(entry);
  }
  websocketSessionCache.clear();
}
function closeOpenAICodexWebSocketSessions(sessionId) {
  closeWebSocketSessions(sessionId);
  clearCanonicalSessions(sessionId);
  if (sessionId) {
    websocketSseFallbackSessions.delete(sessionId);
    return;
  }
  websocketSseFallbackSessions.clear();
}
function canPreconnectWebSocket(sessionId) {
  return !websocketPreparations.has(sessionId) && !connectingSessions.has(sessionId) && !isWebSocketSseFallbackActive(sessionId) && ![...websocketSessionCache.get(sessionId)?.values() ?? []].some((entry) => entry.busy || isWebSocketReusable(entry.socket));
}
function preconnectWebSocket(url, headers, sessionId, accountId, signal, connectTimeoutMs, env, onFailure, diagnostics) {
  if (signal?.aborted || !canPreconnectWebSocket(sessionId))
    return;
  const controller = new AbortController;
  websocketPreparations.set(sessionId, controller);
  const combinedSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  let entry;
  let attemptedRoute;
  let failure;
  const release = () => {
    combinedSignal.removeEventListener("abort", release);
    if (websocketPreparations.get(sessionId) === controller)
      websocketPreparations.delete(sessionId);
    if (entry)
      closeWebSocketSilently(entry.socket, 1000, "release");
    entry = undefined;
  };
  combinedSignal.addEventListener("abort", release, { once: true });
  const operation = (async () => {
    const route = await websocketRouteKey(url, headers, accountId, env);
    attemptedRoute = route.key;
    if (combinedSignal.aborted)
      return;
    const socket = await connectWebSocket(url, headers, combinedSignal, connectTimeoutMs, env, diagnostics, route.proxy);
    entry = { socket, busy: false, createdAtMs: Date.now() };
    if (combinedSignal.aborted)
      release();
  })().catch((error) => {
    failure = { error };
    if (!combinedSignal.aborted)
      onFailure(error);
  });
  return {
    async handoff(finalUrl, finalHeaders, finalAccountId, finalEnv, keep) {
      try {
        if (!keep || combinedSignal.aborted || headers.get("x-codex-routing-hint") !== finalHeaders.get("x-codex-routing-hint"))
          return;
        const finalRoute = await websocketRouteKey(finalUrl, finalHeaders, finalAccountId, finalEnv);
        if (attemptedRoute && attemptedRoute !== finalRoute.key)
          return;
        await operation;
        if (combinedSignal.aborted || attemptedRoute !== finalRoute.key || isWebSocketSseFallbackActive(sessionId))
          return;
        if (entry && isWebSocketReusable(entry.socket)) {
          let routes = websocketSessionCache.get(sessionId);
          if (!routes) {
            routes = new Map;
            websocketSessionCache.set(sessionId, routes);
          }
          const existing = routes.get(finalRoute.key);
          if (!existing || !existing.busy && !isWebSocketReusable(existing.socket)) {
            routes.set(finalRoute.key, entry);
            entry = undefined;
          }
        }
        return failure;
      } finally {
        controller.abort();
      }
    },
    async close() {
      controller.abort();
      await operation;
    }
  };
}
async function acquireWebSocket(url, headers, sessionId, accountId, signal, connectTimeoutMs, env, diagnostics) {
  if (!sessionId) {
    const socket = await connectWebSocket(url, headers, signal, connectTimeoutMs, env, diagnostics);
    return {
      socket,
      reused: false,
      socketAgeMs: 0,
      release: ({ closeAfter } = {}) => closeReleasedWebSocket(socket, sessionId, closeAfter)
    };
  }
  const { key: routeKey, proxy } = await websocketRouteKey(url, headers, accountId, env);
  if (signal?.aborted)
    throw new Error("Request was aborted");
  let routeEntries = websocketSessionCache.get(sessionId);
  const cached = routeEntries?.get(routeKey);
  if (cached) {
    if (!cached.busy && isWebSocketReusable(cached.socket)) {
      observeWebSocketDiagnostics(cached.socket, diagnostics);
      cached.busy = true;
      return {
        socket: cached.socket,
        routeKey,
        entry: cached,
        reused: true,
        socketAgeMs: Math.max(0, Date.now() - cached.createdAtMs),
        release: ({ keep, closeAfter } = {}) => {
          if (!keep || !isWebSocketReusable(cached.socket)) {
            closeReleasedWebSocket(cached.socket, sessionId, closeAfter);
            const currentEntries = websocketSessionCache.get(sessionId);
            if (currentEntries?.get(routeKey) === cached)
              currentEntries.delete(routeKey);
            if (currentEntries?.size === 0)
              websocketSessionCache.delete(sessionId);
            return;
          }
          cached.busy = false;
        }
      };
    }
    if (cached.busy) {
      const socket = await connectWebSocket(url, headers, signal, connectTimeoutMs, env, diagnostics);
      return {
        socket,
        routeKey,
        reused: false,
        socketAgeMs: 0,
        release: ({ closeAfter } = {}) => closeReleasedWebSocket(socket, sessionId, closeAfter)
      };
    }
    if (!isWebSocketReusable(cached.socket)) {
      closeWebSocketSilently(cached.socket, 1000, "stale_socket");
      routeEntries?.delete(routeKey);
      if (routeEntries?.size === 0)
        websocketSessionCache.delete(sessionId);
    }
  }
  abortWebSocketPreparations(sessionId);
  connectingSessions.set(sessionId, (connectingSessions.get(sessionId) ?? 0) + 1);
  let socket;
  try {
    socket = await connectWebSocket(url, headers, signal, connectTimeoutMs, env, diagnostics, proxy);
  } finally {
    const remaining = (connectingSessions.get(sessionId) ?? 1) - 1;
    if (remaining)
      connectingSessions.set(sessionId, remaining);
    else
      connectingSessions.delete(sessionId);
  }
  if (signal?.aborted) {
    closeWebSocketSilently(socket, 1000, "aborted");
    throw new Error("Request was aborted");
  }
  const entry = {
    socket,
    busy: true,
    createdAtMs: Date.now()
  };
  routeEntries = websocketSessionCache.get(sessionId);
  if (!routeEntries) {
    routeEntries = new Map;
    websocketSessionCache.set(sessionId, routeEntries);
  }
  routeEntries.set(routeKey, entry);
  return {
    socket,
    routeKey,
    entry,
    reused: false,
    socketAgeMs: 0,
    release: ({ keep, closeAfter } = {}) => {
      if (!keep || !isWebSocketReusable(entry.socket)) {
        closeReleasedWebSocket(entry.socket, sessionId, closeAfter);
        const currentEntries = websocketSessionCache.get(sessionId);
        if (currentEntries?.get(routeKey) === entry)
          currentEntries.delete(routeKey);
        if (currentEntries?.size === 0)
          websocketSessionCache.delete(sessionId);
        return;
      }
      entry.busy = false;
    }
  };
}
// ../../../shared/codex-provider/transport/openai-codex/websocket-parser.ts
var utf8Decoder = new TextDecoder;
function decodeWebSocketDataSync(data) {
  if (typeof data === "string")
    return data;
  if (data instanceof ArrayBuffer) {
    return utf8Decoder.decode(new Uint8Array(data));
  }
  if (ArrayBuffer.isView(data)) {
    return utf8Decoder.decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  return;
}
async function decodeWebSocketData(data) {
  const sync = decodeWebSocketDataSync(data);
  if (sync !== undefined)
    return sync;
  if (data && typeof data === "object" && "arrayBuffer" in data) {
    const arrayBuffer = await data.arrayBuffer();
    return utf8Decoder.decode(new Uint8Array(arrayBuffer));
  }
  return null;
}
async function* parseWebSocket(socket, signal, idleTimeoutMs, onTurnState) {
  const queue = [];
  let queueHead = 0;
  let pending = null;
  let done = false;
  let failed = null;
  let closeError = null;
  let sawCompletion = false;
  let receivedTextFrame = false;
  let idleTimedOut = false;
  let pendingMessages = 0;
  let messageChain = Promise.resolve();
  let socketError = null;
  let socketErrorTimer;
  const wake = () => {
    if (!pending)
      return;
    const resolve = pending;
    pending = null;
    resolve();
  };
  const processTextFrame = (text) => {
    if (!text)
      return;
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    const turnState = extractCodexTurnStateFromWebSocketEvent(parsed);
    if (turnState && !signal?.aborted)
      onTurnState?.(turnState);
    const type = typeof parsed.type === "string" ? parsed.type : "";
    if (type === "response.completed" || type === "response.done" || type === "response.incomplete") {
      sawCompletion = true;
      closeError = null;
      done = true;
    }
    queue.push(parsed);
  };
  const onMessage = (event) => {
    if (!event || typeof event !== "object" || !("data" in event))
      return;
    const { data } = event;
    if (typeof data === "string")
      receivedTextFrame = true;
    if (pendingMessages === 0) {
      const text = decodeWebSocketDataSync(data);
      if (text !== undefined) {
        try {
          processTextFrame(text);
        } catch (error) {
          failed = error instanceof Error ? error : new Error(String(error));
          done = true;
        }
        wake();
        return;
      }
    }
    pendingMessages++;
    messageChain = messageChain.then(async () => {
      const text = await decodeWebSocketData(data);
      if (text)
        processTextFrame(text);
    }).catch((error) => {
      failed = error instanceof Error ? error : new Error(String(error));
      done = true;
    }).finally(() => {
      pendingMessages--;
      wake();
    });
  };
  const onError = (event) => {
    socketError = extractWebSocketError(event);
    if (socketErrorTimer)
      clearTimeout(socketErrorTimer);
    socketErrorTimer = setTimeout(() => {
      failed = socketError;
      done = true;
      wake();
    }, DEFAULT_WEBSOCKET_CLOSE_TIMEOUT_MS);
  };
  const onClose = (event) => {
    if (socketErrorTimer)
      clearTimeout(socketErrorTimer);
    if (sawCompletion) {
      done = true;
      wake();
      return;
    }
    if (!closeError) {
      const error = extractWebSocketCloseError(event);
      if (isWebSocketSizeClose(error)) {
        failed = null;
        closeError = receivedTextFrame ? error : new WebSocketMessageTooBigError(error.message, { cause: error });
      } else if (socketError) {
        failed = socketError;
      } else {
        closeError = error;
      }
    }
    done = true;
    wake();
  };
  const onAbort = () => {
    failed = new Error("Request was aborted");
    done = true;
    wake();
  };
  socket.addEventListener("message", onMessage);
  socket.addEventListener("error", onError);
  socket.addEventListener("close", onClose);
  signal?.addEventListener("abort", onAbort);
  try {
    while (true) {
      if (signal?.aborted) {
        throw new Error("Request was aborted");
      }
      if (queueHead < queue.length) {
        const next = queue[queueHead++];
        if (queueHead === queue.length) {
          queue.length = 0;
          queueHead = 0;
        }
        yield next;
        continue;
      }
      if (failed && (pendingMessages === 0 || idleTimedOut))
        break;
      if (done && pendingMessages === 0)
        break;
      let timeout;
      await new Promise((resolve) => {
        pending = resolve;
        if (idleTimeoutMs && idleTimeoutMs > 0) {
          timeout = setTimeout(() => {
            idleTimedOut = true;
            failed = new Error(`WebSocket idle timeout after ${idleTimeoutMs}ms`);
            done = true;
            wake();
          }, idleTimeoutMs);
        }
      }).finally(() => {
        if (timeout)
          clearTimeout(timeout);
      });
    }
    if (failed)
      throw failed;
    if (closeError && !sawCompletion)
      throw closeError;
    if (!sawCompletion) {
      throw new Error("WebSocket stream closed before response.completed");
    }
  } finally {
    if (socketErrorTimer)
      clearTimeout(socketErrorTimer);
    socket.removeEventListener("message", onMessage);
    socket.removeEventListener("error", onError);
    socket.removeEventListener("close", onClose);
    signal?.removeEventListener("abort", onAbort);
  }
}
async function* startWebSocketOutputOnFirstEvent(events, onStart) {
  let started = false;
  for await (const event of events) {
    if (!started) {
      started = true;
      onStart();
    }
    yield event;
  }
}

// ../../../shared/codex-provider/transport/openai-codex/websocket.ts
function validateWebSocketTimeoutOptions(options) {
  normalizeTimeoutMs(options?.timeoutMs, "timeoutMs");
  normalizeTimeoutMs(options?.websocketConnectTimeoutMs, "websocketConnectTimeoutMs");
}

// ../../../shared/codex-provider/transport/openai-codex/request-serialization.ts
function serializeCodexRequest(body) {
  const { model, stream, service_tier, ...rest } = body;
  return JSON.stringify({ model, stream, service_tier, ...rest });
}

// ../../../shared/codex-provider/transport/openai-codex/websocket-interrupt.ts
function observeWebSocketInterruption(socket) {
  let responseId;
  let completed = false;
  let sent = false;
  let accepted = false;
  let disposed = false;
  let settle;
  let timer;
  let messages = Promise.resolve();
  const dispose = () => {
    disposed = true;
    if (timer)
      clearTimeout(timer);
    socket.removeEventListener("message", onMessage);
    socket.removeEventListener("error", dispose);
    socket.removeEventListener("close", dispose);
    settle?.();
  };
  const interrupt = () => {
    if (!settle || !responseId || sent || disposed)
      return;
    if (completed) {
      dispose();
      return;
    }
    sent = true;
    try {
      socket.send(JSON.stringify({
        type: "response.interrupt",
        response_id: responseId,
        mode: "discard_partial_items"
      }));
    } catch {
      dispose();
    }
  };
  const onMessage = (event) => {
    messages = messages.then(async () => {
      if (disposed || !event || typeof event !== "object" || !("data" in event))
        return;
      const text = await decodeWebSocketData(event.data);
      if (!text || disposed)
        return;
      let value;
      try {
        value = JSON.parse(text);
      } catch {
        return;
      }
      if (!value || typeof value !== "object" || !("type" in value))
        return;
      const response = "response" in value && value.response && typeof value.response === "object" ? value.response : undefined;
      if (value.type === "response.created" && response && "id" in response && typeof response.id === "string") {
        responseId = response.id;
        interrupt();
      } else if (value.type === "response.interrupt.accepted" || value.type === "response.interrupt.failed") {
        if (!settle)
          return;
        if (!sent || accepted || !("response_id" in value) || value.response_id !== responseId || value.type === "response.interrupt.failed") {
          dispose();
          return;
        }
        accepted = true;
        if (completed)
          dispose();
      } else if ([
        "response.completed",
        "response.done",
        "response.incomplete",
        "response.interrupted"
      ].includes(String(value.type))) {
        completed = true;
        if (settle && (!sent || accepted))
          dispose();
      } else if (value.type === "error" || value.type === "response.failed")
        dispose();
    }).catch(dispose);
  };
  socket.addEventListener("message", onMessage);
  socket.addEventListener("error", dispose);
  socket.addEventListener("close", dispose);
  return {
    dispose,
    cancel() {
      if (disposed || completed) {
        dispose();
        return;
      }
      const cleanup = new Promise((resolve) => {
        settle = resolve;
      });
      timer = setTimeout(dispose, 1000);
      timer.unref?.();
      interrupt();
      return cleanup;
    }
  };
}

// ../../../shared/codex-provider/daybreak.ts
import { createHash as createHash3 } from "node:crypto";

// ../../../shared/codex-auth/version.ts
var CODEX_CLIENT_VERSION = "0.180.0";

// ../../../shared/codex-provider/daybreak.ts
var catalogs = new Map;
var inFlightCatalogs = new Map;
var CHATGPT_CATALOG_URL = "https://chatgpt.com/backend-api/codex/models?client_version=" + CODEX_CLIENT_VERSION;
var MAX_CATALOG_BYTES = 2 * 1024 * 1024;
async function discover(url, headers, fetchFn, signal) {
  const controller = new AbortController;
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetchFn(url, {
      headers,
      redirect: "error",
      signal: AbortSignal.any([signal, controller.signal])
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error("Catalog unavailable");
    }
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done)
          break;
        size += value.byteLength;
        if (size > MAX_CATALOG_BYTES)
          throw new Error("Catalog too large");
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {
        return;
      });
      reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (!data || typeof data !== "object" || !("models" in data) || !Array.isArray(data.models))
      throw new Error("Invalid catalog");
    const rows = new Map;
    for (const entry of data.models) {
      if (!entry || typeof entry !== "object" || typeof entry.slug !== "string")
        continue;
      const access = entry.available_access_programs;
      const programs = access?.cyber;
      const availability = access?.daybreak_availability;
      rows.set(entry.slug, {
        etag: typeof entry.model_etag === "string" ? entry.model_etag : undefined,
        programs: Array.isArray(programs) && programs.every((program) => typeof program === "string") ? programs : [],
        inferStandard: !rows.has(entry.slug) && entry.model_specialty !== "cyber" && (availability === "unavailable_for_model" || availability === "enrollment_required")
      });
    }
    return { rows, etag: response.headers.get("etag") };
  } finally {
    clearTimeout(timeout);
  }
}
function awaitWithAbort(promise, signal, onAbort) {
  if (!signal)
    return promise;
  if (signal.aborted) {
    onAbort();
    return Promise.reject(new Error("Request was aborted"));
  }
  return new Promise((resolve, reject) => {
    const handleAbort = () => {
      onAbort();
      reject(new Error("Request was aborted"));
    };
    signal.addEventListener("abort", handleAbort, { once: true });
    promise.then((value) => {
      signal.removeEventListener("abort", handleAbort);
      resolve(value);
    }, (error) => {
      signal.removeEventListener("abort", handleAbort);
      reject(error);
    });
  });
}
function loadCatalog(key, url, headers, options) {
  const fetchFn = options.fetch ?? fetch;
  const existing = inFlightCatalogs.get(key);
  let entry;
  if (existing && existing.fetchFn === fetchFn) {
    entry = existing;
  } else {
    const controller = new AbortController;
    const created = {
      fetchFn,
      controller,
      waiters: 0,
      promise: (async () => {
        let catalog;
        try {
          catalog = await discover(url, headers, fetchFn, controller.signal);
        } catch {
          if (controller.signal.aborted)
            throw new Error("Request was aborted");
        }
        if (inFlightCatalogs.get(key)?.controller !== controller)
          throw new Error("Catalog request superseded");
        const result = {
          catalog,
          expires: Date.now() + (catalog ? 300000 : 30000)
        };
        catalogs.delete(key);
        if (catalogs.size >= 8)
          catalogs.delete(catalogs.keys().next().value);
        catalogs.set(key, result);
        return result;
      })().finally(() => {
        if (inFlightCatalogs.get(key) === created)
          inFlightCatalogs.delete(key);
      })
    };
    created.promise.catch(() => {
      return;
    });
    inFlightCatalogs.set(key, created);
    entry = created;
  }
  entry.waiters++;
  let released = false;
  const releaseWaiter = (aborted) => {
    if (released)
      return;
    released = true;
    entry.waiters--;
    if (aborted && entry.waiters === 0) {
      if (inFlightCatalogs.get(key) === entry)
        inFlightCatalogs.delete(key);
      entry.controller.abort();
    }
  };
  return awaitWithAbort(entry.promise, options.signal, () => releaseWaiter(true)).finally(() => releaseWaiter(false));
}
async function daybreakProgram(url, headers, options, modelId, enabled, hints) {
  if (enabled === null && (url !== CHATGPT_CATALOG_URL || headers.get("x-codex-guardian") === "reviewer"))
    return;
  const key = createHash3("sha256").update(url).update(JSON.stringify([...headers].sort())).digest("hex");
  let cached = catalogs.get(key);
  if (!cached || cached.expires <= Date.now()) {
    cached = await loadCatalog(key, url, headers, options);
  }
  if (options.signal?.aborted)
    throw new Error("Request was aborted");
  const row = cached.catalog?.rows.get(modelId);
  if (hints) {
    const baseline = cached;
    const fetchFn = options.fetch;
    hints.current = () => catalogs.get(key) === baseline && baseline.expires > Date.now();
    hints.observe = (catalogTag, modelTag) => {
      if (catalogs.get(key) !== baseline)
        return;
      if (catalogTag) {
        if (catalogTag === baseline.catalog?.etag)
          return;
      } else if (!modelTag || !row || row.etag === modelTag)
        return;
      catalogs.delete(key);
      loadCatalog(key, url, headers, { fetch: fetchFn }).catch(() => {
        return;
      });
    };
  }
  const programs = row?.programs;
  if (enabled === null) {
    return row?.inferStandard && programs?.length === 1 && programs[0] === "standard" ? "standard" : undefined;
  }
  return enabled ? programs?.includes("daybreak_blue") ? "daybreak_blue" : programs?.includes("daybreak_red") ? "daybreak_red" : undefined : programs?.includes("standard") ? "standard" : undefined;
}

// ../../../shared/codex-provider/transport/openai-codex/user-agent.ts
import { formatUserAgent } from "@earendil-works/pi-roam/v1/worker";
function resolveCodexUserAgent(identity) {
  if (identity?.userAgent !== undefined || identity?.version !== undefined) {
    return formatUserAgent(identity);
  }
  return;
}

// ../../../shared/codex-provider/transport/openai-codex/daybreak.ts
function observeCatalogMetadata(hints, headers) {
  if (!hints?.observe || !headers || typeof headers !== "object" || Array.isArray(headers))
    return;
  let catalogTag, modelTag;
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value !== "string" && typeof value !== "boolean" && typeof value !== "number")
      continue;
    const tag = String(value);
    if (!/^[\t -~]+$/.test(tag))
      continue;
    if (name.toLowerCase() === "x-models-etag")
      catalogTag = tag;
    if (name.toLowerCase() === "x-model-etag")
      modelTag = tag;
  }
  hints.observe(catalogTag, modelTag);
}
async function resolveDaybreakAccess(model, options, enabled, modelId = model.id) {
  if (options.signal?.aborted)
    throw new Error("Request was aborted");
  const token = options.apiKey;
  if (!token)
    throw new Error("No Codex credentials available");
  await osInfoReady;
  const headers = buildCodexModelDiscoveryHeaders(model.headers, options.headers, extractAccountId(token), token, resolveCodexUserAgent(options.identity));
  const url = new URL(resolveCodexUrl(model.baseUrl));
  url.pathname = url.pathname.replace(/\/responses$/, "/models");
  url.searchParams.set("client_version", CODEX_CLIENT_VERSION);
  const cyber = await daybreakProgram(url.toString(), headers, options, modelId, enabled, options.catalogHints);
  if (enabled && !cyber)
    throw new Error(`Daybreak support for model ${modelId} could not be confirmed by the connected server. Turn Daybreak off in /openai-codex OpenAI settings, or choose a compatible model and server.`);
  return cyber ? { cyber } : undefined;
}

// ../../../shared/codex-provider/transport/openai-codex/websocket-stream.ts
var INTERRUPT_ON_CANCEL = false;
function codexCacheKeepaliveSocketSessionId(sessionId) {
  return `${sessionId}:cache-keepalive`;
}
async function processWebSocketStream(url, body, headers, output, stream, model, accountId, onStart, options, turnState, diagnostics, canonical, onRequestBytes) {
  let streamStarted = false;
  const idleTimeoutMs = normalizeTimeoutMs(options?.timeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS, "timeoutMs");
  const websocketConnectTimeoutMs = normalizeTimeoutMs(options?.websocketConnectTimeoutMs, "websocketConnectTimeoutMs");
  const { socket, entry, release, reused, socketAgeMs } = await acquireWebSocket(url, headers, options?.sessionId, accountId, options?.signal, websocketConnectTimeoutMs, options?.env, diagnostics?.record);
  let keepConnection = !options?.canonicalCompaction;
  let released = false;
  const responseItems = [];
  const transport = options?.transport ?? "auto";
  const useCachedContext = transport === "websocket-cached" || transport === "auto";
  const fullBody = body;
  const cachedRequest = useCachedContext && entry && !options?.audioRecovery?.retried ? buildCachedWebSocketRequestBody(entry.continuation, fullBody, canonical?.validatedPrefix) : {
    body: fullBody,
    decision: useCachedContext && !entry ? "no_session_cache_entry" : "disabled"
  };
  const requestBody = cachedRequest.body;
  const recordDiagnostics = noThrowCodexDiagnosticsSink(diagnostics?.record);
  if (options?.compactionDiagnostics) {
    Object.assign(options.compactionDiagnostics, {
      transport: "websocket",
      continuation: cachedRequest.decision,
      continuationMismatch: cachedRequest.mismatch,
      previousResponseId: Boolean(requestBody.previous_response_id),
      fullInputItems: fullBody.input.length,
      sentInputItems: requestBody.input.length
    });
  }
  const interruption = INTERRUPT_ON_CANCEL && isResponsesLiteRequest(body) ? observeWebSocketInterruption(socket) : undefined;
  let requestSent = false;
  let backgroundCleanup;
  const releaseOnce = (releaseOptions) => {
    if (released)
      return;
    released = true;
    release(releaseOptions);
  };
  try {
    const socketRequestOrdinal = nextWebSocketRequestOrdinal(socket);
    if (diagnostics && recordDiagnostics) {
      recordDiagnostics({
        type: "request",
        lane: diagnostics.lane,
        transport: "websocket",
        attempt: diagnostics.attempt,
        requestId: diagnostics.requestId,
        requestMetadata: codexRequestDiagnostics(fullBody, headers, !reused),
        fullInputItems: fullBody.input.length,
        sentInputItems: requestBody.input.length,
        model: fullBody.model,
        socketReused: reused,
        socketId: webSocketDiagnosticId(socket),
        socketAgeMs,
        socketRequestOrdinal,
        socketLane: "main",
        continuation: cachedRequest.decision,
        ...cachedRequest.mismatch ? { continuationMismatch: cachedRequest.mismatch } : {},
        ...entry?.continuation ? {
          continuationBaselineInputItems: entry.continuation.lastRequestBody.input.length,
          continuationBaselineResponseItems: entry.continuation.lastResponseItems.length
        } : {},
        ...canonical?.decision ? { canonicalHistory: canonical.decision } : {},
        ...options?.compactionDiagnostics ? { compaction: structuredClone(options.compactionDiagnostics) } : {},
        previousResponseId: Boolean(requestBody.previous_response_id)
      });
    }
    if (INTERRUPT_ON_CANCEL && options?.signal?.aborted)
      throw new Error("Request was aborted");
    sendWebSocketRequest(socket, serializeCodexRequest({
      type: "response.create",
      ...requestBody,
      ...options?.websocketMetadata ? { client_metadata: options.websocketMetadata(requestBody, false) } : {}
    }), onRequestBytes);
    diagnostics?.timing.sent();
    requestSent = true;
    const tag = takeHandshakeCatalogTag(socket);
    if (tag)
      options?.catalogHints?.observe?.(tag, undefined);
    await processMappedCodexResponsesStream(startWebSocketOutputOnFirstEvent(mapCodexEvents(parseWebSocket(socket, options?.signal, idleTimeoutMs, (value) => turnState?.capture(value)), output, (event) => {
      diagnostics?.timing.observe(event);
      if (event.type === "codex.response.metadata")
        observeCatalogMetadata(options?.catalogHints, event["headers"]);
      return options?.onProviderStreamEvent?.(event, model);
    }), () => {
      if (!streamStarted) {
        streamStarted = true;
        onStart();
      }
    }), output, stream, model, {
      ...options,
      onOutputItemDone: (item) => responseItems.push(item)
    });
    if (options?.signal?.aborted) {
      keepConnection = false;
    } else {
      assertSuccessfulCodexOutput(output);
      for (const item of responseItems)
        options?.onOutputItemDone?.(item);
      if (entry && !options?.canonicalCompaction) {
        const snapshot = recordCanonicalSessionResponse({
          sessionId: options?.sessionId,
          url,
          accountId,
          requestBody: fullBody,
          reconstructedRequestBody: canonical?.reconstructedRequestBody,
          responseItems,
          token: canonical?.token,
          validatedPrefix: canonical?.validatedPrefix
        });
        if (useCachedContext && output.responseId) {
          entry.continuation = {
            lastRequestBody: snapshot?.requestBody ?? fullBody,
            lastResponseId: output.responseId,
            lastResponseItems: snapshot?.responseItems ?? responseItems
          };
        }
      }
    }
    releaseOnce({ keep: keepConnection });
  } catch (error) {
    if (entry)
      entry.continuation = undefined;
    keepConnection = false;
    if (requestSent && options?.signal?.aborted)
      backgroundCleanup = interruption?.cancel();
    releaseOnce({ keep: false, closeAfter: backgroundCleanup });
    throw error;
  } finally {
    if (!backgroundCleanup)
      interruption?.dispose();
    releaseOnce({ keep: keepConnection });
  }
}
async function prewarmWebSocket(model, url, body, headers, accountId, options, turnState, diagnostics, preserveContinuation = false, prewarm = { kind: "ordinary" }, generate = false) {
  const recordDiagnostics = noThrowCodexDiagnosticsSink(diagnostics);
  const websocketConnectTimeoutMs = normalizeTimeoutMs(options.websocketConnectTimeoutMs, "websocketConnectTimeoutMs");
  const requestTiming = createCodexRequestTiming(recordDiagnostics);
  const timing = requestTiming.start("prewarm", "websocket", generate);
  const socketSessionId = preserveContinuation && options.sessionId ? codexCacheKeepaliveSocketSessionId(options.sessionId) : options.sessionId;
  const socketLane = preserveContinuation ? "keepalive" : "main";
  const { socket, entry, release, reused, socketAgeMs } = await acquireWebSocket(url, headers, socketSessionId, accountId, options.signal, websocketConnectTimeoutMs, options.env, recordDiagnostics).catch((error) => {
    timing.finish(options.signal?.aborted ? "aborted" : "failed");
    recordDiagnostics?.({
      type: "failure",
      lane: "prewarm",
      transport: "websocket",
      requestId: requestTiming.requestId,
      failure: codexDiagnosticsFailure(error)
    });
    throw error;
  });
  let keepConnection = true;
  const responseItems = [];
  let responseId;
  let responseStatus;
  let usage;
  const idleTimeoutMs = normalizeTimeoutMs(options.timeoutMs ?? options.websocketConnectTimeoutMs ?? DEFAULT_WEBSOCKET_CONNECT_TIMEOUT_MS, "timeoutMs");
  try {
    if (options.signal?.aborted)
      throw new Error("Request was aborted");
    const cachedRequest = prewarm.kind === "compaction" && !preserveContinuation && !generate && entry ? buildCachedWebSocketRequestBody(entry.continuation, body) : { body, decision: "disabled" };
    const requestBody = cachedRequest.body;
    if (!preserveContinuation && !generate && reused && entry?.continuation && (prewarm.kind === "ordinary" || cachedRequest.decision === "delta" && requestBody.input.length === 0)) {
      recordDiagnostics?.({
        type: "prewarm-ready",
        requestId: requestTiming.requestId,
        transport: "websocket",
        socketId: webSocketDiagnosticId(socket),
        socketReused: reused,
        socketAgeMs,
        socketLane,
        prewarm
      });
      return { socketReused: reused };
    }
    const socketRequestOrdinal = nextWebSocketRequestOrdinal(socket);
    recordDiagnostics?.({
      type: "request",
      lane: "prewarm",
      transport: "websocket",
      attempt: timing.attempt,
      requestId: requestTiming.requestId,
      requestMetadata: codexRequestDiagnostics(body, headers, !reused),
      fullInputItems: body.input.length,
      sentInputItems: requestBody.input.length,
      model: body.model,
      socketReused: reused,
      socketId: webSocketDiagnosticId(socket),
      socketAgeMs,
      socketRequestOrdinal,
      socketLane,
      prewarm,
      continuation: cachedRequest.decision,
      ...cachedRequest.mismatch ? { continuationMismatch: cachedRequest.mismatch } : {},
      ...entry?.continuation ? {
        continuationBaselineInputItems: entry.continuation.lastRequestBody.input.length,
        continuationBaselineResponseItems: entry.continuation.lastResponseItems.length
      } : {},
      previousResponseId: Boolean(requestBody.previous_response_id)
    });
    sendWebSocketRequest(socket, serializeCodexRequest({
      type: "response.create",
      ...requestBody,
      ...options?.websocketMetadata ? { client_metadata: options.websocketMetadata(requestBody, true) } : {},
      ...generate ? {} : { generate: false }
    }));
    timing.sent();
    for await (const event of mapCodexEvents(parseWebSocket(socket, options.signal, idleTimeoutMs, (value) => {
      if (!preserveContinuation)
        turnState?.capturePrewarm(value);
    }), undefined, (event) => {
      timing.observe(event);
      return options.onProviderStreamEvent?.(event, model);
    })) {
      if (event.type === "response.created" && event.response?.id)
        responseId = event.response.id;
      if (event.type === "response.output_item.done" && event.item)
        responseItems.push(event.item);
      if (event.type === "response.completed") {
        if (event.response?.id)
          responseId = event.response.id;
        responseStatus = event.response?.status;
        const responseUsage = event.response?.usage;
        if (responseUsage) {
          const cacheRead = responseUsage.input_tokens_details?.cached_tokens ?? 0;
          const cacheWrite = responseUsage.input_tokens_details?.cache_write_tokens ?? 0;
          usage = {
            inputTokens: Math.max(0, (responseUsage.input_tokens ?? 0) - cacheRead - cacheWrite),
            cachedInputTokens: cacheRead,
            cacheWriteInputTokens: cacheWrite,
            ...generate ? { outputTokens: responseUsage.output_tokens ?? 0 } : {}
          };
        }
      }
    }
    if (options.signal?.aborted)
      throw new Error("Request was aborted");
    assertSuccessfulCodexStatus(responseStatus);
    if (!preserveContinuation && entry && responseId) {
      entry.continuation = {
        lastRequestBody: body,
        lastResponseId: responseId,
        lastResponseItems: responseItems
      };
    }
    recordDiagnostics?.({
      type: "prewarm-ready",
      socketId: webSocketDiagnosticId(socket),
      requestId: requestTiming.requestId,
      transport: "websocket",
      socketReused: reused,
      socketAgeMs,
      socketLane,
      prewarm,
      ...usage ? { usage } : {}
    });
    timing.finish(options.signal?.aborted ? "aborted" : "completed");
    return { socketReused: reused, ...usage ? { usage } : {} };
  } catch (error) {
    timing.finish(options.signal?.aborted ? "aborted" : "failed");
    keepConnection = false;
    recordDiagnostics?.({
      type: "failure",
      lane: "prewarm",
      requestId: requestTiming.requestId,
      transport: "websocket",
      failure: codexDiagnosticsFailure(error)
    });
    throw error;
  } finally {
    release({ keep: keepConnection });
  }
}

// ../../../shared/codex-provider/transport/openai-codex/transport/recovery-budget.ts
function codexStreamRetryDelayMs(retryCount) {
  const base = INITIAL_STREAM_RETRY_DELAY_MS * 2 ** Math.max(0, retryCount - 1);
  return Math.min(MAX_BACKOFF_RETRY_DELAY_MS, base * (0.9 + Math.random() * 0.2));
}
function formatWait(ms) {
  const minutes = Math.floor(ms / 60000);
  const seconds = ms % 60000 / 1000;
  if (!minutes)
    return `${seconds}s`;
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
}
function formatRetryAtUtc(delayMs) {
  const roundedMs = Math.ceil((Date.now() + delayMs) / 1000) * 1000;
  if (!Number.isFinite(roundedMs))
    return;
  const date = new Date(roundedMs);
  if (Number.isNaN(date.getTime()))
    return;
  return `${date.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}
function codexStreamMaxRetries(options) {
  const configured = options?.maxRetries;
  if (configured === undefined)
    return DEFAULT_STREAM_MAX_RETRIES;
  if (!Number.isFinite(configured) || configured < 0) {
    throw new Error(`Invalid maxRetries: ${String(configured)}`);
  }
  return Math.min(Math.floor(configured), MAX_STREAM_MAX_RETRIES);
}

class CodexRecoveryBudget {
  lastTransportFailure;
  callerSignal;
  maxRetryDelayMs;
  constructor(options) {
    this.callerSignal = options.signal;
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? 0;
  }
  recordTransportFailure = (error) => {
    this.lastTransportFailure = error === undefined ? undefined : buildProviderErrorMessage(error);
  };
  exhaustedError = (message, lastError) => {
    const remainingAdviceMs = codexStreamRetryDelay(lastError);
    if (remainingAdviceMs !== undefined && remainingAdviceMs > 0) {
      const retryAt = formatRetryAtUtc(remainingAdviceMs);
      return new NonRetryableProviderError(retryAt ? `Codex stream retry limit was reached before a response completed. Try again at ${retryAt}.` : "Codex stream retry limit was reached before a response completed.");
    }
    if (isCodexServerDirectedError(lastError)) {
      return new NonRetryableProviderError("Codex stream retry limit was reached before a response completed.");
    }
    return new NonRetryableProviderError(this.lastTransportFailure ? `${message} Last transport failure: ${this.lastTransportFailure}` : message);
  };
  planRetry = (error, retryCount) => {
    const requestedDelayMs = codexStreamRetryDelay(error);
    const hasServerAdvice = codexStreamRetryAfterDeadline(error) !== undefined;
    const serverDirected = isCodexServerDirectedError(error);
    const plan = { serverDirected, hasServerAdvice };
    if (this.maxRetryDelayMs > 0 && requestedDelayMs !== undefined && requestedDelayMs > this.maxRetryDelayMs) {
      const wait = formatWait(Math.ceil(requestedDelayMs / 1000) * 1000);
      const retryAt = formatRetryAtUtc(requestedDelayMs);
      return {
        ...plan,
        delayMs: undefined,
        rejection: new NonRetryableProviderError(`Codex asked us to wait ${wait}. The automatic retry limit is ${formatWait(this.maxRetryDelayMs)}.${retryAt ? ` Try again at ${retryAt}.` : ""}`)
      };
    }
    if (serverDirected && !hasServerAdvice) {
      return { ...plan, delayMs: undefined, rejection: undefined };
    }
    const delayMs = hasServerAdvice ? requestedDelayMs ?? 0 : codexStreamRetryDelayMs(retryCount);
    return { ...plan, delayMs, rejection: undefined };
  };
  waitBeforeRetry = async (error, plan) => {
    if (plan.rejection)
      throw plan.rejection;
    if (plan.hasServerAdvice)
      return this.waitForServerAdvice(error);
    if (plan.delayMs)
      await sleep(Math.ceil(plan.delayMs), this.callerSignal);
    if (this.callerSignal?.aborted)
      throw new Error("Request was aborted");
  };
  waitForServerAdvice = async (error) => {
    let remaining = codexStreamRetryDelay(error);
    while (remaining !== undefined && remaining > 0) {
      await sleep(Math.min(Math.ceil(remaining), 2147483647), this.callerSignal);
      remaining = codexStreamRetryDelay(error);
    }
    if (this.callerSignal?.aborted)
      throw new Error("Request was aborted");
  };
}

// ../../../shared/codex-provider/transport/openai-codex/transport/request.ts
import {
  getDeclaredTools as getDeclaredTools2
} from "@earendil-works/pi-roam/v1/worker";

// ../../../shared/codex-provider/fast-mode.ts
function resolveCodexModelFamily(modelId) {
  const id = modelId?.split("/").at(-1)?.trim().toLowerCase();
  if (id === "gpt-reserve")
    return "luna";
  const family = /^gpt-\d+(?:\.\d+)*-(astra|sol|terra|luna)(?:-|$)/.exec(id ?? "")?.[1];
  return family === "astra" || family === "sol" || family === "terra" || family === "luna" ? family : undefined;
}
function supportsUltrafastModel(modelId) {
  const leaf = modelId?.split("/").at(-1)?.trim().toLowerCase();
  return !leaf || !/^gpt-6\.3-astra(?:$|[-@])/.test(leaf);
}

// ../../../shared/codex-provider/transport/request-policy.ts
function resolveFastModeServiceTier(fast, modelId) {
  const value = fast[resolveCodexModelFamily(modelId) ?? "other"];
  if (value === "ultrafast")
    return supportsUltrafastModel(modelId) ? "ultrafast" : "priority";
  return value ? "priority" : undefined;
}
function nativeCompactionConfigured(compaction) {
  return compaction !== undefined && compaction.method !== "pi";
}

// ../../../shared/codex-provider/transport/openai-codex/cache-session.ts
function codexCacheSessionId(options) {
  return options?.cacheRetention === "none" ? undefined : options?.sessionId;
}

// ../../../shared/codex-provider/prompt-cache-key.ts
var OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH = 64;
function clampOpenAIPromptCacheKey(key) {
  const chars = Array.from(key);
  if (chars.length <= OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH)
    return key;
  return chars.slice(0, OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH).join("");
}

// ../../../shared/codex-provider/transport/openai-codex/request-body.ts
import {
  clampThinkingLevel,
  getDeclaredTools,
  getInitialSystemMessage,
  getSystemMessageText as getSystemMessageText2,
  resolveTranscript as resolveTranscript2,
  resolveTranscriptTools as resolveTranscriptTools2
} from "@earendil-works/pi-roam/v1/worker";

// ../../../shared/codex-provider/transport/openai-codex/request-limits.ts
function clampCodexReasoningEffort(modelId, effort) {
  const id = modelId.includes("/") ? modelId.split("/").pop() ?? modelId : modelId;
  const gpt5MinorMatch = /^gpt-5\.(\d+)/.exec(id);
  const gpt5Minor = gpt5MinorMatch ? Number.parseInt(gpt5MinorMatch[1], 10) : undefined;
  if (gpt5Minor !== undefined && gpt5Minor >= 2 && effort === "minimal")
    return "low";
  if (id === "gpt-5.1" && effort === "xhigh")
    return "high";
  if (id === "gpt-5.1-codex-mini")
    return effort === "high" || effort === "xhigh" ? "high" : "medium";
  return effort;
}

// ../../../shared/codex-provider/transport/openai-codex/request-body.ts
function applyCodexSystemMessageOrder(originalContext, resolved, orderSystemMessage) {
  if (resolved === originalContext || !orderSystemMessage)
    return resolved;
  const head = getInitialSystemMessage(resolved.messages);
  if (!head?.sections?.["runtime_guidelines"])
    return resolved;
  return {
    ...resolved,
    messages: [orderSystemMessage(head), ...resolved.messages.slice(1)]
  };
}
function resolveCodexTranscript(model, context, orderSystemMessage) {
  const compat = model.compat;
  const resolved = resolveTranscript2(context, compat?.supportsMidConvoSystemMessages);
  return applyCodexSystemMessageOrder(context, resolved, orderSystemMessage);
}
function resolveCodexRequestedReasoningEffort(model, options) {
  const clampedReasoning = options?.reasoning && model.reasoning ? clampThinkingLevel(model, options.reasoning) : undefined;
  const reasoningEffort = options?.reasoningEffort ?? (clampedReasoning === "off" ? "none" : clampedReasoning);
  if (reasoningEffort === undefined)
    return;
  const thinkingLevelMap = model.thinkingLevelMap;
  const level = reasoningEffort === "none" ? "off" : reasoningEffort;
  const mappedEffort = thinkingLevelMap?.[level];
  if (mappedEffort === null)
    return;
  const effort = mappedEffort ?? reasoningEffort;
  return effort === "none" ? effort : clampCodexReasoningEffort(model.id, effort);
}
function buildRequestBody(model, context, options, preResolvedContext) {
  const compat = model.compat;
  const supportsStrictMode = compat?.supportsStrictMode ?? true;
  const supportsOpenAIGrammarTools = compat?.supportsOpenAIGrammarTools ?? false;
  const supportsMidConvoSystemMessages = compat?.supportsMidConvoSystemMessages ?? false;
  const supportsAdditionalTools = compat?.supportsAdditionalTools ?? false;
  const supportsToolSearch = compat?.supportsToolSearch ?? false;
  const grammarToolInputProperties = options?.grammarToolInputProperties ?? createGrammarToolInputProperties(getDeclaredTools(context.messages), supportsOpenAIGrammarTools);
  const emitsOpenAIGrammarTools = supportsOpenAIGrammarTools || grammarToolInputProperties.size > 0;
  const allowedToolCallProviders = emitsOpenAIGrammarTools && !CODEX_TOOL_CALL_PROVIDERS.has(model.provider) ? new Set([...CODEX_TOOL_CALL_PROVIDERS, model.provider]) : CODEX_TOOL_CALL_PROVIDERS;
  const normalizedContext = preResolvedContext ? applyCodexSystemMessageOrder(context, preResolvedContext, options?.orderSystemMessage) : resolveCodexTranscript(model, context, options?.orderSystemMessage);
  const transcriptTools = resolveTranscriptTools2(normalizedContext.messages, supportsAdditionalTools || supportsToolSearch ? "additions" : "none");
  const toolOptions = {
    supportsStrictMode,
    supportsOpenAIGrammarTools: emitsOpenAIGrammarTools
  };
  const effectiveReasoningEffort = resolveCodexRequestedReasoningEffort(model, options);
  const inlineEffort = options?.effortFromReplies && supportsCodexReasoningUpdates(model);
  const messages = convertResponsesMessages(model, context, allowedToolCallProviders, {
    includeSystemPrompt: false,
    supportsMidConvoSystemMessages,
    supportsAdditionalTools,
    supportsToolSearch,
    toolOptions,
    normalizedContext,
    transcriptTools,
    ...inlineEffort ? { effort: effectiveReasoningEffort } : {}
  });
  const initialSystemMessage = getInitialSystemMessage(normalizedContext.messages);
  const instructions = initialSystemMessage ? getSystemMessageText2(initialSystemMessage) : "";
  if (instructions.length > 0) {
    messages.unshift({
      type: "message",
      role: "developer",
      content: [standingInstructionBlock(instructions)]
    });
  }
  const cacheSessionId = codexCacheSessionId(options);
  const body = {
    model: model.id,
    store: false,
    stream: true,
    input: messages,
    text: {
      verbosity: options?.textVerbosity ?? "low"
    },
    include: ["reasoning.encrypted_content"],
    prompt_cache_key: cacheSessionId === undefined ? undefined : clampOpenAIPromptCacheKey(cacheSessionId),
    tool_choice: options?.toolChoice ?? "auto",
    parallel_tool_calls: true,
    ...cacheSessionId ? {
      client_metadata: {
        session_id: cacheSessionId,
        thread_id: cacheSessionId
      }
    } : {}
  };
  if (options?.temperature !== undefined) {
    body.temperature = options.temperature;
  }
  const serviceTier = options?.serviceTier;
  if (serviceTier !== undefined) {
    body.service_tier = serviceTier;
  }
  if (options?.accessPrograms)
    body.access_programs = options.accessPrograms;
  if (transcriptTools.requestTools.length > 0) {
    body.tools = convertResponsesTools(transcriptTools.requestTools, {
      strict: false,
      ...toolOptions
    });
  }
  if (effectiveReasoningEffort !== undefined) {
    body.reasoning = {
      effort: (inlineEffort ? startingEffort(normalizedContext.messages, model) : undefined) ?? effectiveReasoningEffort,
      summary: options?.reasoningSummary ?? "auto"
    };
  }
  return body;
}

// ../../../shared/codex-provider/transport/openai-responses/compaction-v2-feature.ts
var REMOTE_COMPACTION_V2_FEATURE = "remote_compaction_v2";
function hasRemoteCompactionV2Input(input) {
  return input.some((item) => item !== null && typeof item === "object" && "type" in item && (item.type === "compaction" || item.type === "compaction_summary" || item.type === "compaction_trigger"));
}
function withRemoteCompactionV2Feature(headers) {
  const merged = { ...headers };
  for (const name of Object.keys(merged)) {
    if (name.toLowerCase() === "x-codex-beta-features")
      delete merged[name];
  }
  const configured = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === "x-codex-beta-features")?.[1];
  const features = (configured ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  if (!features.includes(REMOTE_COMPACTION_V2_FEATURE))
    features.push(REMOTE_COMPACTION_V2_FEATURE);
  merged["x-codex-beta-features"] = features.join(",");
  return merged;
}

// ../../../shared/codex-provider/transport/openai-codex/transport/request.ts
function getEffectiveCodexTransport(transport, sessionId) {
  const configuredTransport = transport ?? "auto";
  return configuredTransport !== "sse" && isWebSocketSseFallbackActive(sessionId) ? "sse" : configuredTransport;
}
function diagnosticsLane(body) {
  return body.input.some((item) => item && typeof item === "object" && item.type === "compaction_trigger") ? "compaction" : "response";
}

class CodexTransportRequest {
  lane = "response";
  runtimeConfig;
  responsesLite;
  resolvedContext;
  preferredTransport;
  effectiveTransport;
  effectiveOptions;
  preconnect;
  model;
  context;
  deps;
  constructor(model, context, options, deps) {
    this.model = model;
    this.context = context;
    this.deps = deps;
    this.runtimeConfig = deps.getConfig?.();
    this.responsesLite = deps.responsesLite;
    this.resolvedContext = resolveCodexTranscript(model, context);
    const modelSupportsGrammarTools = model.compat?.supportsOpenAIGrammarTools ?? false;
    const grammarToolInputProperties = createGrammarToolInputProperties(getDeclaredTools2(context.messages), this.responsesLite || modelSupportsGrammarTools);
    const cacheSessionId = codexCacheSessionId(options);
    this.preferredTransport = getEffectiveCodexTransport(options?.transport);
    this.effectiveTransport = getEffectiveCodexTransport(this.preferredTransport, cacheSessionId);
    this.effectiveOptions = options ? {
      ...options,
      transport: this.effectiveTransport,
      grammarToolInputProperties,
      ...nativeCompactionConfigured(this.runtimeConfig?.compaction) ? { headers: withRemoteCompactionV2Feature(options.headers) } : {}
    } : { transport: this.effectiveTransport, grammarToolInputProperties };
    if (cacheSessionId === undefined)
      delete this.effectiveOptions.sessionId;
  }
  async close() {
    await this.preconnect?.close();
  }
  async beforeSend(body) {
    await this.deps.beforeRequestSend?.(this.model, this.resolvedContext, body, this.effectiveOptions, this.responsesLite);
    this.deps.onPreparedPayload?.(body);
  }
  async prepare(diagnostics) {
    const {
      model,
      deps,
      runtimeConfig,
      responsesLite,
      effectiveTransport,
      effectiveOptions
    } = this;
    const apiKey = effectiveOptions?.apiKey;
    if (!apiKey) {
      throw new Error(`No API key for provider: ${model.provider}`);
    }
    const accountId = extractAccountId(apiKey);
    const userAgent = resolveCodexUserAgent(effectiveOptions.identity);
    const canonicalSessionToken = captureCanonicalSessionToken(effectiveOptions?.sessionId);
    const websocketRequestId = effectiveOptions?.sessionId || createCodexRequestId();
    const initialDiscoveryHeaders = effectiveOptions.headers;
    const prefetchedHints = {};
    const daybreakPrefetch = runtimeConfig ? resolveDaybreakAccess(model, { ...effectiveOptions, catalogHints: prefetchedHints }, runtimeConfig.openai.daybreak, model.id).then((value) => ({ ok: true, value }), (error) => ({ ok: false, error })) : undefined;
    if (effectiveTransport !== "sse" && deps.beforeRequestSend && effectiveOptions.sessionId && !effectiveOptions.canonicalCompaction) {
      validateWebSocketTimeoutOptions(effectiveOptions);
      await osInfoReady;
      this.preconnect = deps.takePromptHandshake?.(effectiveOptions.sessionId, effectiveOptions.signal) ?? preconnectWebSocket(resolveCodexWebSocketUrl(model.baseUrl), buildWebSocketHeaders(model.headers, effectiveOptions.headers, accountId, apiKey, websocketRequestId, {
        model: model.id,
        service_tier: (runtimeConfig && resolveFastModeServiceTier(runtimeConfig.openai.fast, model.id)) ?? effectiveOptions.serviceTier ?? undefined
      }, userAgent), effectiveOptions.sessionId, accountId, effectiveOptions.signal, normalizeTimeoutMs(effectiveOptions.websocketConnectTimeoutMs, "websocketConnectTimeoutMs"), effectiveOptions.env, (error) => diagnostics?.({
        type: "failure",
        lane: "prewarm",
        transport: "websocket",
        failure: codexDiagnosticsFailure(error)
      }), diagnostics);
    }
    const reconstructedBody = await deps.prepareRequestBody(model, this.context, effectiveOptions, responsesLite, this.resolvedContext);
    const {
      body: preparedBody,
      canonicalHistory,
      validatedPrefix
    } = effectiveOptions.canonicalCompaction ? {
      body: reconstructedBody,
      canonicalHistory: "compaction",
      validatedPrefix: undefined
    } : resolveCanonicalSessionRequest(effectiveOptions.sessionId, resolveCodexWebSocketUrl(model.baseUrl), accountId, reconstructedBody);
    const body = effectiveOptions.audioRecovery?.resume(preparedBody) ?? preparedBody;
    if (hasRemoteCompactionV2Input(body.input))
      effectiveOptions.headers = withRemoteCompactionV2Feature(effectiveOptions.headers);
    if (this.preconnect) {
      const finalHeaders = buildWebSocketHeaders(model.headers, effectiveOptions.headers, accountId, apiKey, websocketRequestId, body, userAgent);
      const failure = await this.preconnect.handoff(resolveCodexWebSocketUrl(model.baseUrl), finalHeaders, accountId, effectiveOptions.env, getEffectiveCodexTransport(this.preferredTransport, effectiveOptions.sessionId) !== "sse");
      if (failure && !(failure.error instanceof CodexProtocolError) && isWebSocketUpgradeRequiredError(failure.error)) {
        recordWebSocketSseFallback(effectiveOptions.sessionId);
        diagnostics?.({
          type: "fallback",
          lane: diagnosticsLane(body),
          from: "websocket",
          to: "sse",
          reason: "upgrade_required"
        });
      }
    }
    if (runtimeConfig) {
      let accessPrograms;
      if (daybreakPrefetch && effectiveOptions.headers === initialDiscoveryHeaders && body.model === model.id && prefetchedHints.current?.() !== false) {
        const prefetched = await daybreakPrefetch;
        if (!prefetched.ok)
          throw prefetched.error;
        effectiveOptions.catalogHints = prefetchedHints;
        accessPrograms = prefetched.value;
      } else {
        effectiveOptions.catalogHints = {};
        accessPrograms = await resolveDaybreakAccess(model, effectiveOptions, runtimeConfig.openai.daybreak, body.model);
      }
      delete body.access_programs;
      if (accessPrograms)
        body.access_programs = accessPrograms;
    }
    await this.beforeSend(body);
    effectiveOptions.serviceTier = readServiceTier(body.service_tier);
    this.lane = diagnosticsLane(body);
    const baseSseHeaders = buildSSEHeaders(model.headers, effectiveOptions?.headers, accountId, apiKey, effectiveOptions?.sessionId, responsesLite, body, userAgent);
    const websocketHeaders = buildWebSocketHeaders(model.headers, effectiveOptions?.headers, accountId, apiKey, websocketRequestId, body, userAgent);
    const websocketBody = responsesLite ? applyResponsesLiteWebSocketMetadata(body) : body;
    const transport = getEffectiveCodexTransport(this.preferredTransport, effectiveOptions.sessionId);
    return {
      accountId,
      canonicalSessionToken,
      reconstructedBody,
      body,
      canonicalHistory,
      validatedPrefix,
      baseSseHeaders,
      websocketHeaders,
      websocketBody,
      transport
    };
  }
}

// ../../../shared/codex-provider/transport/openai-codex/transport/sse-request.ts
function encodeCodexSSE(body, baseHeaders) {
  const json = serializeCodexRequest(body);
  const compressed = compressRequestBodyZstd(json);
  const headers = new Headers(baseHeaders);
  if (compressed)
    headers.set("content-encoding", "zstd");
  return {
    data: compressed ?? json,
    headers,
    bytes: Buffer.byteLength(json, "utf8")
  };
}
function failedToConnect(error) {
  if (error instanceof AggregateError)
    return error.errors.length > 0 && error.errors.every(failedToConnect);
  if (!(error instanceof Error && ("code" in error)))
    return false;
  if (error.code === "UND_ERR_CONNECT_TIMEOUT")
    return true;
  if (!("syscall" in error))
    return false;
  return error.syscall === "getaddrinfo" && (error.code === "ENOTFOUND" || error.code === "EAI_AGAIN") || error.syscall === "connect" && ["ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "ETIMEDOUT"].includes(String(error.code));
}

class CodexConnectionFailed extends Error {
}
function classifyFetchFailure(error) {
  const cause = error instanceof TypeError && error.cause ? error.cause : error;
  if (failedToConnect(cause))
    return new CodexConnectionFailed("Codex connection failed", {
      cause: error
    });
  if (cause instanceof Error && "code" in cause && [
    "ECONNRESET",
    "EPIPE",
    "ETIMEDOUT",
    "UND_ERR_SOCKET",
    "UND_ERR_HEADERS_TIMEOUT"
  ].includes(String(cause.code)))
    return error;
  if (error instanceof Error && error.name === "TimeoutError")
    return error;
  return;
}
var HTTP_REQUEST_RETRIES = 4;
async function openCodexSSE(model, body, baseHeaders, options, turnState, recovery, startAttempt, recordRetry) {
  const url = resolveCodexUrl(model.baseUrl);
  const timeoutMs = normalizeTimeoutMs(options?.timeoutMs, "timeoutMs") ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS;
  const retries = options?.maxRetries === 0 ? 0 : HTTP_REQUEST_RETRIES;
  for (let attempt = 0;; attempt++) {
    if (options?.signal?.aborted)
      throw new Error("Request was aborted");
    const timing = startAttempt();
    const timeout = timeoutMs > 0 ? createSSESetupTimeout(timeoutMs) : undefined;
    const combined = combineAbortSignals([options?.signal, timeout?.signal]);
    let failure;
    try {
      timing.sent();
      let response;
      try {
        response = await (options?.fetch ?? fetch)(url, {
          method: "POST",
          headers: withCodexTurnStateHeader(baseHeaders, turnState),
          body,
          signal: combined.signal
        });
      } catch (error) {
        failure = timeout?.error() ?? classifyFetchFailure(error);
        if (!failure || options?.signal?.aborted)
          throw error;
      }
      if (response) {
        const retryAfter = codexRetryAfterDeadline(response.headers.get("retry-after"));
        if (response.ok) {
          timeout?.clear();
          turnState?.capture(response.headers.get(CODEX_TURN_STATE_HEADER));
          options?.catalogHints?.observe?.(response.headers.get("x-models-etag") ?? undefined, response.headers.get("x-model-etag") ?? undefined);
        }
        try {
          await options?.onResponse?.({
            status: response.status,
            headers: headersToRecord(response.headers)
          }, model);
        } catch (error) {
          response.body?.cancel().catch(() => {});
          throw new CodexProtocolError("Codex response observer failed", {
            cause: error
          });
        }
        if (response.ok)
          return response;
        const info = await parseErrorResponse(response, combined.signal).catch(() => parseCodexErrorBody("", response.status, Object.fromEntries(response.headers.entries()), response.statusText || "Request failed"));
        const message = info.friendlyMessage || info.message;
        if (response.status < 500 || response.status >= 600 || attempt >= retries) {
          throw createCodexHttpError(message, info.code, response.status, retryAfter, info.audio);
        }
        failure = createCodexHttpError(message, undefined, response.status, retryAfter);
      }
    } finally {
      timeout?.clear();
      combined.cleanup();
    }
    if (options?.signal?.aborted)
      throw new Error("Request was aborted");
    if (attempt >= retries)
      throw failure;
    timing.finish("failed");
    const plan = recovery.planRetry(failure, attempt + 1);
    if (!plan.rejection)
      recordRetry(failure, plan.delayMs);
    await recovery.waitBeforeRetry(failure, plan);
  }
}

// ../../../shared/codex-provider/transport/openai-codex/audio-input.ts
function isRecord7(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isToolOutput(item) {
  return item["type"] === "function_call_output" || item["type"] === "custom_tool_call_output";
}
function contentPartsForItem(item) {
  if (isToolOutput(item)) {
    const output = item["output"];
    if (Array.isArray(output))
      return output;
    if (isRecord7(output) && Array.isArray(output["content"]))
      return output["content"];
  } else if ((item["type"] === "message" || item["role"] === "user" || item["role"] === "developer" || item["role"] === "system") && Array.isArray(item["content"])) {
    return item["content"];
  }
  return;
}
function audioSlots(input) {
  const slots = [];
  let sampled = false;
  let historical = false;
  let inToolStep = false;
  for (let itemIndex = input.length - 1;itemIndex >= 0; itemIndex--) {
    const item = input[itemIndex];
    if (!isRecord7(item))
      continue;
    const type = item["type"];
    if (type === "compaction" || type === "compaction_summary") {
      sampled = historical = true;
    } else if (type === "function_call" || type === "custom_tool_call") {
      sampled = inToolStep = true;
    } else if (item["role"] === "assistant") {
      sampled = true;
      if (item["phase"] === "final_answer" || !item["phase"] && !inToolStep)
        historical = true;
    } else if (item["role"] === "user" || isToolOutput(item)) {
      inToolStep = false;
    }
    const parts = contentPartsForItem(item);
    if (!parts)
      continue;
    for (let partIndex = parts.length - 1;partIndex >= 0; partIndex--) {
      const part = parts[partIndex];
      if (!isRecord7(part) || part["type"] !== "input_audio")
        continue;
      slots.push({
        itemIndex,
        partIndex,
        part,
        required: isToolOutput(item) ? !sampled : !historical
      });
    }
  }
  return slots;
}
function preparePart(part, supportsAudio) {
  if (!supportsAudio)
    return {
      replacement: {
        type: "input_text",
        text: UNSUPPORTED_AUDIO_INPUT_PLACEHOLDER
      }
    };
  if (!isResponsesInputAudioItem(part) || "file_id" in part && !part.file_id?.trim()) {
    return {
      replacement: {
        type: "input_text",
        text: AUDIO_PROCESSING_ERROR_PLACEHOLDER
      }
    };
  }
  if ("file_id" in part) {
    const hydratedBytes = estimateHydratedAudioBytes(undefined);
    return Object.keys(part).length === 2 ? { hydratedBytes } : {
      hydratedBytes,
      replacement: { type: "input_audio", file_id: part.file_id }
    };
  }
  const prepared = prepareInlineAudioDataUrl(part.audio_url, part.format);
  if (!prepared.ok)
    return { replacement: { type: "input_text", text: prepared.placeholder } };
  const { hydratedBytes, audioUrl, format } = prepared;
  if (part.audio_url === audioUrl && part.format === format && Object.keys(part).length === (format ? 3 : 2)) {
    return { hydratedBytes };
  }
  return {
    hydratedBytes,
    replacement: {
      type: "input_audio",
      audio_url: audioUrl,
      ...format ? { format } : {}
    }
  };
}
function edit(edits, slot, replacement) {
  let item = edits.get(slot.itemIndex);
  if (!item) {
    item = new Map;
    edits.set(slot.itemIndex, item);
  }
  item.set(slot.partIndex, replacement);
}
function editItem(item, edits) {
  const parts = contentPartsForItem(item);
  if (!parts)
    return item;
  const tool = isToolOutput(item);
  const content = [];
  for (const [index, part] of parts.entries()) {
    const replacement = edits.get(index);
    if (replacement === null)
      continue;
    if (!tool && isRecord7(part) && part["type"] === "input_text") {
      const text = part["text"];
      if (edits.get(index - 1) === null && text === "</audio>")
        continue;
      if (edits.get(index + 1) === null && typeof text === "string" && (text === "<audio>" || text.startsWith("<audio name=") && text.endsWith(">")))
        continue;
    }
    content.push(replacement ?? part);
  }
  if (!tool) {
    if (content.length === 0)
      return;
    const { encrypted_content: _encrypted, ...rest } = item;
    return { ...rest, content };
  }
  if (content.length === 0)
    content.push({
      type: "input_text",
      text: AUDIO_BUDGET_OMITTED_PLACEHOLDER
    });
  const output = item["output"];
  return {
    ...item,
    output: isRecord7(output) ? { ...output, content } : content
  };
}
function applyEdits(input, edits, firstEviction) {
  if (!edits.size)
    return input;
  const result = [];
  for (const [index, item] of input.entries()) {
    if (index > firstEviction && isRecord7(item) && item["type"] === "reasoning")
      continue;
    const changes = edits.get(index);
    if (changes && isRecord7(item)) {
      const next = editItem(item, changes);
      if (next)
        result.push(next);
    } else
      result.push(item);
  }
  return result;
}
function audioRequestKind(input) {
  const last = input.at(-1);
  return isRecord7(last) && last["type"] === "compaction_trigger" ? "compaction" : "response";
}
function prepareRequestAudioInput(input, supportsAudio, kind = audioRequestKind(input), deferred) {
  const slots = audioSlots(input);
  if (!slots.length)
    return input;
  if (kind === "compaction")
    slots.reverse();
  const edits = new Map;
  let firstEviction = input.length;
  let remaining = MAX_HYDRATED_AUDIO_BYTES;
  for (const reserve of [true, false]) {
    for (const slot of slots) {
      if (slot.required !== reserve)
        continue;
      const lazy = deferred?.get(slot.part);
      const { replacement, hydratedBytes } = lazy ? { replacement: undefined, hydratedBytes: lazy.hydratedBytes } : preparePart(slot.part, supportsAudio);
      if (replacement)
        edit(edits, slot, replacement);
      if (hydratedBytes === undefined)
        continue;
      if (reserve || remaining === MAX_HYDRATED_AUDIO_BYTES || hydratedBytes <= remaining) {
        remaining = Math.max(0, remaining - hydratedBytes);
        if (lazy)
          edit(edits, slot, lazy.load());
      } else {
        edit(edits, slot, null);
        firstEviction = Math.min(firstEviction, slot.itemIndex);
        if (kind === "compaction")
          remaining = 0;
      }
    }
  }
  return applyEdits(input, edits, firstEviction);
}
function hasMultipleAudioClips(input) {
  return audioSlots(input).length >= 2;
}
function retryRequestAudioInput(input) {
  const slots = audioSlots(input);
  if (slots.length < 2)
    return;
  const evicted = audioRequestKind(input) === "compaction" ? slots.find((slot) => !slot.required) : slots.findLast((slot) => !slot.required);
  if (!evicted)
    return;
  const edits = new Map;
  edit(edits, evicted, null);
  return applyEdits(input, edits, evicted.itemIndex);
}

// ../../../shared/codex-provider/transport/openai-codex/transport/audio-recovery.ts
var MAX_AUDIO_RETRIES = 3;
function hasText(parts) {
  return Array.isArray(parts) && parts.some((part) => part?.text || part?.refusal);
}
function samplingOutput(event) {
  if (event.type === "response.completed" || event.type === "response.output_item.done")
    return "accepted";
  if (event.type === "response.created" || event.type === "response.reasoning_summary_part.added")
    return "provisional";
  if (event.type === "response.output_item.added") {
    const item = event.item;
    switch (item?.type) {
      case "function_call":
        return item["arguments"] ? "accepted" : "provisional";
      case "custom_tool_call":
        return item["input"] ? "accepted" : "provisional";
      case "message":
        return hasText(item["content"]) ? "accepted" : "provisional";
      case "reasoning":
        return hasText(item["summary"]) || hasText(item["content"]) ? "accepted" : "provisional";
      default:
        return "accepted";
    }
  }
  if (event.type === "response.reasoning_summary_part.done" || event.type === "response.content_part.added") {
    return hasText([event["part"]]) ? "accepted" : "provisional";
  }
  if (event["delta"] || event["text"] || event["arguments"] || event["input"])
    return "accepted";
  return "status";
}

class AudioRecovery {
  retries = 0;
  outputStarted = false;
  projection;
  rejected = false;
  static forRequest(body) {
    return !body.previous_response_id && hasMultipleAudioClips(body.input) ? new AudioRecovery : undefined;
  }
  get retried() {
    return this.retries > 0;
  }
  get retriedInput() {
    return this.projection?.input;
  }
  resume(body) {
    if (!this.projection)
      return body;
    if (body.previous_response_id || !responseInputsEqual(this.projection.original, body.input)) {
      this.projection = undefined;
      return body;
    }
    return { ...body, input: this.projection.input };
  }
  retry(rejection, body) {
    if (!rejection || this.rejected)
      return;
    const input = rejection === "combined_limit" && !body.previous_response_id && !this.outputStarted && this.retries < MAX_AUDIO_RETRIES ? retryRequestAudioInput(body.input) : undefined;
    if (!input) {
      this.rejected = true;
      return;
    }
    this.projection = {
      original: this.projection?.input === body.input ? this.projection.original : body.input,
      input
    };
    this.retries++;
    return { ...body, input };
  }
  async* waitForOutput(events) {
    const pending = [];
    for await (const event of events) {
      if (!this.outputStarted) {
        const output = samplingOutput(event);
        if (output === "provisional") {
          pending.push(event);
          continue;
        }
        if (output === "accepted") {
          this.outputStarted = true;
          yield* pending;
          pending.length = 0;
        }
      }
      yield event;
    }
  }
}

// ../../../shared/codex-provider/transport/openai-codex/transport-recovery.ts
function recordUsage(record, lane, transport, output) {
  record?.({
    type: "usage",
    lane,
    transport,
    inputTokens: output.usage.input,
    cachedInputTokens: output.usage.cacheRead,
    cacheWriteInputTokens: output.usage.cacheWrite,
    outputTokens: output.usage.output
  });
}
function isTooLarge(error) {
  return error instanceof WebSocketMessageTooBigError || isWebSocketSizeClose(error);
}
function isTransientInterruption(error) {
  return !(error instanceof NonRetryableProviderError) && !isTooLarge(error) && (isCodexApiError(error) || !isPermanentWebSocketError(error)) && isRetryableCodexStreamError(error);
}
function createCodexTransportStream(model, context, options, deps) {
  const request = new CodexTransportRequest(model, context, options, deps);
  const { preferredTransport, effectiveTransport, effectiveOptions } = request;
  const stream = createAssistantMessageEventStream();
  let proposedTool = false;
  const progress = {
    push(event) {
      if (event.type === "toolcall_start")
        proposedTool = true;
      stream.push(event);
    }
  };
  (async () => {
    let output = createInitialAssistantMessage(model);
    const sink = noThrowCodexDiagnosticsSink(deps.getDiagnostics?.());
    const requestTiming = createCodexRequestTiming(sink, undefined, options?.sessionId);
    const diagnostics = sink ? (event) => sink({
      ...event,
      requestId: requestTiming.requestId,
      sessionRequestOrdinal: requestTiming.sessionRequestOrdinal,
      requestCounterProcessId: requestTiming.requestCounterProcessId
    }) : undefined;
    let diagnosticsFailureRecorded = false;
    const recordFailure = (transport, error) => {
      if (!diagnostics)
        return;
      diagnosticsFailureRecorded = true;
      diagnostics({
        type: "failure",
        lane: request.lane,
        transport,
        failure: codexDiagnosticsFailure(error)
      });
    };
    async function checkToolInterruption(transport, error, recovery) {
      if (!proposedTool)
        return;
      recordFailure(transport, error);
      if (error instanceof CodexProtocolError)
        throw error;
      const reason = isTooLarge(error) ? "The message was too large." : buildProviderErrorMessage(error);
      if (!isTransientInterruption(error))
        throw new NonRetryableProviderError(`Codex stopped while writing a tool call. No tool was run. ${reason}`, { cause: error });
      const { rejection } = recovery.planRetry(error, 1);
      if (rejection)
        throw rejection;
      await recovery.waitForServerAdvice(error);
      if (isCodexConnectionLimitError(error))
        throw new Error("Connection lost at Codex’s 60-minute limit. This tool call didn’t run.", { cause: error });
      throw new Error(`${isCodexServerDirectedError(error) ? "Codex is overloaded and stopped" : "Connection lost"} while writing a tool call. No tool was run. ${reason}`, { cause: error });
    }
    try {
      const {
        accountId,
        canonicalSessionToken,
        reconstructedBody,
        body: initialBody,
        canonicalHistory,
        validatedPrefix,
        baseSseHeaders,
        websocketHeaders,
        websocketBody: initialWebsocketBody,
        transport
      } = await request.prepare(diagnostics);
      const providerThinkingLevel = supportsCodexReasoningUpdates(model) ? effectiveCodexEffort(initialBody) : undefined;
      if (providerThinkingLevel !== undefined)
        output.providerThinkingLevel = providerThinkingLevel;
      const newOutput = () => createInitialAssistantMessage(model, providerThinkingLevel);
      const lane = request.lane;
      const optionalCompaction = lane === "compaction" && !effectiveOptions.requiredCompaction;
      const configuredRetries = codexStreamMaxRetries(effectiveOptions);
      const streamMaxRetries = optionalCompaction ? Math.min(2, configuredRetries) : configuredRetries;
      const callerSignal = effectiveOptions.signal;
      const recovery = new CodexRecoveryBudget(effectiveOptions);
      let body = initialBody;
      let websocketBody = initialWebsocketBody;
      const audio = effectiveOptions.audioRecovery ??= AudioRecovery.forRequest(body);
      const retryAudio = async (error, via) => {
        const next = audio?.retry(codexAudioRejection(error), body);
        if (!next)
          return false;
        await request.beforeSend(next);
        if (callerSignal?.aborted)
          throw new Error("Request was aborted");
        body = next;
        websocketBody = { ...websocketBody, input: next.input };
        diagnostics?.({
          type: "retry",
          lane,
          transport: via,
          attempt: requestTiming.nextAttempt,
          delayMs: 0,
          failure: codexDiagnosticsFailure(error)
        });
        return true;
      };
      let streamStarted = false;
      if (transport !== "sse") {
        validateWebSocketTimeoutOptions(effectiveOptions);
        for (let attempt = 0;; ) {
          let websocketStarted = false;
          let websocketOutputEmitted = false;
          let requestBytes;
          const timing = requestTiming.start(lane, "websocket");
          try {
            await processWebSocketStream(resolveCodexWebSocketUrl(model.baseUrl), withCodexTurnState(websocketBody, deps.turnState), websocketHeaders, output, {
              push(event) {
                websocketOutputEmitted = true;
                progress.push(event);
              }
            }, model, accountId, () => {
              websocketStarted = true;
              if (!streamStarted) {
                streamStarted = true;
                stream.push({ type: "start", partial: output });
              }
            }, effectiveOptions, deps.turnState, diagnostics ? {
              lane,
              attempt: timing.attempt,
              record: diagnostics,
              requestId: requestTiming.requestId,
              timing
            } : undefined, {
              reconstructedRequestBody: reconstructedBody,
              token: canonicalSessionToken,
              decision: canonicalHistory,
              validatedPrefix
            }, (bytes) => {
              requestBytes = bytes;
            });
            if (callerSignal?.aborted)
              throw new Error("Request was aborted");
            finalizeUsage(output);
            assertSuccessfulCodexOutput(output);
            timing.finish("completed");
            recordUsage(diagnostics, lane, "websocket", output);
            const recordSpend = deps.recordUsage?.(accountId, { ...model, id: body.model }, output.usage);
            if (recordSpend)
              Promise.resolve(recordSpend).catch(() => {
                return;
              });
            stream.push({
              type: "done",
              reason: output.stopReason,
              message: output
            });
            return;
          } catch (error) {
            timing.finish(callerSignal?.aborted ? "aborted" : "failed");
            if (callerSignal?.aborted)
              throw error;
            await checkToolInterruption("websocket", error, recovery);
            if (audio && await retryAudio(error, "websocket"))
              continue;
            const messageTooBig = error instanceof WebSocketMessageTooBigError;
            if (websocketOutputEmitted && (messageTooBig || isWebSocketSizeClose(error))) {
              recordFailure("websocket", error);
              throw new NonRetryableProviderError("Codex stopped after output began because a WebSocket message was too large. The response was not replayed.");
            }
            const upgradeRequired = isWebSocketUpgradeRequiredError(error);
            const unauthorized = isWebSocketUnauthorizedError(error);
            const retryableWebSocketError = !(error instanceof NonRetryableProviderError) && (isCodexApiError(error) || !isPermanentWebSocketError(error)) && isRetryableCodexStreamError(error);
            const connectionFailure = !isCodexApiError(error) && isWebSocketConnectionError(error);
            recovery.recordTransportFailure(retryableWebSocketError && connectionFailure && !upgradeRequired && !messageTooBig && !unauthorized ? error : undefined);
            const immediateFallback = !(error instanceof CodexProtocolError) && (upgradeRequired || messageTooBig || unauthorized);
            const retryPlan = recovery.planRetry(error, attempt + 1);
            const fallbackArmed = immediateFallback || !retryPlan.rejection && retryableWebSocketError && attempt >= streamMaxRetries;
            appendAssistantMessageDiagnostic2(output, createAssistantMessageDiagnostic(retryableWebSocketError ? "provider_transport_failure" : "provider_stream_failure", error, {
              configuredTransport: preferredTransport,
              ...fallbackArmed ? { fallbackTransport: "sse" } : {},
              eventsEmitted: websocketStarted,
              phase: websocketStarted ? "after_message_stream_start" : "before_message_stream_start",
              ...requestBytes === undefined ? {} : { requestBytes }
            }));
            if (!immediateFallback && retryableWebSocketError && attempt < streamMaxRetries && !retryPlan.rejection) {
              diagnostics?.({
                type: "retry",
                lane,
                transport: "websocket",
                attempt: requestTiming.nextAttempt,
                delayMs: retryPlan.delayMs,
                failure: codexDiagnosticsFailure(error)
              });
              await recovery.waitBeforeRetry(error, retryPlan);
              attempt++;
              output = newOutput();
              continue;
            }
            if (!immediateFallback && retryPlan.rejection && retryableWebSocketError) {
              recordFailure("websocket", retryPlan.rejection);
              throw retryPlan.rejection;
            }
            if (!fallbackArmed) {
              recordFailure("websocket", error);
              if (websocketStarted && !(error instanceof CodexProtocolError) && !isCodexApiError(error)) {
                throw new NonRetryableProviderError("Codex stream ended after output began and cannot be continued from its incomplete response.");
              }
              throw error;
            }
            const fallbackUntil = upgradeRequired || messageTooBig || unauthorized ? undefined : Math.max(performance.now() + DEFAULT_WEBSOCKET_FALLBACK_COOLDOWN_MS, codexStreamRetryAfterDeadline(error) ?? 0);
            if (!immediateFallback) {
              await recovery.waitForServerAdvice(error);
            }
            if (upgradeRequired || messageTooBig) {
              recordWebSocketSseFallback(effectiveOptions?.sessionId);
            } else if (fallbackUntil !== undefined && performance.now() < fallbackUntil) {
              recordWebSocketSseFallback(effectiveOptions?.sessionId, {
                until: fallbackUntil
              });
            }
            diagnostics?.({
              type: "fallback",
              lane,
              from: "websocket",
              to: "sse",
              reason: upgradeRequired ? "upgrade_required" : messageTooBig ? "message_too_big" : unauthorized ? "unauthorized" : "retry_budget_exhausted"
            });
            output = newOutput();
            break;
          }
        }
      }
      const recordSseRetry = (error, delayMs) => {
        diagnostics?.({
          type: "retry",
          lane,
          transport: "sse",
          attempt: requestTiming.nextAttempt,
          delayMs,
          failure: codexDiagnosticsFailure(error)
        });
      };
      let connectionDelayMs = 5000;
      let sseBody = encodeCodexSSE(body, baseSseHeaders);
      const sseIdleTimeoutMs = normalizeTimeoutMs(effectiveOptions?.timeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS, "timeoutMs");
      for (let attempt = 0;; ) {
        if (callerSignal?.aborted)
          throw new Error("Request was aborted");
        const responseItems = [];
        let timing;
        try {
          if (effectiveOptions?.compactionDiagnostics) {
            Object.assign(effectiveOptions.compactionDiagnostics, {
              transport: "sse",
              continuation: undefined,
              continuationMismatch: undefined,
              previousResponseId: false,
              fullInputItems: body.input.length,
              sentInputItems: body.input.length
            });
          }
          const response = await openCodexSSE(model, sseBody.data, sseBody.headers, effectiveOptions, deps.turnState, recovery, () => {
            timing = requestTiming.start(lane, "sse");
            diagnostics?.({
              type: "request",
              lane,
              transport: "sse",
              attempt: timing.attempt,
              requestMetadata: codexRequestDiagnostics(body, sseBody.headers),
              fullInputItems: body.input.length,
              sentInputItems: body.input.length,
              model: body.model,
              ...canonicalHistory ? { canonicalHistory } : {},
              ...effectiveOptions?.compactionDiagnostics ? {
                compaction: structuredClone(effectiveOptions.compactionDiagnostics)
              } : {}
            });
            return timing;
          }, recordSseRetry);
          if (!response.body)
            throw new Error("No response body");
          if (!streamStarted) {
            streamStarted = true;
            stream.push({ type: "start", partial: output });
          }
          await processCodexResponsesStream(parseSSE(response, effectiveOptions?.signal, sseIdleTimeoutMs), output, progress, model, {
            ...effectiveOptions,
            onOutputItemDone: (item) => responseItems.push(item),
            onProviderStreamEvent: (event, eventModel) => {
              timing?.observe(event);
              return effectiveOptions?.onProviderStreamEvent?.(event, eventModel);
            }
          });
          finalizeUsage(output);
          if (callerSignal?.aborted)
            throw new Error("Request was aborted");
          assertSuccessfulCodexOutput(output);
          timing?.finish("completed");
          recordUsage(diagnostics, lane, "sse", output);
          const recordSpend = deps.recordUsage?.(accountId, { ...model, id: body.model }, output.usage);
          if (recordSpend)
            Promise.resolve(recordSpend).catch(() => {
              return;
            });
          for (const item of responseItems)
            effectiveOptions?.onOutputItemDone?.(item);
          if (!effectiveOptions?.canonicalCompaction)
            recordCanonicalSessionResponse({
              sessionId: effectiveOptions?.sessionId,
              url: resolveCodexWebSocketUrl(model.baseUrl),
              accountId,
              requestBody: body,
              reconstructedRequestBody: reconstructedBody,
              responseItems,
              token: canonicalSessionToken,
              validatedPrefix
            });
          stream.push({
            type: "done",
            reason: output.stopReason,
            message: output
          });
          return;
        } catch (error) {
          timing?.finish(callerSignal?.aborted ? "aborted" : "failed");
          if (callerSignal?.aborted)
            throw error;
          await checkToolInterruption("sse", error, recovery);
          if (error instanceof CodexConnectionFailed && !optionalCompaction && callerSignal && streamMaxRetries > 0) {
            recordSseRetry(error, connectionDelayMs);
            await sleep(connectionDelayMs, callerSignal);
            connectionDelayMs = Math.min(connectionDelayMs * 2, 60000);
            continue;
          }
          if (audio && await retryAudio(error, "sse")) {
            sseBody = encodeCodexSSE(body, baseSseHeaders);
            continue;
          }
          const retryable = !(error instanceof NonRetryableProviderError) && isRetryableCodexStreamError(error);
          recovery.recordTransportFailure(retryable && !isCodexApiError(error) ? error : undefined);
          const retryPlan = recovery.planRetry(error, attempt + 1);
          appendAssistantMessageDiagnostic2(output, createAssistantMessageDiagnostic(retryable ? "provider_transport_failure" : "provider_stream_failure", error, {
            configuredTransport: preferredTransport,
            eventsEmitted: output.content.length > 0,
            phase: output.content.length > 0 ? "after_message_stream_start" : "before_message_stream_start",
            requestBytes: sseBody.bytes
          }));
          if (retryable && attempt < streamMaxRetries && !retryPlan.rejection) {
            recordSseRetry(error, retryPlan.delayMs);
            await recovery.waitBeforeRetry(error, retryPlan);
            attempt++;
            output = newOutput();
            continue;
          }
          if (retryPlan.rejection && retryable) {
            recordFailure("sse", retryPlan.rejection);
            throw retryPlan.rejection;
          }
          recordFailure("sse", error);
          if (retryable)
            throw recovery.exhaustedError("Codex stream retry budget was exhausted before a response completed.", error);
          throw error;
        }
      }
    } catch (error) {
      if (!diagnosticsFailureRecorded)
        recordFailure(effectiveTransport === "sse" ? "sse" : "websocket", error);
      output.content = output.content.filter((block) => block.type !== "toolCall");
      stream.push({
        type: "error",
        reason: effectiveOptions?.signal?.aborted ? "aborted" : "error",
        error: createErrorMessage(output, error, !!effectiveOptions?.signal?.aborted)
      });
    } finally {
      await request.close();
      deps.onStreamSettled?.();
    }
  })();
  return stream;
}

// ../../../shared/codex-provider/transport/openai-codex/prewarm.ts
async function prewarmPreparedOpenAICodexWebSocket(model, body, options, responsesLite, deps) {
  const cacheSessionId = codexCacheSessionId(options);
  if (!options.apiKey || !cacheSessionId)
    return;
  const transport = getEffectiveCodexTransport(options.transport, cacheSessionId);
  if (transport === "sse" || transport === "websocket" && !deps.preserveContinuation)
    return;
  if (assertRemoteDeliveryPairs(body.input) > 0 && !deps.validateRequest)
    throw new Error("Remote delivery requires its session validation before prewarm");
  await deps.validateRequest?.(body, responsesLite);
  const accountId = extractAccountId(options.apiKey);
  const requestHeaders = hasRemoteCompactionV2Input(body.input) ? withRemoteCompactionV2Feature(options.headers) : options.headers;
  const headers = buildWebSocketHeaders(model.headers, requestHeaders, accountId, options.apiKey, cacheSessionId, body, resolveCodexUserAgent(options.identity));
  const turnState = deps.preserveContinuation ? undefined : deps.turnState;
  const websocketBody = withCodexTurnState(responsesLite ? applyResponsesLiteWebSocketMetadata(body) : body, turnState);
  const sink = noThrowCodexDiagnosticsSink(deps.getDiagnostics?.());
  let localRequestId;
  const diagnostics = sink ? (event) => {
    localRequestId = event.requestId;
    sink(event);
  } : undefined;
  try {
    return await prewarmWebSocket(model, resolveCodexWebSocketUrl(model.baseUrl), websocketBody, headers, accountId, options, turnState, diagnostics, deps.preserveContinuation, deps.prewarmDiagnostics, deps.generate);
  } catch (error) {
    if (!options.signal?.aborted && !(error instanceof CodexProtocolError) && (isWebSocketUpgradeRequiredError(error) || error instanceof WebSocketMessageTooBigError)) {
      recordWebSocketSseFallback(cacheSessionId);
      diagnostics?.({
        type: "fallback",
        lane: "prewarm",
        requestId: localRequestId,
        from: "websocket",
        to: "sse",
        reason: isWebSocketUpgradeRequiredError(error) ? "upgrade_required" : "message_too_big"
      });
      return;
    }
    throw error;
  }
}

// ../../../shared/codex-provider/transport/openai-codex/compaction-history.ts
var RETAINED_MESSAGE_TOKEN_BUDGET = 64000;
var APPROX_BYTES_PER_TOKEN = 4;
var RESIZED_IMAGE_BYTES_ESTIMATE = 7373;
var RETAINED_IMAGE_TOKEN_ESTIMATE = Math.ceil(RESIZED_IMAGE_BYTES_ESTIMATE / APPROX_BYTES_PER_TOKEN);
var CONTEXTUAL_USER_MARKERS = [
  ["# AGENTS.md instructions", "</INSTRUCTIONS>"],
  ["<environment_context>", "</environment_context>"],
  ["<skill>", "</skill>"],
  ["<user_shell_command>", "</user_shell_command>"],
  ["<turn_aborted>", "</turn_aborted>"],
  ["<subagent_notification>", "</subagent_notification>"],
  ["<recommended_plugins>", "</recommended_plugins>"]
];
function isRecord8(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function validMetadata(value) {
  return value === undefined || value === null || isRecord8(value) && (value["turn_id"] === undefined || value["turn_id"] === null || typeof value["turn_id"] === "string");
}
function canonicalCompactionOutput(item) {
  if (!isRecord8(item) || item["type"] !== "compaction" && item["type"] !== "compaction_summary")
    return;
  if (typeof item["encrypted_content"] !== "string" || item["encrypted_content"].trim() === "")
    return;
  if (item["id"] !== undefined && item["id"] !== null && typeof item["id"] !== "string")
    return;
  if (!validMetadata(item["internal_chat_message_metadata_passthrough"]))
    return;
  const metadata = item["internal_chat_message_metadata_passthrough"];
  return {
    type: "compaction",
    ...typeof item["id"] === "string" ? { id: item["id"] } : {},
    encrypted_content: item["encrypted_content"],
    ...isRecord8(metadata) ? {
      internal_chat_message_metadata_passthrough: typeof metadata["turn_id"] === "string" ? { turn_id: metadata["turn_id"] } : {}
    } : {}
  };
}
function matchesMarkedText(text, start, end) {
  const trimmed = text.trim();
  return trimmed.slice(0, start.length).toLowerCase() === start.toLowerCase() && trimmed.slice(-end.length).toLowerCase() === end.toLowerCase();
}
function isHookPrompt(text) {
  const match = /^\s*<hook_prompt\s+hook_run_id=(?:"([^"]*)"|'([^']*)')\s*>[\s\S]*<\/hook_prompt>\s*$/.exec(text);
  return (match?.[1] ?? match?.[2] ?? "").trim() !== "";
}
function isAdditionalContext(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith("<external_"))
    return false;
  const close = trimmed.indexOf(">");
  if (close < 0)
    return false;
  const key = trimmed.slice("<external_".length, close);
  return trimmed.slice(close + 1).endsWith(`</external_${key}>`);
}
function isInternalModelContext(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith("<goal_context>") && trimmed.endsWith("</goal_context>"))
    return true;
  const match = /^<codex_internal_context source="([a-z][a-z0-9_]*)">[\s\S]*<\/codex_internal_context>$/.exec(trimmed);
  return match !== null;
}
function isLegacyContextWarning(text) {
  const trimmed = text.trim();
  return trimmed.startsWith("Warning: The maximum number of unified exec processes you can keep open is") || trimmed.startsWith("Warning: Your account was flagged for potentially high-risk cyber activity") || trimmed.startsWith("Warning: apply_patch was requested via ") && trimmed.endsWith("Use the apply_patch tool instead of exec_command.");
}
function isContextualText(text) {
  return CONTEXTUAL_USER_MARKERS.some(([start, end]) => matchesMarkedText(text, start, end)) || isAdditionalContext(text) || isInternalModelContext(text) || isLegacyContextWarning(text);
}
function retainedRealUserMessage(item) {
  if (!isRecord8(item) || item["type"] !== undefined && item["type"] !== "message" || item["role"] !== "user" || requestItemSource(item) !== undefined || !Array.isArray(item["content"]))
    return;
  const content = item["content"].filter((part) => {
    if (!isRecord8(part))
      return false;
    if (part["type"] !== "input_text" || typeof part["text"] !== "string")
      return true;
    return !isHookPrompt(part["text"]) && !isContextualText(part["text"]);
  });
  return content.length > 0 ? structuredClone({ ...item, type: "message", content }) : undefined;
}
function utf8Bytes(value) {
  return Buffer.byteLength(value, "utf8");
}
function approxTokenCount(value) {
  return Math.ceil(utf8Bytes(value) / APPROX_BYTES_PER_TOKEN);
}
function messageContentTokenCount(item) {
  if (!Array.isArray(item["content"]))
    return 0;
  return item["content"].reduce((tokens, part) => {
    if (!isRecord8(part))
      return tokens;
    if ((part["type"] === "input_text" || part["type"] === "output_text") && typeof part["text"] === "string") {
      return tokens + approxTokenCount(part["text"]);
    }
    if (part["type"] === "input_image") {
      return tokens + RETAINED_IMAGE_TOKEN_ESTIMATE;
    }
    if (part["type"] === "input_audio" && typeof part["file_id"] === "string") {
      return tokens + estimateAudioContextTokens(undefined);
    }
    return tokens;
  }, 0);
}
function buildRemoteCompactionV2Window(promptInput, compactionOutput, maxTokens = RETAINED_MESSAGE_TOKEN_BUDGET) {
  const retained = promptInput.filter((item) => isRecord8(item) && (item["type"] === undefined || item["type"] === "message") && (item["role"] === "user" || item["role"] === "developer" || item["role"] === "system")).map(retainedRealUserMessage).filter((item) => item !== undefined);
  let remaining = Math.max(0, Math.floor(maxTokens));
  const reversed = [];
  for (let index = retained.length - 1;index >= 0; index--) {
    const item = retained[index];
    const tokens = Math.max(1, messageContentTokenCount(item));
    if (tokens <= remaining) {
      reversed.push(item);
      remaining = Math.max(0, remaining - tokens);
    } else
      break;
  }
  reversed.reverse();
  return [...reversed, structuredClone(compactionOutput)];
}

// ../../../shared/codex-provider/transport/openai-codex/responses-lite-images.ts
import { createHash as createHash4 } from "node:crypto";
import { registerSessionResourceCleanup } from "@earendil-works/pi-roam/v1/worker";
var IMAGE_PROCESSING_PLACEHOLDER = "image content omitted because it could not be processed";
var IMAGE_MAX_DIMENSION = 6000;
var IMAGE_MAX_PATCHES = 1e4;
var IMAGE_PATCH_SIZE = 32;
var IMAGE_MAX_BASE64_BYTES = 64 * 1024 * 1024;
var PREPARED_IMAGE_CACHE_BYTES = 8 * 1024 * 1024;
var PREPARED_IMAGE_CACHE_ENTRIES = 256;
var PREPARED_IMAGE_CACHE_SESSIONS = 2;
function preparedImageBytes(image) {
  return image === true ? 0 : image.length * 2;
}

class PreparedImages {
  images = new Map;
  bytes = 0;
  get(key) {
    const image = this.images.get(key);
    if (image !== undefined) {
      this.images.delete(key);
      this.images.set(key, image);
    }
    return image;
  }
  set(key, image) {
    const bytes = preparedImageBytes(image);
    if (bytes > PREPARED_IMAGE_CACHE_BYTES || this.get(key) !== undefined)
      return;
    while (this.bytes + bytes > PREPARED_IMAGE_CACHE_BYTES || this.images.size >= PREPARED_IMAGE_CACHE_ENTRIES) {
      const oldest = this.images.entries().next();
      if (oldest.done)
        break;
      const [oldKey, oldImage] = oldest.value;
      this.images.delete(oldKey);
      this.bytes -= preparedImageBytes(oldImage);
    }
    this.images.set(key, image);
    this.bytes += bytes;
  }
}
var preparedImagesBySession = new Map;
var imageSourceDigests = new WeakMap;
function hashDataImageUrl(imageUrl) {
  const hash = createHash4("sha256");
  const chunkSize = 64 * 1024;
  for (let start = 0;start < imageUrl.length; start += chunkSize)
    hash.update(imageUrl.slice(start, start + chunkSize), "utf16le");
  return hash.digest("base64url");
}
function digestForImageItem(imageUrl, item) {
  const provenance = item ? getProjectedImageSource(item) : undefined;
  if (provenance && provenance.imageUrl === imageUrl && provenance.source.mimeType === provenance.mimeType && provenance.source.data === provenance.data) {
    const cached = imageSourceDigests.get(provenance.source);
    if (cached && cached.mimeType === provenance.mimeType && cached.data === provenance.data) {
      return cached.digest;
    }
    const digest = hashDataImageUrl(imageUrl);
    imageSourceDigests.set(provenance.source, {
      mimeType: provenance.mimeType,
      data: provenance.data,
      digest
    });
    return digest;
  }
  return hashDataImageUrl(imageUrl);
}
function clearResponsesLiteImageCache(sessionId) {
  if (sessionId)
    preparedImagesBySession.delete(sessionId);
  else
    preparedImagesBySession.clear();
}
registerSessionResourceCleanup(clearResponsesLiteImageCache);
function preparedImagesForSession(sessionId) {
  const cached = preparedImagesBySession.get(sessionId);
  if (cached)
    preparedImagesBySession.delete(sessionId);
  const images = cached ?? new PreparedImages;
  preparedImagesBySession.set(sessionId, images);
  if (preparedImagesBySession.size > PREPARED_IMAGE_CACHE_SESSIONS) {
    const oldest = preparedImagesBySession.keys().next();
    if (!oldest.done)
      preparedImagesBySession.delete(oldest.value);
  }
  return images;
}
function isRecord9(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
var SAFE_SQUARE_DIMENSION = IMAGE_PATCH_SIZE * Math.floor(Math.sqrt(IMAGE_MAX_PATCHES));
async function prepareDataImageUrl(resizeImage, imageUrl) {
  const match = /^data:([^;,]+);base64,([a-z0-9+/]*={0,2})$/i.exec(imageUrl);
  if (!match?.[1] || !match[2] || !match[1].toLowerCase().startsWith("image/"))
    return;
  if (Buffer.byteLength(match[2], "utf8") > IMAGE_MAX_BASE64_BYTES)
    return;
  try {
    const bytes = Buffer.from(match[2], "base64");
    if (bytes.length === 0)
      return;
    let resized = await resizeImage(bytes, match[1], {
      maxWidth: IMAGE_MAX_DIMENSION,
      maxHeight: IMAGE_MAX_DIMENSION,
      maxBytes: IMAGE_MAX_BASE64_BYTES
    });
    if (!resized)
      return;
    if (resized.width !== undefined && resized.height !== undefined) {
      const patches = Math.ceil(resized.width / IMAGE_PATCH_SIZE) * Math.ceil(resized.height / IMAGE_PATCH_SIZE);
      if (patches > IMAGE_MAX_PATCHES) {
        const wide = resized.width / IMAGE_PATCH_SIZE;
        const high = resized.height / IMAGE_PATCH_SIZE;
        let scale = Math.sqrt(IMAGE_MAX_PATCHES / wide / high);
        const scaledWide = wide * scale;
        const scaledHigh = high * scale;
        scale *= Math.min(Math.floor(scaledWide) / scaledWide, Math.floor(scaledHigh) / scaledHigh);
        resized = await resizeImage(bytes, match[1], {
          maxWidth: Math.max(1, Math.floor(resized.width * scale)),
          maxHeight: Math.max(1, Math.floor(resized.height * scale)),
          maxBytes: IMAGE_MAX_BASE64_BYTES
        });
      }
    }
    if (resized && !resized.wasResized && resized.mimeType === match[1] && resized.data === match[2])
      return imageUrl;
    return resized ? `data:${resized.mimeType};base64,${resized.data}` : undefined;
  } catch {
    return;
  }
}
function imagePreparer(sessionId, resizeImage) {
  let cachedImages;
  let pendingResize = Promise.resolve();
  const preparedThisRequest = new Map;
  const resizeSerially = (imageUrl) => {
    const prepared = pendingResize.then(() => prepareDataImageUrl(resizeImage, imageUrl));
    pendingResize = prepared.then(() => {
      return;
    }, () => {
      return;
    });
    return prepared;
  };
  return (imageUrl, item) => {
    const existing = preparedThisRequest.get(imageUrl);
    if (existing)
      return existing;
    const prepared = (async () => {
      if (!sessionId)
        return resizeSerially(imageUrl);
      const key = digestForImageItem(imageUrl, item);
      const cache = cachedImages ??= preparedImagesForSession(sessionId);
      const cached = cache.get(key);
      if (cached !== undefined)
        return cached === true ? imageUrl : cached;
      const result = await resizeSerially(imageUrl);
      if (result !== undefined)
        cache.set(key, result === imageUrl ? true : result);
      return result;
    })();
    preparedThisRequest.set(imageUrl, prepared);
    return prepared;
  };
}
async function prepareLiteImageContent(content, prepareImage) {
  if (!Array.isArray(content))
    return content;
  return Promise.all(content.map(async (item) => {
    if (!isRecord9(item) || item["type"] !== "input_image" || typeof item["image_url"] !== "string")
      return item;
    if (!/^data:/i.test(item["image_url"]))
      return item;
    const imageUrl = await prepareImage(item["image_url"], item);
    return imageUrl ? { ...item, image_url: imageUrl } : { type: "input_text", text: IMAGE_PROCESSING_PLACEHOLDER };
  }));
}
async function prepareResponsesLiteInputImages(input, sessionId, resizeImage) {
  const prepareImage = imagePreparer(sessionId, resizeImage);
  return Promise.all(input.map(async (item) => {
    if (!isRecord9(item))
      return item;
    if ((item["type"] === "message" || item["role"] === "user" || item["role"] === "developer" || item["role"] === "system") && "content" in item) {
      return {
        ...item,
        content: await prepareLiteImageContent(item["content"], prepareImage)
      };
    }
    if ((item["type"] === "function_call_output" || item["type"] === "custom_tool_call_output") && isRecord9(item["output"])) {
      return {
        ...item,
        output: {
          ...item["output"],
          content: await prepareLiteImageContent(item["output"]["content"], prepareImage)
        }
      };
    }
    if ((item["type"] === "function_call_output" || item["type"] === "custom_tool_call_output") && Array.isArray(item["output"])) {
      return {
        ...item,
        output: await prepareLiteImageContent(item["output"], prepareImage)
      };
    }
    return item;
  }));
}
// ../../scripts/codex-metadata.ts
var WINDOW = "x-codex-window-id";
var MAX_TURN_BYTES = 8096;
function header2(value) {
  const json = JSON.stringify(value).replace(/[^\x20-\x7e]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  if (json.length <= MAX_TURN_BYTES)
    return json;
  throw new Error("Codex turn metadata exceeds the 8096-byte limit");
}
function websocketMetadata(body, prewarm) {
  const metadata = {
    ...body.client_metadata,
    "x-codex-ws-stream-request-start-ms": String(Date.now())
  };
  const turn = body.client_metadata?.[TURN_METADATA_HEADER];
  if (prewarm && turn)
    return {
      ...metadata,
      [TURN_METADATA_HEADER]: header2({
        ...JSON.parse(turn),
        request_kind: "prewarm"
      })
    };
  return metadata;
}
function subscriptionOptions(model, options, identity) {
  const headers = withRemoteCompactionV2Feature(options?.headers);
  headers["openai-beta"] = null;
  headers["x-responsesapi-include-timing-metrics"] = null;
  const thread = options?.cacheRetention === "none" ? undefined : options?.sessionId;
  const parent = headers[PARENT_HEADER];
  const session = thread && (headers["session-id"] ?? thread);
  if (parent)
    headers[SUBAGENT_HEADER] = "collab_spawn";
  const run = thread && !options?.disableContinuation && !options?.canonicalCompaction ? identity : undefined;
  const windowId = run ? thread + ":" + run.windowNumber : undefined;
  const kind = options?.canonicalCompaction ? "compaction" : run ? "turn" : undefined;
  const turn = header2({
    session_id: session,
    thread_id: thread,
    turn_id: run?.turnId,
    window_id: windowId,
    window_number: run?.windowNumber,
    context_window_id: run?.contextWindowId,
    request_kind: kind,
    ...parent ? { parent_thread_id: parent, subagent_kind: "thread_spawn" } : {},
    model: model.id,
    reasoning_effort: resolveCodexRequestedReasoningEffort(model, options)
  });
  headers[TURN_METADATA_HEADER] = turn;
  if (windowId)
    headers[WINDOW] = windowId;
  const onPayload = options?.onPayload;
  return {
    ...options,
    headers,
    websocketMetadata,
    async onPayload(payload, currentModel) {
      const body = await onPayload?.(payload, currentModel) ?? payload;
      const metadata = {
        ...body.client_metadata,
        originator: "codex_cli_rs",
        ...session && thread ? { session_id: session, thread_id: thread } : {},
        ...run && windowId ? { turn_id: run.turnId, [WINDOW]: windowId } : {},
        ...parent ? { [PARENT_HEADER]: parent, [SUBAGENT_HEADER]: "collab_spawn" } : {},
        [TURN_METADATA_HEADER]: turn
      };
      return { ...body, client_metadata: metadata };
    }
  };
}

// ../../scripts/codex-transport.ts
var MAX_TRACKED_RUNS = 256;
var turns = new Map;
var sent = new Map;
registerSessionResourceCleanup2((sessionId) => {
  if (sessionId) {
    turns.delete(sessionId);
    sent.delete(sessionId);
    closeOpenAICodexWebSocketSessions(codexCacheKeepaliveSocketSessionId(sessionId));
  } else {
    turns.clear();
    sent.clear();
  }
  closeOpenAICodexWebSocketSessions(sessionId);
});
function beginCodexRun(sessionId, identity) {
  const current = turns.get(sessionId);
  turns.delete(sessionId);
  if (!identity)
    return;
  turns.set(sessionId, current?.identity.turnId === identity.turnId && current.identity.contextWindowId === identity.contextWindowId ? current : { identity, state: createCodexTurnState(), prewarmed: false });
  if (turns.size > MAX_TRACKED_RUNS) {
    const oldest = turns.keys().next();
    if (!oldest.done)
      turns.delete(oldest.value);
  }
}
async function beforeRequestSend(model, body, options, responsesLite) {
  const { sessionId, apiKey } = options ?? {};
  if (!options || !sessionId || !apiKey || options.cacheRetention === "none" || options.disableContinuation)
    return;
  sent.delete(sessionId);
  if (!body.previous_response_id)
    sent.set(sessionId, {
      model,
      body,
      responsesLite,
      headers: options.headers ? { ...options.headers } : undefined,
      accountId: extractAccountId(apiKey)
    });
  if (sent.size > MAX_TRACKED_RUNS) {
    const oldest = sent.keys().next();
    if (!oldest.done)
      sent.delete(oldest.value);
  }
  const turn = turns.get(sessionId);
  if (!turn || turn.prewarmed)
    return;
  turn.prewarmed = true;
  try {
    await prewarmPreparedOpenAICodexWebSocket(model, body, options, responsesLite, { turnState: turn.state });
  } catch (error) {
    if (!options.signal?.aborted)
      console.error("Codex prewarm failed", error);
  }
}
function holdCodexRequest(sessionId) {
  const request = sent.get(sessionId);
  if (request)
    sent.set(sessionId, { ...request, body: structuredClone(request.body) });
  return !!request;
}
async function refreshCodexCache(model, options, rewrite) {
  const { sessionId, apiKey } = options;
  const request = sessionId ? sent.get(sessionId) : undefined;
  if (!request || !apiKey || request.model.id !== model.id || request.model.baseUrl !== model.baseUrl || request.accountId !== extractAccountId(apiKey))
    return;
  const body = await rewrite(request.body);
  const result = await prewarmPreparedOpenAICodexWebSocket(model, body, {
    ...options,
    websocketMetadata,
    ...request.headers ? { headers: request.headers } : {}
  }, request.responsesLite, { preserveContinuation: true, generate: true });
  return result?.usage && priceGeneratedPrewarm(model, result.usage, body.service_tier);
}
async function prepareLiteImages(body, images, sessionId) {
  if (!isResponsesLiteCompatibleBody(body))
    return body;
  const input = await prepareResponsesLiteInputImages(body.input, sessionId, async (bytes, mime, limits) => {
    if (limits.maxWidth <= SAFE_SQUARE_DIMENSION && limits.maxHeight <= SAFE_SQUARE_DIMENSION)
      return images.prepare(bytes, mime, limits);
    const square = await images.prepare(bytes, mime, {
      ...limits,
      maxWidth: SAFE_SQUARE_DIMENSION,
      maxHeight: SAFE_SQUARE_DIMENSION
    });
    if (!square?.resized)
      return square;
    const result = await images.prepare(bytes, mime, limits);
    return result && { ...result, ...result.resized?.to ?? square.resized.from };
  });
  return { ...body, input };
}
var prepareRequestBody = async (model, context, options, _lite, resolved) => {
  let body = buildRequestBody(model, context, { ...options, effortFromReplies: true }, resolved);
  const next = await options?.onPayload?.(body, model);
  if (next !== undefined)
    body = next;
  if (!body.previous_response_id) {
    const input = normalizeResponsesToolHistory(body.input ?? []);
    if (input !== body.input)
      body = { ...body, input };
  }
  return normalizeCodexConfigurationUpdates(body, supportsCodexReasoningUpdates(model));
};
var standing = (item) => !!item && typeof item === "object" && (("role" in item) && (item.role === "developer" || item.role === "system") || ("type" in item) && (item.type === "additional_tools" || item.type === "configuration_update"));
function sentPrefix(sessionId, body) {
  const request = sessionId ? sent.get(sessionId) : undefined;
  if (!request || request.body.model !== body.model)
    return body;
  const wanted = body.input.filter((item) => !standing(item));
  let matched = 0;
  for (const [index, item] of request.body.input.entries()) {
    if (standing(item))
      continue;
    if (!isDeepStrictEqual3(item, wanted[matched]))
      return body;
    if (++matched === wanted.length)
      return {
        ...request.body,
        client_metadata: body.client_metadata,
        prompt_cache_key: body.prompt_cache_key,
        input: request.body.input.slice(0, index + 1)
      };
  }
  return body;
}
async function compactCodex(model, context, options, responsesLite, keep) {
  let prompt = [];
  const items = [];
  const request = {
    ...options,
    transport: "sse",
    canonicalCompaction: true,
    onOutputItemDone: (item) => items.push(item)
  };
  const message = await createCodexTransportStream(model, context, subscriptionOptions(model, request), {
    responsesLite,
    async prepareRequestBody(...args) {
      const body = sentPrefix(options.sessionId, await prepareRequestBody(...args));
      prompt = body.input;
      return {
        ...body,
        input: [...body.input, { type: "compaction_trigger" }]
      };
    }
  }).result();
  if (message.stopReason !== "stop")
    throw new Error(message.errorMessage ?? "Codex compaction did not finish");
  const outputs = items.map(canonicalCompactionOutput).filter((item) => item !== undefined);
  if (outputs.length !== 1)
    throw new Error(`Codex compaction returned ${outputs.length} checkpoints instead of one`);
  return {
    usage: message.usage,
    window: buildRemoteCompactionV2Window(prompt.filter((item) => !keep.skip(inputText(item))), outputs[0], keep.tokens)
  };
}
function inputText(item) {
  if (!item || typeof item !== "object" || !("role" in item) || item.role !== "user" || !("content" in item))
    return "";
  if (typeof item.content === "string")
    return item.content;
  if (!Array.isArray(item.content))
    return "";
  return item.content.map((part) => typeof part.text === "string" ? part.text : "").join(`
`);
}
function codexTransport(responsesLite, diagnostics) {
  const stream = (model, context, options) => {
    const turn = options?.sessionId && options.cacheRetention !== "none" && !options.disableContinuation ? turns.get(options.sessionId) : undefined;
    return createCodexTransportStream(model, context, subscriptionOptions(model, options, turn?.identity), {
      responsesLite,
      turnState: turn?.state,
      beforeRequestSend: (model, _context, body, options, lite) => beforeRequestSend(model, body, options, lite),
      getDiagnostics: () => diagnostics ? (event) => {
        if (event.type === "request") {
          diagnostics[event.transport] = true;
          if (event.socketReused !== undefined)
            diagnostics.socketReused = event.socketReused;
          if (event.continuation)
            diagnostics.continuation = event.continuation;
        }
        if (event.type === "fallback")
          diagnostics.fallback = true;
        if (event.type === "retry")
          diagnostics.retries = (diagnostics.retries ?? 0) + 1;
      } : undefined,
      prepareRequestBody
    });
  };
  const streamSimple = (model, context, options) => stream(model, context, model.reasoning && options?.reasoning === undefined && options?.reasoningEffort === undefined ? { ...options, reasoningEffort: "none" } : options);
  return {
    stream: (model, context, options) => stream(model, context, options),
    streamSimple
  };
}
export {
  beginCodexRun,
  codexTransport,
  compactCodex,
  createCodexRequestId,
  holdCodexRequest,
  inputText,
  isWebSocketSseFallbackActive,
  prepareLiteImages,
  prepareRequestAudioInput,
  refreshCodexCache
};
