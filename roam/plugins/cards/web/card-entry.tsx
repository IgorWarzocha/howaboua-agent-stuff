// A card in the conversation. It loads once it comes into view.
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import { messages } from "../messages.ts";
import { CardFrame } from "./card-frame.tsx";
import styles from "./cards.module.css";
import { rendererCode } from "./renderer-code.ts";

const NO_FIELDS = [] as const;

export function CardEntry({
	committed,
	conversation,
	entry,
	session,
}: EntryRendererProps<{ card: string }>) {
	const { t } = useMessages(messages);
	const place = useRef<HTMLDivElement>(null);
	const [seen, setSeen] = useState(false);
	const [code, setCode] = useState<string>();
	const [error, setError] = useState<string>();
	const talk = useHeld(AgentConversation, { session, conversation }, NO_FIELDS);
	const send = talk.kind === "ready" ? talk.held.can.send : undefined;

	useEffect(() => {
		const element = place.current;
		if (!element || seen) return;
		const observer = new IntersectionObserver(
			([now]) => {
				if (now?.isIntersecting) setSeen(true);
			},
			{ rootMargin: "50%" },
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, [seen]);

	useEffect(() => {
		if (!seen) return;
		let gone = false;
		rendererCode().then(
			(loaded) => {
				if (!gone) setCode(loaded);
			},
			(failure: unknown) => {
				if (!gone) setError(errorText(failure));
			},
		);
		return () => {
			gone = true;
		};
	}, [seen]);

	const say = (text: string) => {
		if (!send) return setError(t("cantWrite"));
		setError(undefined);
		send
			.submit(
				{
					parts: [text],
					whenBusy: "followUp",
					requestId: `card:${crypto.randomUUID()}`,
				},
				BACKGROUND_CONTEXT,
			)
			.catch((failure: unknown) => setError(errorText(failure)));
	};
	return (
		<div className={styles["place"]} ref={place}>
			{code && committed && (
				<CardFrame
					card={entry.data.card}
					code={code}
					host={{
						say,
						failed: (reason) => setError(`${t("failed")} ${reason}`),
					}}
					id={`${session}:${committed.id}`}
					title={t("card")}
				/>
			)}
			{error !== undefined && <ErrorLine text={error} />}
		</div>
	);
}

const errorText = (failure: unknown) =>
	failure instanceof Error ? failure.message : String(failure);
