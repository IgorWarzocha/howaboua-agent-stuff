// Shared zoomable image viewer for Roam image Things (`codex-imagegen`, `grok-tools`).
import { Button } from "@earendil-works/elanor-react";
import { ErrorLine } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";

export type ImageViewerLabels = {
	readonly image: string;
	readonly zoomOut: string;
	readonly fit: string;
	readonly zoomIn: string;
	readonly download: string;
	readonly failed: string;
};

export function ImageViewer({
	src,
	downloadName,
	labels,
}: {
	readonly src: string;
	readonly downloadName: string;
	readonly labels: ImageViewerLabels;
}) {
	const [zoom, setZoom] = useState<number>();
	const [dimensions, setDimensions] = useState<{
		width: number;
		height: number;
	}>();
	const [failed, setFailed] = useState(false);
	const [lastSrc, setLastSrc] = useState(src);
	if (lastSrc !== src) {
		setLastSrc(src);
		setDimensions(undefined);
		setFailed(false);
		setZoom(undefined);
	}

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
					aria-label={labels.zoomOut}
					onClick={() => setZoom(Math.max(25, (zoom ?? 100) - 25))}
				>
					−
				</Button>
				<Button density="compact" onClick={() => setZoom(undefined)}>
					{zoom ? `${zoom}% · ` : ""}
					{labels.fit}
				</Button>
				<Button
					density="compact"
					aria-label={labels.zoomIn}
					onClick={() => setZoom(Math.min(500, (zoom ?? 100) + 25))}
				>
					+
				</Button>
				<a
					style={{ color: "inherit", marginInlineStart: "auto" }}
					download={downloadName}
					href={src}
				>
					{labels.download}
				</a>
			</div>
			<div style={{ flex: 1, overflow: "auto" }}>
				{failed ? (
					<ErrorLine text={labels.failed} />
				) : (
					<img
						alt={labels.image}
						src={src}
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
