import { Stack } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	useAction,
	useHeld,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { DiscaSession } from "../contract.ts";
import { settingsMessages } from "../messages.ts";

/** What the agent is doing on Discord now, and the way out when something is stuck. */
export function LiveStatus({
	session,
	name,
	readOnly,
	enabled,
}: {
	readonly name: string;
	readonly readOnly: boolean;
	readonly session: SessionId;
	readonly enabled: boolean;
}) {
	const { t } = useMessages(settingsMessages);
	const hold = useHeld(DiscaSession, enabled ? { session } : undefined, [
		"status",
	]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const status = held?.data.status;
	const configure = readOnly ? undefined : held?.can.configure;
	const action = useAction(held);
	if (!enabled || !status)
		return (
			<RowList>
				<ValueRow
					label={name}
					value={
						!enabled
							? t("statusOff")
							: hold.kind === "loading"
								? t("checking")
								: t("unknownStatus")
					}
				/>
			</RowList>
		);
	const online = status.connection === "online";
	const label =
		status.connection === "failed"
			? t("statusFailed")
			: status.connection === "reconnecting"
				? t("statusReconnecting")
				: status.connection === "stopped"
					? t("statusOff")
					: !online
						? t("statusConnecting")
						: status.held !== null
							? t("statusHeld")
							: status.paused
								? t("statusPaused")
								: status.napping
									? t("statusNapping")
									: status.active
										? t("statusActive")
										: t("statusOnline");
	const control = (
		input: Parameters<NonNullable<typeof configure>["control"]>[0],
	) => void action.run((ctx) => configure!.control(input, ctx));
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowHeading>{name}</RowHeading>
			<RowList>
				<ValueRow label={label} value={t("queued", status.queued)} />
			</RowList>
			{status.missed.total ? (
				<RowNote>
					{t("missed", status.missed.total, status.missed.directed)}
					{status.missed.unavailable
						? " " + t("noModel", status.missed.unavailable)
						: null}
				</RowNote>
			) : null}
			{status.held === "terminal" ? (
				<RowNote>{t("heldTerminal")}</RowNote>
			) : null}
			{status.held === "fault" ? <RowNote>{t("heldFault")}</RowNote> : null}
			{status.uncertain.length ? <RowNote>{t("heldSend")}</RowNote> : null}
			<RowList>
				{configure
					? status.uncertain.map((key) => (
							<ActionRow
								key={key}
								disabled={action.pending}
								label={`${t("acknowledge")} (${key})`}
								onChoose={() => control({ action: "acknowledge", key })}
							/>
						))
					: null}
				{configure && status.held === "terminal" ? (
					<ActionRow
						danger
						disabled={action.pending}
						label={t("discard")}
						onChoose={() => control({ action: "discard" })}
					/>
				) : null}
				{configure && status.held === "fault" ? (
					<ActionRow
						disabled={action.pending}
						label={t("resume")}
						onChoose={() => control({ action: "resume" })}
					/>
				) : null}
				{configure && online && !(status.held === "fault" && status.paused) ? (
					<ActionRow
						disabled={action.pending}
						label={status.paused ? t("resume") : t("pause")}
						onChoose={() =>
							control({ action: status.paused ? "resume" : "pause" })
						}
					/>
				) : null}
				{configure ? (
					<ActionRow
						disabled={action.pending}
						label={t("reconnect")}
						onChoose={() => control({ action: "reconnect" })}
					/>
				) : null}
			</RowList>
			{status.error ? <ErrorLine text={status.error} /> : null}
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
		</Stack>
	);
}
