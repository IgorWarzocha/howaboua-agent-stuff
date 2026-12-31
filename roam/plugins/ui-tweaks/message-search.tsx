import { withAbortSignal } from "@earendil-works/pi-roam/v1";
import {
	messages,
	SessionSearch,
	type SearchHit,
} from "@earendil-works/pi-roam/v1/search";
import {
	ChoiceRow,
	ErrorLine,
	type Held,
	RowList,
	RowNote,
	SearchField,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { TranscriptEntryLink } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { Pending } from "./panel-state.tsx";
import styles from "./menu.module.css";

export function MessageSearch({ initialQuery }: { initialQuery: string }) {
	const { t } = useMessages(messages);
	const [input, setInput] = useState(initialQuery);
	const query = input.trim();
	const hold = useHeld(SessionSearch, query ? {} : undefined, []);
	return (
		<>
			<SearchField
				value={input}
				onChange={setInput}
				placeholder={t("messagePlaceholder")}
			/>
			{query && (
				<div className={styles["results"]} aria-live="polite">
					{hold.kind === "ready" ? (
						<Results key={query} query={query} held={hold.held} />
					) : (
						<Pending hold={hold} />
					)}
				</div>
			)}
		</>
	);
}

function Results({
	query,
	held,
}: {
	query: string;
	held: Held<typeof SessionSearch>;
}) {
	const { t } = useMessages(messages);
	const { overlap, error } = useAction(held);
	const [hits, setHits] = useState<readonly SearchHit[]>();
	useEffect(() => {
		const abort = new AbortController();
		const timer = setTimeout(() => {
			void overlap((ctx) =>
				held.plain.search(
					{ query, limit: 36 },
					withAbortSignal(abort.signal, ctx),
				),
			).then((answer) => {
				if (!abort.signal.aborted && answer.kind === "done")
					setHits(answer.value);
			});
		}, 200);
		return () => {
			clearTimeout(timer);
			abort.abort();
		};
	}, [query, held, overlap]);

	if (error) return <ErrorLine text={error} />;
	if (!hits) return <RowNote>{t("searching")}</RowNote>;
	if (!hits.length) return <RowNote>{t("messageSearchEmpty")}</RowNote>;
	return (
		<RowList>
			{hits.map(({ session, conversation, entry, place, snippet }) => (
				<TranscriptEntryLink
					key={[session, conversation, entry].join("/")}
					session={session}
					conversation={conversation}
					entry={entry}
				>
					{(href) => (
						<ChoiceRow
							Icon={undefined}
							name={place.title || t("sessionName")}
							description={snippet}
							href={href}
							data={{ "data-pi-roam-reactivate": "" }}
						/>
					)}
				</TranscriptEntryLink>
			))}
		</RowList>
	);
}
