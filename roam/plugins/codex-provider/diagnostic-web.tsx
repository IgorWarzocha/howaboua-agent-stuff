import { type FacetSelf, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	type ComposerButtonProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { DiagnosticSession } from "./diagnostic-contract.ts";
import { openaiResponsesPlugin } from "./plugin.ts";

const fields = ["report"] as const;
function Footer({ where: { session, conversation } }: ComposerButtonProps) {
	if (!session || !conversation) return null;
	return (
		<DiagnosticStatus
			key={session + ":" + conversation}
			session={session}
			conversation={conversation}
		/>
	);
}

function DiagnosticStatus({
	session,
	conversation,
}: {
	session: SessionId;
	conversation: ConversationKey;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(DiagnosticSession, { session, conversation }, fields);
	const report = hold.kind === "ready" ? hold.held.data.report : undefined;
	if (!report?.status) return null;
	const { status } = report;
	return report.log ? (
		<a
			title={t("downloadDiagnostics")}
			download="codex-diagnostics.jsonl"
			href={
				"data:application/x-ndjson;charset=utf-8," +
				encodeURIComponent(report.log)
			}
		>
			{status} • log
		</a>
	) : (
		<span>{status}</span>
	);
}

export function registerDiagnostics(self: FacetSelf) {
	composerPart(self, {
		slot: "footer",
		part: openaiResponsesPlugin.id("diagnostics"),
		component: Footer,
	});
}
