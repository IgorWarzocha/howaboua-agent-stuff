import { Stack } from "@earendil-works/elanor-react";
import {
	type MakeProps,
	useAction,
	useHeld,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import type { McpServerInput } from "../contract.ts";
import { messages } from "../messages.ts";
import { McpValueDraft } from "../sent-values.ts";
import { SentValueRows } from "./sent-values.tsx";
import {
	checkedTransport,
	draftOf,
	nameOf,
	NO_DRAFT,
} from "./transport-draft.ts";
import { TransportFields } from "./transport-fields.tsx";

const NAMES = ["names"] as const;

export function ServerMake({ onState, prefill }: MakeProps<McpServerInput>) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState(() =>
		prefill?.transport ? draftOf(prefill.transport) : NO_DRAFT,
	);
	const checked = useMemo(() => checkedTransport(draft), [draft]);
	// Headers and variables wait on Pi's server under this name until the server is made.
	const [values] = useState(() => crypto.randomUUID());
	const hold = useHeld(McpValueDraft, { draft: values }, NAMES);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held?.plain);
	const names = held?.data.names ?? [];
	const some = names.length > 0;
	const [typing, setTyping] = useState(false);
	useMakeState(
		onState,
		() =>
			typing
				? { kind: "missing", line: t("valueNotAdded") }
				: checked.kind === "ready"
					? {
							kind: "ready",
							input: {
								transport: checked.transport,
								...(some ? { values } : {}),
							},
							name: nameOf(checked.transport),
						}
					: { kind: "missing", line: t(checked.key) },
		[checked, some, t, typing, values],
	);
	return (
		<Stack align="stretch" gap="small">
			<TransportFields onChange={setDraft} value={draft} />
			{held ? (
				<SentValueRows
					error={action.error}
					file=""
					kind={draft.kind}
					names={names}
					onRemove={(name) =>
						void action.run((ctx) => held.plain.remove({ name }, ctx))
					}
					onSet={async (name, value) =>
						(await action.run((ctx) => held.plain.put({ name, value }, ctx)))
							.kind === "done"
					}
					onTyping={setTyping}
					pending={action.pending}
				/>
			) : null}
		</Stack>
	);
}
