import {
	ErrorLine,
	SwitchRow,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	PreferenceChoice,
	type PreferenceControlProps,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { DictationMode, SendOnFinish } from "../contract.ts";
import { messages } from "./messages.ts";

export function DictationModePreference(props: PreferenceControlProps) {
	const { t } = useMessages(messages);
	const [value, set] = usePreference(DictationMode);
	return (
		<PreferenceChoice<"push" | "toggle">
			{...props}
			value={value}
			options={[
				{ value: "push", label: t("push") },
				{ value: "toggle", label: t("toggle") },
			]}
			onPick={set}
		/>
	);
}

export function SendOnFinishPreference(props: PreferenceControlProps) {
	const [checked, set] = usePreference(SendOnFinish);
	const action = useAction();
	return (
		<>
			<SwitchRow
				{...props}
				checked={checked}
				disabled={action.pending}
				onChange={(next) => void action.run((ctx) => set(next, ctx))}
			/>
			{action.error && <ErrorLine text={action.error} />}
		</>
	);
}
