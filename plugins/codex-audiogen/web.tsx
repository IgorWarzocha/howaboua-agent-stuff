import { Stack, Text } from "@earendil-works/elanor-react";
import {
	defineFacet,
	type InputOf,
	type ThingId,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type MakeProps,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	type ThingViewProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { useEffect, useState } from "react";
import { registerCards } from "./cards.tsx";
import { AudiogenSettingsKind, AudioKind, AudioView } from "./contract.ts";
import { messages } from "./messages.ts";

function WaveformIcon() {
	return (
		<svg
			width="20"
			height="20"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d="M3 10v4m4.5-8v12M12 3v18m4.5-14v10M21 10v4" />
		</svg>
	);
}

type AudiogenMakeProps = MakeProps<InputOf<typeof AudiogenSettingsKind>>;
const SETTINGS_FIELDS = ["enabled"] as const;

export default defineFacet((_host, self) => {
	registerCards(self);
	const audioPage = { title: messages.message("audio"), icon: WaveformIcon };
	thingMention(self, AudioKind, audioPage);
	thingPage(self, AudioKind, {
		...audioPage,
		views: [
			{
				id: AudioView,
				title: audioPage.title,
				area: "main",
				read: [] as const,
				component: AudioScreen,
			},
		],
	});
	thingPage(self, AudiogenSettingsKind, {
		title: messages.message("kindTitle"),
		icon: WaveformIcon,
		views: [],
		configuration: true,
		make: { component: AudiogenMake },
		settings: { component: AudiogenSettings },
	});
	self.contribute(Translations, messages.translations);
});

function AudiogenMake({ overrides, ...props }: AudiogenMakeProps) {
	return overrides === undefined ? (
		<AudiogenDraft {...props} start={true} />
	) : (
		<AudiogenOverride {...props} thing={overrides} />
	);
}

function AudiogenOverride({
	thing,
	...props
}: AudiogenMakeProps & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		AudiogenSettingsKind,
		props.workspace,
		thing,
		SETTINGS_FIELDS,
		(data) => data.enabled,
		true,
	);
	return start === undefined ? null : (
		<AudiogenDraft {...props} start={start} />
	);
}

function AudiogenDraft({
	blocked,
	onState,
	prefill,
	start,
}: AudiogenMakeProps & { readonly start: boolean }) {
	const { t } = useMessages(messages);
	const [enabled, setEnabled] = useState(prefill?.enabled ?? start);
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

function AudiogenSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof AudiogenSettingsKind>) {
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

function decodeBase64ToBlob(base64: string, mimeType: string): Blob {
	const binary = atob(base64);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i += 1) {
		bytes[i] = binary.charCodeAt(i);
	}
	return new Blob([bytes], { type: mimeType });
}

function AudioScreen({ held, thing }: ThingViewProps<typeof AudioKind>) {
	const { t } = useMessages(messages);
	const read = held.can.read;
	const hasState = useWatch(read?.hasState);
	const { overlap, error } = useAction(held);
	const [clip, setClip] = useState<{
		readonly url: string;
		readonly name: string;
		readonly summary: string;
		readonly owner: typeof read;
	}>();
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		if (!read) return;
		let active = true;
		let createdUrl: string | undefined;
		void overlap((ctx) => read.readAudio({}, ctx)).then((result) => {
			if (!active || result.kind !== "done") return;
			try {
				const blob = decodeBase64ToBlob(result.value.data, "audio/wav");
				createdUrl = URL.createObjectURL(blob);
				setFailed(false);
				setClip({
					url: createdUrl,
					name: `${thing}.${result.value.format}`,
					summary: result.value.summary,
					owner: read,
				});
			} catch {
				setFailed(true);
			}
		});
		return () => {
			active = false;
			if (createdUrl) URL.revokeObjectURL(createdUrl);
		};
	}, [read, thing, overlap]);

	if (!read || !clip || clip.owner !== read) {
		return error || failed ? <ErrorLine text={error ?? t("failed")} /> : null;
	}

	return (
		<Stack gap="medium" style={{ padding: 16 }}>
			<audio
				controls
				src={clip.url}
				onError={() => setFailed(true)}
				style={{ width: "100%" }}
			>
				<track kind="captions" />
			</audio>
			<Stack direction="row" gap="small" align="center">
				{clip.summary ? <Text>{clip.summary}</Text> : null}
				{hasState ? <Text>· {t("hasContinuation")}</Text> : null}
				<a
					style={{ color: "inherit", marginInlineStart: "auto" }}
					download={clip.name}
					href={clip.url}
				>
					{t("download")}
				</a>
			</Stack>
			{failed ? <ErrorLine text={t("failed")} /> : null}
		</Stack>
	);
}
