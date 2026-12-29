import {
	Button,
	Checkbox,
	Fieldset,
	Form,
	Radio,
	SelectionControlAndLabel,
	Separator,
	Stack,
	Text,
	TextArea,
} from "@earendil-works/elanor-react";
import {
	ErrorLine,
	type RequestFormProps,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { OTHER_OPTION_LABEL } from "../shared/prompts.ts";
import { answerBatchProblem } from "../shared/answers.ts";
import { messages } from "../messages.ts";
import {
	type Answer,
	type AskInput,
	type Prompt,
	type Response,
} from "./request.ts";

function Question({
	prompt,
	first,
	allowOther,
	value,
	change,
	disabled,
}: {
	prompt: Prompt;
	first: boolean;
	allowOther: boolean;
	value: Response;
	change: (value: Response) => void;
	disabled: boolean;
}) {
	const { t } = useMessages(messages);
	const { selections, other, comment } = value;
	const choices = [...prompt.choices];
	if (allowOther && choices.length) choices.push({ label: OTHER_OPTION_LABEL });
	const select = (label: string, checked: boolean) => {
		const base: Response = prompt.multiple
			? value
			: { selections: [], ...(comment ? { comment } : {}) };
		if (label === OTHER_OPTION_LABEL) {
			const next = { ...base };
			if (checked) next.other = "";
			else delete next.other;
			change(next);
		} else
			change({
				...base,
				selections: checked
					? [...base.selections, label]
					: base.selections.filter((item) => item !== label),
			});
	};
	const controls = choices.map(({ label, description }) => (
		<SelectionControlAndLabel
			key={label}
			control={
				prompt.multiple ? (
					<Checkbox.Root
						disabled={disabled}
						checked={
							label === OTHER_OPTION_LABEL
								? other !== undefined
								: selections.includes(label)
						}
						onCheckedChange={(checked) => select(label, checked)}
					>
						<Checkbox.Indicator />
					</Checkbox.Root>
				) : (
					<Radio.Root disabled={disabled} value={label}>
						<Radio.Indicator />
					</Radio.Root>
				)
			}
		>
			{label}
			{description ? " — " + description : ""}
		</SelectionControlAndLabel>
	));
	return (
		<Stack align="stretch" gap="small">
			{!first && <Text>{prompt.title}</Text>}
			{prompt.body && (
				<Text style={{ whiteSpace: "pre-wrap" }}>{prompt.body}</Text>
			)}
			{choices.length > 0 &&
				(prompt.multiple ? (
					<Fieldset.Root aria-label={prompt.title}>
						<Stack gap="xxSmall" align="stretch">
							{controls}
						</Stack>
					</Fieldset.Root>
				) : (
					<Radio.Group
						aria-label={prompt.title}
						value={
							other !== undefined ? OTHER_OPTION_LABEL : (selections[0] ?? "")
						}
						onValueChange={(label: string) => select(label, true)}
					>
						<Stack gap="xxSmall" align="stretch">
							{controls}
						</Stack>
					</Radio.Group>
				))}
			{(other !== undefined || !prompt.choices.length) && (
				<TextArea
					rows={2}
					aria-label={t("answer")}
					disabled={disabled}
					value={other ?? ""}
					placeholder={
						allowOther && other !== undefined && prompt.choices.length
							? t("rephrase")
							: t("answer")
					}
					onValueChange={(text) => {
						const next: Response = { ...value, other: text };
						if (!prompt.choices.length && !text.trim()) delete next.other;
						change(next);
					}}
				/>
			)}
			{!prompt.choices.length && allowOther && !other?.trim() && (
				<SelectionControlAndLabel
					control={
						<Checkbox.Root
							disabled={disabled}
							checked={other !== undefined}
							onCheckedChange={(checked) => select(OTHER_OPTION_LABEL, checked)}
						>
							<Checkbox.Indicator />
						</Checkbox.Root>
					}
				>
					{t("requestRephrase")}
				</SelectionControlAndLabel>
			)}
			<TextArea
				rows={1}
				disabled={disabled}
				aria-label={t("comment")}
				placeholder={t("comment")}
				value={comment ?? ""}
				onValueChange={(comment) => change({ ...value, comment })}
			/>
		</Stack>
	);
}

export function AskForm({
	input,
	canAnswer,
	pending,
	failed,
	draft,
	setDraft,
	compact,
	openSheet,
	answer,
	decline,
	mine,
	status,
}: RequestFormProps<AskInput, Answer>) {
	const { t } = useMessages(messages);
	if (!canAnswer) {
		if (compact || status !== "resolved" || !mine) return null;
		return (
			<Stack gap="small">
				{mine.responses.map(({ selections, other, comment }, index) => (
					<Text key={index}>
						{input.prompts[index]?.title}:{" "}
						{[
							...selections,
							other === undefined ? null : other.trim() || OTHER_OPTION_LABEL,
							comment,
						]
							.filter(Boolean)
							.join(" · ")}
					</Text>
				))}
			</Stack>
		);
	}
	if (compact)
		return (
			<Button onClick={openSheet}>
				{input.handoff ? t("openHandoff") : t("open")}
			</Button>
		);
	const responses: Response[] =
		draft?.responses ?? input.prompts.map(() => ({ selections: [] }));
	const valid = !answerBatchProblem(input.prompts, responses, input.allowOther);
	return (
		<Form
			onFormSubmit={() => {
				if (valid && !pending) void answer({ responses });
			}}
		>
			<Stack gap="medium" align="stretch">
				{input.prompts.map((prompt, index) => (
					<Stack key={index} gap="small" align="stretch">
						{index > 0 && <Separator />}
						<Question
							prompt={prompt}
							first={index === 0}
							allowOther={input.allowOther}
							value={responses[index]!}
							disabled={pending}
							change={(value) =>
								setDraft({ responses: responses.with(index, value) })
							}
						/>
					</Stack>
				))}
				{failed && <ErrorLine text={t("failed")} />}
				<Stack direction="row" gap="small">
					<Button
						type="button"
						hierarchy="tertiary"
						disabled={pending}
						onClick={() => void decline()}
					>
						{t("decline")}
					</Button>
					<Button type="submit" disabled={!valid || pending} pending={pending}>
						{input.handoff ? t("resume") : t("submit")}
					</Button>
				</Stack>
			</Stack>
		</Form>
	);
}
