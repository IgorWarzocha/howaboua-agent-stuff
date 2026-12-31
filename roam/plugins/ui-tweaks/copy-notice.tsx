import { Notice } from "@earendil-works/elanor-react";
import { CheckIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./menu.module.css";

// Only a browser copy event reaches Roam's clipboard handlers. They supply
// the full file paths and the private paste format that recreates chips.
function copyWithChips(range: Range) {
	const selection = window.getSelection();
	if (
		!selection ||
		range.collapsed ||
		!range.commonAncestorContainer.isConnected
	)
		return false;
	const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
	// Anchor the trailing text itself. Roam temporarily inserts a marker
	// before each chip, which can shift a paragraph-relative end offset.
	const last = range.endContainer.childNodes[range.endOffset - 1];
	if (last instanceof Text) range.setEnd(last, last.length);
	try {
		selection.removeAllRanges();
		selection.addRange(range);
		return document.execCommand("copy");
	} finally {
		selection.removeAllRanges();
		if (anchorNode?.isConnected && focusNode?.isConnected)
			selection.setBaseAndExtent(
				anchorNode,
				anchorOffset,
				focusNode,
				focusOffset,
			);
	}
}

export function useMenuCopy() {
	const { t } = useMessages(messages);
	const [result, setResult] = useState<{ ok: boolean }>();
	const copy = useCallback(async (value: string, rich?: Range) => {
		try {
			if (rich) {
				setResult({ ok: copyWithChips(rich) });
				return;
			}
			await navigator.clipboard.writeText(value);
			setResult({ ok: true });
		} catch {
			setResult({ ok: false });
		}
	}, []);
	useEffect(() => {
		if (!result) return;
		const timer = setTimeout(
			() => setResult(undefined),
			result.ok ? 1500 : 4000,
		);
		return () => clearTimeout(timer);
	}, [result]);
	const notice = result ? (
		<Notice.Root
			className={styles["copy"]}
			semantic={result.ok ? "information" : "negative"}
			data-ui-tweaks-copy=""
		>
			<Notice.Icon>{result.ok ? <CheckIcon /> : undefined}</Notice.Icon>
			<Notice.Title>{result.ok ? t("copied") : t("copyFailed")}</Notice.Title>
		</Notice.Root>
	) : null;
	return { copy, notice };
}
