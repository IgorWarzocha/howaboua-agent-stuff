import { library } from "@openuidev/intelligent-ui-library";
import type { ComponentRenderer } from "@openuidev/react-lang";
import { useState } from "react";
import type { CardImage } from "../frame-messages.ts";

// One show per sealed document. Only this frame owns these URLs, never card state.
const urls = new Map<string, string>();

export function loadImages(images: readonly CardImage[]) {
	for (const { alias, bytes, mime } of images) {
		const blob = new Blob([bytes.slice()], { type: mime });
		urls.set(alias, URL.createObjectURL(blob));
	}
	addEventListener("pagehide", (event) => {
		if (event.persisted) return;
		for (const url of urls.values()) URL.revokeObjectURL(url);
		urls.clear();
	});
}

const radii = {
	sm: "var(--openui-intelligent-radius-sm, 6px)",
	md: "var(--openui-intelligent-radius-md, 10px)",
	lg: "var(--openui-intelligent-radius-lg, 12px)",
	xl: "var(--openui-intelligent-radius-xl, 14px)",
	full: "999px",
};

type ImageProps = {
	src: string;
	alt?: string;
	aspectRatio?: number;
	radius?: keyof typeof radii | number;
	fit?: "contain" | "cover";
};

// OpenUI's Photo accepts network and data URLs, but not frame-local blob URLs.
const Attachment: ComponentRenderer<ImageProps> = ({ props }) => {
	const {
		src,
		alt = "",
		aspectRatio = 1.5,
		radius = "lg",
		fit = "cover",
	} = props;
	const url = urls.get(src);
	const [failed, setFailed] = useState<string>();
	if (!url || failed === url)
		return <span>Image unavailable{alt ? ": " + alt : ""}</span>;
	return (
		<img
			key={url}
			src={url}
			alt={alt}
			onError={() => setFailed(url)}
			style={{
				display: "block",
				width: "100%",
				minWidth: 0,
				aspectRatio: aspectRatio >= 0.2 && aspectRatio <= 5 ? aspectRatio : 1.5,
				objectFit: fit,
				borderRadius: typeof radius === "number" ? radius : radii[radius],
			}}
		/>
	);
};

const image = library.components["Image"];
if (!image) throw new Error("OpenUI has no Image component");
const Photo = image.component;

// Stored cards can carry inline images. Keep OpenUI's rendering for those only.
const CardImageView: ComponentRenderer<ImageProps> = (input) =>
	/^\s*data:/i.test(input.props.src) ? (
		<Photo {...input} />
	) : (
		<Attachment {...input} />
	);

export const cardLibrary = {
	...library,
	components: {
		...library.components,
		Image: { ...image, component: CardImageView },
	},
};
