import { type RefObject, useLayoutEffect } from "react";
import { parseFrontmatter } from "../markdown.ts";
import styles from "./reader-frontmatter.module.css";

// Roam disallows inline stylesheets. Mark the last frontmatter block so the
// bundled stylesheet can hide the prefix without changing the document.
export function useReaderFrontmatter(
	stage: RefObject<HTMLElement | null>,
	content: string | undefined,
) {
	useLayoutEffect(() => {
		const container = stage.current;
		const marker = styles["boundary"];
		if (!container || !marker || !content?.startsWith("---")) return;
		const source = content.replaceAll("\r\n", "\n");
		const { body, hasFrontmatter } = parseFrontmatter(source);
		if (!hasFrontmatter) return;
		// Elanor counts trailing blank lines as part of the preceding block.
		const end = source.length - body.replace(/^(?:[ \t]*\n)+/, "").length;
		const selector = `[data-markdown-documents-text] [data-markdown-documents-block-end="${end}"]`;
		let boundary: Element | null = null;
		const sync = () => {
			const next = container.querySelector(selector);
			if (next === boundary) return;
			boundary?.classList.remove(marker);
			boundary = next;
			boundary?.classList.add(marker);
		};
		// HostedView loads independently and remounts the reader after editing.
		const observer = new MutationObserver(sync);
		observer.observe(container, {
			childList: true,
			subtree: true,
			attributeFilter: ["data-markdown-documents-block-end"],
		});
		sync();
		return () => {
			observer.disconnect();
			boundary?.classList.remove(marker);
		};
	}, [stage, content]);
}
