import {
	ImageViewer,
	type ImageViewerItem,
} from "@earendil-works/elanor-react";
import {
	CloseIcon,
	OpenInNewIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import type {
	LinkAttachment,
	LinkPreview,
	LinkPreviewMedia,
	MediaRef,
} from "../contract.ts";
import { useFeed } from "./context.tsx";
import { formatRelativeTime, safeExternalUrl } from "./format.ts";
import { useMediaUrls } from "./media-grid.tsx";
import { webMessages } from "./messages.ts";
import { TipIconButton } from "./tooltip-button.tsx";
import styles from "./post.module.css";

const X_COLLAPSE_CHARS = 520;

function collectMediaRefs(preview: LinkPreview): MediaRef[] {
	const refs: MediaRef[] = [];
	if (preview.authorAvatar) refs.push(preview.authorAvatar);
	for (const item of preview.media ?? []) {
		if (item.media) refs.push(item.media);
	}
	for (const item of preview.quote?.media ?? []) {
		if (item.media) refs.push(item.media);
	}
	return refs;
}

function PreviewMediaGrid({
	items,
	urls,
}: {
	readonly items: readonly LinkPreviewMedia[];
	readonly urls: Readonly<Record<string, string>>;
}) {
	const { t } = useMessages(webMessages);
	const { viewer } = useFeed();

	const resolved = useMemo(
		() =>
			items.map((item, idx) => {
				const cachedUrl = item.media ? urls[item.media.id] : undefined;
				const imageSrc =
					item.kind === "image"
						? (cachedUrl ?? safeExternalUrl(item.url) ?? undefined)
						: undefined;
				const videoSrc =
					item.kind !== "image"
						? (safeExternalUrl(item.url) ?? undefined)
						: undefined;
				return {
					item,
					key: item.media?.id ?? item.url ?? `m-${idx}`,
					imageSrc,
					videoSrc,
					posterUrl: item.kind !== "image" ? cachedUrl : undefined,
				};
			}),
		[items, urls],
	);

	const viewerItems = useMemo<ImageViewerItem[]>(
		() =>
			resolved
				.filter((r): r is typeof r & { readonly imageSrc: string } =>
					Boolean(r.imageSrc),
				)
				.map((r) => ({
					src: r.imageSrc,
					alt: r.item.alt ?? "",
					width: r.item.width ?? 1200,
					height: r.item.height ?? 900,
					filename: r.key,
				})),
		[resolved],
	);

	if (resolved.length === 0) return null;

	return (
		<div
			className={styles["previewMediaGrid"]}
			data-count={Math.min(resolved.length, 4)}
		>
			{resolved.map(({ item, key, imageSrc, videoSrc, posterUrl }) => {
				if (item.kind !== "image" && videoSrc) {
					const isGif = item.kind === "gif";
					return (
						<div className={styles["previewVideoWrap"]} key={key}>
							{/* oxlint-disable-next-line jsx-a11y/media-has-caption */}
							<video
								aria-label={item.alt || "Embedded video"}
								autoPlay={isGif}
								className={styles["previewVideo"]}
								controls={!isGif}
								loop={isGif}
								muted={isGif}
								playsInline
								poster={posterUrl}
								preload="metadata"
								src={videoSrc}
							/>
							{isGif ? <span className={styles["gifBadge"]}>GIF</span> : null}
						</div>
					);
				}
				if (!imageSrc) {
					return <div className={styles["mediaPlaceholder"]} key={key} />;
				}
				const pictureIndex = viewerItems.findIndex((p) => p.src === imageSrc);
				return (
					<ImageViewer.Trigger
						aria-label={item.alt || t("attachImage")}
						className={styles["mediaTile"]}
						handle={viewer}
						index={Math.max(0, pictureIndex)}
						key={key}
						pictures={viewerItems}
					>
						<img
							alt={item.alt ?? ""}
							className={styles["mediaImg"]}
							loading="lazy"
							src={imageSrc}
						/>
						{item.alt ? <span className={styles["altBadge"]}>ALT</span> : null}
					</ImageViewer.Trigger>
				);
			})}
		</div>
	);
}

export function LinkPreviewCard({
	preview,
	onDismiss,
}: {
	readonly preview: LinkPreview;
	readonly onDismiss?: () => void;
}) {
	const { t } = useMessages(webMessages);
	const [expanded, setExpanded] = useState(false);
	const refs = useMemo(() => collectMediaRefs(preview), [preview]);
	const { urls } = useMediaUrls(refs);
	const safeUrl = safeExternalUrl(preview.url);

	const dismissBtn = onDismiss ? (
		<TipIconButton
			className={styles["previewDismissBtn"]}
			label={t("removePreview")}
			onClick={(event) => {
				event.stopPropagation();
				onDismiss();
			}}
		>
			<CloseIcon />
		</TipIconButton>
	) : null;

	if (preview.kind === "x") {
		const avatarUrl = preview.authorAvatar
			? urls[preview.authorAvatar.id]
			: undefined;
		const fullText = preview.text ?? "";
		const isLong = fullText.length > X_COLLAPSE_CHARS && !expanded;
		const shownText = isLong
			? `${fullText.slice(0, X_COLLAPSE_CHARS).trimEnd()}…`
			: fullText;
		const initials = (preview.authorName || preview.authorHandle || "X")
			.slice(0, 2)
			.toUpperCase();

		return (
			<div className={styles["xCard"]}>
				<header className={styles["xCardHeader"]}>
					{avatarUrl ? (
						<img
							alt={preview.authorName ?? ""}
							className={styles["xAvatar"]}
							loading="lazy"
							src={avatarUrl}
						/>
					) : (
						<span className={styles["xAvatarFallback"]}>{initials}</span>
					)}
					<div className={styles["xAuthorMeta"]}>
						<span className={styles["xAuthorRow"]}>
							<span className={styles["xAuthorName"]}>
								{preview.authorName || preview.authorHandle || "X"}
							</span>
							{preview.authorHandle ? (
								<span className={styles["xAuthorHandle"]}>
									@{preview.authorHandle}
								</span>
							) : null}
							{preview.publishedAt ? (
								<>
									<span className={styles["dot"]}>·</span>
									<span className={styles["xAuthorHandle"]}>
										{formatRelativeTime(preview.publishedAt)}
									</span>
								</>
							) : null}
						</span>
					</div>
					<div className={styles["xCardActions"]}>
						{safeUrl ? (
							<a
								aria-label={t("openOriginal")}
								className={styles["xOpenLink"]}
								href={safeUrl}
								rel="noreferrer"
								target="_blank"
								title={t("openOriginal")}
							>
								<OpenInNewIcon />
							</a>
						) : null}
						{dismissBtn}
					</div>
				</header>

				{preview.title ? (
					<div className={styles["xCardTitle"]}>{preview.title}</div>
				) : null}

				{shownText ? (
					<div className={styles["xCardBody"]}>
						{shownText}
						{fullText.length > X_COLLAPSE_CHARS ? (
							<button
								className={styles["showMoreBtn"]}
								onClick={() => setExpanded((v) => !v)}
								type="button"
							>
								{expanded ? t("showLess") : t("showMore")}
							</button>
						) : null}
					</div>
				) : null}

				{preview.media && preview.media.length > 0 ? (
					<PreviewMediaGrid items={preview.media} urls={urls} />
				) : null}

				{preview.quote ? (
					<div className={styles["xQuoteBox"]}>
						<div className={styles["xQuoteHead"]}>
							<span className={styles["xAuthorName"]}>
								{preview.quote.authorName}
							</span>
							{preview.quote.authorHandle ? (
								<span className={styles["xAuthorHandle"]}>
									@{preview.quote.authorHandle}
								</span>
							) : null}
						</div>
						{preview.quote.text ? (
							<div className={styles["xQuoteText"]}>{preview.quote.text}</div>
						) : null}
						{preview.quote.media && preview.quote.media.length > 0 ? (
							<PreviewMediaGrid items={preview.quote.media} urls={urls} />
						) : null}
					</div>
				) : null}
			</div>
		);
	}

	// Standard web / article OpenGraph card.
	const heroMedia = preview.media?.[0];
	const heroSrc = heroMedia?.media
		? urls[heroMedia.media.id]
		: safeExternalUrl(heroMedia?.url);

	return (
		<div className={styles["webCardWrap"]}>
			<a
				className={styles["webCard"]}
				href={safeUrl ?? "#"}
				rel="noreferrer"
				target="_blank"
			>
				{heroSrc ? (
					<img
						alt={preview.title ?? ""}
						className={styles["webCardImage"]}
						loading="lazy"
						src={heroSrc}
					/>
				) : null}
				<div className={styles["webCardBody"]}>
					{preview.site ? (
						<span className={styles["webCardSite"]}>
							{preview.site}
							{preview.authorName ? ` · ${preview.authorName}` : ""}
						</span>
					) : null}
					{preview.title ? (
						<span className={styles["webCardTitle"]}>{preview.title}</span>
					) : null}
					{preview.text ? (
						<span className={styles["webCardDesc"]}>{preview.text}</span>
					) : null}
				</div>
			</a>
			{dismissBtn ? (
				<div className={styles["webCardDismiss"]}>{dismissBtn}</div>
			) : null}
		</div>
	);
}

export function LinkPreviewCards({
	links,
}: {
	readonly links: readonly LinkAttachment[];
}) {
	const previews = links.flatMap((link) =>
		link.preview ? [link.preview] : [],
	);
	if (previews.length === 0) return null;
	return (
		<div className={styles["previewStack"]}>
			{previews.map((preview, idx) => (
				<LinkPreviewCard key={`${preview.url}-${idx}`} preview={preview} />
			))}
		</div>
	);
}

/** True when the post text is strictly the bare URL of one of its previewed links. */
export function isBarePreviewUrl(
	text: string,
	links: readonly LinkAttachment[],
): boolean {
	const trimmed = text.trim();
	if (!trimmed || /\s/.test(trimmed)) return false;
	const normalize = (u: string) =>
		u
			.trim()
			.replace(/^https?:\/\/(?:www\.|mobile\.)?/i, "")
			.replace(
				/^(?:fxtwitter|vxtwitter|fixupx|fixvx|twitter)\.com\//i,
				"x.com/",
			)
			.replace(/\/+$/, "");
	const normText = normalize(trimmed);
	return links.some((link) => {
		if (!link.preview) return false;
		const targets = [link.url, link.preview.url].filter(Boolean) as string[];
		return targets.some((u) => {
			const normU = normalize(u);
			return normText === normU || normText.startsWith(`${normU}?`);
		});
	});
}
