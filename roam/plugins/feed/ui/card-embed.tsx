import {
	ErrorLine,
	useAction,
	useMessages,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import type { CardAttachment } from "../contract.ts";
import { CardRenderer } from "../registries.ts";
import { useFeed } from "./context.tsx";
import { CardIcon } from "./icons.tsx";
import { webMessages } from "./messages.ts";
import styles from "./post.module.css";

export function CardEmbed({
	canParticipate,
	postId,
	card,
}: {
	readonly canParticipate: boolean;
	readonly postId: string;
	readonly card: CardAttachment;
}) {
	const { t } = useMessages(webMessages);
	const { api, apiHeld, notifyChanged } = useFeed();
	const renderer = useRegistry(CardRenderer);
	const action = useAction(apiHeld);
	const [failedReason, setFailedReason] = useState<string | undefined>();

	if (!renderer) {
		return (
			<div className={styles["cardFallback"]}>
				<CardIcon size={16} />
				<span>{card.title || t("cardFallback")}</span>
			</div>
		);
	}

	const onSay = (text: string) => {
		if (!canParticipate) return;
		void action.run(async (ctx) => {
			await api.compose({ replyTo: postId, text }, ctx);
			notifyChanged();
		});
	};

	const node = renderer.render({
		id: postId,
		code: card.code,
		...(card.title !== undefined ? { title: card.title } : {}),
		onSay,
		onFailed: (reason) => setFailedReason(reason),
	}) as ReactNode;

	return (
		<div className={styles["cardEmbed"]}>
			{failedReason ? <ErrorLine text={failedReason} /> : node}
			{action.error ? <ErrorLine text={action.error} /> : null}
		</div>
	);
}
