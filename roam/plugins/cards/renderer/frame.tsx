// Draws one card in its sealed page. Built into shared/card-renderer.txt with everything it needs.
import { ThemeProvider } from "@openuidev/intelligent-ui-library";
import { type ActionEvent, Renderer } from "@openuidev/react-lang";
import { Component, type ReactNode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type {
	CardState,
	CardTheme,
	FromFrame,
	ToFrame,
} from "../frame-messages.ts";
import { answerText } from "./answer.ts";
import { cardLibrary, loadImages } from "./images.tsx";
import { parseCard } from "./parser.ts";
import { openUiTheme } from "./theme.ts";

/** The library sets its own font and round buttons in places a theme doesn't reach. */
const look = ({ font, radius }: CardTheme) => `
body { font-family: ${font}; }
body :not(code, pre, pre *, .katex, .katex *) { font-family: inherit !important; }
.openui-button:not([aria-label]) { border-radius: ${radius} !important; }
[data-radix-popper-content-wrapper] > * {
	max-width: calc(100vw - 20px) !important;
	min-width: min(var(--radix-select-trigger-width), calc(100vw - 20px)) !important;
}`;

/** Room below the field for its open menu or calendar, which can't leave the page. */
const MENU_HEIGHT = 340;
const place = document.getElementById("card") as HTMLElement;
const post = (message: FromFrame) => parent.postMessage(message, "*");

function Card({ card, state }: { card: string; state: CardState }) {
	const now = useRef(state);
	const start = useRef(parseCard(card).stateDeclarations);
	const act = ({ type, params, humanFriendlyMessage }: ActionEvent) => {
		if (type === "open_url") post({ kind: "open", url: String(params["url"]) });
		else if (type === "continue_conversation")
			post({
				kind: "say",
				text: answerText(
					humanFriendlyMessage,
					card,
					now.current,
					start.current,
				),
			});
	};
	return (
		<Renderer
			initialState={state}
			library={cardLibrary}
			onAction={act}
			onStateUpdate={(next) => {
				now.current = next;
				post({ kind: "state", state: next });
			}}
			response={card}
		/>
	);
}

class Guarded extends Component<{ children: ReactNode }> {
	override state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	override componentDidCatch(error: Error) {
		post({ kind: "failed", error: error.message });
	}
	override render() {
		return this.state.failed ? null : this.props.children;
	}
}

function Page({ shown }: { shown: Extract<ToFrame, { kind: "show" }> }) {
	const [theme, setTheme] = useState<CardTheme>(shown.theme);
	useEffect(() => {
		const receive = ({ data, source }: MessageEvent<ToFrame>) => {
			if (source === parent && data.kind === "theme") setTheme(data.theme);
		};
		addEventListener("message", receive);
		return () => removeEventListener("message", receive);
	}, []);
	const mode = theme.dark ? "dark" : "light";
	useEffect(() => {
		document.documentElement.style.colorScheme = mode;
	}, [mode]);
	const colors = openUiTheme(theme);
	return (
		<ThemeProvider darkTheme={colors} lightTheme={colors} mode={mode}>
			<style>{theme.faces + look(theme)}</style>
			<Guarded>
				<Card card={shown.card} state={shown.state ?? {}} />
			</Guarded>
		</ThemeProvider>
	);
}

/** Menus and calendars are drawn beside the card, at the end of the page. */
const menuOpen = () =>
	[...document.body.children].some(
		(element) =>
			element !== place &&
			element.tagName !== "SCRIPT" &&
			element.querySelector("[role=listbox], [role=dialog], [role=grid]"),
	);

function reportSize() {
	let height = place.getBoundingClientRect().height;
	if (menuOpen()) {
		const field = place.querySelector("[aria-expanded=true]");
		const below = field?.getBoundingClientRect().bottom ?? 0;
		height = Math.max(height, below + MENU_HEIGHT);
	}
	post({ kind: "size", height: Math.ceil(height) });
}

// A dropdown closes when its window resizes, which making room for it does. Moving it is enough, and it does that when
// something scrolls.
addEventListener("resize", (event) => {
	if (!menuOpen()) return;
	event.stopImmediatePropagation();
	dispatchEvent(new Event("scroll"));
});
addEventListener("message", function show({ data, source }) {
	const message = data as ToFrame;
	if (source !== parent || message.kind !== "show") return;
	removeEventListener("message", show);
	const { images, ...shown } = message;
	if (images?.length) loadImages(images);
	new ResizeObserver(reportSize).observe(place);
	new MutationObserver(reportSize).observe(document.body, { childList: true });
	createRoot(place).render(<Page shown={shown} />);
});
// The sealed page can't open windows. Roam's page can, after a click.
addEventListener("click", (event) => {
	const link = (event.target as Element).closest?.("a[href]");
	if (!(link instanceof HTMLAnchorElement)) return;
	event.preventDefault();
	post({ kind: "open", url: link.href });
});
post({ kind: "ready" });
