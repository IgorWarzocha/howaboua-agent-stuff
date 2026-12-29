import {
	PI_WORKSPACE,
	type SessionId,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	ActionRow,
	ErrorLine,
	NotAvailable,
	PolicyIcon,
	RowHeading,
	RowList,
	RowSheet,
	SmartToyIcon,
	useAction,
	useHeld,
	useLinks,
	useLocate,
	useMakeIn,
	useMessages,
	useNames,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { BotRulesKind, BotsSettings } from "../contract.ts";
import { messages } from "../messages.ts";
import { placeOf } from "../place.ts";

const SETTINGS_FIELDS = ["globalRules", "bots"] as const;
const INFO = ["info"] as const;

export function BotsSettingsRow() {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	return (
		<>
			<ValueRow
				Icon={SmartToyIcon}
				label={t("bots")}
				onChoose={() => setOpen(true)}
			/>
			{open ? (
				<RowSheet
					Icon={SmartToyIcon}
					line={undefined}
					title={t("bots")}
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
	const links = useLinks();
	const makeIn = useMakeIn();
	const hold = useHeld(BotsSettings, {}, SETTINGS_FIELDS);
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const action = useAction();
	if (hold.kind === "loading" || pi.kind === "loading") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready") return <NotAvailable />;
	const { globalRules, bots } = hold.held.data;
	const piWorkspace =
		pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	return (
		<>
			{piWorkspace ? (
				<>
					<RowHeading>{t("rules")}</RowHeading>
					<RowList>
						{globalRules ? (
							<ValueRow
								Icon={PolicyIcon}
								href={links.href(
									{ kind: "thing", workspace: piWorkspace, thing: globalRules },
									{ kind: "settings" },
								)}
								label={t("globalHardRules")}
							/>
						) : (
							<ActionRow
								Icon={PolicyIcon}
								disabled={action.pending}
								label={t("addGlobalHardRules")}
								onChoose={() =>
									void action.run(async (ctx) => {
										const { thing } = await makeIn(
											piWorkspace,
											BotRulesKind,
											{
												name: t("hardRulesKindTitle"),
												input: { rules: "" },
											},
											ctx,
										);
										links.open(
											{ kind: "thing", workspace: piWorkspace, thing },
											{ kind: "settings" },
										);
									})
								}
							/>
						)}
					</RowList>
				</>
			) : null}
			{action.error ? <ErrorLine text={action.error} /> : null}
			{bots.length ? (
				<>
					<RowHeading>{t("bots")}</RowHeading>
					<RowList>
						{bots.map((bot) => (
							<BotSettingsLink key={bot.thing} {...bot} />
						))}
					</RowList>
				</>
			) : null}
		</>
	);
}

function BotSettingsLink({
	session,
	name,
	thing,
}: {
	session: SessionId;
	name: string;
	thing: ThingId;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const names = useNames();
	const workspace = placeOf(session);
	const located = useLocate({ kind: "workspace", workspace });
	const project =
		located.kind === "ready"
			? located.path.findLast((part) => part.kind === Project.name)
			: undefined;
	return (
		<ValueRow
			Icon={SmartToyIcon}
			label={name || t("newBotChat")}
			description={
				project ? (
					<span style={{ overflowWrap: "anywhere" }}>
						{names.place(project.kind, project.name)}
					</span>
				) : undefined
			}
			href={links.href(
				{ kind: "thing", workspace, thing },
				{ kind: "settings" },
			)}
		/>
	);
}
