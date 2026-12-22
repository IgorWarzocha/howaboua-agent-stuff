import {
	type MakeProps,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import type { McpServerInput } from "../contract.ts";
import { messages } from "../messages.ts";
import {
	checkedTransport,
	draftOf,
	nameOf,
	NO_DRAFT,
} from "./transport-draft.ts";
import { TransportFields } from "./transport-fields.tsx";

export function ServerMake({ onState, prefill }: MakeProps<McpServerInput>) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState(() =>
		prefill?.transport ? draftOf(prefill.transport) : NO_DRAFT,
	);
	const checked = useMemo(() => checkedTransport(draft), [draft]);
	useMakeState(
		onState,
		() =>
			checked.kind === "ready"
				? {
						kind: "ready",
						input: { transport: checked.transport },
						name: nameOf(checked.transport),
					}
				: { kind: "missing", line: t(checked.key) },
		[checked, t],
	);
	return <TransportFields onChange={setDraft} value={draft} />;
}
