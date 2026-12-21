import { Button } from "@earendil-works/elanor-react";
import { type FacetSelf, BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	composerPart,
	type SessionPartProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { PersistentSession } from "./persistent-contract.ts";
import { messages } from "./messages.ts";
import { openaiResponsesPlugin } from "./plugin.ts";

const fields = ["status"] as const;
function PersistentButton({ session, conversation }: SessionPartProps) {
	const { t } = useMessages(messages);
	const hold = useHeld(PersistentSession, { session, conversation }, fields);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	if (hold.kind !== "ready") return null;
	const status = hold.held.data.status;
	const send = hold.held.can.send;
	if (!send || !status || status === "hidden") return null;
	const selected = status !== "off";
	return (
		<>
			<Button
				density="compact"
				hierarchy={selected ? "secondary" : "tertiary"}
				aria-pressed={selected}
				disabled={busy}
				onClick={() => {
					setBusy(true);
					setFailed(false);
					void send
						.select({ enabled: !selected }, BACKGROUND_CONTEXT)
						.then(
							(ok) => setFailed(!ok),
							() => setFailed(true),
						)
						.finally(() => setBusy(false));
				}}
			>
				{t(status === "paused" ? "persistentPaused" : "persistent")}
			</Button>
			{failed && <span role="alert">{t("persistentFailed")}</span>}
		</>
	);
}
export function persistentControl(self: FacetSelf) {
	composerPart(self, {
		slot: "footer",
		part: openaiResponsesPlugin.id("persistent"),
		component: ({ where }) =>
			where.session && where.conversation ? (
				<PersistentButton
					session={where.session}
					conversation={where.conversation}
				/>
			) : null,
	});
}
