import {
	ActionRow,
	BoltIcon,
	CheckIcon,
	DeleteIcon,
	ErrorLine,
	InputRow,
	NotAvailable,
	RowHeading,
	RowList,
	RowSheet,
	useAction,
	useHeld,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { GoogleUltraSettings } from "./contract.ts";
import { messages } from "./messages.ts";

const ULTRA_FIELDS = ["configured", "source", "clientId"] as const;

export function UltraSettingsRow() {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	return (
		<>
			<ValueRow
				Icon={BoltIcon}
				label={t("ultraSettingsTitle")}
				onChoose={() => setOpen(true)}
			/>
			{open ? (
				<RowSheet
					Icon={BoltIcon}
					line={undefined}
					title={t("ultraSettingsTitle")}
					onClose={() => setOpen(false)}
				>
					{() => <UltraSettings />}
				</RowSheet>
			) : null}
		</>
	);
}

function useDraft(saved: string) {
	const [draft, setDraft] = useState({ saved, value: saved });
	if (draft.saved !== saved) setDraft({ saved, value: saved });
	return [draft.value, (value: string) => setDraft({ saved, value })] as const;
}

function UltraSettings() {
	const { t } = useMessages(messages);
	const hold = useHeld(GoogleUltraSettings, {}, ULTRA_FIELDS);
	const action = useAction();
	const savedClientId = hold.kind === "ready" ? hold.held.data.clientId : "";
	const [clientId, setClientId] = useDraft(savedClientId);
	const [clientSecret, setClientSecret] = useState("");
	if (hold.kind === "loading") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready") return <NotAvailable />;
	const {
		plain,
		data: { source },
	} = hold.held;

	const statusText =
		source === "vault"
			? t("ultraSourceVault")
			: source === "env"
				? t("ultraSourceEnv")
				: t("ultraOff");

	const canSave = Boolean(clientId.trim() && clientSecret.trim());
	const save = () => {
		if (!canSave) return;
		void action.run(async (ctx) => {
			await plain.save(
				{ clientId: clientId.trim(), clientSecret: clientSecret.trim() },
				ctx,
			);
			setClientSecret("");
		});
	};

	return (
		<>
			<RowHeading>{t("ultra")}</RowHeading>
			<RowList>
				<ValueRow label={t("ultraStatus")} value={statusText} />
				<InputRow
					label={t("ultraClientId")}
					onChange={setClientId}
					onSubmit={save}
					value={clientId}
				/>
				<InputRow
					label={t("ultraClientSecret")}
					onChange={setClientSecret}
					onSubmit={save}
					placeholder={t("ultraClientSecretPlaceholder")}
					secret
					value={clientSecret}
				/>
				{canSave ? (
					<ActionRow
						disabled={action.pending}
						Icon={CheckIcon}
						label={t("save")}
						onChoose={save}
					/>
				) : null}
				{source === "vault" ? (
					<ActionRow
						disabled={action.pending}
						Icon={DeleteIcon}
						label={t("clearCredentials")}
						onChoose={() => void action.run((ctx) => plain.clear({}, ctx))}
					/>
				) : null}
			</RowList>
			{action.error !== undefined ? <ErrorLine text={action.error} /> : null}
		</>
	);
}
