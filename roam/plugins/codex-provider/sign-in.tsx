import { Stack } from "@earendil-works/elanor-react";
import {
	idOf,
	type InputOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	type AttemptId,
	CredentialSignIn,
	flowOf,
} from "@earendil-works/pi-roam/v1/auth";
import {
	builtInKindOf,
	ModelProvider,
} from "@earendil-works/pi-roam/v1/providers";
import {
	ErrorLine,
	type MakeProps,
	PickRow,
	RowList,
	RowNote,
	useHeld,
	useHeldEach,
	useMakeState,
	useMessages,
	useThing,
	useThings,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { useState } from "react";
import {
	type NativeSignIn,
	OpenAIResponsesKind,
	type ResponsesMode,
} from "./contract.ts";
import { messages } from "./messages.ts";

export const FLOW = flowOf(OpenAIResponsesKind);
export const PROVIDER_NAME = "Howaboua Codex";
type Props = MakeProps<InputOf<typeof OpenAIResponsesKind>>;
const providerTypes = { codex: "openai-codex", direct: "openai" } as const;

function nativeKind(mode: ResponsesMode) {
	const kind = builtInKindOf(providerTypes[mode]);
	if (!kind) throw new Error("Unknown OpenAI provider kind");
	return kind;
}

const fields = ["info", "source"] as const;
function useNativeSignIns(workspace: WorkspaceId, mode: ResponsesMode) {
	const kind = nativeKind(mode);
	const list = useThings(workspace, { kind });
	const rows =
		list.kind === "ready"
			? list.rows.filter((row) => row.available && !row.hidden && row.letIn)
			: [];
	const holds = useHeldEach(
		kind.contract,
		rows.map(({ thing }) => ({ workspace, thing })),
		fields,
	);
	const accounts = rows.flatMap((row, index) => {
		const hold = holds[index];
		if (hold?.kind !== "ready") return [];
		const { info, source } = hold.held.data;
		const provider = idOf(ModelProvider, row);
		if (
			!provider ||
			source.kind !== "stored" ||
			info.method !== "oauth" ||
			info.status !== "signedIn" ||
			info.providerType !== providerTypes[mode]
		)
			return [];
		return [{ provider, mode, name: row.name || info.providerName }];
	});
	return {
		accounts,
		loading: list.kind === "loading" || holds.some((h) => h.kind === "loading"),
		error:
			list.kind === "failed"
				? list.error
				: holds.find((h) => h.kind === "failed")?.error,
	};
}

export function NativeSignInRow({
	workspace,
	native,
}: {
	workspace: WorkspaceId;
	native: NativeSignIn;
}) {
	const { t } = useMessages(messages);
	const kind = nativeKind(native.mode);
	const list = useThings(workspace, { kind });
	const row =
		list.kind === "ready"
			? list.rows.find(
					(r) =>
						r.thing === native.provider && r.available && r.letIn && !r.hidden,
				)
			: undefined;
	const hold = useThing(kind, workspace, row && idOf(kind, row), fields);
	if (list.kind === "loading" || (row && hold.kind === "loading")) return null;
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	return (
		<ValueRow
			label={t("signInSource")}
			value={row?.name || data?.info.providerName || t("missingSignIn")}
			description={
				data?.info.status === "signedIn" &&
				data.info.method === "oauth" &&
				data.source.kind === "stored"
					? t("manageSignIn")
					: t("restoreSignIn")
			}
		/>
	);
}

export function ResponsesMake({ workspace, onState, blocked }: Props) {
	const { t } = useMessages(messages);
	const codex = useNativeSignIns(workspace, "codex");
	const direct = useNativeSignIns(workspace, "direct");
	const accounts = [...codex.accounts, ...direct.accounts];
	const loading = codex.loading || direct.loading;
	const error = codex.error ?? direct.error;
	const [choice, select] = useState<string>();
	// Default once, after both lists and all their sign-ins settle. A removed
	// provider must never make a different account the new default.
	if (choice === undefined && !loading) {
		const only = accounts.length === 1 && !error ? accounts[0] : undefined;
		select(only?.provider ?? (accounts.length === 0 ? "separate" : ""));
	}
	const account = accounts.find((a) => a.provider === choice);
	const separate = choice === "separate";
	const [done, setDone] = useState<AttemptId>();
	const auth = useHeld(CredentialSignIn, separate ? {} : undefined, [
		"attempt",
	]);
	const attempt = auth.kind === "ready" ? auth.held.data.attempt : null;
	const provider = account?.provider;
	const mode = account?.mode;
	const name =
		mode === "direct" ||
		(attempt?.method === "api_key" && attempt.attempt === done)
			? "Direct"
			: "Codex";
	useMakeState(onState, () => {
		if (provider && mode)
			return { kind: "ready", name, input: { native: { provider, mode } } };
		if (separate)
			return done
				? { kind: "ready", name, input: { attempt: done } }
				: { kind: "missing", name, line: t("finishSignIn") };
		return loading
			? { kind: "waiting", name }
			: { kind: "missing", name, line: t("chooseSignIn") };
	}, [provider, mode, name, separate, done, loading, t]);
	const options = accounts.map((a) => {
		const duplicate = accounts.some(
			(b) =>
				b.provider !== a.provider && b.name === a.name && b.mode === a.mode,
		);
		return {
			value: a.provider,
			label:
				a.name +
				" · " +
				(a.mode === "direct" ? "Direct" : "Codex") +
				(duplicate ? " · " + a.provider.slice(-8) : ""),
		};
	});
	return (
		<div inert={blocked}>
			<Stack gap="small">
				{error ? <ErrorLine text={error} /> : null}
				{choice !== undefined && (accounts.length > 0 || !separate) ? (
					<RowList>
						<PickRow<string>
							presentation="dropdown"
							label={t("signInSource")}
							placeholder={t("chooseSignIn")}
							value={separate ? "separate" : (provider ?? "")}
							options={[
								...options,
								{ value: "separate", label: t("separateSignIn") },
							]}
							onPick={(next) => {
								setDone(undefined);
								select(next);
							}}
						/>
					</RowList>
				) : null}
				{account ? <RowNote>{t("linkedAccess")}</RowNote> : null}
				{separate ? (
					<SignInResume value="started-here">
						<SignInForm
							flow={FLOW}
							name={PROVIDER_NAME}
							onDone={setDone}
							onUndone={() => setDone(undefined)}
							press="choices"
						/>
					</SignInResume>
				) : null}
			</Stack>
		</div>
	);
}
