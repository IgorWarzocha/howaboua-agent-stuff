import { Notice, Stack, Text } from "@earendil-works/elanor-react";
import {
	RowList,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useMessageText,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import type { McpServerKind, McpStatus, McpTransport } from "../contract.ts";
import { messages } from "../messages.ts";
import { ConfigurationForm } from "./configuration-form.tsx";
import { SentValueRows } from "./sent-values.tsx";
import type { Edit } from "./server-sign-in.tsx";
import { ConnectionActions } from "./connection-actions.tsx";

type Props = ThingSettingsProps<typeof McpServerKind>;

export function ServerStatus({ held }: Props) {
	const read = held.can.read;
	const status = useWatch(read?.status);
	const tools = useWatch(read?.tools);
	if (!status || !tools) return null;
	return <StatusText count={tools.length} status={status.kind} />;
}

export function StatusText({
	count,
	status,
}: {
	readonly count: number;
	readonly status: McpStatus["kind"];
}) {
	const { t } = useMessages(messages);
	return (
		<Text data-mcp-status={status}>
			{status === "connected" ? t("connected", count) : t(status)}
		</Text>
	);
}

export function ServerSettings({ held, readOnly, thing }: Props) {
	const { t } = useMessages(messages);
	const read = held.can.read;
	const status = useWatch(read?.status);
	const alias = useWatch(read?.alias);
	const tools = useWatch(read?.tools);
	const skills = useWatch(read?.skills);
	const edit = readOnly ? undefined : held.can.edit;
	const transport = useWatch(held.can.edit?.transport);
	if (!status || alias === undefined || !tools || !skills) return null;
	const names = (all: readonly { readonly name: string }[]) =>
		all.map(({ name }) => name).join(", ") || t("none");
	return (
		<Stack align="stretch" gap="small">
			<Problem status={status} />
			<RowList>
				<ValueRow label={t("tools")} value={names(tools)} />
				{skills.length > 0 ? (
					<ValueRow label={t("skills")} value={names(skills)} />
				) : null}
			</RowList>
			{edit && transport ? (
				<>
					<ConnectionActions
						edit={edit}
						status={status}
						thing={thing}
						transport={transport}
					/>
					<SettingsValues edit={edit} kind={transport.kind} />
					<ConfigurationForm alias={alias} edit={edit} transport={transport} />
				</>
			) : null}
		</Stack>
	);
}

export function Problem({ status }: { readonly status: McpStatus }) {
	const text = useMessageText();
	const problem = status.kind === "connected" ? null : status.problem;
	if (!problem) return null;
	return (
		<Notice.Root
			live={false}
			semantic={status.kind === "signIn" ? "warning" : "negative"}
		>
			<Notice.Icon />
			{problem.details ? (
				<Notice.Trigger>{text(problem.message)}</Notice.Trigger>
			) : (
				<Notice.Title>{text(problem.message)}</Notice.Title>
			)}
			{problem.details ? (
				<Notice.Detail>
					<Text style={{ whiteSpace: "pre-wrap" }}>{problem.details}</Text>
				</Notice.Detail>
			) : null}
		</Notice.Root>
	);
}

function SettingsValues({
	edit,
	kind,
}: {
	readonly edit: Edit;
	readonly kind: McpTransport["kind"];
}) {
	const values = useWatch(edit.values);
	const action = useAction(edit);
	if (!values) return null;
	return (
		<SentValueRows
			error={action.error}
			file={values.file}
			kind={kind}
			names={values.names}
			onRemove={(name) =>
				void action.run((ctx) =>
					edit.setValues({ set: {}, remove: [name] }, ctx),
				)
			}
			onSet={async (name, value) => {
				const kept = await action.run((ctx) =>
					edit.setValues({ set: { [name]: value }, remove: [] }, ctx),
				);
				return kept.kind === "done";
			}}
			pending={action.pending}
		/>
	);
}
