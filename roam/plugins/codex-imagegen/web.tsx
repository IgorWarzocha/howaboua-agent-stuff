// Web facet of howaboua.imagegen: Image viewer, settings and translations.

import { Button, Stack } from "@earendil-works/elanor-react";
import {
	defineFacet,
	type InputOf,
	type ThingId,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	DrawIcon,
	ErrorLine,
	InputRow,
	type MakeProps,
	PickRow,
	RowList,
	RowNote,
	SwitchRow,
	type ThingViewProps,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { useEffect, useState } from "react";
import {
	DEFAULT_IMAGEGEN_CONFIG,
	ImageKind,
	ImageView,
	type ImagegenAccess,
	type ImagegenApiModel,
	type ImagegenComplexity,
	type ImagegenQuality,
	ImagegenSettingsKind,
} from "./contract.ts";
import { messages } from "./messages.ts";

import { registerCards } from "./cards.tsx";
import { ImageViewer } from "./shared/roam-media/image-viewer.tsx";

type ImagegenConfig = {
	readonly enabled: boolean;
	readonly access: ImagegenAccess;
	readonly model: ImagegenApiModel;
	readonly quality: ImagegenQuality;
	readonly complexity: ImagegenComplexity;
	readonly codexModel: string;
};
const DEFAULT_CONFIG: ImagegenConfig = DEFAULT_IMAGEGEN_CONFIG;
type ImagegenMakeProps = MakeProps<InputOf<typeof ImagegenSettingsKind>>;

const SETTINGS_FIELDS = [
	"enabled",
	"access",
	"model",
	"quality",
	"complexity",
	"codexModel",
] as const;

export default defineFacet((_host, self) => {
	registerCards(self);
	const page = { title: messages.message("image"), icon: DrawIcon };
	thingMention(self, ImageKind, page);
	thingPage(self, ImageKind, {
		...page,
		views: [
			{
				id: ImageView,
				title: page.title,
				area: "main",
				read: [] as const,
				component: ImageScreen,
			},
		],
	});
	thingPage(self, ImagegenSettingsKind, {
		title: messages.message("kindTitle"),
		icon: DrawIcon,
		views: [],
		configuration: true,
		make: { component: ImagegenMake },
		settings: { component: ImagegenSettings },
	});
	self.contribute(Translations, messages.translations);
});

function useOptionLists() {
	const { t } = useMessages(messages);
	const accessOptions: { value: ImagegenAccess; label: string }[] = [
		{ value: "codex", label: t("accessCodex") },
		{ value: "openai", label: t("accessOpenai") },
	];
	const modelOptions: { value: ImagegenApiModel; label: string }[] = [
		{ value: "gpt-image-2.6-flare", label: t("modelFlare") },
		{ value: "gpt-image-2.6-sunburst", label: t("modelSunburst") },
	];
	const qualityOptions: { value: ImagegenQuality; label: string }[] = [
		{ value: "auto", label: t("qualityAuto") },
		{ value: "low", label: t("qualityLow") },
		{ value: "medium", label: t("qualityMedium") },
		{ value: "high", label: t("qualityHigh") },
		{ value: "xhigh", label: t("qualityXhigh") },
		{ value: "max", label: t("qualityMax") },
	];
	const complexityOptions: { value: ImagegenComplexity; label: string }[] = [
		{ value: "low", label: t("complexityLow") },
		{ value: "medium", label: t("complexityMedium") },
		{ value: "high", label: t("complexityHigh") },
	];
	return {
		t,
		accessOptions,
		modelOptions,
		qualityOptions,
		complexityOptions,
	};
}

function ImagegenMake({ overrides, ...props }: ImagegenMakeProps) {
	return overrides === undefined ? (
		<ImagegenDraft {...props} start={DEFAULT_CONFIG} />
	) : (
		<ImagegenOverride {...props} thing={overrides} />
	);
}

function ImagegenOverride({
	thing,
	...props
}: ImagegenMakeProps & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		ImagegenSettingsKind,
		props.workspace,
		thing,
		SETTINGS_FIELDS,
		(data): ImagegenConfig => ({
			enabled: data.enabled,
			access: data.access,
			model: data.model,
			quality: data.quality,
			complexity: data.complexity,
			codexModel: data.codexModel,
		}),
		DEFAULT_CONFIG,
	);
	return start === undefined ? null : (
		<ImagegenDraft {...props} start={start} />
	);
}

function ImagegenDraft({
	blocked,
	onState,
	prefill,
	start,
}: ImagegenMakeProps & { readonly start: ImagegenConfig }) {
	const { t, accessOptions, modelOptions, qualityOptions, complexityOptions } =
		useOptionLists();
	const [enabled, setEnabled] = useState(prefill?.enabled ?? start.enabled);
	const [access, setAccess] = useState<ImagegenAccess>(
		prefill?.access ?? start.access,
	);
	const [model, setModel] = useState<ImagegenApiModel>(
		prefill?.model ?? start.model,
	);
	const [quality, setQuality] = useState<ImagegenQuality>(
		prefill?.quality ?? start.quality,
	);
	const [complexity, setComplexity] = useState<ImagegenComplexity>(
		prefill?.complexity ?? start.complexity,
	);
	const [codexModel, setCodexModel] = useState(
		prefill?.codexModel ?? start.codexModel,
	);

	useMakeState(
		onState,
		() => ({
			kind: "ready",
			input: {
				enabled,
				access,
				model,
				quality,
				complexity,
				codexModel: codexModel.trim(),
			},
		}),
		[enabled, access, model, quality, complexity, codexModel],
	);

	return (
		<Stack gap="small">
			<RowList>
				<SwitchRow
					checked={enabled}
					description={t("enabledLine")}
					disabled={blocked}
					label={t("enabled")}
					{...(!blocked && { onChange: setEnabled })}
				/>
				<PickRow<ImagegenAccess>
					description={t("accessLine")}
					label={t("access")}
					{...(!blocked && { onPick: setAccess })}
					options={accessOptions}
					presentation="dropdown"
					value={access}
				/>
				{access === "codex" ? (
					blocked ? (
						<ValueRow
							description={t("codexModelLine")}
							label={t("codexModel")}
							value={codexModel || t("codexModelPlaceholder")}
						/>
					) : (
						<InputRow
							description={t("codexModelLine")}
							label={t("codexModel")}
							onChange={setCodexModel}
							placeholder={t("codexModelPlaceholder")}
							value={codexModel}
						/>
					)
				) : (
					<>
						<PickRow<ImagegenApiModel>
							label={t("model")}
							{...(!blocked && { onPick: setModel })}
							options={modelOptions}
							presentation="dropdown"
							value={model}
						/>
						<PickRow<ImagegenQuality>
							label={t("quality")}
							{...(!blocked && { onPick: setQuality })}
							options={qualityOptions}
							presentation="dropdown"
							value={quality}
						/>
						<PickRow<ImagegenComplexity>
							description={t("complexityLine")}
							label={t("complexity")}
							{...(!blocked && { onPick: setComplexity })}
							options={complexityOptions}
							presentation="dropdown"
							value={complexity}
						/>
					</>
				)}
			</RowList>
			{access === "codex" ? <RowNote>{t("codexNote")}</RowNote> : null}
		</Stack>
	);
}

function ImagegenSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof ImagegenSettingsKind>) {
	const { t, accessOptions, modelOptions, qualityOptions, complexityOptions } =
		useOptionLists();
	const readable = held.can.configure;
	const configure = readOnly ? undefined : readable;
	const enabled = useWatch(readable?.enabled);
	const access = useWatch(readable?.access);
	const model = useWatch(readable?.model);
	const quality = useWatch(readable?.quality);
	const complexity = useWatch(readable?.complexity);
	const codexModel = useWatch(readable?.codexModel);

	const enabledAction = useAction(held);
	const accessAction = useAction(held);
	const modelAction = useAction(held);
	const qualityAction = useAction(held);
	const complexityAction = useAction(held);
	const codexModelAction = useAction(held);

	const [codexDraft, setCodexDraft] = useState(codexModel ?? "");
	const [previousModel, setPreviousModel] = useState(codexModel);
	if (previousModel !== codexModel) {
		setPreviousModel(codexModel);
		setCodexDraft(codexModel ?? "");
	}

	if (
		!readable ||
		enabled === undefined ||
		access === undefined ||
		model === undefined ||
		quality === undefined ||
		complexity === undefined ||
		codexModel === undefined
	) {
		return null;
	}

	const saveCodexModel = () => {
		if (!configure) return;
		void codexModelAction.run((ctx) =>
			configure.setCodexModel({ codexModel: codexDraft }, ctx),
		);
	};
	const codexDirty = codexDraft.trim() !== codexModel;
	const error =
		enabledAction.error ??
		accessAction.error ??
		modelAction.error ??
		qualityAction.error ??
		complexityAction.error ??
		codexModelAction.error;

	return (
		<Stack gap="small">
			<RowList>
				<SwitchRow
					checked={enabled}
					description={t("enabledLine")}
					disabled={enabledAction.pending}
					label={t("enabled")}
					{...(configure && {
						onChange: (next) =>
							void enabledAction.run((ctx) =>
								configure.setEnabled({ enabled: next }, ctx),
							),
					})}
				/>
				<PickRow<ImagegenAccess>
					description={t("accessLine")}
					label={t("access")}
					{...(configure && {
						onPick: (next) =>
							void accessAction.run((ctx) =>
								configure.setAccess({ access: next }, ctx),
							),
					})}
					options={accessOptions}
					pending={accessAction.pending}
					presentation="dropdown"
					value={access}
				/>
				{access === "codex" ? (
					configure ? (
						<InputRow
							description={t("codexModelLine")}
							end={
								codexDirty ? (
									<Button
										aria-label="Save Codex model alias"
										density="compact"
										onClick={saveCodexModel}
										pending={codexModelAction.pending}
									>
										<CheckIcon />
									</Button>
								) : undefined
							}
							label={t("codexModel")}
							onChange={setCodexDraft}
							onSubmit={saveCodexModel}
							placeholder={t("codexModelPlaceholder")}
							value={codexDraft}
						/>
					) : (
						<ValueRow
							description={t("codexModelLine")}
							label={t("codexModel")}
							value={codexModel || t("codexModelPlaceholder")}
						/>
					)
				) : (
					<>
						<PickRow<ImagegenApiModel>
							label={t("model")}
							{...(configure && {
								onPick: (next) =>
									void modelAction.run((ctx) =>
										configure.setApi({ model: next, quality, complexity }, ctx),
									),
							})}
							options={modelOptions}
							pending={modelAction.pending}
							presentation="dropdown"
							value={model}
						/>
						<PickRow<ImagegenQuality>
							label={t("quality")}
							{...(configure && {
								onPick: (next) =>
									void qualityAction.run((ctx) =>
										configure.setApi({ model, quality: next, complexity }, ctx),
									),
							})}
							options={qualityOptions}
							pending={qualityAction.pending}
							presentation="dropdown"
							value={quality}
						/>
						<PickRow<ImagegenComplexity>
							description={t("complexityLine")}
							label={t("complexity")}
							{...(configure && {
								onPick: (next) =>
									void complexityAction.run((ctx) =>
										configure.setApi({ model, quality, complexity: next }, ctx),
									),
							})}
							options={complexityOptions}
							pending={complexityAction.pending}
							presentation="dropdown"
							value={complexity}
						/>
					</>
				)}
			</RowList>
			{access === "codex" ? <RowNote>{t("codexNote")}</RowNote> : null}
			{error !== undefined && <ErrorLine text={error} />}
		</Stack>
	);
}

function ImageScreen({ held, thing }: ThingViewProps<typeof ImageKind>) {
	const { t } = useMessages(messages);
	const read = held.can.read;
	const { overlap, error } = useAction(held);
	const [original, setOriginal] = useState<{
		src: string;
		name: string;
		owner: typeof read;
	}>();
	useEffect(() => {
		if (!read) return;
		let active = true;
		void overlap((ctx) => read.readImage({}, ctx)).then((result) => {
			if (!active || result.kind !== "done") return;
			const { format, data } = result.value;
			const mime = format === "svg" ? "image/svg+xml" : "image/" + format;
			setOriginal({
				src: "data:" + mime + ";base64," + data,
				name: thing + "." + format,
				owner: read,
			});
		});
		return () => {
			active = false;
		};
	}, [read, thing, overlap]);
	if (!read || !original || original.owner !== read)
		return error ? <ErrorLine text={error} /> : null;
	return (
		<ImageViewer
			downloadName={original.name}
			labels={{
				image: t("image"),
				zoomOut: t("zoomOut"),
				fit: t("fit"),
				zoomIn: t("zoomIn"),
				download: t("download"),
				failed: t("failed"),
			}}
			src={original.src}
		/>
	);
}
