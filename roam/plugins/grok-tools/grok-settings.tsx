import { Stack } from "@earendil-works/elanor-react";
import {
	type FacetSelf,
	type InputOf,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	SearchIcon,
	ErrorLine,
	type MakeProps,
	RowList,
	thingPage,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import {
	ModelsRow,
	PromptCacheSettings,
} from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import { GrokKind } from "./contract.ts";
import { messages } from "./messages.ts";

const flow = flowOf(GrokKind);
export function registerSettings(self: FacetSelf) {
	thingPage(self, GrokKind, {
		title: messages.message("kindTitle"),
		icon: SearchIcon,
		views: [],
		configuration: true,
		make: { component: GrokMake },
		settings: { component: GrokSettings },
	});
	self.contribute(Translations, messages.translations);
}

function GrokMake({ onState, blocked }: MakeProps<InputOf<typeof GrokKind>>) {
	const { t } = useMessages(messages);
	const [attempt, setAttempt] = useState<AttemptId>();
	useMakeState(
		onState,
		() =>
			attempt === undefined
				? { kind: "missing", line: t("finishSignIn") }
				: { kind: "ready", input: { attempt } },
		[attempt, t],
	);
	return (
		<div inert={blocked}>
			<SignInResume value="started-here">
				<SignInForm
					flow={flow}
					name={t("kindTitle")}
					onDone={setAttempt}
					onUndone={() => setAttempt(undefined)}
					press="choices"
				/>
			</SignInResume>
		</div>
	);
}

type Settings = ThingSettingsProps<typeof GrokKind>;
function GrokSettings({ thing, held, readOnly }: Settings) {
	const { t } = useMessages(messages);
	const read = held.can.read;
	const info = useWatch(read?.info);
	const models = useWatch(read?.models);
	const cache = useWatch(read?.promptCache);
	const manage = readOnly ? undefined : held.can.manage;
	const signIn = useAction(held);
	if (!info) return null;
	return (
		<Stack gap="small">
			<RowList>
				<ValueRow
					label={t("status")}
					value={info.status === "signedIn" ? t("signedIn") : t("signInAgain")}
				/>
				{models ? (
					<ModelsRow models={models.rows} providerName={info.providerName} />
				) : null}
				{manage ? (
					<SignInForm
						flow={flow}
						name={info.providerName}
						press="row"
						label={t("signInAgainAction")}
						onDone={(attempt) =>
							void signIn.run((ctx) => manage.signInAgain({ attempt }, ctx))
						}
					/>
				) : null}
			</RowList>
			{signIn.error !== undefined ? <ErrorLine text={signIn.error} /> : null}
			{cache ? (
				<PromptCacheSettings
					promptCache={cache}
					provider={thing}
					set={manage?.setPromptCache}
				/>
			) : null}
		</Stack>
	);
}
