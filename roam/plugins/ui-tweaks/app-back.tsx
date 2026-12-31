import { IconButton } from "@earendil-works/elanor-react";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { HomeApp } from "@earendil-works/pi-roam/v1/home";
import {
	ArrowBackIcon,
	homePath,
	replaceAddress,
	useMessages,
	usePageView,
	useScreenId,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { pageOf } from "@earendil-works/pi-roam/v1/web/kit";
import { useLayoutEffect } from "react";
import { tweaks } from "./contract.ts";
import { messages } from "./messages.ts";

const backItem = tweaks.id("back-from-plugins");

// Only look back inside this Roam page. The SDK owns history moves, so
// replaceAddress can leave consecutive copies of the destination behind.
function previousPage(here: string): string | undefined {
	const { navigation } = window;
	const current = navigation.currentEntry;
	if (!current) return;
	const entries = navigation.entries();
	for (let i = current.index - 1; i >= 0; i--) {
		const entry = entries[i];
		if (!entry?.sameDocument || !entry.url) return;
		const url = new URL(entry.url);
		const address = pageOf(url.pathname + url.search);
		if (address !== here) return address;
	}
}

// Apply updates can reload the document. Keep the return address only for
// that history entry so a fresh link in the same tab still goes Home.
function savedPage(screen: string): string | undefined {
	try {
		const value = window.sessionStorage.getItem(backItem);
		if (!value?.startsWith(screen + ":")) return;
		const address = value.slice(screen.length + 1);
		if (
			address.startsWith("/") &&
			!address.startsWith("//") &&
			!address.includes("\\")
		)
			return address;
	} catch {
		// Storage can be unavailable in embedded browsers.
	}
}

export function AppBack() {
	const { t } = useMessages(messages);
	const page = usePageView();
	const screen = useScreenId();
	const address = pageOf(window.location.pathname + window.location.search);
	const app = page.kind === "app" ? page.app.id : undefined;
	const show =
		page.kind === "app" &&
		app !== CodingApp &&
		app !== HomeApp &&
		// Feed's thread and actor screens already provide their own Back button.
		!(
			app === "howaboua.feed.app" &&
			(page.piece[0] === "~post" || page.piece[0] === "~profile")
		);

	useLayoutEffect(() => {
		if (!show) return;
		const previous = previousPage(address);
		if (!previous) return;
		try {
			window.sessionStorage.setItem(backItem, screen + ":" + previous);
		} catch {
			// The live history is still available.
		}
	}, [address, screen, show]);

	if (!show) return null;

	function back() {
		const previous = previousPage(address) ?? savedPage(screen);
		replaceAddress(
			previous && previous !== address ? previous : homePath([], HomeApp),
		);
	}

	return (
		<TitleBarItem id={backItem}>
			<IconButton
				aria-label={t("back")}
				density="compact"
				hierarchy="tertiary"
				title={t("back")}
				onClick={back}
			>
				<ArrowBackIcon />
			</IconButton>
		</TitleBarItem>
	);
}
