import {
	type ModelChoice,
	THINKING_LEVELS,
} from "@earendil-works/pi-roam/v1/harness";
import {
	messages as providers,
	type ProviderRows,
} from "@earendil-works/pi-roam/v1/providers";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	ChoiceRow,
	NotAvailable,
	RowList,
	RowNote,
	SearchField,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	shownChoice,
	useSessionModels,
} from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import type { Conversation } from "./conversation.ts";
import { Pending, type Submit } from "./panel-state.tsx";
import styles from "./menu.module.css";

type Choices = {
	rows: readonly ProviderRows[];
	current: ModelChoice | null;
	choose: (model: ModelChoice, selected: boolean) => void;
};

export function ModelOptions({
	at,
	kind,
	submit,
}: {
	at: Conversation;
	kind: "model" | "thinking";
	submit: Submit;
}) {
	const agent = useSessionAgent(at.session, []);
	const saved = useHeld(ConversationChoice, at, ["model"]);
	const models = useSessionModels(at.session, "own");
	const action = useAction(agent.kind === "ready" ? agent.held : undefined);
	if (agent.kind !== "ready") return <Pending hold={agent} />;
	if (saved.kind !== "ready") return <Pending hold={saved} />;
	if (models.kind !== "ready") return <Pending hold={models} />;
	const configure = agent.held.can.configure;
	if (!configure) return <NotAvailable />;
	const current = saved.held.data.model;
	const choose = (model: ModelChoice, selected: boolean) => {
		submit(() =>
			selected
				? undefined
				: action.run((ctx) =>
						configure.setModel({ conversation: at.conversation, model }, ctx),
					),
		);
	};
	const props = { rows: models.rows, current, choose };
	return kind === "thinking" ? <Thinking {...props} /> : <Models {...props} />;
}

function Thinking({ rows, current, choose }: Choices) {
	if (!current) return <NotAvailable />;
	const provider = rows.find((row) => row.provider === current.provider);
	const model = provider?.models.find((entry) => entry.model === current.model);
	if (model && !model.reasoning) return <NotAvailable />;
	const shown = shownChoice(rows, current).thinking;
	return (
		<RowList>
			{(model?.thinkingLevels ?? THINKING_LEVELS).map((thinking) => (
				<ChoiceRow
					key={thinking}
					Icon={undefined}
					name={thinking}
					current={shown === thinking}
					onChoose={() => choose({ ...current, thinking }, shown === thinking)}
				/>
			))}
		</RowList>
	);
}

function Models({ rows, current, choose }: Choices) {
	const [filter, setFilter] = useState("");
	const { t } = useMessages(providers);
	const query = filter.trim().toLowerCase();
	const matches = rows.flatMap(({ provider, name, models }) =>
		models
			.filter((entry) =>
				[name, entry.name, entry.model].some((value) =>
					value.toLowerCase().includes(query),
				),
			)
			.map((entry) => {
				const selected =
					current?.provider === provider && current.model === entry.model;
				return (
					<ChoiceRow
						key={provider + "/" + entry.model}
						Icon={undefined}
						name={entry.name}
						description={name}
						current={selected}
						onChoose={() =>
							choose(
								{
									provider,
									model: entry.model,
									thinking: current?.thinking ?? "medium",
								},
								selected,
							)
						}
					/>
				);
			}),
	);
	return (
		<>
			<SearchField
				value={filter}
				onChange={setFilter}
				placeholder={t("search")}
			/>
			<div className={styles["results"]}>
				{matches.length ? (
					<RowList>{matches}</RowList>
				) : (
					<RowNote>{t(query ? "noneFound" : "noModelsHere")}</RowNote>
				)}
			</div>
		</>
	);
}
