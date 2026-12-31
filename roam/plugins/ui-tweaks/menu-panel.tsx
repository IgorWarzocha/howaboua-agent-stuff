import { Button, Input, TextArea } from "@earendil-works/elanor-react";
import { NAME_MAX, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { messages as transcript } from "@earendil-works/pi-roam/v1/transcript";
import {
	ChoiceRow,
	NotAvailable,
	RowList,
	useAction,
	useHeld,
	useMessages,
	useRegistry,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	PreferenceViews,
	usePreference,
	type PreferenceView,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { useState } from "react";
import type { Conversation } from "./conversation.ts";
import type { Panel } from "./menu-items.ts";
import { messages } from "./messages.ts";
import { ModelOptions } from "./model-options.tsx";
import { MessageSearch } from "./message-search.tsx";
import { Pending, type Submit } from "./panel-state.tsx";
import styles from "./menu.module.css";

export function MenuPanel({ view, submit }: { view: Panel; submit: Submit }) {
	switch (view.kind) {
		case "search":
			return <MessageSearch initialQuery={view.query} />;
		case "detail":
			return <DetailOptions submit={submit} />;
		case "rename":
			return <Rename workspace={view.workspace} submit={submit} />;
		case "compact":
			return <Compact at={view.at} submit={submit} />;
		case "thinking":
		case "model":
			return <ModelOptions at={view.at} kind={view.kind} submit={submit} />;
	}
}

function DetailOptions({ submit }: { submit: Submit }) {
	const view = useRegistry(PreferenceViews)?.find(
		({ preference }) => preference.name === "pi.transcript.detail",
	);
	return view ? (
		<Levels preference={view.preference} submit={submit} />
	) : (
		<NotAvailable />
	);
}

function Levels({
	preference,
	submit,
}: Pick<PreferenceView, "preference"> & { submit: Submit }) {
	const [value, set] = usePreference(preference);
	const action = useAction();
	const { t } = useMessages(transcript);
	return (
		<RowList>
			{[1, 2, 3, 4].map((level) => (
				<ChoiceRow
					key={level}
					Icon={undefined}
					name={t("detailLevel", level)}
					current={value === level}
					onChoose={() => submit(() => action.run((ctx) => set(level, ctx)))}
				/>
			))}
		</RowList>
	);
}

// Focus the requested field when its hold resolves, not the Back button.
function focusEditor(field: HTMLInputElement | HTMLTextAreaElement | null) {
	field?.focus({ preventScroll: true });
	field?.select();
}

function Rename({
	workspace,
	submit,
}: {
	workspace: WorkspaceId;
	submit: Submit;
}) {
	const hold = useWorkspace(workspace, ["info"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const [draft, setDraft] = useState<string>();
	const { t } = useMessages(messages);
	if (hold.kind !== "ready") return <Pending hold={hold} />;
	const rename = hold.held.can.rename;
	if (!rename) return <NotAvailable />;
	const original = hold.held.data.info.name;
	const name = (draft ?? original).trim();
	const disabled = !name || name === original;
	return (
		<form
			className={styles["form"]}
			onSubmit={(event) => {
				event.preventDefault();
				if (!disabled)
					submit(() => action.run((ctx) => rename.setName({ name }, ctx)));
			}}
		>
			<Input
				aria-label={t("name")}
				ref={focusEditor}
				value={draft ?? original}
				maxLength={NAME_MAX}
				onChange={(event) => setDraft(event.currentTarget.value)}
			/>
			<Button type="submit" disabled={disabled} density="compact">
				{t("rename")}
			</Button>
		</form>
	);
}

function Compact({ at, submit }: { at: Conversation; submit: Submit }) {
	const { t } = useMessages(transcript);
	const [draft, setDraft] = useState("");
	const hold = useHeld(AgentConversation, at, []);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	if (hold.kind !== "ready") return <Pending hold={hold} />;
	const configure = hold.held.can.configure;
	if (!configure) return <NotAvailable />;
	const instructions = draft.trim();
	return (
		<div className={styles["form"]}>
			<TextArea
				aria-label={t("compactTitle")}
				placeholder={t("compactTitle")}
				ref={focusEditor}
				rows={3}
				value={draft}
				onChange={(event) => setDraft(event.currentTarget.value)}
			/>
			<Button
				density="compact"
				onClick={() =>
					submit(() =>
						action.run((ctx) =>
							configure.compact(instructions ? { instructions } : {}, ctx),
						),
					)
				}
			>
				{t("compactNow")}
			</Button>
		</div>
	);
}
