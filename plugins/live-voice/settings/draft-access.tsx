import {
	PreferenceChoice,
	type PreferenceControlProps,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import {
	PI_WORKSPACE,
	Pi,
	type WorkspaceId,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import {
	Apps,
	useRegistry,
	ErrorLine,
	PickRow,
	useAction,
	useHeld,
	useMessages,
	useWorkspace,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import {
	DraftProvider,
	DraftSettings,
	VoiceSettingsKind,
} from "../contract.ts";
import { messages } from "./messages.ts";

export function providerChoices(
	options: readonly { provider: ThingId; name: string }[],
	selected: ThingId | null,
	missing: string,
) {
	const choices = options.map(({ provider, name }) => ({
		value: provider,
		label: !name
			? provider
			: options.some((item) => item.name === name && item.provider !== provider)
				? name + " · " + provider.slice(-8)
				: name,
	}));
	if (selected && !options.some((item) => item.provider === selected))
		choices.push({ value: selected, label: missing });

	return choices;
}

function useFeedApp() {
	const apps = useRegistry(Apps);
	return apps && [...apps.byId.keys()].some((id) => id === "howaboua.feed.app");
}

export function useDraftPreference(
	destination: { workspace: WorkspaceId; thing: ThingId } | null,
) {
	const feed = useFeedApp();
	const [selected, set] = usePreference(DraftProvider);
	const home = useWorkspace(PI_WORKSPACE, ["info"]);
	const voices = useThings(PI_WORKSPACE, {
		kind: VoiceSettingsKind,
		from: "here",
	});
	const row =
		voices.kind === "ready" &&
		voices.rows.find((item) => item.letIn && item.available && !item.hidden);
	const channel = useHeld(
		DraftSettings,
		home.kind === "ready" && row
			? {
					workspace: home.held.data.info.workspace,
					thing: row.thing,
					personal: true,
					destination: destination?.workspace ?? home.held.data.info.workspace,
					destinationThing: destination?.thing ?? row.thing,
				}
			: undefined,
		["options"],
	);
	const options = channel.kind === "ready" ? channel.held.data.options : [];
	return { feed, selected, set, options };
}

export function DraftPreference(props: PreferenceControlProps) {
	const { t } = useMessages(messages);
	const { feed, selected, set, options } = useDraftPreference(null);
	const choices = providerChoices(options, selected, t("draftMissing"));
	return (
		<PreferenceChoice<string>
			{...props}
			label={feed ? t("draftWithFeed") : props.label}
			description={feed ? t("draftBillingFeed") : props.description}
			value={selected ?? ""}
			options={[{ value: "", label: t("off") }, ...choices]}
			onPick={(value, ctx) => set(value ? (value as ThingId) : null, ctx)}
		/>
	);
}

export function DraftAccess({
	workspace,
	thing,
}: {
	workspace: WorkspaceId;
	thing: ThingId;
}) {
	const { t } = useMessages(messages);
	const feed = useFeedApp();
	const place = useWorkspace(workspace, ["info"]);
	const channel = useHeld(
		DraftSettings,
		{
			workspace,
			thing,
			personal: false,
			destination: workspace,
			destinationThing: thing,
		},
		["options", "selected"],
	);
	const held = channel.kind === "ready" ? channel.held : undefined;
	const action = useAction(held);
	if (!held || place.kind !== "ready") return null;
	const { info } = place.held.data;
	const { selected, options } = held.data;
	if (!feed && !selected) return null;
	const choices = providerChoices(
		feed ? options : [],
		selected,
		t("draftMissing"),
	);
	return (
		<>
			<PickRow<string>
				presentation="dropdown"
				label={t(
					"draftEditors",
					info.kind === Pi.name ? t("draftGlobal") : info.name,
				)}
				description={t("draftScope")}
				options={[{ value: "", label: t("off") }, ...choices]}
				value={selected ?? ""}
				onPick={(value) =>
					void action.run((ctx) =>
						held.plain.share(value ? (value as ThingId) : null, ctx),
					)
				}
			/>
			{action.error && <ErrorLine text={action.error} />}
		</>
	);
}
