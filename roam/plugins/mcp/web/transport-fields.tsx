// How an MCP server is reached, as rows a person fills in; shared by the make form and Settings.

import {
	InputRow,
	PickRow,
	RowList,
	RowNote,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { messages } from "../messages.ts";
import { type TransportDraft } from "./transport-draft.ts";

/** The rows: see the file's head. */
export function TransportFields({
	value,
	onChange,
}: {
	readonly value: TransportDraft;
	readonly onChange: (next: TransportDraft) => void;
}) {
	const { t } = useMessages(messages);
	const options = useMemo(
		() => [
			{ value: "http" as const, label: t("http") },
			{ value: "stdio" as const, label: t("stdio") },
		],
		[t],
	);
	return (
		<>
			<RowList>
				<PickRow
					label={t("connectsThrough")}
					onPick={(kind) => onChange({ ...value, kind })}
					options={options}
					presentation="dropdown"
					value={value.kind}
				/>
				{value.kind === "http" ? (
					<InputRow
						label={t("url")}
						onChange={(url) => onChange({ ...value, url })}
						placeholder={t("urlPlaceholder")}
						value={value.url}
					/>
				) : (
					<>
						<InputRow
							label={t("command")}
							onChange={(command) => onChange({ ...value, command })}
							placeholder={t("commandPlaceholder")}
							value={value.command}
						/>
						<InputRow
							label={t("folder")}
							onChange={(folder) => onChange({ ...value, folder })}
							placeholder={t("folderPlaceholder")}
							value={value.folder}
						/>
					</>
				)}
			</RowList>
			{value.kind === "stdio" ? <RowNote>{t("stdioLine")}</RowNote> : null}
		</>
	);
}
