import { Stack } from "@earendil-works/elanor-react";
import {
	defineFacet,
	idOf,
	type InputOf,
	type ThingId,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	inEffectOf,
	LayersIcon,
	type MakeProps,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useThing,
	useThings,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import {
	ShareParts,
	type SharePartProps,
} from "@earendil-works/pi-roam/v1/web/things";
import { useState } from "react";
import { SitesSettingsKind } from "./contract.ts";
import { SITES_ACTION_CATALOG } from "./guardian-policy.ts";
import { messages } from "./messages.ts";
import { sitesPlugin } from "./plugin.ts";
import { GuardianActionCatalog } from "./shared/roam-guardian-policy/policy.ts";

import { registerCards } from "./publication/cards.tsx";

const ENABLED_FIELD = ["enabled"] as const;
type SitesMakeProps = MakeProps<InputOf<typeof SitesSettingsKind>>;

export default defineFacet((_host, self) => {
	registerCards(self);
	thingPage(self, SitesSettingsKind, {
		title: messages.message("kindTitle"),
		icon: LayersIcon,
		views: [],
		configuration: true,
		make: { component: SitesMake },
		settings: { component: SitesSettings },
	});
	self.contribute(ShareParts, [
		{
			slot: "share",
			part: sitesPlugin.id("share"),
			order: 27,
			component: SitesShareNote,
		},
		{
			slot: "invite",
			part: sitesPlugin.id("invite"),
			order: 27,
			component: SitesShareNote,
		},
	]);
	self.contribute(GuardianActionCatalog, SITES_ACTION_CATALOG);
	self.contribute(Translations, messages.translations);
});

function SitesShareNote({ workspace, thing }: SharePartProps) {
	const { t } = useMessages(messages);
	const listed = useThings(workspace, { kind: SitesSettingsKind });
	const row =
		listed.kind === "ready"
			? thing !== undefined
				? listed.rows.find((item) => item.thing === thing)
				: inEffectOf(listed.rows, SitesSettingsKind.name)
			: undefined;
	const target = useThing(
		SitesSettingsKind,
		workspace,
		row && idOf(SitesSettingsKind, row),
		ENABLED_FIELD,
	);
	if (target.kind !== "ready" || !target.held.data.enabled) return null;
	return <RowNote>{t("shareWarning")}</RowNote>;
}

function SitesMake({ overrides, ...props }: SitesMakeProps) {
	return overrides === undefined ? (
		<SitesMakeDraft {...props} start={true} />
	) : (
		<SitesMakeOverride {...props} thing={overrides} />
	);
}

function SitesMakeOverride({
	thing,
	...props
}: SitesMakeProps & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		SitesSettingsKind,
		props.workspace,
		thing,
		ENABLED_FIELD,
		({ enabled }) => enabled,
		true,
	);
	return start === undefined ? null : (
		<SitesMakeDraft {...props} start={start} />
	);
}

function SitesMakeDraft({
	blocked,
	onState,
	prefill,
	start,
}: SitesMakeProps & { readonly start: boolean }) {
	const { t } = useMessages(messages);
	const [enabled, setEnabled] = useState(() => prefill?.enabled ?? start);
	useMakeState(onState, () => ({ kind: "ready", input: { enabled } }), [
		enabled,
	]);
	return (
		<Stack gap="small">
			<RowList>
				<SwitchRow
					checked={enabled}
					disabled={blocked}
					label={t("enabled")}
					{...(!blocked && { onChange: setEnabled })}
				/>
			</RowList>
		</Stack>
	);
}

function SitesSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof SitesSettingsKind>) {
	const { t } = useMessages(messages);
	const configure = held.can.configure;
	const enabled = useWatch(configure?.enabled);
	const action = useAction(held);
	if (enabled === undefined) return null;
	return (
		<Stack gap="small">
			<RowList>
				<SwitchRow
					checked={enabled}
					label={t("enabled")}
					{...(configure &&
						!readOnly && {
							onChange: (next) =>
								void action.run((ctx) =>
									configure.setEnabled({ enabled: next }, ctx),
								),
						})}
				/>
			</RowList>
			{action.error !== undefined && <ErrorLine text={action.error} />}
		</Stack>
	);
}
