import { Stack } from "@earendil-works/elanor-react";
import {
	idOf,
	type InputOf,
	type ThingId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	ErrorLine,
	type MakeProps,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useHeldEach,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useThings,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import {
	type FastChange,
	FastModeKind,
	type FastModeConfig,
	type FastRules,
	OpenAIResponsesKind,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { changeFast, isSubscription } from "./fast-rules.ts";
import { FastRows } from "./rows.tsx";

type Props = MakeProps<InputOf<typeof FastModeKind>>;

export function FastMake({ overrides, ...props }: Props) {
	return overrides === undefined ? (
		<Form {...props} start={[]} />
	) : (
		<FromThing {...props} thing={overrides} />
	);
}

function FromThing({ thing, ...props }: Props & { thing: ThingId }) {
	const { start } = useOverriddenStart(
		FastModeKind,
		props.workspace,
		thing,
		["rules"],
		({ rules }) => rules,
		[],
	);
	return start === undefined ? null : <Form {...props} start={start} />;
}

function Form({
	workspace,
	onState,
	blocked,
	prefill,
	start,
}: Props & { start: FastRules }) {
	const [rules, setRules] = useState(() =>
		prefill?.rules ? prefill.rules.reduce(changeFast, start) : start,
	);
	useMakeState(onState, () => ({ kind: "ready", input: { rules } }), [rules]);
	return (
		<Accounts
			workspace={workspace}
			rules={rules}
			pending={blocked}
			set={(change) => setRules((current) => changeFast(current, change))}
		/>
	);
}

export function FastSettings({
	workspace,
	held,
	readOnly,
}: ThingSettingsProps<typeof FastModeKind>) {
	const rules = useWatch(held.can.read?.rules);
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	if (!rules) return null;
	return (
		<>
			{action.error !== undefined ? <ErrorLine text={action.error} /> : null}
			<Accounts
				workspace={workspace}
				rules={rules}
				pending={action.pending}
				set={
					edit
						? (change) => void action.run((ctx) => edit.setFast(change, ctx))
						: undefined
				}
			/>
		</>
	);
}

function Accounts({
	workspace,
	rules,
	pending,
	set,
}: {
	workspace: WorkspaceId;
	rules: FastRules;
	pending: boolean;
	set: ((change: FastChange) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const list = useThings(workspace, { kind: OpenAIResponsesKind });
	const rows =
		list.kind === "ready"
			? list.rows.filter((row) => row.available && !row.hidden && row.letIn)
			: [];
	const holds = useHeldEach(
		OpenAIResponsesKind.contract,
		rows.map(({ thing }) => ({ workspace, thing })),
		["info"],
	);
	if (list.kind === "failed") return <ErrorLine text={list.error} />;
	if (list.kind === "loading" || holds.some((h) => h.kind === "loading"))
		return null;
	const accounts = rows.flatMap((row, i) => {
		const hold = holds[i];
		const provider = idOf(OpenAIResponsesKind, row);
		if (!provider || hold?.kind !== "ready") return [];
		if (!isSubscription(hold.held.data.info)) return [];
		const fast: Partial<FastModeConfig> = {};
		for (const rule of rules)
			if (rule.provider === provider) fast[rule.family] = rule.tier;
		const name = rows.some((r) => r.thing !== provider && r.name === row.name)
			? row.name + " · " + provider.slice(-8)
			: row.name;
		return [{ provider, name, fast, edit: hold.held.can.edit && set }];
	});
	const unavailable = rules.filter(
		(r) => !accounts.some((a) => a.provider === r.provider && a.edit),
	);
	return (
		<Stack gap="small">
			<RowNote>{t("fastPolicyLine")}</RowNote>
			{!accounts.length ? <RowNote>{t("fastNoAccount")}</RowNote> : null}
			{accounts.map(({ provider, name, fast, edit }) => (
				<FastRows
					key={provider}
					account={name}
					fast={fast}
					pending={pending}
					set={
						edit
							? (family, tier) => edit({ provider, family, tier })
							: undefined
					}
				/>
			))}
			{set && unavailable.length ? (
				<RowList>
					{unavailable.map((rule) => (
						<ActionRow
							key={rule.provider + rule.family}
							disabled={pending}
							label={t("fastRemove", rule.provider.slice(-8), rule.family)}
							onChoose={() => set({ ...rule, tier: null })}
						/>
					))}
				</RowList>
			) : null}
		</Stack>
	);
}
