import type { AudiogenAction } from "./types.ts";

export const AUDIOGEN_TOOL_NAME = "audiogen";

export const AUDIOGEN_DESCRIPTION =
	"Generate, extend, and audition stereo audio (SFX, ambience, music, speech) via Codex Sound. {} → actions and params";

export const AUDIOGEN_CODE_MODE_USAGE =
	"tools.audiogen(args) // {} → actions and params; {action, params} → run";

export function audiogenDiscovery(storage: "files" | "things") {
	const things = storage === "things";
	const output = things ? "name?, export_path?" : "output_path?";
	return [
		things
			? "audiogen: Codex Sound via {action, params}. Clips saved as session Audio Things. Returns Audio Thing ID. No machine needed."
			: "audiogen: Codex Sound via {action, params}. Saves 48kHz stereo WAV + signed .dat latents.",
		"",
		"Actions:",
		`- generate: {caption:{description,genres?,instruments?,keywords?,language?}, seconds(0.1..180), sections?:[{description,start?,end?,label?,throughout?}], transcript?:[{text,start?,end?,throughout?}], transcript_mode?:"transcript"|"description", seed?, sampling?:{n_steps?(1..128),audio_guidance?(0..5|[{end_step,scale}]),s_churn?(0..100),cfg_keep_transcript_schedule?:[{end_step,keep}]}, caption_only_speech?, retry_task_id?, ${output}}`,
		'  SFX, ambience, instrumental music. For speech/narration, use extend with voice_id unless user explicitly wants caption_only_speech:true. Spoken transcript lines MUST set start and end (seconds within new clip), never throughout:true (reserve throughout for sections or transcript_mode:"description").',
		`- extend: {caption:{description,...}, seconds(0.1..180 total incl. input), voice_id | ${things ? "source_audio_id | " : ""}source_state_path, append_to_wav?, sections?, transcript?, transcript_mode?, seed?, sampling?, retry_task_id?, ${output}}`,
		things
			? "  Choose one: voice_id (speech; describe room/delivery/SFX only, not the voice profile), source_audio_id (Audio Thing with saved continuation latents, auto-stitches), or source_state_path (local .dat, requires machine). Model hears up to last 30s. Time transcript/sections from 0 of the new clip; spoken transcript lines MUST set start and end, never throughout:true."
			: "  Supply exactly one of voice_id (speech in a selected voice; keep the voice profile out of caption.description and describe room/delivery/SFX only) or source_state_path (local .dat from prior clip; model hears up to last 30s). Time transcript/sections from 0 of the new clip; spoken transcript lines MUST set start and end, never throughout:true. source_state_path extensions auto-stitch with matching WAV when present and save raw extension + new .dat.",
		`- result: {task_id, ${output}} — ${things ? "save an audiogen_* task as an Audio Thing." : "fetch/reopen WAV + .dat for an audiogen_* task."}`,
		"- list: {limit?(1..20), after?} — list workspace Sound generations, newest first.",
		'- voices: {source?:"personal"|"voicecaster", query?, limit?, offset?, after?} — list saved voices or search VoiceCaster catalog (query filters locally).',
		things
			? "- voice: {voice_id, include_preview?, name?, export_path?} — inspect voice; include_preview:true saves audition clip (attaches audio for Astra)."
			: "- voice: {voice_id, include_preview?} — inspect voice; include_preview:true downloads audition WAV (and attaches audio for Astra).",
		"- create_voice: {description, script_hint(8-12s / 20-30 words)} — save custom workspace voice. MUST confirm with user first; saved voices cannot be deleted.",
		...(things
			? [
					"- export: {audio_id, export_path} — write WAV to a new .wav file.",
					"  name: clip name without .wav. export_path: optional extra WAV copy when saving clips. File paths require an execution environment. No overwrites.",
				]
			: []),
	].join("\n");
}
export const AUDIOGEN_DISCOVERY = audiogenDiscovery("files");

const VALID_ACTIONS = new Set<AudiogenAction>([
	"generate",
	"extend",
	"result",
	"list",
	"voices",
	"voice",
	"create_voice",
]);

export type ParsedAudiogenInput =
	| { kind: "discover" }
	| {
			kind: "call";
			action: AudiogenAction;
			params: Record<string, unknown>;
	  };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseAudiogenInput(raw: unknown): ParsedAudiogenInput {
	if (raw === undefined || raw === null) return { kind: "discover" };
	if (!isRecord(raw)) {
		throw new Error("audiogen expects an object: {} or {action, params}.");
	}
	const keys = Object.keys(raw).filter((k) => raw[k] !== undefined);
	if (keys.length === 0) return { kind: "discover" };
	const action = raw["action"];
	if (
		typeof action !== "string" ||
		!VALID_ACTIONS.has(action as AudiogenAction)
	) {
		throw new Error(
			`Unknown or missing action. Valid actions: ${[...VALID_ACTIONS].join(", ")}. Call {} for full schema.`,
		);
	}
	const params = raw["params"];
	if (params !== undefined && !isRecord(params)) {
		throw new Error("params must be an object.");
	}
	const extra = keys.filter((k) => k !== "action" && k !== "params");
	if (extra.length > 0) {
		throw new Error(
			`Unexpected top-level field(s): ${extra.join(", ")}. Place action arguments inside params.`,
		);
	}
	return {
		kind: "call",
		action: action as AudiogenAction,
		params: params ?? {},
	};
}
