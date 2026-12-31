import {
	RowNote,
	useMessages,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { SharePartProps } from "@earendil-works/pi-roam/v1/web/things";
import { OpenAIResponsesKind } from "../contract.ts";
import { messages } from "../messages.ts";

export function CodexShareNote({ workspace, thing }: SharePartProps) {
	const { t } = useMessages(messages);
	const listed = useThings(workspace, { kind: OpenAIResponsesKind });
	if (listed.kind !== "ready") return null;
	const applies =
		thing !== undefined
			? listed.rows.some((row) => row.thing === thing)
			: listed.rows.some((row) => row.available && !row.hidden);
	if (!applies) return null;
	return (
		<RowNote data={{ "data-codex-share": "" }}>{t("shareWarning")}</RowNote>
	);
}
