// What a person fills in about a skill: when it's made, and on its page.
import {
	InputRow,
	type MakeProps,
	RowList,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages } from "../messages.ts";
import type { Details, SkillContent } from "../skills/kind.ts";
import { categoryOf, labelOf } from "./categories.ts";
import { focusOnOpen } from "./focus.ts";
import styles from "./skills.module.css";

export function DetailFields({
	value,
	focus,
	onChange,
	onSubmit,
}: {
	value: Details;
	focus?: boolean;
	onChange: (value: Details) => void;
	onSubmit?: () => void;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<label className={styles["field"]}>
				{t("description")}
				<textarea
					className={styles["textarea"]}
					ref={focus ? focusOnOpen : undefined}
					maxLength={1024}
					rows={3}
					value={value.description}
					onChange={(event) =>
						onChange({ ...value, description: event.target.value })
					}
				/>
			</label>
			<RowList>
				<InputRow
					label={t("category")}
					value={value.category}
					onChange={(category) => onChange({ ...value, category })}
					{...(onSubmit && { onSubmit })}
				/>
			</RowList>
		</>
	);
}

/** As typed to as stored. */
export const detailsOf = ({ description, category }: Details): Details => ({
	description: description.trim(),
	category: categoryOf(category),
});

export function SkillMake({
	onState,
	prefill,
}: MakeProps<Partial<SkillContent>>) {
	const { t } = useMessages(messages);
	const [name, setName] = useState("");
	const [details, setDetails] = useState<Details>({
		description: prefill?.description ?? "",
		category: labelOf(prefill?.category ?? ""),
	});
	useMakeState(
		onState,
		() =>
			details.description.trim()
				? { kind: "ready", input: { ...prefill, ...detailsOf(details) }, name }
				: { kind: "missing", line: t("needsDescription"), name },
		[details, name, prefill, t],
	);
	return (
		<div className={styles["editing"]}>
			<RowList>
				<InputRow label={t("name")} value={name} onChange={setName} />
			</RowList>
			<DetailFields value={details} onChange={setDetails} />
		</div>
	);
}
