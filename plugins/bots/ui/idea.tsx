import { Button, Stack } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	type RequestFormProps,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { NewBot } from "../contract.ts";
import { messages } from "../messages.ts";

type Props = RequestFormProps<
	Static<typeof NewBot.input>,
	Static<typeof NewBot.answer>
>;

export function IdeaTitle({ input: { name, about } }: Pick<Props, "input">) {
	return `${name} · ${about}`;
}

/** Roam shows why above it. */
export function IdeaForm({ canAnswer, pending, answer, decline }: Props) {
	const { t } = useMessages(messages);
	return canAnswer ? (
		<Stack direction="row" gap="small">
			<Button disabled={pending} onClick={() => void answer({})}>
				{t("makeIt")}
			</Button>
			<Button
				disabled={pending}
				hierarchy="secondary"
				onClick={() => void decline()}
			>
				{t("noThanks")}
			</Button>
		</Stack>
	) : null;
}
