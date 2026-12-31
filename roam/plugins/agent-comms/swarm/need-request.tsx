// Inbox request form for active swarm `needs_user` decisions.

import { Button, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT, type Static } from "@earendil-works/pi-roam/v1";
import {
	type RequestFormProps,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { CommsSession, type SwarmNeedRequest } from "../contract.ts";
import { messages } from "../messages.ts";

type Props = RequestFormProps<
	Static<typeof SwarmNeedRequest.input>,
	Static<typeof SwarmNeedRequest.answer>
>;

const SWARM_FIELD = ["swarmActive"] as const;

export function SwarmNeedDescription({ input }: Pick<Props, "input">) {
	return input.title;
}

export function SwarmNeedForm({
	input,
	canAnswer,
	pending,
	answer,
	decline,
}: Props) {
	const { t } = useMessages(messages);
	const [text, setText] = useState("");
	const hold = useHeld(
		CommsSession,
		canAnswer ? { session: input.session } : undefined,
		SWARM_FIELD,
	);
	const send = hold.kind === "ready" ? hold.held.can.send : undefined;

	const submit = async () => {
		const trimmed = text.trim();
		if (!trimmed) return;
		await answer({ text: trimmed });
		if (send) {
			await send
				.resolveSwarmNeed({ id: input.needId }, BACKGROUND_CONTEXT)
				.catch(() => {});
		}
	};

	return (
		<Stack align="stretch" gap="medium">
			{input.why ? <Text>{input.why}</Text> : null}
			{canAnswer ? (
				<>
					<TextArea
						aria-label={t("answerPlaceholder")}
						onChange={({ currentTarget }) => setText(currentTarget.value)}
						placeholder={t("answerPlaceholder")}
						rows={3}
						value={text}
					/>
					<Stack direction="row" gap="small">
						<Button
							disabled={pending || !text.trim()}
							onClick={() => void submit()}
						>
							{t("sendPost")}
						</Button>
						<Button
							disabled={pending}
							hierarchy="tertiary"
							onClick={() => void decline()}
						>
							{t("decline")}
						</Button>
					</Stack>
				</>
			) : null}
		</Stack>
	);
}
