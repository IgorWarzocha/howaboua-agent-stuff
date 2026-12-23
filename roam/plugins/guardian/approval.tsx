import { Button, CodeSnippet, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type RequestFormProps,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { ApprovalRequest } from "./contract.ts";
import { messages } from "./messages.ts";
import { SHELL } from "./shell-tools.ts";

type Props = RequestFormProps<
	Static<typeof ApprovalRequest.input>,
	Static<typeof ApprovalRequest.answer>
>;

export function ApprovalTitle({ input }: Pick<Props, "input">) {
	const { t } = useMessages(messages);
	return Object.hasOwn(SHELL, input.tool)
		? t("runCommand")
		: t("run", input.tool);
}

export function ApprovalForm({
	answer,
	canAnswer,
	failed,
	input,
	pending,
}: Props) {
	const { t } = useMessages(messages);
	return (
		<Stack align="stretch" gap="medium">
			<CodeSnippet>{input.call}</CodeSnippet>
			{input.because ? <Text>{input.because}</Text> : null}
			{failed ? <ErrorLine text={t("answerFailed")} /> : null}
			{canAnswer ? (
				<Stack direction="row" gap="small">
					<Button
						disabled={pending}
						hierarchy="tertiary"
						onClick={() => void answer({ allow: false })}
					>
						{t("no")}
					</Button>
					<Button
						onClick={() => void answer({ allow: true })}
						pending={pending}
					>
						{t("yes")}
					</Button>
				</Stack>
			) : null}
		</Stack>
	);
}
