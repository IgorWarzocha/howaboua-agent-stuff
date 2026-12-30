// The files that come with a skill: references agents read when needed, scripts they run.
import { Button, Heading, IconButton } from "@earendil-works/elanor-react";
import {
	AddIcon,
	ConfirmPopover,
	DeleteIcon,
	DescriptionIcon,
	ErrorLine,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useId, useState } from "react";
import { messages } from "../messages.ts";
import type { Held } from "./held-skill.ts";
import { focusOnOpen } from "./focus.ts";
import styles from "./skills.module.css";

type Draft = {
	path: string;
	content: string;
	/** What it said when opened. A new file has none. */
	base?: string;
};

export function SkillFiles({ held }: { held: Held }) {
	const { t } = useMessages(messages);
	const heading = useId();
	const { files } = held.data;
	const { read, write } = held.can;
	const action = useAction(held);
	const [draft, setDraft] = useState<Draft>();
	if (!files.length && !write) return null;
	// Another file would drop what was typed into this one.
	const busy = !!draft && !!write;
	const open = (path: string) =>
		void action.run(async (ctx) => {
			if (!read) return;
			const content = await read.readFile({ path }, ctx);
			setDraft({ path, content, base: content });
		});
	return (
		<section aria-labelledby={heading} className={styles["group"]}>
			<div className={styles["groupHead"]}>
				<Heading id={heading} className={styles["groupTitle"]} level={3}>
					{t("files")}
				</Heading>
				{write ? (
					<IconButton
						hierarchy="tertiary"
						density="compact"
						aria-label={t("addFile")}
						title={t("addFile")}
						disabled={busy}
						onClick={() => setDraft({ path: "references/", content: "" })}
					>
						<AddIcon />
					</IconButton>
				) : null}
			</div>
			{action.error !== undefined && <ErrorLine text={action.error} />}
			{draft ? (
				<FileEditor
					key={draft.base === undefined ? "" : draft.path}
					start={draft}
					held={held}
					close={() => setDraft(undefined)}
				/>
			) : null}
			<ul className={styles["rows"]}>
				{files.map((path) => (
					<li className={styles["row"]} key={path}>
						<button
							type="button"
							className={styles["file"]}
							disabled={busy}
							onClick={() => open(path)}
						>
							<DescriptionIcon />
							{path}
						</button>
						{write ? (
							<ConfirmPopover
								trigger={
									<IconButton
										hierarchy="tertiary"
										aria-label={t("remove") + " " + path}
										title={t("remove")}
									>
										<DeleteIcon />
									</IconButton>
								}
								title={t("removeTitle", path)}
								text={null}
								act={t("remove")}
								onConfirm={async (ctx) => {
									await write.removeFile({ path }, ctx);
									if (draft?.path === path) setDraft(undefined);
								}}
							/>
						) : null}
					</li>
				))}
			</ul>
		</section>
	);
}

function FileEditor({
	start,
	held,
	close,
}: {
	start: Draft;
	held: Held;
	close: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [path, setPath] = useState(start.path);
	const [content, setContent] = useState(start.content);
	const write = held.can.write;
	const isNew = start.base === undefined;
	const valid =
		/^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/u.test(
			path,
		);
	const taken = isNew && held.data.files.includes(path);
	return (
		<div className={styles["editing"]}>
			{isNew ? (
				<label className={styles["field"]}>
					{t("filePath")}
					<input
						className={styles["textarea"]}
						ref={focusOnOpen}
						value={path}
						onChange={(event) => setPath(event.target.value)}
					/>
				</label>
			) : null}
			<label className={styles["field"]}>
				{isNew ? t("content") : path}
				<textarea
					className={styles["code"]}
					readOnly={!write}
					rows={14}
					spellCheck={false}
					value={content}
					onChange={(event) => setContent(event.target.value)}
				/>
			</label>
			{path.length > "references/".length && !valid ? (
				<ErrorLine text={t("badPath")} />
			) : null}
			{taken ? <ErrorLine text={t("pathTaken")} /> : null}
			{action.error !== undefined && <ErrorLine text={action.error} />}
			<div className={styles["buttons"]}>
				<Button hierarchy="tertiary" onClick={close}>
					{t(write ? "cancel" : "back")}
				</Button>
				{write ? (
					<Button
						disabled={action.pending || !valid || taken}
						onClick={() =>
							void action
								.run((ctx) =>
									write.writeFile(
										{
											path,
											content,
											...(start.base !== undefined && { base: start.base }),
										},
										ctx,
									),
								)
								.then(({ kind }) => kind === "done" && close())
						}
					>
						{t("save")}
					</Button>
				) : null}
			</div>
		</div>
	);
}
