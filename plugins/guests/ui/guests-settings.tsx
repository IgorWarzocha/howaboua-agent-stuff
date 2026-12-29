import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckIcon,
	ErrorLine,
	GroupIcon,
	InputRow,
	NotAvailable,
	RefreshIcon,
	RowHeading,
	RowList,
	RowNote,
	RowSheet,
	TextRow,
	useAction,
	useHeld,
	useLinks,
	useLocate,
	useMessages,
	useNames,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { GuestsSettings, type Through } from "../contract.ts";
import { messages } from "../messages.ts";

const SETTINGS_FIELDS = ["port", "address", "problem", "guests"] as const;

const portOf = (text: string) => {
	const port = /^\d{1,5}$/.test(text) ? Number(text) : 0;
	return port >= 1 && port <= 65_535 ? port : undefined;
};

export function GuestsSettingsRow() {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	return (
		<>
			<ValueRow
				Icon={GroupIcon}
				label={t("guests")}
				onChoose={() => setOpen(true)}
			/>
			{open ? (
				<RowSheet
					Icon={GroupIcon}
					line={undefined}
					title={t("guests")}
					onClose={() => setOpen(false)}
				>
					{() => <Settings />}
				</RowSheet>
			) : null}
		</>
	);
}

function Settings() {
	const { t } = useMessages(messages);
	const hold = useHeld(GuestsSettings, {}, SETTINGS_FIELDS);
	const action = useAction();
	const [typedPort, setTypedPort] = useState<string>();
	if (hold.kind === "loading") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready") return <NotAvailable />;
	const {
		plain,
		data: { port, address, problem, guests },
	} = hold.held;
	const newPort = typedPort === undefined ? undefined : portOf(typedPort);
	return (
		<>
			<RowHeading>{t("connection")}</RowHeading>
			<RowList>
				<InputRow
					label={t("port")}
					onChange={setTypedPort}
					value={typedPort ?? String(port)}
				/>
				{problem && (typedPort === undefined || newPort === port) ? (
					<ActionRow
						disabled={action.pending}
						Icon={RefreshIcon}
						label={t("again")}
						onChoose={() => void action.run((ctx) => plain.again({}, ctx))}
					/>
				) : null}
				{typedPort !== undefined && newPort !== port ? (
					newPort ? (
						<ActionRow
							disabled={action.pending}
							Icon={CheckIcon}
							label={t("save")}
							onChoose={() =>
								void action.run(async (ctx) => {
									await plain.setPort({ port: newPort }, ctx);
									setTypedPort(undefined);
								})
							}
						/>
					) : (
						<RowNote>{t("portWrong")}</RowNote>
					)
				) : null}
				{address ? <TextRow empty="" text={address} whole /> : null}
			</RowList>
			{problem ? <ErrorLine text={problem} /> : null}
			{action.error ? <ErrorLine text={action.error} /> : null}
			{guests.length ? (
				<>
					<RowHeading>{t("guests")}</RowHeading>
					<RowList>
						{guests.map((guest) => (
							<GuestSettingsLink key={guest.guest} {...guest} />
						))}
					</RowList>
				</>
			) : null}
		</>
	);
}

function GuestSettingsLink({
	guest,
	name,
	place,
	through,
	connected,
}: {
	guest: ThingId;
	name: string;
	place: WorkspaceId;
	through: Through;
	connected: boolean;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const names = useNames();
	const located = useLocate({ kind: "workspace", workspace: place });
	const owner = located.kind === "ready" ? located.path.at(-1) : undefined;
	const placeName = owner ? names.place(owner.kind, owner.name) : undefined;
	const detail = [placeName, t(through)].filter(Boolean).join(" · ");
	return (
		<ValueRow
			Icon={GroupIcon}
			description={detail || undefined}
			href={links.href(
				{ kind: "thing", workspace: place, thing: guest },
				{ kind: "settings" },
			)}
			label={name}
			value={t(connected ? "connected" : "notConnected")}
		/>
	);
}
