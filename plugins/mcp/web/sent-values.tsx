import { Button, Stack } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	InputRow,
	RowHeading,
	RowList,
	RowNote,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { McpTransport } from "../contract.ts";
import { messages } from "../messages.ts";
import { nameProblem } from "../sent-values.ts";

/** A server's headers or environment variables: their names, and a row to add one. A value is never shown again. */
export function SentValueRows({
	error,
	file,
	kind,
	names,
	onRemove,
	onSet,
	onTyping,
	pending,
	suggestedName,
}: {
	readonly error: string | undefined;
	/** The file they are set in, `""` when they are set here. */
	readonly file: string;
	readonly kind: McpTransport["kind"];
	readonly names: readonly string[];
	readonly onRemove: (name: string) => void;
	/** Answers whether it was kept. */
	readonly onSet: (name: string, value: string) => Promise<boolean>;
	/** Whether something is typed that isn't added yet. */
	readonly onTyping?: (typing: boolean) => void;
	readonly pending: boolean;
	/** Optional pre-populated credential name when prompting for a specific key. */
	readonly suggestedName?: string;
}) {
	const { t } = useMessages(messages);
	const [name, setName] = useState(suggestedName ?? "");
	const [lastSuggested, setLastSuggested] = useState(suggestedName ?? "");
	const [value, setValue] = useState("");
	const [wrong, setWrong] = useState<string>();
	if ((suggestedName ?? "") !== lastSuggested) {
		const nextSuggested = suggestedName ?? "";
		setLastSuggested(nextSuggested);
		if (name === "" || name === lastSuggested) {
			setName(nextSuggested);
		}
	}
	const type = (nextName: string, nextValue: string) => {
		setName(nextName);
		setValue(nextValue);
		onTyping?.(nextName.trim() !== "" || nextValue !== "");
	};
	const add = async () => {
		const typed = name.trim();
		if (!typed || !value) return;
		const problem = nameProblem(kind, typed);
		setWrong(problem && t(problem, typed));
		if (problem || !(await onSet(typed, value.trim()))) return;
		type("", "");
	};
	const problem = wrong ?? error;
	if (file && names.length === 0) return null;
	return (
		<Stack align="stretch" gap="xxSmall">
			<RowHeading>{t(kind === "http" ? "headers" : "variables")}</RowHeading>
			<RowList>
				{names.map((one) => (
					<ValueRow
						control={
							file ? null : (
								<Button
									aria-label={t("removeValue", one)}
									disabled={pending}
									hierarchy="tertiary"
									onClick={() => onRemove(one)}
								>
									{t("remove")}
								</Button>
							)
						}
						key={one}
						label={one}
					/>
				))}
				{file ? null : (
					<>
						<InputRow
							label={t("valueName")}
							onChange={(next) => type(next, value)}
							placeholder={kind === "http" ? "Authorization" : "API_KEY"}
							value={name}
						/>
						<InputRow
							label={t("value")}
							onChange={(next) => type(name, next)}
							onSubmit={() => void add()}
							placeholder={kind === "http" ? "Bearer …" : ""}
							secret
							value={value}
						/>
					</>
				)}
			</RowList>
			<RowNote>{file ? t("valuesInFile", file) : t("valuesLine")}</RowNote>
			{problem === undefined ? null : <ErrorLine text={problem} />}
			{file ? null : (
				<Stack align="end">
					<Button
						disabled={!name.trim() || !value}
						hierarchy="secondary"
						onClick={() => void add()}
						pending={pending}
					>
						{t("addValue")}
					</Button>
				</Stack>
			)}
		</Stack>
	);
}
