import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages } from "../messages.ts";
import css from "./swarm.module.css";

const TITLE_CHARS = 60;

/** What the pane shows without a swarm: the place to start one. */
export function StartSwarm({
	start,
}: {
	readonly start: (title: string, task: string) => void;
}) {
	const { t } = useMessages(messages);
	const [task, setTask] = useState("");
	const text = task.trim();
	return (
		<form
			className={css["start"]}
			onSubmit={(event) => {
				event.preventDefault();
				start(
					text.length > TITLE_CHARS
						? text.slice(0, TITLE_CHARS - 1) + "…"
						: text,
					text,
				);
			}}
		>
			<textarea
				aria-label={t("swarmTaskPlaceholder")}
				onChange={(event) => setTask(event.target.value)}
				placeholder={t("swarmTaskPlaceholder")}
				rows={4}
				value={task}
			/>
			<Button disabled={!text} type="submit">
				{t("startSwarm")}
			</Button>
		</form>
	);
}
