// The bridge owns recovery advice. Never forward exception messages or CLI diagnostics.
const advice = {
  app_unavailable: ['The optional Herdr App CLI could not be started.', 'Check HERDR_MCP_APP_BINARY and the service PATH. The Core guide is available separately.'],
  runtime_unavailable: ['The target runtime cannot be reached.', 'Check the bridge runtime settings and doctor. No action was retried on another machine.'],
  target_blocked: ['The program is waiting for a decision.', 'Read the target and ask the user to resolve the prompt. No forced input was sent.'],
  target_finished: ['The target program has ended.', 'Read its remaining output or spawn a new program. No input was retried elsewhere.'],
  pane_not_found: ['No pane matches that target.', 'Refresh list and choose a current pane ID, agent name or unique label.'],
  ambiguous_target: ['More than one pane matches that target.', 'Choose the intended pane_id from list. No input was sent.'],
  target_busy: ['The terminal is not ready for this operation.', 'Wait for the foreground command to finish or inspect the pane. No input was sent.'],
  reply_unavailable: ['A completed Pi reply is not available.', 'Check the target and wait for Pi to finish a reply, then retry.'],
  bad_token: ['Bearer token missing or rejected.', 'Ask the user to copy the existing token into the client Authorization: Bearer header. Do not rotate it or paste it into chat.'],
  timeout: ['The command timed out.', 'Read the target before retrying input. A timeout does not undo input.'],
  wait_timeout: ['The wait ended before its condition matched.', 'If looking for a reply, read the target with --source visible even while working; an answer may already be on screen. If the result is still needed, repeat the wait with the same target, condition and timeout. Read output on idle, done or blocked. Unknown state needs inspection, not an assumption of completion. Do not resend the prompt.'],
  truncated: ['Output exceeded the bridge limit.', 'Read again with fewer --lines or a narrower source. Do not repeat input commands to recover output. No full transcript is stored.'],
  invalid_arguments: ['The command arguments are invalid or disallowed.', 'Check the subcommand, flags and required values with herdr_skill or subcommand --help, then correct the call.'],
  busy: ['The bridge is busy. No command was started.', 'Wait for an active call to finish, then retry.'],
  cancelled: ['The call was cancelled.', 'Read the target before retrying input. Cancellation does not undo input.'],
  herdr_unavailable: ['The Herdr executable could not be started.', 'Ask the user to check HERDR_MCP_CORE_BINARY, the service PATH and executable permissions, then run doctor.'],
  command_failed: ['Herdr rejected or failed the command.', 'Check herdr_skill and read the target before retrying input. If it persists, ask the user to run the command locally for diagnostics.'],
  bridge_error: ['The bridge could not complete the request.', 'Read the target before retrying input. If it persists, ask the user to check the bridge with doctor.'],
};

export function failure(code, next) {
  const [message, defaultNext] = advice[code];
  return { code, message, next: next ?? defaultNext };
}

export class BridgeError extends Error {
  constructor(code, next) {
    super(advice[code][0]);
    this.code = code;
    this.next = next;
  }
}

export function exceptionResult(error) {
  if (error instanceof BridgeError) return failure(error.code, error.next);
  if (['ENOENT', 'EACCES', 'ENOEXEC', 'EPERM'].includes(error?.code)) return failure('herdr_unavailable');
  return failure('bridge_error');
}

export function commandResult(result) {
  const code = result.cancelled ? 'cancelled' : result.timed_out ? 'timeout' :
    result.exit_code !== 0 ? (result.exit_code === 2 ? 'invalid_arguments' : 'command_failed') : result.truncated ? 'truncated' : 'ok';
  if (code === 'ok') return { ...result, code };
  const detail = failure(code);
  // Keep bounded partial output for successful truncation, not failure dumps/backtraces.
  return { ...result, stdout: code === 'truncated' ? result.stdout : '', stderr: detail.message, ...detail };
}

export function toolResult(result) {
  return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: !['ok', 'wait_timeout'].includes(result.code) };
}
