import {
	ActionRow,
	CheckIcon,
	CheckRow,
	DeleteIcon,
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	useAction,
	useHeld,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useState } from "react";
import { messages } from "../messages.ts";
import { RepositoryAlerts, type Bot } from "./contract.ts";

const fields = ["rules"] as const;
type Project = { workspace: WorkspaceId; name: string };
export function AlertSettings() {
	const { t } = useMessages(messages);
	const hold = useHeld(RepositoryAlerts, {}, fields);
	const action = useAction();
	const [projects, setProjects] = useState<Project[]>();
	const [repo, setRepo] = useState("");
	const [events, setEvents] = useState<"both" | "issues" | "prs">("both");
	const [destination, setDestination] = useState<Project | null>();
	const [bots, setBots] = useState<Bot[]>();
	const [bot, setBot] = useState("");
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready") return null;
	const { plain, data } = hold.held;
	function select(target: Project | null) {
		void action.run(async (ctx) => {
			setDestination(target);
			setBot("");
			setBots(undefined);
			setBots(await plain.bots({ workspace: target?.workspace ?? null }, ctx));
		});
	}
	return (
		<>
			<RowHeading>{t("alerts")}</RowHeading>
			{data.rules.map((rule) => (
				<RowList key={rule.id}>
					<SwitchRow
						label={rule.repo}
						checked={!rule.paused}
						disabled={action.pending}
						onChange={(enabled) =>
							void action.run((ctx) =>
								plain.control(
									{ id: rule.id, action: enabled ? "resume" : "pause" },
									ctx,
								),
							)
						}
					/>
					<ValueRow
						label={t(rule.events)}
						value={
							rule.workspace
								? rule.destination + " · " + rule.workspace.slice(-6)
								: t("global")
						}
					/>
					<ValueRow label={t("bot")} value={rule.botName} />
					<ValueRow
						label={t("last")}
						value={
							rule.checked
								? new Date(rule.checked).toLocaleString(undefined, {
										dateStyle: "short",
										timeStyle: "short",
									})
								: t("baseline")
						}
					/>
					{rule.error ? <ErrorLine text={rule.error} /> : null}
					<ActionRow
						Icon={DeleteIcon}
						label={t("remove")}
						disabled={action.pending}
						onChoose={() =>
							void action.run((ctx) =>
								plain.control({ id: rule.id, action: "remove" }, ctx),
							)
						}
					/>
				</RowList>
			))}
			{!projects ? (
				<RowList>
					<ValueRow
						label={t("newAlert")}
						onChoose={() =>
							void action.run(async (ctx) =>
								setProjects(await plain.projects({}, ctx)),
							)
						}
					/>
				</RowList>
			) : (
				<>
					<RowList>
						<InputRow
							label={t("repository")}
							value={repo}
							placeholder="owner/repository"
							onChange={setRepo}
						/>
						{(["both", "issues", "prs"] as const).map((value) => (
							<CheckRow
								key={value}
								label={t(value)}
								checked={events === value}
								onChange={() => setEvents(value)}
							/>
						))}
					</RowList>
					<RowHeading>{t("destination")}</RowHeading>
					<RowList>
						{projects.map((p) => (
							<CheckRow
								key={p.workspace}
								label={p.name}
								description={p.workspace.slice(-6)}
								disabled={action.pending}
								checked={destination?.workspace === p.workspace}
								onChange={() => select(p)}
							/>
						))}
						<CheckRow
							label={t("global")}
							disabled={action.pending}
							checked={destination === null}
							onChange={() => select(null)}
						/>
					</RowList>
					{bots ? (
						<>
							<RowHeading>{t("bot")}</RowHeading>
							<RowList>
								{bots.map((b) => (
									<CheckRow
										key={b.id}
										label={b.name}
										description={
											"@" +
											b.handle +
											(bots.some(
												(other) =>
													other.id !== b.id && other.handle === b.handle,
											)
												? " · " + b.id.slice(-6)
												: "")
										}
										checked={bot === b.id}
										onChange={() => setBot(b.id)}
									/>
								))}
								{bots.length === 0 ? <RowNote>{t("noBots")}</RowNote> : null}
								<ActionRow
									Icon={CheckIcon}
									label={t("save")}
									disabled={
										action.pending ||
										!bot ||
										!repo.trim() ||
										destination === undefined
									}
									onChoose={() =>
										void action.run(async (ctx) => {
											if (destination === undefined || !bot) return;
											await plain.add(
												{
													repo: repo.trim(),
													events,
													workspace: destination?.workspace ?? null,
													bot,
												},
												ctx,
											);
											setProjects(undefined);
											setRepo("");
											setDestination(undefined);
											setBots(undefined);
											setBot("");
										})
									}
								/>
							</RowList>
						</>
					) : null}
				</>
			)}
			{action.error ? <ErrorLine text={action.error} /> : null}
		</>
	);
}
