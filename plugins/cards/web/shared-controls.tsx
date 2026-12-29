import {
	Checkbox,
	IconButton,
	Radio,
	SelectionControlAndLabel,
	Stack,
} from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT, type ParamsOf } from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	ErrorLine,
	type Held,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import { messages } from "../messages.ts";
import type { CardData } from "../plugin.ts";
import { SharedCard, type SharedNumber } from "../shared-state.ts";
import styles from "./cards.module.css";

// Only these host controls can change shared data. The sealed page never sees it.
export function SharedControls({
	address,
	card: { shared, sharedChoice, sharedNumber },
}: {
	readonly address: ParamsOf<typeof SharedCard>;
	readonly card: Pick<CardData, "shared" | "sharedChoice" | "sharedNumber">;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(SharedCard, address, ["snapshot"]);
	const [pending, setPending] = useState(false);
	const [failed, setFailed] = useState(false);
	if (hold.kind === "loading") return null;
	if (hold.kind !== "ready")
		return (
			<ErrorLine
				text={
					hold.kind === "failed" ? hold.error : (hold.why ?? t("unavailable"))
				}
			/>
		);
	const { snapshot } = hold.held.data;
	const send = hold.held.can.send;
	async function change(
		write: (
			access: NonNullable<Held<typeof SharedCard>["can"]["send"]>,
		) => Promise<unknown>,
	) {
		if (!send || pending) return false;
		setPending(true);
		setFailed(false);
		try {
			await write(send);
			return true;
		} catch {
			setFailed(true);
			return false;
		} finally {
			setPending(false);
		}
	}
	return (
		<Stack gap="small" align="stretch">
			{shared && (
				<fieldset className={styles["group"]}>
					<legend>{t("shared")}</legend>
					<Stack gap="xxSmall">
						{shared.map((label, index) => (
							<SelectionControlAndLabel
								key={label}
								control={
									<Checkbox.Root
										checked={snapshot.checked.includes(index)}
										disabled={!send}
										readOnly={pending}
										aria-busy={pending}
										onCheckedChange={(checked) =>
											void change((access) =>
												access.setChecked(
													{ index, checked },
													BACKGROUND_CONTEXT,
												),
											)
										}
									>
										<Checkbox.Indicator />
									</Checkbox.Root>
								}
							>
								{label}
							</SelectionControlAndLabel>
						))}
					</Stack>
				</fieldset>
			)}
			{sharedChoice && (
				<fieldset className={styles["group"]}>
					<legend>
						{t("choice")}: {sharedChoice.label}
					</legend>
					<Radio.Group
						aria-label={sharedChoice.label}
						disabled={!send}
						readOnly={pending}
						value={snapshot.choice === null ? "" : String(snapshot.choice)}
						onValueChange={(value) =>
							void change((access) =>
								access.setChoice({ index: Number(value) }, BACKGROUND_CONTEXT),
							)
						}
					>
						<Stack gap="xxSmall">
							{sharedChoice.options.map((label, index) => (
								<SelectionControlAndLabel
									key={label}
									control={
										<Radio.Root value={String(index)}>
											<Radio.Indicator />
										</Radio.Root>
									}
								>
									{label}
								</SelectionControlAndLabel>
							))}
						</Stack>
					</Radio.Group>
				</fieldset>
			)}
			{sharedNumber && (
				<NumberControl
					key={send ? "edit" : "view"}
					field={sharedNumber}
					saved={snapshot.number ?? sharedNumber.initial}
					writable={!!send}
					pending={pending}
					save={(value) =>
						change((access) => access.setNumber({ value }, BACKGROUND_CONTEXT))
					}
				/>
			)}
			{failed && <ErrorLine text={t("notSaved")} />}
		</Stack>
	);
}

function NumberControl({
	field,
	saved,
	writable,
	pending,
	save,
}: {
	field: SharedNumber;
	saved: number;
	writable: boolean;
	pending: boolean;
	save: (value: number) => Promise<boolean>;
}) {
	const { t } = useMessages(messages);
	const numberId = useId();
	const [draft, setDraft] = useState<string>();
	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				if (draft === undefined || !writable || pending) return;
				void save(Number(draft)).then((ok) => {
					if (ok) setDraft(undefined);
				});
			}}
		>
			<fieldset className={styles["group"]}>
				<legend>{t("number")}</legend>
				<Stack direction="row" align="center" gap="xSmall" wrap="wrap">
					<label htmlFor={numberId}>{field.label}</label>
					<input
						className={styles["number"]}
						id={numberId}
						type="number"
						name="value"
						required
						disabled={!writable}
						readOnly={pending}
						min={field.min}
						max={field.max}
						step={field.step}
						value={draft ?? String(saved)}
						onChange={(event) => setDraft(event.currentTarget.value)}
					/>
					{writable && (
						<IconButton
							type="submit"
							disabled={pending || draft === undefined}
							title={t("save")}
							aria-label={t("save")}
						>
							<CheckIcon />
						</IconButton>
					)}
					{draft !== undefined && (
						<output htmlFor={numberId}>
							{t("saved")}: {saved}
						</output>
					)}
				</Stack>
			</fieldset>
		</form>
	);
}
