import {
	BACKGROUND_CONTEXT,
	type JsonValue,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	inputMentions,
	type SentMention,
} from "@earendil-works/pi-roam/v1/harness";
import { MessageMention } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { available, type CardEntity, MAX_REFS } from "../entities.ts";
import type { ImageReader } from "./read-images.ts";

type Props = {
	refs: readonly CardEntity[];
	read: Pick<ImageReader, "entries">;
};
type FeedEntry = { id: number; kind: string; data?: unknown };

/** The viewer's feed, not the frame or the drawing agent, provides every chip's subject. */
export async function readEntities({ refs, read }: Props, signal: AbortSignal) {
	const ctx = withAbortSignal(signal, BACKGROUND_CONTEXT);
	const entries = new Map<number, readonly SentMention[]>();
	const chips: { key: string; mention: SentMention }[] = [];
	for (const { entry, index } of refs.slice(0, MAX_REFS)) {
		if (signal.aborted) break;
		if (!entries.has(entry)) {
			try {
				const page = await read.entries(
					{ minEntry: entry, maxEntry: entry, limit: 1 },
					ctx,
				);
				const item = page.items[0] as FeedEntry | undefined;
				entries.set(entry, item?.id === entry ? inputMentions(item) : []);
			} catch {
				entries.set(entry, []);
			}
		}
		const mention = entries.get(entry)?.[index];
		if (mention && available(mention))
			chips.push({ key: [entry, index].join(":"), mention });
	}
	return chips;
}

export function CardEntities({ refs, read }: Props) {
	const [loaded, setLoaded] = useState<
		Props & { chips: Awaited<ReturnType<typeof readEntities>> }
	>();
	useEffect(() => {
		const controller = new AbortController();
		void readEntities({ refs, read }, controller.signal).then((chips) => {
			if (!controller.signal.aborted) setLoaded({ refs, read, chips });
		});
		return () => controller.abort();
	}, [refs, read]);
	if (loaded?.refs !== refs || loaded.read !== read || !loaded.chips.length)
		return null;
	return (
		<div>
			{loaded.chips.map(({ key, mention }) => (
				<span key={key}>
					{/* Sent subjects are stored JSON. MessageMention validates against the registered type. */}
					<MessageMention
						type={mention.type}
						subject={mention.subject as JsonValue}
						label={mention.label}
					/>{" "}
				</span>
			))}
		</div>
	);
}
