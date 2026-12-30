// Every version of a skill, who made it, and the way back to it.
import { Button, IconButton, Text } from "@earendil-works/elanor-react";
import type { PersonId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	ErrorLine,
	useAction,
	useMe,
	useMessages,
	usePerson,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { messages } from "../messages.ts";
import type { Author, SkillContent } from "../skills/kind.ts";
import type { Held } from "./held-skill.ts";
import { SkillMarkdown } from "./skill-markdown.tsx";
import styles from "./skills.module.css";

export function SkillVersions({
	held,
	onClose,
}: {
	held: Held;
	onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const { versions } = held.data;
	const { read, write } = held.can;
	const [chosen, setChosen] = useState(versions[0]?.version);
	const [content, setContent] = useState<SkillContent>();
	const { overlap, error } = useAction(held);
	const action = useAction(held);
	useEffect(() => {
		if (chosen === undefined || !read) return;
		let current = true;
		void overlap(async (ctx) => {
			const found = await read.readVersion({ version: chosen }, ctx);
			if (current) setContent(found);
		});
		return () => {
			current = false;
		};
	}, [chosen, read, overlap]);
	return (
		<div className={styles["view"]}>
			<div className={styles["bar"]} data-start="">
				<IconButton
					hierarchy="tertiary"
					aria-label={t("back")}
					title={t("back")}
					onClick={onClose}
				>
					<ArrowBackIcon />
				</IconButton>
				{write && chosen !== undefined && chosen !== versions[0]?.version ? (
					<Button
						density="compact"
						disabled={action.pending || !content}
						onClick={() =>
							void action
								.run((ctx) => write.restore({ version: chosen }, ctx))
								.then(({ kind }) => kind === "done" && onClose())
						}
					>
						{t("restore")}
					</Button>
				) : null}
			</div>
			{action.error !== undefined && <ErrorLine text={action.error} />}
			{error !== undefined && <ErrorLine text={error} />}
			<div className={styles["versions"]}>
				<ul className={styles["versionList"]}>
					{versions.map(({ version, at, by }) => (
						<li key={version}>
							<button
								type="button"
								className={styles["version"]}
								aria-pressed={version === chosen}
								onClick={() => setChosen(version)}
							>
								<time dateTime={new Date(at).toISOString()}>
									{new Date(at).toLocaleString(undefined, {
										dateStyle: "medium",
										timeStyle: "short",
									})}
								</time>
								<Text className={styles["muted"]}>
									<Who by={by} />
								</Text>
							</button>
						</li>
					))}
				</ul>
				{content ? (
					<div className={styles["old"]}>
						<Text>{content.description}</Text>
						<SkillMarkdown markdown={content.markdown} />
						{content.files.map((file) => (
							<details key={file.path}>
								<summary>{file.path}</summary>
								<pre className={styles["code"]}>{file.content}</pre>
							</details>
						))}
					</div>
				) : null}
			</div>
		</div>
	);
}

function Who({ by }: { by: Author }) {
	const { t } = useMessages(messages);
	if (by.kind === "agent") return <Chat id={by.who as WorkspaceId} />;
	if (by.kind === "person") return <PersonName id={by.who as PersonId} />;
	return t("someone");
}

function Chat({ id }: { id: WorkspaceId }) {
	const { t } = useMessages(messages);
	const names = useTargetNames({ workspaces: [id] });
	return names.workspaces.get(id)?.name ?? t("someone");
}

/** Only owners and the person themself may see a name. */
function PersonName({ id }: { id: PersonId }) {
	const me = useMe();
	const mine = me?.kind === "person" && me.person === id;
	const person = usePerson(mine ? undefined : id, ["info"]);
	if (mine) return me.name;
	return person.kind === "ready" ? person.held.data.info.name : null;
}
