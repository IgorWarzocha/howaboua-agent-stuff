// Web facet of howaboua.imagegen: Image viewer, settings and translations.

import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	DrawIcon,
	ErrorLine,
	InputRow,
	PickRow,
	RowList,
	RowNote,
	SwitchRow,
	type ThingViewProps,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { useEffect, useState } from "react";
import {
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
		settings: { component: ImagegenSettings },
	});
	self.contribute(Translations, messages.translations);
});

function ImagegenSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof ImagegenSettingsKind>) {
	const { t } = useMessages(messages);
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
					onChange={
						configure
							? (next) =>
									void enabledAction.run((ctx) =>
										configure.setEnabled({ enabled: next }, ctx),
									)
							: undefined
					}
				/>
				<PickRow
					description={t("accessLine")}
					label={t("access")}
					onPick={
						configure
							? (next) =>
									void accessAction.run((ctx) =>
										configure.setAccess({ access: next }, ctx),
									)
							: undefined
					}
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
						<PickRow
							label={t("model")}
							onPick={
								configure
									? (next) =>
											void modelAction.run((ctx) =>
												configure.setApi(
													{ model: next, quality, complexity },
													ctx,
												),
											)
									: undefined
							}
							options={modelOptions}
							pending={modelAction.pending}
							presentation="dropdown"
							value={model}
						/>
						<PickRow
							label={t("quality")}
							onPick={
								configure
									? (next) =>
											void qualityAction.run((ctx) =>
												configure.setApi(
													{ model, quality: next, complexity },
													ctx,
												),
											)
									: undefined
							}
							options={qualityOptions}
							pending={qualityAction.pending}
							presentation="dropdown"
							value={quality}
						/>
						<PickRow
							description={t("complexityLine")}
							label={t("complexity")}
							onPick={
								configure
									? (next) =>
											void complexityAction.run((ctx) =>
												configure.setApi(
													{ model, quality, complexity: next },
													ctx,
												),
											)
									: undefined
							}
							options={complexityOptions}
							pending={complexityAction.pending}
							presentation="dropdown"
							value={complexity}
						/>
					</>
				)}
			</RowList>
			{access === "codex" ? <RowNote>{t("codexNote")}</RowNote> : null}
			<ErrorLine text={error} />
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
	const [zoom, setZoom] = useState<number>();
	const [dimensions, setDimensions] = useState<{
		width: number;
		height: number;
	}>();
	const [failed, setFailed] = useState(false);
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
			setDimensions(undefined);
			setFailed(false);
			setZoom(undefined);
		});
		return () => {
			active = false;
		};
	}, [read, thing, overlap]);
	if (!read || !original || original.owner !== read)
		return error ? <ErrorLine text={error} /> : null;
	return (
		<div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: 8,
					padding: 8,
					flexWrap: "wrap",
				}}
			>
				{dimensions ? (
					<span>
						{dimensions.width} × {dimensions.height}
					</span>
				) : null}
				<Button
					density="compact"
					aria-label={t("zoomOut")}
					onClick={() => setZoom(Math.max(25, (zoom ?? 100) - 25))}
				>
					−
				</Button>
				<Button density="compact" onClick={() => setZoom(undefined)}>
					{zoom ? zoom + "% · " : ""}
					{t("fit")}
				</Button>
				<Button
					density="compact"
					aria-label={t("zoomIn")}
					onClick={() => setZoom(Math.min(500, (zoom ?? 100) + 25))}
				>
					+
				</Button>
				<a
					style={{ color: "inherit", marginInlineStart: "auto" }}
					download={original.name}
					href={original.src}
				>
					{t("download")}
				</a>
			</div>
			<div style={{ flex: 1, overflow: "auto" }}>
				{failed ? (
					<ErrorLine text={t("failed")} />
				) : (
					<img
						alt={t("image")}
						src={original.src}
						onLoad={({ currentTarget }) =>
							setDimensions({
								width: currentTarget.naturalWidth,
								height: currentTarget.naturalHeight,
							})
						}
						onError={() => setFailed(true)}
						style={{
							display: "block",
							objectFit: "contain",
							width:
								zoom && dimensions ? (dimensions.width * zoom) / 100 : "100%",
							height: zoom ? "auto" : "100%",
							maxWidth: "none",
							margin: "auto",
						}}
					/>
				)}
			</div>
		</div>
	);
}
