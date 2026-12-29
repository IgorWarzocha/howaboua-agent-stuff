import { Stack, TextArea } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	DescriptionIcon,
	ErrorLine,
	InputRow,
	PickRow,
	useMe,
	RowHeading,
	RowList,
	RowNote,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import { DISCA_PAGES, type DiscaPages } from "../contract.ts";
import { settingsMessages } from "../messages.ts";
import { hasPages } from "../pages.ts";
import {
	type BotProfileData,
	useResidentPage,
} from "../shared/roam-resident/profile.ts";
import type { DocumentId } from "@earendil-works/pi-roam/v1/markdown-documents";
import type { Configure } from "./surroundings.ts";

export function HardRulesSection({
	rules,
	locked,
	onChange,
}: {
	readonly rules: string;
	readonly locked: boolean;
	readonly onChange: (value: string) => void;
}) {
	const { t } = useMessages(settingsMessages);
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowHeading>{t("hardRules")}</RowHeading>
			<TextArea
				aria-label={t("hardRules")}
				readOnly={locked}
				rows={6}
				onChange={(event) => onChange(event.currentTarget.value)}
				value={rules}
			/>
			<RowNote>{t("hardRulesNote")}</RowNote>
		</Stack>
	);
}

export function PagesSection({
	bot,
	pages,
	workspace,
	home,
	name,
	locked,
	configure,
}: {
	readonly bot: BotProfileData | undefined;
	readonly pages: DiscaPages;
	readonly workspace: WorkspaceId;
	readonly home: SessionId | null;
	readonly name: string;
	readonly locked: boolean;
	readonly configure: Configure | undefined;
}) {
	const { t } = useMessages(settingsMessages);
	const me = useMe();
	const action = useAction(configure);
	const place = (home as unknown as WorkspaceId) ?? workspace;
	const pageLink = useResidentPage(place, !!home);
	const link = (id: DocumentId, label: string, description: string) => (
		<ValueRow
			Icon={DescriptionIcon}
			{...pageLink(id)}
			description={description}
			key={id}
			label={label}
		/>
	);
	const rows = DISCA_PAGES.flatMap((page) => {
		const id = pages[page];
		const name = t(`page_${page}`);
		const description = t(`about_${page}`);
		if (!bot || page === "emoji" || page === "wakeWords")
			return id ? [link(id, name, description)] : [];
		const other = bot.pages[page];
		if (!other || !id || other === id)
			return id || other ? [link(id || other, name, description)] : [];
		const pair = [
			link(other, t("botPage", name), description),
			link(id, t("discaPage", name), description),
		];
		if (!locked && home && configure && me?.kind === "person" && me.owner) {
			pair.push(
				<PickRow
					key={page}
					label={name}
					presentation="dropdown"
					value="both"
					options={[
						{ value: "both", label: t("bothPages") },
						{ value: "bot", label: t("useBotPage") },
						{ value: "disca", label: t("useDiscaPage") },
					]}
					onPick={(choice: string) => {
						if (choice === "both" || action.pending) return;
						void action.run(async (ctx) => {
							if (choice === "bot")
								await configure.adoptPage(
									{ session: home, page, expected: id, replacement: other },
									ctx,
								);
							else
								await bot.adopt(
									{ session: home, page, expected: other, replacement: id },
									ctx,
								);
						});
					}}
				/>,
			);
		}
		return pair;
	});
	if (bot?.pages.decisions)
		rows.push(
			link(bot.pages.decisions, t("page_decisions"), t("about_decisions")),
		);
	return (
		<>
			{rows.length ? (
				<Stack align="stretch" gap="xxSmall">
					<RowHeading>{t("pagesHeading")}</RowHeading>
					<RowList>{rows}</RowList>
					{action.error ? <ErrorLine text={action.error} /> : null}
				</Stack>
			) : null}
			{!hasPages(pages) && !locked && home && configure ? (
				<ImportDiskPages session={home} name={name} configure={configure} />
			) : null}
		</>
	);
}

function ImportDiskPages({
	session,
	name,
	configure,
}: {
	readonly session: SessionId;
	readonly name: string;
	readonly configure: Configure;
}) {
	const { t } = useMessages(settingsMessages);
	const where = useConversationLocation(session, undefined);
	const detected = where.kind === "ready" ? (where.chosen?.folder ?? "") : "";
	const [typed, setTyped] = useState<string>();
	const [result, setResult] = useState<{ imported: number; skipped: number }>();
	const action = useAction(configure);
	const folder = typed ?? detected;
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowHeading>{t("importPagesHeading")}</RowHeading>
			<RowList>
				<InputRow
					label={t("importPagesFolder")}
					placeholder="/home/me/disca"
					value={folder}
					onChange={(value) => {
						setTyped(value);
						setResult(undefined);
					}}
				/>
				<ActionRow
					disabled={action.pending || !folder.trim()}
					label={t("importPagesAction")}
					onChoose={() =>
						void action.run(async (ctx) => {
							const out = await configure.importDiskPages(
								{ session, folder: folder.trim() },
								ctx,
							);
							setResult({
								imported: out.imported.length,
								skipped: out.skipped.length,
							});
						})
					}
				/>
				<ActionRow
					disabled={action.pending}
					label={t("importPagesStart")}
					onChoose={() =>
						void action.run(async (ctx) => {
							await configure.ensurePages({ session, name }, ctx);
						})
					}
				/>
				{result === undefined ? null : (
					<ValueRow
						label={t("importPagesDone", result.imported, result.skipped)}
						value=""
					/>
				)}
			</RowList>
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
			<RowNote>{t("importPagesNote")}</RowNote>
		</Stack>
	);
}
