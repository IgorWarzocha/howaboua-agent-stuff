import { Button, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type RequestFormProps,
	useAction,
	useMessages,
	useTargetNames,
	useThing,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useRef } from "react";
import { McpServerKind } from "../contract.ts";
import { messages } from "../messages.ts";
import type { SignInRequest } from "../requests.ts";
import { type Edit, ServerSignIn } from "./server-sign-in.tsx";

type Props = RequestFormProps<
	Static<typeof SignInRequest.input>,
	Static<typeof SignInRequest.answer>
>;

const NAME = ["name"] as const;

export function SignInDescription({ input }: Pick<Props, "input">) {
	const { t } = useMessages(messages);
	const things = useMemo(() => [input.server], [input.server]);
	const names = useTargetNames({ things, at: input.workspace });
	return t("signInAsks", names.things.get(input.server)?.name ?? "");
}

/** Stays mounted while the request is read again, or a sign-in under way would end. */
export function SignInRequestForm(form: Props) {
	const { canAnswer, decline, failed, input, pending, refreshing } = form;
	const { t } = useMessages(messages);
	const answering = canAnswer || refreshing;
	const hold = useThing(
		McpServerKind,
		input.workspace,
		answering ? input.server : undefined,
		NAME,
	);
	if (!answering || hold.kind === "loading") return null;
	const edit = hold.kind === "ready" ? hold.held.can.edit : undefined;
	return (
		<div hidden={refreshing} inert={refreshing || pending}>
			<Stack align="stretch" gap="medium">
				{hold.kind === "failed" ? <ErrorLine text={hold.error} /> : null}
				{hold.kind === "ready" && edit ? (
					<Step edit={edit} form={form} name={hold.held.data.name} />
				) : null}
				{hold.kind !== "failed" && !edit ? (
					<Text>{t("signInNotYours")}</Text>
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

/** Answers by itself once a sign-in made here has the server connected. */
function Step({
	edit,
	form,
	name,
}: {
	readonly edit: Edit;
	readonly form: Props;
	readonly name: string;
}) {
	const { t } = useMessages(messages);
	const status = useWatch(edit.status);
	const action = useAction(edit);
	const signedIn = useRef(false);
	const { answer, canAnswer, input, pending } = form;
	const connected = status?.kind === "connected";
	useEffect(() => {
		if (!signedIn.current || !connected || !canAnswer || pending) return;
		signedIn.current = false;
		void answer({});
	}, [answer, canAnswer, connected, pending]);
	if (!status) return null;
	return (
		<>
			{status.kind === "signIn" ? (
				<ServerSignIn
					edit={edit}
					label={t("signInAction")}
					name={name}
					onDone={(attempt) =>
						void action.run(async (ctx) => {
							signedIn.current = true;
							await edit.signIn({ attempt }, ctx);
						})
					}
					thing={input.server}
				/>
			) : (
				<Text>{connected ? t("signedInAlready") : t(status.kind)}</Text>
			)}
			{connected ? (
				<Button onClick={() => void answer({})} pending={pending}>
					{t("done")}
				</Button>
			) : null}
			{/* Another card may have used the same sign-in: only what still needs one is an error. */}
			{action.error !== undefined && status.kind === "signIn" ? (
				<ErrorLine text={action.error} />
			) : null}
		</>
	);
}
