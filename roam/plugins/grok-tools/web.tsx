import { Button, Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	DrawIcon,
	ErrorLine,
	thingPage,
	type ThingViewProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	entryRenderer,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { registerSettings } from "./grok-settings.tsx";
import {
	HostedResultsEntry,
	ImageKind,
	ImageView,
	resultsMessages,
} from "./images.ts";
import { sourceUrl } from "./shared/results.ts";

export default defineFacet((_host, self) => {
	registerSettings(self);
	self.contribute(Translations, resultsMessages.translations);
	const title = resultsMessages.message("image");
	thingPage(self, ImageKind, {
		title,
		icon: DrawIcon,
		views: [
			{
				id: ImageView,
				title,
				area: "main",
				read: [] as const,
				component: ImageScreen,
			},
		],
	});
	entryRenderer(self, HostedResultsEntry, function Results({ entry }) {
		const side = useSessionSide();
		const { t } = useMessages(resultsMessages);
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
function ImageScreen({ held, thing }: ThingViewProps<typeof ImageKind>) {
	const { t } = useMessages(resultsMessages);
	const read = held.can.read;
	const { overlap, error } = useAction(held);
	const [original, setOriginal] = useState<{
		src: string;
		name: string;
		owner: typeof read;
	}>();
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		if (!read) return;
		let active = true;
		void overlap((ctx) => read.readImage({}, ctx)).then((result) => {
			if (!active || result.kind !== "done") return;
			const { format, data } = result.value;
			setFailed(false);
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
		<div
			style={{
				height: "100%",
				display: "flex",
				flexDirection: "column",
				padding: 8,
				gap: 8,
			}}
		>
			<a href={original.src} download={original.name}>
				{t("download")}
			</a>
			{failed ? (
				<ErrorLine text={t("failed")} />
			) : (
				<img
					style={{ minHeight: 0, objectFit: "contain", maxWidth: "100%" }}
					src={original.src}
					alt={t("image")}
					onError={() => setFailed(true)}
				/>
			)}
		</div>
	);
}
