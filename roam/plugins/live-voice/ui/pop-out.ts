// Chromium's always-on-top window. It needs HTTPS or localhost.
type PictureInPicture = {
	requestWindow(options: {
		width: number;
		height: number;
		disallowReturnToOpener: boolean;
	}): Promise<Window>;
};
const pictureInPicture = (
	window as Window & { documentPictureInPicture?: PictureInPicture }
).documentPictureInPicture;
export const canPopOut = !!pictureInPicture;

export type PopOut = { readonly body: HTMLElement; close(): void };

/** Opens an empty window that looks like Roam. `onClosed` runs only when the user closes it. */
export async function openPopOut(
	onClosed: () => void,
): Promise<PopOut | undefined> {
	const opened = await pictureInPicture
		?.requestWindow({
			width: 320,
			height: 96,
			// The browser's own way back looks the same to us as closing. Ours doesn't.
			disallowReturnToOpener: true,
		})
		.catch(() => undefined);
	if (!opened) return undefined;
	const { document: page } = opened;
	for (const node of document.head.querySelectorAll(
		"style, link[rel=stylesheet]",
	))
		page.head.append(node.cloneNode(true));
	for (const sheet of document.adoptedStyleSheets) {
		const style = page.createElement("style");
		style.textContent = [...sheet.cssRules]
			.map((rule) => rule.cssText)
			.join("\n");
		page.head.append(style);
	}
	// Roam's colours hang on the root element.
	for (const { name, value } of document.documentElement.attributes)
		page.documentElement.setAttribute(name, value);
	page.title = document.title;
	opened.addEventListener("pagehide", onClosed);
	return {
		body: page.body,
		close() {
			opened.removeEventListener("pagehide", onClosed);
			opened.close();
		},
	};
}
