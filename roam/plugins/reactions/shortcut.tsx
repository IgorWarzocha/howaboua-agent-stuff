import { Button } from "@earendil-works/elanor-react";
import { parseKey } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	useCommandTakes,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import {
	appleDevice,
	isModifierKey,
	keyLabel,
} from "@earendil-works/pi-roam/v1/web/kit";
import { useState } from "react";
import { normalizeShortcut } from "./contract.ts";
import { settingsMessages } from "./messages.ts";
export function shortcutFromKey(event: KeyboardEvent) {
	// Option on macOS can turn the letter into a symbol or a dead key.
	let key = event.key === " " ? "space" : event.key;
	if (event.altKey && /^Key[A-Z]$/u.test(event.code) && !/^[a-z]$/iu.test(key))
		key = event.code.slice(3);
	return normalizeShortcut(
		[
			event.ctrlKey && "ctrl",
			event.shiftKey && "shift",
			event.altKey && "alt",
			event.metaKey && "super",
			key,
		]
			.filter(Boolean)
			.join("+"),
	);
}
export function shortcutLabel(value: string) {
	const parsed = parseKey(value);
	return parsed.kind === "key" ? keyLabel(parsed.steps, appleDevice()) : value;
}

export function Shortcut({
	label,
	value,
	change,
}: {
	label?: string;
	value: string | undefined;
	change: (next: string | undefined) => void;
}) {
	const { t } = useMessages(settingsMessages);
	const takes = useCommandTakes();
	const [recording, setRecording] = useState(false);
	const [error, setError] = useState<string>();
	return (
		<>
			<ValueRow
				label={label ?? t("shortcut")}
				description={error}
				control={
					<Button
						density="compact"
						hierarchy="tertiary"
						aria-pressed={recording}
						onBlur={() => setRecording(false)}
						onClick={(event) => {
							event.currentTarget.focus();
							setRecording(!recording);
							setError(undefined);
						}}
						onKeyDownCapture={(event) => {
							if (!recording || isModifierKey(event.key) || event.key === "Tab")
								return;
							const key = shortcutFromKey(event.nativeEvent);
							const taken = takes(event.nativeEvent);
							event.preventDefault();
							event.stopPropagation();
							if (event.key === "Escape") {
								setRecording(false);
								return;
							}
							if (!key || taken) {
								setError(t(taken ? "taken" : "invalidKey"));
								return;
							}
							change(key);
							setError(undefined);
							setRecording(false);
						}}
					>
						{recording
							? t("listening")
							: value
								? shortcutLabel(value)
								: t("record")}
					</Button>
				}
			/>
			{value && (
				<ActionRow
					label={t("clear")}
					onChoose={() => {
						change(undefined);
						setError(undefined);
					}}
				/>
			)}
		</>
	);
}
