// A server's question, answered in the conversation or the Inbox.
import {
	Button,
	Form,
	Separator,
	Stack,
	Text,
} from "@earendil-works/elanor-react";
import {
	ErrorLine,
	type RequestFormProps,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { messages } from "../messages.ts";
import { type Question, type QuestionAnswer, questionOf } from "../requests.ts";
import {
	initialValues,
	inputProblem,
	type InputRequest,
	type InputValues,
} from "../shared/input.ts";
import { errorMessage } from "../shared/protocol.ts";
import { QuestionField } from "./question-field.tsx";
import styles from "./mcp.module.css";

type Props = RequestFormProps<Question, QuestionAnswer>;

function read(question: Question): InputRequest | string {
	try {
		return questionOf(question);
	} catch (error) {
		return errorMessage(error);
	}
}

export function QuestionDescription({ input }: Pick<Props, "input">) {
	const { t } = useMessages(messages);
	return t("inputAsks", input.server);
}

export function QuestionForm(props: Props) {
	const {
		answer,
		canAnswer,
		decline,
		draft,
		failed,
		input,
		pending,
		setDraft,
	} = props;
	const { t } = useMessages(messages);
	const question = useMemo(() => read(input), [input]);
	if (!canAnswer) return null;
	const declining = (
		<Button
			disabled={pending}
			hierarchy="tertiary"
			onClick={() => void decline()}
			type="button"
		>
			{t("decline")}
		</Button>
	);
	const failure = failed ? <ErrorLine text={t("answerFailed")} /> : null;
	if (typeof question === "string")
		return (
			<Stack align="stretch" gap="small">
				<ErrorLine text={question} />
				{declining}
			</Stack>
		);
	const heading = (
		<Stack align="stretch" gap="xxSmall">
			<Text style={{ whiteSpace: "pre-wrap" }}>{question.message}</Text>
			<Text className={styles["quiet"]}>{t("inputFor", input.tool)}</Text>
		</Stack>
	);
	if (question.kind === "url") {
		const { url } = question;
		return (
			<Stack align="stretch" gap="medium">
				{heading}
				<Text>{t("openPageLine", new URL(url).host)}</Text>
				<Text className={styles["quiet"]}>{url}</Text>
				{failure}
				<Stack direction="row" gap="small">
					{declining}
					<Button
						onClick={() => {
							window.open(url, "_blank", "noopener,noreferrer");
							void answer({ action: "accept" });
						}}
						pending={pending}
					>
						{t("openPage")}
					</Button>
				</Stack>
			</Stack>
		);
	}
	const { fields } = question;
	const values = (draft?.content ?? initialValues(fields)) as InputValues;
	const valid = fields.every(
		(field) => inputProblem(field, values[field.name]) === undefined,
	);
	return (
		<Form
			onFormSubmit={() => {
				if (valid && !pending)
					void answer({ action: "accept", content: { ...values } });
			}}
		>
			<Stack align="stretch" gap="medium">
				{heading}
				{fields.map((field) => (
					<Stack align="stretch" gap="small" key={field.name}>
						<Separator />
						<QuestionField
							disabled={pending}
							field={field}
							onChange={(value) => {
								const { [field.name]: _old, ...rest } = values;
								setDraft({
									action: "accept",
									content:
										value === undefined
											? rest
											: { ...rest, [field.name]: value },
								});
							}}
							value={values[field.name]}
						/>
					</Stack>
				))}
				{failure}
				<Stack direction="row" gap="small">
					{declining}
					<Button disabled={!valid || pending} pending={pending} type="submit">
						{t("send")}
					</Button>
				</Stack>
			</Stack>
		</Form>
	);
}
