import { IconButton } from "@earendil-works/elanor-react";
import {
	collectedByKey,
	defineFacet,
	Translations,
} from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	interfaceHeading,
	LayersIcon,
	navigate,
	pageHold,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef } from "react";
import { PageContextMenu } from "./context-menu.tsx";
import { ContextMenuActions, tweaks } from "./contract.ts";
import { QuoteTarget } from "./conversation.ts";
import { messages } from "./messages.ts";
import { PluginSettings } from "./shared/roam-settings-group/group.ts";

const PLUGINS = "pi.chrome.plugins";
const FROM_KEY = tweaks.id("back-from-plugins");

function readFrom(): string | undefined {
	try {
		const saved = window.sessionStorage.getItem(FROM_KEY);
		return saved && saved.startsWith("/") && !saved.startsWith("//")
			? saved
			: undefined;
	} catch {
		return undefined;
	}
}

function writeFrom(address: string) {
	try {
		window.sessionStorage.setItem(FROM_KEY, address);
	} catch {
		// Sandboxed tabs can block sessionStorage; fall back to the in-memory ref.
	}
}

/** The Plugins page only offers Home. This goes back to the chat it was opened from. */
function BackFromPlugins() {
	const { t } = useMessages(messages);
	// Re-renders with each page. The address keeps what the route leaves out.
	useRoute();
	const { pathname, search } = window.location;
	const query = new URLSearchParams(search);
	query.delete("modal");
	const here = query.get("app") === PLUGINS;
	const address = pathname + (query.size ? "?" + query : "");
	const from = useRef<string>(undefined);
	useEffect(() => {
		if (here) return;
		from.current = address;
		writeFrom(address);
	}, [address, here]);
	return here ? (
		<TitleBarItem id={tweaks.id("back-from-plugins")}>
			<IconButton
				aria-label={t("back")}
				density="compact"
				hierarchy="tertiary"
				title={t("back")}
				// Opened directly: there is no chat to go back to.
				onClick={() => navigate(from.current ?? readFrom() ?? "/")}
			>
				<ArrowBackIcon />
			</IconButton>
		</TitleBarItem>
	) : null;
}

export default defineFacet((host, self) => {
	host.serve(ContextMenuActions, {
		compose(table, { report }) {
			const actions = collectedByKey(table, (action) => action.id, report);
			return Array.from(actions.values(), ({ value }) => value).sort(
				(a, b) => a.order - b.order || a.id.localeCompare(b.id),
			);
		},
	});
	self.contribute(Translations, messages.translations);
	interfaceHeading(self, PluginSettings, {
		title: messages.message("pluginSettings"),
		icon: LayersIcon,
	});
	composerPart(self, {
		part: tweaks.id("quote-selection"),
		slot: "below",
		component: QuoteTarget,
	});
	pageHold(self, BackFromPlugins);
	pageHold(self, PageContextMenu);
});
