import { Button, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type RequestFormProps,
	RowNote,
	useAction,
	useMessages,
	useTargetNames,
	useThing,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { McpServerKind } from "../contract.ts";
import { messages } from "../messages.ts";
import type { ValuesRequest } from "../requests.ts";
import { SentValueRows } from "./sent-values.tsx";
import type { Edit } from "./server-sign-in.tsx";

type Props = RequestFormProps<
	Static<typeof ValuesRequest.input>,
	Static<typeof ValuesRequest.answer>
>;

const FIELDS = ["name", "transport", "values"] as const;

export function ValuesDescription({ input }: Pick<Props, "input">) {
	const { t } = useMessages(messages);
	const things = useMemo(() => [input.server], [input.server]);
	const names = useTargetNames({ things, at: input.workspace });
	return t("valuesRequestAsks", names.things.get(input.server)?.name ?? "");
}

/** Saves Vault-backed headers/env vars directly on the server; plaintext never enters agent context. */
export function ValuesRequestForm(form: Props) {
	const { canAnswer, decline, failed, input, pending, refreshing } = form;
	const { t } = useMessages(messages);
	const answering = canAnswer || refreshing;
	const hold = useThing(
		McpServerKind,
		input.workspace,
		answering ? input.server : undefined,
		FIELDS,
	);
	if (!answering || hold.kind === "loading") return null;
	const edit = hold.kind === "ready" ? hold.held.can.edit : undefined;
	return (
		<div hidden={refreshing} inert={refreshing || pending}>
			<Stack align="stretch" gap="medium">
				{hold.kind === "failed" ? <ErrorLine text={hold.error} /> : null}
				{hold.kind === "ready" && edit ? (
					<ValuesStep edit={edit} form={form} />
				) : null}
				{hold.kind !== "failed" && !edit ? (
					<Text>{t("valuesNotYours")}</Text>
				) : null}
				{failed ? <ErrorLine text={t("answerFailed")} /> : null}
				<Stack direction="row">
					<Button
						disabled={pending}
						hierarchy="tertiary"
						onClick={() => void decline()}
					>
						{t("decline")}
					</Button>
				</Stack>
			</Stack>
		</div>
	);
}

function ValuesStep({
	edit,
	form,
}: {
	readonly edit: Edit;
	readonly form: Props;
}) {
	const { t } = useMessages(messages);
	const transport = useWatch(edit.transport);
	const values = useWatch(edit.values);
	const action = useAction(edit);
	const [typing, setTyping] = useState(false);
	const { answer, input, pending } = form;
	if (!transport || !values) return null;

	const missing = input.names.filter((name) => !values.names.includes(name));
	const nextSuggested = missing[0];

	return (
		<>
			{missing.length > 0 ? (
				<RowNote>{t("valuesRequested", missing.join(", "))}</RowNote>
			) : null}
			<SentValueRows
				error={action.error}
				file={values.file}
				kind={transport.kind}
				names={values.names}
				onRemove={(name) =>
					void action.run((ctx) =>
						edit.setValues({ set: {}, remove: [name] }, ctx),
					)
				}
				onSet={async (name, value) => {
					const saved = await action.run(async (ctx) => {
						await edit.setValues({ set: { [name]: value }, remove: [] }, ctx);
					});
					return saved.kind === "done";
				}}
				onTyping={setTyping}
				pending={action.pending}
				{...(nextSuggested ? { suggestedName: nextSuggested } : {})}
			/>
			<Stack direction="row">
				<Button
					disabled={pending || action.pending || typing}
					onClick={() => void answer({})}
					pending={pending}
				>
					{t("done")}
				</Button>
			</Stack>
		</>
	);
}
