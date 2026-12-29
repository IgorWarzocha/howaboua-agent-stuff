import {
	Checkbox,
	Fieldset,
	Radio,
	SelectionControlAndLabel,
	Stack,
	Text,
	TextArea,
} from "@earendil-works/elanor-react";
import { useState } from "react";
import {
	type InputField,
	inputFromText,
	inputProblem,
	type InputValue,
} from "../shared/input.ts";
import styles from "./mcp.module.css";

interface Props {
	readonly field: InputField;
	readonly value: InputValue | undefined;
	readonly disabled: boolean;
	readonly onChange: (value: InputValue | undefined) => void;
}

export function QuestionField(props: Props) {
	const { field, value } = props;
	const problem = value === undefined ? undefined : inputProblem(field, value);
	return (
		<Stack align="stretch" gap="xxSmall">
			{field.type === "boolean" ? null : (
				<Text>
					{field.title}
					{field.required ? "" : " (optional)"}
				</Text>
			)}
			{field.description ? (
				<Text className={styles["quiet"]}>{field.description}</Text>
			) : null}
			<Control {...props} />
			{problem ? <Text className={styles["quiet"]}>{problem}</Text> : null}
		</Stack>
	);
}

function Control({ disabled, field, onChange, value }: Props) {
	switch (field.type) {
		case "boolean":
			return (
				<SelectionControlAndLabel
					control={
						<Checkbox.Root
							checked={value === true}
							disabled={disabled}
							onCheckedChange={(checked) => onChange(checked)}
						>
							<Checkbox.Indicator />
						</Checkbox.Root>
					}
				>
					{field.title}
				</SelectionControlAndLabel>
			);
		case "choice":
			return (
				<Radio.Group
					aria-label={field.title}
					onValueChange={(next: string) => onChange(next)}
					value={typeof value === "string" ? value : ""}
				>
					<Stack align="stretch" gap="xxSmall">
						{field.choices.map((choice) => (
							<SelectionControlAndLabel
								control={
									<Radio.Root disabled={disabled} value={choice.value}>
										<Radio.Indicator />
									</Radio.Root>
								}
								key={choice.value}
							>
								{choice.title}
							</SelectionControlAndLabel>
						))}
					</Stack>
				</Radio.Group>
			);
		case "choices": {
			const chosen: readonly string[] = Array.isArray(value) ? value : [];
			return (
				<Fieldset.Root aria-label={field.title}>
					<Stack align="stretch" gap="xxSmall">
						{field.choices.map((choice) => (
							<SelectionControlAndLabel
								control={
									<Checkbox.Root
										checked={chosen.includes(choice.value)}
										disabled={disabled}
										onCheckedChange={(checked) =>
											onChange(
												field.choices
													.map((option) => option.value)
													.filter((option) =>
														option === choice.value
															? checked
															: chosen.includes(option),
													),
											)
										}
									>
										<Checkbox.Indicator />
									</Checkbox.Root>
								}
								key={choice.value}
							>
								{choice.title}
							</SelectionControlAndLabel>
						))}
					</Stack>
				</Fieldset.Root>
			);
		}
		default:
			return (
				<Typed
					disabled={disabled}
					field={field}
					onChange={onChange}
					value={value}
				/>
			);
	}
}

/** Keeps the text as typed: half a number isn't one yet. */
function Typed({ disabled, field, onChange, value }: Props) {
	const [typed, setTyped] = useState(value === undefined ? "" : String(value));
	return (
		<TextArea
			aria-label={field.title}
			disabled={disabled}
			onValueChange={(text: string) => {
				setTyped(text);
				onChange(text === "" ? undefined : inputFromText(field, text));
			}}
			rows={1}
			value={typed}
		/>
	);
}
