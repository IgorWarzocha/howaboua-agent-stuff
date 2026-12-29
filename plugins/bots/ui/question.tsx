import { Button, Stack, TextArea } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	type RequestFormProps,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Question } from "../contract.ts";
import { messages } from "../messages.ts";

type Props = RequestFormProps<
	Static<typeof Question.input>,
	Static<typeof Question.answer>
>;

export function QuestionTitle({ input }: Pick<Props, "input">) {
	return input.title;
}

/** Roam shows the question above it. */
export function QuestionForm({ canAnswer, pending, answer, decline }: Props) {
	const { t } = useMessages(messages);
	const [text, setText] = useState("");
	return (
		<Stack align="stretch" gap="medium">
			{canAnswer ? (
				<>
					<TextArea
						aria-label={t("answer")}
						onChange={({ currentTarget }) => setText(currentTarget.value)}
						rows={3}
						value={text}
					/>
					<Stack direction="row" gap="small">
						<Button
							disabled={pending || !text.trim()}
							onClick={() => void answer({ text: text.trim() })}
						>
							{t("send")}
						</Button>
						<Button
							disabled={pending}
							hierarchy="secondary"
							onClick={() => void decline()}
						>
							{t("skip")}
						</Button>
					</Stack>
				</>
			) : null}
		</Stack>
	);
}
