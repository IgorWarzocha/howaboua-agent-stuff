import { bool } from "@earendil-works/pi-roam/v1";
import { openaiResponsesPlugin } from "../plugin.ts";

/** Keep each person's saved choice while the usage line has no placement. */
export const UsageLine = openaiResponsesPlugin.preference<boolean>(
	"usage-line",
	{ version: 1, schema: bool(), default: true },
);
