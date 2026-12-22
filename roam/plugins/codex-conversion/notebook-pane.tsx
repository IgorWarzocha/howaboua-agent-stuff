import { IconButton } from "@earendil-works/elanor-react";
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import {
	CodeText,
	DataObjectIcon,
	KeepIcon,
	MenuBookIcon,
	MoreHorizIcon,
	SubdirectoryArrowRightIcon,
	plugin,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	SessionParts,
	sidePart,
	type SidePartProps,
	WorkingMark,
} from "@earendil-works/pi-roam/v1/web/transcript";

import { useState } from "react";
import { messages } from "./messages.ts";
import {
	NotebookSession,
	type NotebookCell,
	type NotebookView,
} from "./notebook-contract.ts";
import css from "./notebook.module.css";

type Spot = Record<string, never>;
const token = plugin("howaboua.pcc").sidePart<Spot>("notebook");
export function registerNotebook(self: FacetSelf) {
	self.contribute(SessionParts, [
		sidePart({
			token,
			title: messages.message("notebook"),
			icon: MenuBookIcon,
			component: NotebookPane,
			route: { parse: () => ({ value: {}, inner: [] }), format: () => [] },
			opens: "menu",
			tabs: "one",
			keepMounted: false,
		}),
	]);
}

const fields = ["view"] as const;
function NotebookPane({ session, conversation }: SidePartProps<Spot>) {
	const { t } = useMessages(messages);
	const held = useHeld(NotebookSession, { session, conversation }, fields);
	const view = held.kind === "ready" ? held.held.data.view : undefined;
	if (!view)
		return (
			<div className={css["empty"]}>
				{held.kind === "loading" ? (
					<WorkingMark working />
				) : held.kind === "ready" ? (
					t("noNotebook")
				) : (
					t("notebookUnavailable")
				)}
			</div>
		);
	return (
		<Environment
			key={JSON.stringify([session, conversation, view.name])}
			view={view}
		/>
	);
}

function Environment({ view }: { view: NotebookView }) {
	const { t } = useMessages(messages);
	const [bindings, showBindings] = useState(false);
	const toggle = bindings ? t("showCells") : t("bindings");
	return (
		<section className={css["pane"]} data-main-foot="">
			<header className={css["bar"]}>
				<strong>{view.name ?? t("privateBook")}</strong>
				<IconButton
					aria-label={toggle}
					title={toggle}
					disabled={!bindings && !view.bindings.length}
					onClick={() => showBindings(!bindings)}
				>
					{bindings ? <MenuBookIcon /> : <DataObjectIcon />}
				</IconButton>
			</header>
			<div className={css["scroll"]} hidden={bindings}>
				{view.cells.map((cell) => (
					<Cell key={cell.id} cell={cell} />
				))}
				{!view.cells.length && (
					<div className={css["empty"]}>{t("noCells")}</div>
				)}
			</div>
			{bindings && (
				<dl className={css["bindings"]} aria-label={t("bindings")}>
					{view.bindings.map((b) => (
						<div key={b.name}>
							<dt>
								<span>{b.kind}</span> {b.name}{" "}
								{b.pinned && <KeepIcon aria-label={t("pinnedBinding")} />}
							</dt>
							<dd>{b.type}</dd>
						</div>
					))}
				</dl>
			)}
		</section>
	);
}

function Cell({ cell }: { cell: NotebookCell }) {
	const { t } = useMessages(messages);
	const note =
		cell.status === "terminated"
			? t("cellCancelled")
			: cell.status === "interrupted"
				? t("cellInterrupted")
				: cell.status === "edited"
					? t("cellEdited")
					: null;
	return (
		<article className={css["cell"]} data-status={cell.status}>
			<pre className={css["source"]}>
				<CodeText code={cell.source} language="typescript" />
			</pre>
			{note && <div className={css["result"]}>{note}</div>}
			{cell.output && (
				<div className={css["result"]}>
					<SubdirectoryArrowRightIcon />
					<pre aria-label={t("output")}>{cell.output}</pre>
				</div>
			)}
			{cell.status === "running" && (
				<div className={css["result"]}>
					<WorkingMark working />
				</div>
			)}
			{cell.status === "uncollected" && (
				<output
					className={css["result"]}
					title={t("resultPending")}
					aria-label={t("resultPending")}
				>
					<MoreHorizIcon />
				</output>
			)}
		</article>
	);
}
