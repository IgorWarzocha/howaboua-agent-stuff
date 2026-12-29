import {
	ImageViewer,
	type ImageViewerItem,
} from "@earendil-works/elanor-react";
import { useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import type { MediaRef } from "../contract.ts";
import { useFeed } from "./context.tsx";
import { getCachedMediaUrl, loadMediaUrl, retainMedia } from "./media-cache.ts";
import { webMessages } from "./messages.ts";
import styles from "./post.module.css";

export function useMediaUrls(media: readonly MediaRef[]) {
	const { api, apiHeld } = useFeed();
	const { overlap } = useAction(apiHeld);
	const [loaded, setUrls] = useState<Readonly<Record<string, string>>>(() => {
		const initial: Record<string, string> = {};
		for (const item of media) {
			const hit = getCachedMediaUrl(item.id);
			if (hit) initial[item.id] = hit;
		}
		return initial;
	});
	const [failed, setFailed] = useState<Readonly<Record<string, boolean>>>({});

	const urls = useMemo(() => {
		const current: Record<string, string> = {};
		for (const { id } of media) {
			const url = loaded[id];
			if (url && url === getCachedMediaUrl(id)) current[id] = url;
		}
		return current;
	}, [media, loaded]);

	useEffect(() => {
		const releases = media.map(({ id }) => retainMedia(id));
		return () => {
			for (const release of releases) release();
		};
	}, [media]);

	useEffect(() => {
		let cancelled = false;
		for (const item of media) {
			if (failed[item.id]) continue;
			if (urls[item.id] && urls[item.id] === getCachedMediaUrl(item.id))
				continue;
			void overlap(async (ctx) => {
				try {
					const url = await loadMediaUrl(item.id, item.mime, () =>
						api.getMedia({ id: item.id }, ctx),
					);
					if (!cancelled) {
						setUrls((prev) =>
							prev[item.id] === url ? prev : { ...prev, [item.id]: url },
						);
					}
				} catch {
					if (!cancelled) {
						setFailed((prev) =>
							prev[item.id] ? prev : { ...prev, [item.id]: true },
						);
					}
				}
			});
		}
		return () => {
			cancelled = true;
		};
	}, [api, media, overlap, urls, failed]);

	return { urls, failed };
}

const isImage = (mime: string) => mime.startsWith("image/");
const isVideo = (mime: string) => mime.startsWith("video/");
const isAudio = (mime: string) => mime.startsWith("audio/");

export function MediaGrid({ media }: { readonly media: readonly MediaRef[] }) {
	const { t } = useMessages(webMessages);
	const { viewer } = useFeed();
	const { urls, failed } = useMediaUrls(media);

	const viewerItems = useMemo<ImageViewerItem[]>(
		() =>
			media
				.filter((item) => isImage(item.mime) && Boolean(urls[item.id]))
				.map((item) => ({
					src: urls[item.id] ?? "",
					alt: item.alt,
					width: item.width ?? 1200,
					height: item.height ?? 900,
					filename: item.id,
				})),
		[media, urls],
	);

	if (media.length === 0) return null;

	return (
		<div className={styles["mediaGrid"]} data-count={Math.min(media.length, 4)}>
			{media.map((item) => {
				const url = urls[item.id];
				const isFailed = failed[item.id];
				if (!url) {
					return (
						<div className={styles["mediaPlaceholder"]} key={item.id}>
							{isFailed ? t("mediaError") : null}
						</div>
					);
				}
				if (isVideo(item.mime)) {
					return (
						<div className={styles["mediaNonImage"]} key={item.id}>
							{/* oxlint-disable-next-line jsx-a11y/media-has-caption */}
							<video
								aria-label={item.alt || item.id}
								className={styles["mediaImg"]}
								controls
								preload="metadata"
								src={url}
							/>
						</div>
					);
				}
				if (isAudio(item.mime)) {
					return (
						<div className={styles["mediaAudio"]} key={item.id}>
							{/* oxlint-disable-next-line jsx-a11y/media-has-caption */}
							<audio
								aria-label={item.alt || item.id}
								controls
								preload="metadata"
								src={url}
							/>
						</div>
					);
				}
				const pictureIndex = viewerItems.findIndex((p) => p.src === url);
				return (
					<ImageViewer.Trigger
						aria-label={item.alt || t("attachImage")}
						className={styles["mediaTile"]}
						handle={viewer}
						index={Math.max(0, pictureIndex)}
						key={item.id}
						pictures={viewerItems}
					>
						<img
							alt={item.alt}
							className={styles["mediaImg"]}
							loading="lazy"
							src={url}
						/>
						{item.alt ? <span className={styles["altBadge"]}>ALT</span> : null}
					</ImageViewer.Trigger>
				);
			})}
		</div>
	);
}
