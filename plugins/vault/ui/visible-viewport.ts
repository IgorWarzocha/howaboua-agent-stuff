import { useLayoutEffect, type RefObject } from "react";

// The keyboard can shrink the visual viewport without resizing the page or its dialogs.
export function useDialogViewport(
	dialog: RefObject<HTMLDialogElement | null>,
	open: boolean,
) {
	useLayoutEffect(() => {
		const viewport = window.visualViewport;
		const element = dialog.current;
		if (!open || !element || !viewport) return;
		const place = () => {
			const height = viewport.height;
			element.style.setProperty(
				"--visible-top",
				viewport.offsetTop + Math.min(40, height * 0.06) + "px",
			);
			element.style.setProperty("--visible-height", height * 0.88 + "px");
		};
		place();
		viewport.addEventListener("resize", place);
		viewport.addEventListener("scroll", place);
		return () => {
			viewport.removeEventListener("resize", place);
			viewport.removeEventListener("scroll", place);
		};
	}, [dialog, open]);
}

function revealSelection(editor: Element) {
	const shadow = editor.shadowRoot;
	const selection = document.getSelection();
	if (!selection || !shadow?.activeElement) return;
	const range = selection.getComposedRanges?.({ shadowRoots: [shadow] })[0];
	if (!range) return;
	const node =
		selection.direction === "backward"
			? range.startContainer
			: range.endContainer;
	if (node.getRootNode() !== shadow) return;
	node.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function useVaultViewport(shell: RefObject<HTMLElement | null>) {
	useLayoutEffect(() => {
		const element = shell.current;
		if (!element) return;
		const viewport = window.visualViewport;
		let frame = 0;
		const resize = () => {
			if (
				viewport &&
				viewport.scale === 1 &&
				viewport.height < document.documentElement.clientHeight
			) {
				const bottom = viewport.offsetTop + viewport.height;
				element.style.maxBlockSize =
					Math.max(0, bottom - element.getBoundingClientRect().top) + "px";
			} else element.style.removeProperty("max-block-size");
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				const focused = document.activeElement;
				if (!focused || !element.contains(focused)) return;
				if (focused.matches("[data-text-editor]")) revealSelection(focused);
				else if (focused instanceof HTMLInputElement)
					focused.scrollIntoView({ block: "nearest" });
			});
		};
		const observer = new ResizeObserver(resize);
		observer.observe(element);
		viewport?.addEventListener("resize", resize);
		viewport?.addEventListener("scroll", resize);
		return () => {
			observer.disconnect();
			cancelAnimationFrame(frame);
			viewport?.removeEventListener("resize", resize);
			viewport?.removeEventListener("scroll", resize);
		};
	}, [shell]);
}
