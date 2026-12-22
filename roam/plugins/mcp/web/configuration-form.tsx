import { Button, Form, Stack } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { McpTransport } from "../contract.ts";
import { messages } from "../messages.ts";
import type { Edit } from "./connection-actions.tsx";
import {
	checkedTransport,
	draftOf,
	type TransportDraft,
} from "./transport-draft.ts";
import { TransportFields } from "./transport-fields.tsx";

export function ConfigurationForm({
	alias,
	edit,
	transport,
}: {
	readonly alias: string;
	readonly edit: Edit;
	readonly transport: McpTransport;
}) {
	const { t } = useMessages(messages);
	const action = useAction(edit);
	// Without a draft the fields follow what is saved.
	const [draft, setDraft] = useState<TransportDraft>();
	const [typedAlias, setTypedAlias] = useState<string>();
	const [missing, setMissing] = useState<string>();
	const saved = draftOf(transport);
	const moved = !!draft && JSON.stringify(draft) !== JSON.stringify(saved);
	const nextAlias = typedAlias?.trim();
	const renamed = nextAlias !== undefined && nextAlias !== alias;
	const save = async () => {
		const checked = checkedTransport(draft ?? saved);
		if (moved && checked.kind === "missing") {
			setMissing(t(checked.key));
			return;
		}
		setMissing(undefined);
		await action.run(async (ctx) => {
			if (renamed) {
				await edit.setAlias({ alias: nextAlias }, ctx);
				setTypedAlias(undefined);
			}
			if (moved && checked.kind === "ready") {
				await edit.setTransport({ transport: checked.transport }, ctx);
				setDraft(undefined);
			}
		});
	};
	const problem = missing ?? action.error;
	return (
		<Form aria-label={t("configuration")} onFormSubmit={() => void save()}>
			<Stack align="stretch" gap="small">
				<RowHeading>{t("configuration")}</RowHeading>
				<TransportFields onChange={setDraft} value={draft ?? saved} />
				<RowList>
					<InputRow
						label={t("alias")}
						onChange={setTypedAlias}
						placeholder={t("aliasPlaceholder")}
						value={typedAlias ?? alias}
					/>
				</RowList>
				<RowNote>{t("aliasLine")}</RowNote>
				{problem === undefined ? null : <ErrorLine text={problem} />}
				<Stack align="end">
					<Button
						disabled={!moved && !renamed}
						pending={action.pending}
						type="submit"
					>
						{t("save")}
					</Button>
				</Stack>
			</Stack>
		</Form>
	);
}
