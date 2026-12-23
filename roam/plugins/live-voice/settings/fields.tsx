import { Field, Stack, TextArea } from "@earendil-works/elanor-react";
import {
	ActionRow,
	CheckIcon,
	EditIcon,
	ErrorLine,
	InputRow,
	PickRow,
	RowList,
	RowSheet,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages } from "./messages.ts";

export type SettingsRows<T> = {
	readOnly: boolean;
	value: T;
	save: (change: Partial<T>) => Promise<string | undefined>;
};

type EditProps = {
	readOnly: boolean;
	label: string;
	value: string;
	description?: string;
	display?: string;
	options?: readonly string[];
	multiline?: boolean;
	save: (text: string) => Promise<string | undefined>;
};
export function EditRow(props: EditProps) {
	const [open, setOpen] = useState(false);
	const { label, value, description, display } = props;
	return (
		<>
			<ValueRow
				label={label}
				description={description}
				value={display ?? value}
				{...((!props.readOnly || props.multiline) && {
					onChoose: () => setOpen(true),
				})}
			/>
			{open && (!props.readOnly || props.multiline) && (
				<RowSheet
					title={label}
					Icon={EditIcon}
					line={null}
					onClose={() => setOpen(false)}
				>
					{({ close }) =>
						props.readOnly ? (
							<Field.Root>
								<Field.Label>{label}</Field.Label>
								<TextArea readOnly value={value} rows={8} />
							</Field.Root>
						) : (
							<Editor {...props} close={close} />
						)
					}
				</RowSheet>
			)}
		</>
	);
}
function Editor({
	label,
	value,
	description,
	options,
	multiline,
	save,
	close,
}: EditProps & { close: () => void }) {
	const { t } = useMessages(messages);
	const [text, setText] = useState(value);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string>();
	function change(value: string) {
		setError(undefined);
		setText(value);
	}
	async function commit() {
		if (pending) return;
		setPending(true);
		try {
			const failure = await save(text.trim());
			if (failure) setError(failure);
			else close();
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		} finally {
			setPending(false);
		}
	}
	return (
		<div inert={pending}>
			<Stack gap="small">
				{multiline ? (
					<Field.Root>
						<Field.Label>{label}</Field.Label>
						<TextArea value={text} rows={8} onValueChange={change} />
						<Field.Description>{description}</Field.Description>
					</Field.Root>
				) : (
					<RowList>
						{options && (
							<PickRow
								presentation="dropdown"
								label={label}
								value={text}
								options={options.map((value) => ({ value, label: value }))}
								placeholder={t("custom")}
								onPick={change}
							/>
						)}
						<InputRow
							label={options ? t("custom") : label}
							description={description}
							value={text}
							onChange={change}
							onSubmit={() => void commit()}
						/>
					</RowList>
				)}
				{error && <ErrorLine text={error} />}
				<RowList>
					<ActionRow
						label={t("save")}
						Icon={CheckIcon}
						onChoose={() => void commit()}
					/>
				</RowList>
			</Stack>
		</div>
	);
}
