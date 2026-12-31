// A skill's own page: what it's for, its instructions, its files and every version.
import { Button, IconButton, Text } from "@earendil-works/elanor-react";
import {
	EditIcon,
	ErrorLine,
	HistoryIcon,
	TextEditor,
	useAction,
	useCollabText,
	useErrorText,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useState } from "react";
import { messages } from "../messages.ts";
import { type Details, SkillText } from "../skills/kind.ts";
import { labelOf } from "./categories.ts";
import type { Held, SkillProps } from "./held-skill.ts";
import { SkillFiles } from "./skill-files.tsx";
import { DetailFields, detailsOf } from "./skill-form.tsx";
import { SkillMarkdown } from "./skill-markdown.tsx";
import { SkillVersions } from "./skill-versions.tsx";
import styles from "./skills.module.css";

export function SkillScreen({ held }: SkillProps) {
	const { t } = useMessages(messages);
	const [versions, setVersions] = useState(false);
	if (!held.can.read) return null;
	if (versions)
		return <SkillVersions held={held} onClose={() => setVersions(false)} />;
	return (
		<div className={styles["view"]}>
			<Fields held={held}>
				<IconButton
					hierarchy="tertiary"
					aria-label={t("history")}
					title={t("history")}
					disabled={!held.data.versions.length}
					onClick={() => setVersions(true)}
				>
					<HistoryIcon />
				</IconButton>
			</Fields>
			<Instructions held={held} />
			<SkillFiles held={held} />
		</div>
	);
}

function Fields({ held, children }: { held: Held; children: ReactNode }) {
	const { t } = useMessages(messages);
	const { description, category } = held.data.details;
	const write = held.can.write;
	const action = useAction(held);
	const [draft, setDraft] = useState<Details>();
	if (!draft)
		return (
			<div className={styles["fields"]}>
				<div className={styles["about"]}>
					<Text>{description || t("description")}</Text>
					<Text className={styles["muted"]}>
						{category ? labelOf(category) : t("noCategory")}
					</Text>
				</div>
				{write ? (
					<IconButton
						hierarchy="tertiary"
						aria-label={t("description")}
						title={t("description")}
						onClick={() =>
							setDraft({ description, category: labelOf(category) })
						}
					>
						<EditIcon />
					</IconButton>
				) : null}
				{children}
			</div>
		);
	const save = async () => {
		if (!write) return;
		const { kind } = await action.run((ctx) =>
			write.change(detailsOf(draft), ctx),
		);
		if (kind === "done") setDraft(undefined);
	};
	return (
		<div className={styles["editing"]}>
			<DetailFields
				value={draft}
				focus
				onChange={setDraft}
				onSubmit={() => void save()}
			/>
			{action.error !== undefined && <ErrorLine text={action.error} />}
			<div className={styles["buttons"]}>
				<Button hierarchy="tertiary" onClick={() => setDraft(undefined)}>
					{t("cancel")}
				</Button>
				<Button disabled={action.pending} onClick={() => void save()}>
					{t("save")}
				</Button>
			</div>
		</div>
	);
}

function Instructions({ held }: { held: Held }) {
	const { t } = useMessages(messages);
	const errorText = useErrorText();
	const text = useCollabText(SkillText, held.can.read, held.can.write);
	const action = useAction(held);
	const [editing, setEditing] = useState(false);
	const write = held.can.write;
	if (text.kind === "none" || text.kind === "loading") return null;
	if (text.kind === "failed") return <ErrorLine text={errorText(text.error)} />;
	const { session, writable } = text;
	if (editing && writable && write)
		return (
			<div className={styles["instructions"]}>
				<div className={styles["bar"]}>
					<Button
						density="compact"
						disabled={action.pending}
						onClick={() =>
							void action
								.run(async (ctx) => {
									await session.flush();
									await write.keepVersion({}, ctx);
								})
								.then(({ kind }) => kind === "done" && setEditing(false))
						}
					>
						{t("done")}
					</Button>
				</div>
				{action.error !== undefined && <ErrorLine text={action.error} />}
				<TextEditor
					className={styles["source"] ?? ""}
					label={t("instructions")}
					language="markdown"
					text={text}
				/>
			</div>
		);
	return (
		<div className={styles["instructions"]}>
			{writable && write ? (
				<div className={styles["bar"]}>
					<IconButton
						hierarchy="tertiary"
						aria-label={t("edit")}
						title={t("edit")}
						onClick={() => setEditing(true)}
					>
						<EditIcon />
					</IconButton>
				</div>
			) : null}
			<LiveText session={session} />
		</div>
	);
}

type Session = Extract<
	ReturnType<typeof useCollabText>,
	{ kind: "open" }
>["session"];

/** Follows what others write while it's read. */
function LiveText({ session }: { session: Session }) {
	const [markdown, setMarkdown] = useState(() => session.text.toString());
	useEffect(() => {
		const show = () => setMarkdown(session.text.toString());
		show();
		return session.follow(show);
	}, [session]);
	return <SkillMarkdown markdown={markdown} />;
}
