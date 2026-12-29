// Inbox request form for agent `request_input` handoffs.

import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT, type Static } from "@earendil-works/pi-roam/v1";
import {
	type RequestFormProps,
	useHeld,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type BrowserInputRequest, BrowserSession } from "../contract.ts";
import { BrowserPane } from "../contract.web.ts";
import { messages } from "../messages.ts";

type Props = RequestFormProps<
	Static<typeof BrowserInputRequest.input>,
	Static<typeof BrowserInputRequest.answer>
>;

const REQUEST_VIEW =
	"request-" + crypto.getRandomValues(new Uint32Array(2)).join("-");
const TABS_FIELD = ["tabs"] as const;

export function BrowserInputDescription({ input }: Pick<Props, "input">) {
	return input.title || input.url || input.machineName;
}

export function BrowserInputRequestForm({
	input,
	canAnswer,
	pending,
	answer,
	decline,
}: Props) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const links = useLinks();
	const hold = useHeld(
		BrowserSession,
		canAnswer
			? {
					session: input.session,
					machine: input.machine,
					view: REQUEST_VIEW,
				}
			: undefined,
		TABS_FIELD,
	);
	const control = hold.kind === "ready" ? hold.held.can.control : undefined;
	const profileLine =
		input.profile === "user"
			? t("inUserBrowser", input.machineName)
			: input.profile === "private"
				? t("inPrivateBrowser")
				: t("inAgentBrowser", input.machineName);

	const openBrowser = () => {
		if (side) {
			side.open(BrowserPane, { tab: input.tabId });
		} else {
			links.open({ kind: "workspace", workspace: input.session });
		}
	};

	const finish = async () => {
		if (control) {
			await control
				.clearInputRequest({ tabId: input.tabId }, BACKGROUND_CONTEXT)
				.catch(() => {});
		}
		await answer({});
	};

	return (
		<Stack align="stretch" gap="small">
			<Text>{profileLine}</Text>
			{input.url ? <Text>{input.url}</Text> : null}
			{input.note ? <Text>{input.note}</Text> : null}
			<Stack direction="row" gap="small">
				<Button disabled={pending} hierarchy="secondary" onClick={openBrowser}>
					{t("openBrowser")}
				</Button>
				{canAnswer ? (
					<>
						<Button disabled={pending} onClick={() => void finish()}>
							{t("done")}
						</Button>
						<Button
							disabled={pending}
							hierarchy="tertiary"
							onClick={() => void decline()}
						>
							{t("decline")}
						</Button>
					</>
				) : null}
			</Stack>
		</Stack>
	);
}
