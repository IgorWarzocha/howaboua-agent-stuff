// The bridge owns recovery advice. Never forward exception messages or CLI diagnostics.
const advice = {
  app_unavailable: ['Herdr App CLI unavailable.', 'Check HERDR_MCP_APP_BINARY and service PATH. Core guide separate.'],
  runtime_unavailable: ['Runtime unreachable.', 'Check bridge settings and doctor. No cross-machine retry.'],
  target_blocked: ['Decision pending.', 'Read prompt. Ask user to resolve. No forced input.'],
  target_finished: ['Program ended.', 'Read remaining output or spawn anew. No retry elsewhere.'],
  pane_not_found: ['No matching pane.', 'Refresh list. Choose pane_id, agent name or unique label.'],
  ambiguous_target: ['Multiple matching panes.', 'Choose pane_id from list. No input sent.'],
  target_busy: ['Terminal busy.', 'Inspect pane or wait for foreground command. No input sent.'],
  reply_unavailable: ['No completed Pi reply available.', 'Check target. Retry read after Pi finishes.'],
  bad_token: ['Bearer token missing or rejected.', 'Ask user to set existing token in client Authorization: Bearer header. Never rotate or paste into chat.'],
  timeout: ['Command timed out.', 'Input may have arrived. Read target before retrying.'],
  wait_timeout: ['Wait condition unmet.', 'Check read --source visible even while working. Still needed → repeat same wait, condition and timeout. Idle, done, blocked or unknown → inspect output. Never resend prompt.'],
  truncated: ['Output too long.', 'Reduce --lines or narrow source. No full transcript stored. Never repeat input to recover output.'],
  invalid_arguments: ['Invalid or disallowed arguments.', 'Check command, flags and values via herdr_skill or subcommand --help.'],
  busy: ['Bridge busy. No command started.', 'Retry after active call finishes.'],
  cancelled: ['Call cancelled.', 'Input may have arrived. Read target before retrying.'],
  herdr_unavailable: ['Herdr launch failed.', 'Ask user to check HERDR_MCP_CORE_BINARY, service PATH and executable permissions, then run doctor.'],
  command_failed: ['Herdr command failed.', 'Check herdr_skill and read target before retrying input. Persistent failure → ask user for local diagnostics.'],
  bridge_error: ['Bridge request failed.', 'Read target before retrying input. Persistent failure → ask user to run doctor.'],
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
