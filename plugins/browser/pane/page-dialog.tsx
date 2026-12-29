import { Button } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { PageDialog as Dialog } from "../contract.ts";
import { messages } from "../messages.ts";
import type { PaneControls } from "./browser-pane.tsx";
import styles from "./browser.module.css";

/** What the page asks. It does nothing else until someone answers. */
export function PageDialog({
	tabId,
	mine,
	dialog: { type, message, value },
	control,
	run,
}: PaneControls & {
	tabId: string;
	/** The person brought it up. Otherwise it must not catch what they are typing elsewhere. */
	mine: boolean;
	dialog: Dialog;
}) {
	const { t } = useMessages(messages);
	const [text, setText] = useState(value);
	const leaving = type === "beforeunload";
	const answer = (accept: boolean) =>
		control &&
		run(() =>
			control.answerDialog(
				{ tabId, accept, ...(accept && type === "prompt" && { text }) },
				BACKGROUND_CONTEXT,
			),
		);
	const form = useRef<HTMLFormElement>(null);
	const refuse = useEffectEvent((e: KeyboardEvent) => {
		if (e.key === "Escape") answer(false);
	});
	useEffect(() => {
		const element = form.current;
		if (!element) return;
		if (mine)
			element.querySelector<HTMLElement>("input, [type=submit]")?.focus();
		const onKey = (e: KeyboardEvent) => refuse(e);
		element.addEventListener("keydown", onKey);
		return () => element.removeEventListener("keydown", onKey);
	}, [mine]);
	return (
		<form
			ref={form}
			className={styles["question"]}
			role="alertdialog"
			aria-label={t(leaving ? "leaveTitle" : "pageSays")}
			onSubmit={(e) => {
				e.preventDefault();
				answer(true);
			}}
		>
			<strong>{t(leaving ? "leaveTitle" : "pageSays")}</strong>
			<p>{leaving ? t("leaveLine") : message}</p>
			{type === "prompt" ? (
				<input
					aria-label={t("answer")}
					disabled={!control}
					value={text}
					onChange={(e) => setText(e.target.value)}
				/>
			) : null}
			{control ? (
				<div>
					{type === "alert" ? null : (
						<Button
							type="button"
							hierarchy="secondary"
							onClick={() => answer(false)}
						>
							{t(leaving ? "stay" : "cancel")}
						</Button>
					)}
					<Button type="submit" hierarchy="primary">
						{t(leaving ? "leave" : "ok")}
					</Button>
				</div>
			) : null}
		</form>
	);
}
