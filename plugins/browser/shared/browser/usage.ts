import { BROWSER_SAFETY } from "../tool-copy.ts";

export function browserUsage(hosts: readonly string[] = []) {
	const routed = hosts.length > 0;
	return {
		input: "{action,...fields}",
		...(routed
			? {
					host: `${hosts.join("|")} optional; user-named host→all calls; refs/handles stay with host`,
				}
			: {}),
		refs: "tabs→open; ref_id/id/cursors stay with result",
		safety: BROWSER_SAFETY,
		batch:
			"Independent only: {action_name:[{...fields}],...}; nonempty arrays; root host/response_length; omit item action",
		actions: {
			tabs: "query? offset? owned_only? -> ref_id title url owned",
			open: "ref_id lineno? → page text; [n] marks element id n | url (HTTP(S) or about:blank); opens in background",
			show: "ref_id; bring tab to foreground",
			close: "ref_id",
			find: "ref_id pattern lineno? → matching lines with line numbers",
			click: "ref_id id|selector|x+y",
			type: "ref_id text id?; id focuses",
			fill: "ref_id id|selector value; replace/clear text, select option value/label, boolean checks/unchecks",
			press: "ref_id key; focused element, e.g. Enter or Control+a",
			hover: "ref_id id|selector; opens hover menus",
			scroll: "ref_id to=down|up|top|bottom | id|selector",
			upload: "ref_id id|selector files; absolute paths on browser's machine",
			wait: "ref_id selector|text|url_includes gone? timeout_ms?; DOM presence or substring; gone waits for absence",
			screenshot: "ref_id id?|selector?; brings tab to foreground -> file",
			navigate: "ref_id url | go=back|forward|reload",
			html: "ref_id id?|selector?",
			evaluate: "ref_id expression",
			network: "ref_id",
			load_all: "ref_id selector interval_ms?",
			raw: "ref_id method params?",
			start: "",
			stop: "ref_id?; detach without closing tabs",
			read_result: "handle offset",
			discard_result: "handle",
		},
		ids: "Stay valid while element is on page, across open/find/actions",
		changes:
			"click type fill press hover scroll upload load_all → new or changed page lines; reopen only if you need more",
		dialogs:
			"alert closes; confirm/prompt/leave-page dismissed and reported. accept_dialog=true or prompt text on click type fill press upload navigate evaluate load_all accepts; consequential ones need authorisation",
		continue:
			"next_lineno/next_offset; open(ref_id)/find: response_length=short|medium|long",
	};
}
