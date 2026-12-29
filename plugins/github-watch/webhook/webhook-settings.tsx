import {
	ActionRow,
	CheckIcon,
	DeleteIcon,
	ErrorLine,
	InputRow,
	NotAvailable,
	RowHeading,
	RowList,
	RowNote,
	RowSheet,
	TextRow,
	useAction,
	useHeld,
	useMessages,
	ValueRow,
	VisibilityIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { GitHubWatchWebhook } from "../contract.ts";
import { messages } from "../messages.ts";
import { AlertSettings } from "../alerts/settings.tsx";

const WEBHOOK_FIELDS = [
	"configured",
	"source",
	"webhookUrl",
	"addressKind",
] as const;

export function WebhookSettingsRow() {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	return (
		<>
			<ValueRow
				Icon={VisibilityIcon}
				label={t("kindTitle")}
				onChoose={() => setOpen(true)}
			/>
			{open ? (
				<RowSheet
					Icon={VisibilityIcon}
					line={undefined}
					title={t("kindTitle")}
					onClose={() => setOpen(false)}
				>
					{() => <WebhookSettings />}
				</RowSheet>
			) : null}
		</>
	);
}

function WebhookSettings() {
	const { t } = useMessages(messages);
	const hold = useHeld(GitHubWatchWebhook, {}, WEBHOOK_FIELDS);
	const action = useAction();
	const [secret, setSecret] = useState("");
	if (hold.kind === "loading") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready") return <NotAvailable />;
	const {
		plain,
		data: { source, webhookUrl, addressKind },
	} = hold.held;

	const statusText =
		source === "vault"
			? t("sourceVault")
			: source === "env"
				? t("sourceEnv")
				: t("off");

	const save = () => {
		const trimmed = secret.trim();
		if (!trimmed) return;
		void action.run(async (ctx) => {
			await plain.setSecret({ secret: trimmed }, ctx);
			setSecret("");
		});
	};

	return (
		<>
			<AlertSettings />
			<RowHeading>{t("webhook")}</RowHeading>
			<RowList>
				<ValueRow label={t("webhookStatus")} value={statusText} />
				{webhookUrl ? (
					<TextRow empty="" text={webhookUrl} whole />
				) : (
					<RowNote>{t("webhookNoAddress")}</RowNote>
				)}
				{addressKind === "relay" ? (
					<RowNote>{t("webhookRelayNote")}</RowNote>
				) : null}
				<InputRow
					label={t("webhookSecret")}
					onChange={setSecret}
					onSubmit={save}
					placeholder={t("webhookSecretPlaceholder")}
					secret
					value={secret}
				/>
				{secret.trim() ? (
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
						label={t("clearSecret")}
						onChoose={() =>
							void action.run((ctx) => plain.clearSecret({}, ctx))
						}
					/>
				) : null}
			</RowList>
			{action.error !== undefined ? <ErrorLine text={action.error} /> : null}
		</>
	);
}
