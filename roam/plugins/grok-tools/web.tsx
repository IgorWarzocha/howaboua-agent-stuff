import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import {
	DrawIcon,
	ErrorLine,
	RowNote,
	thingPage,
	type ThingViewProps,
	useAction,
	useMessages,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import {
	ShareParts,
	type SharePartProps,
} from "@earendil-works/pi-roam/v1/web/things";
import {
	entryRenderer,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { GrokKind } from "./contract.ts";
import { registerSettings } from "./grok-settings.tsx";
import { HostedResultsEntry, ImageKind, ImageView } from "./images.ts";
import { messages } from "./messages.ts";
import { grokPlugin } from "./plugin.ts";
import { ImageViewer } from "./shared/roam-media/image-viewer.tsx";
import { sourceUrl } from "./shared/results.ts";

export default defineFacet((_host, self) => {
	registerSettings(self);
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
	self.contribute(ShareParts, [
		{
			slot: "share",
			part: grokPlugin.id("share"),
			order: 26,
			component: GrokShareNote,
		},
		{
			slot: "invite",
			part: grokPlugin.id("invite"),
			order: 26,
			component: GrokShareNote,
		},
	]);
	entryRenderer(self, HostedResultsEntry, function Results({ entry }) {
		const side = useSessionSide();
		const { t } = useMessages(messages);
		const sources = entry.data.sources
			.map(sourceUrl)
			.filter((url) => url !== undefined);
		return (
			<Stack align="start" gap="xxSmall">
				{entry.data.images.map((image, index) =>
					"error" in image ? (
						<ErrorLine key={index} text={image.error} />
					) : (
						<Button
							key={image.id}
							density="compact"
							disabled={!side}
							onClick={() => side?.open(image.id)}
						>
							{t("open")} {index + 1}
						</Button>
					),
				)}
				{sources.length > 0 && (
					<details style={{ maxWidth: "100%", overflowWrap: "anywhere" }}>
						<summary>
							{t("sources")} ({sources.length})
						</summary>
						{sources.map((url) => (
							<div key={url}>
								<a href={url} target="_blank" rel="noreferrer">
									{url}
								</a>
							</div>
						))}
					</details>
				)}
			</Stack>
		);
	});
});

function GrokShareNote({ workspace, thing }: SharePartProps) {
	const { t } = useMessages(messages);
	const listed = useThings(workspace, { kind: GrokKind });
	if (listed.kind !== "ready") return null;
	const applies =
		thing !== undefined
			? listed.rows.some((row) => row.thing === thing)
			: listed.rows.some((row) => row.available && !row.hidden);
	return applies ? <RowNote>{t("shareWarning")}</RowNote> : null;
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
			setOriginal({
				owner: read,
				name: thing + "." + format,
				src:
					"data:image/" +
					(format === "jpg" ? "jpeg" : format) +
					";base64," +
					data,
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
