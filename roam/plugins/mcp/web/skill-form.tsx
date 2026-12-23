import { Button, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type RequestFormProps,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages } from "../messages.ts";
import type { SkillRequest } from "../requests.ts";
import styles from "./mcp.module.css";

type Props = RequestFormProps<
	Static<typeof SkillRequest.input>,
	Static<typeof SkillRequest.answer>
>;

export function SkillDescription({ input }: Pick<Props, "input">) {
	const { t } = useMessages(messages);
	return t("skillAsks", input.skill, input.server);
}

export function SkillForm({
	answer,
	canAnswer,
	decline,
	failed,
	input,
	pending,
}: Props) {
	const { t } = useMessages(messages);
	const [shown, setShown] = useState(false);
	if (!canAnswer) return null;
	return (
		<Stack align="stretch" gap="medium">
			<Stack align="stretch" gap="xxSmall">
				<Text>{input.description}</Text>
				<Text className={styles["quiet"]}>
					{[
						...(input.changed ? [t("skillChanged")] : []),
						input.dynamic
							? t("skillDynamic")
							: t("skillFiles", input.files.length),
						t("skillWarning"),
					].join(" ")}
				</Text>
			</Stack>
			<Button
				aria-expanded={shown}
				hierarchy="tertiary"
				onClick={() => setShown(!shown)}
			>
				{t(shown ? "skillHide" : "skillShow")}
			</Button>
			{shown ? (
				<pre className={styles["instructions"]}>{input.instructions}</pre>
			) : null}
			{failed ? <ErrorLine text={t("answerFailed")} /> : null}
			<Stack direction="row" gap="small">
				<Button
					disabled={pending}
					hierarchy="tertiary"
					onClick={() => void decline()}
				>
					{t("decline")}
				</Button>
				<Button onClick={() => void answer({})} pending={pending}>
					{t("skillLoad")}
				</Button>
			</Stack>
		</Stack>
	);
}
