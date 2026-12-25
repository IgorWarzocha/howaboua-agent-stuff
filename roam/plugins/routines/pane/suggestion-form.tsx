import { Button, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	type RequestFormProps,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { Suggestion } from "../contract.ts";
import { messages } from "../messages.ts";
import styles from "./pane.module.css";

type Props = RequestFormProps<
	Static<typeof Suggestion.input>,
	Static<typeof Suggestion.answer>
>;

export function SuggestionDescription({ input }: Pick<Props, "input">) {
	return input.name;
}

export function SuggestionForm({
	input,
	canAnswer,
	pending,
	answer,
	decline,
}: Props) {
	const { t } = useMessages(messages);
	const { prompt, schedule, script } = input;
	return (
		<Stack gap="medium">
			<Text>{schedule}</Text>
			{prompt && (
				<>
					<Text>{t(script ? "tellsAfter" : "tells")}</Text>
					<Text className={styles["prompt"]}>{prompt}</Text>
				</>
			)}
			{script && (
				<details>
					<summary>{t("script")}</summary>
					<pre className={styles["code"]}>{script}</pre>
				</details>
			)}
			{canAnswer && (
				<Stack direction="row" gap="small">
					<Button disabled={pending} onClick={() => void answer({})}>
						{t("start")}
					</Button>
					<Button
						disabled={pending}
						hierarchy="secondary"
						onClick={() => void decline()}
					>
						{t("notNow")}
					</Button>
				</Stack>
			)}
		</Stack>
	);
}
