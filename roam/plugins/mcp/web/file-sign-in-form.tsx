import { Button, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type RequestFormProps,
	useHeld,
	useMessages,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import { McpFilesKind } from "../files-kind.ts";
import { messages } from "../messages.ts";
import type { FileSignInRequest } from "../requests.ts";
import { McpFileView } from "../session-files.ts";
import { type FilesEdit, FileSignIn } from "./file-server-row.tsx";

type Props = RequestFormProps<
	Static<typeof FileSignInRequest.input>,
	Static<typeof FileSignInRequest.answer>
>;

const VIEW_FIELDS = ["status"] as const;
const FILES_FIELDS = ["signedIn"] as const;

export function FileSignInDescription({ input }: Pick<Props, "input">) {
	const { t } = useMessages(messages);
	return t("signInAsks", input.name);
}

/** Stays mounted while the request is read again, or a sign-in under way would end. */
export function FileSignInRequestForm(form: Props) {
	const { canAnswer, decline, failed, input, pending, refreshing } = form;
	const { t } = useMessages(messages);
	const answering = canAnswer || refreshing;
	const filesHold = useThing(
		McpFilesKind,
		input.workspace,
		answering ? input.files : undefined,
		FILES_FIELDS,
	);
	const viewHold = useHeld(
		McpFileView,
		answering ? { session: input.session, link: input.link } : undefined,
		VIEW_FIELDS,
	);
	if (!answering || filesHold.kind === "loading" || viewHold.kind === "loading")
		return null;
	const edit = filesHold.kind === "ready" ? filesHold.held.can.edit : undefined;
	return (
		<div hidden={refreshing} inert={refreshing || pending}>
			<Stack align="stretch" gap="medium">
				{filesHold.kind === "failed" ? (
					<ErrorLine text={filesHold.error} />
				) : null}
				{viewHold.kind === "failed" ? (
					<ErrorLine text={viewHold.error} />
				) : null}
				{filesHold.kind === "ready" && edit && viewHold.kind === "ready" ? (
					<FileSignInStep
						edit={edit}
						form={form}
						status={viewHold.held.data.status.kind}
					/>
				) : null}
				{filesHold.kind !== "failed" && !edit ? (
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

function FileSignInStep({
	edit,
	form,
	status,
}: {
	readonly edit: FilesEdit;
	readonly form: Props;
	readonly status: "connecting" | "connected" | "signIn" | "failed";
}) {
	const { t } = useMessages(messages);
	const signedIn = useRef(false);
	const { answer, canAnswer, input, pending } = form;
	const connected = status === "connected";

	useEffect(() => {
		if (!signedIn.current || !connected || !canAnswer || pending) return;
		signedIn.current = false;
		void answer({});
	}, [answer, canAnswer, connected, pending]);

	return (
		<>
			{status === "signIn" ? (
				<FileSignIn
					asks
					edit={edit}
					link={input.link}
					onSignedIn={() => {
						signedIn.current = true;
					}}
					server={{ key: input.key, name: input.name }}
					thing={input.files}
				/>
			) : (
				<Text>{connected ? t("signedInAlready") : t(status)}</Text>
			)}
			{connected ? (
				<Button onClick={() => void answer({})} pending={pending}>
					{t("done")}
				</Button>
			) : null}
		</>
	);
}
