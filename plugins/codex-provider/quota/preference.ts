import { bool } from "@earendil-works/pi-roam/v1";
import { openaiResponsesPlugin } from "../plugin.ts";

/** Whether this person sees what is left of a Codex subscription under the composer. */
export const UsageLine = openaiResponsesPlugin.preference<boolean>(
	"usage-line",
	{ version: 1, schema: bool(), default: true },
);
