import {
	ActionRow,
	CheckIcon,
	ErrorLine,
	InputRow,
	KeyIcon,
	PickRow,
	RefreshIcon,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	TextRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { GuestKind, Reach, Through } from "../contract.ts";
import { messages } from "../messages.ts";

const THROUGHS = ["events", "grokbot", "bridge"] as const;
export function useThroughs() {
	const { t } = useMessages(messages);
	return THROUGHS.map((value) => ({ value, label: t(value) }));
}

const portOf = (text: string) => {
	const port = /^\d{1,5}$/.test(text) ? Number(text) : 0;
	return port >= 1 && port <= 65_535 ? port : undefined;
};

/** Where it lives and the key it comes in with. */
export function ConnectionSettings({
	held,
}: Pick<ThingSettingsProps<typeof GuestKind>, "held">) {
	const { t } = useMessages(messages);
	const { configure } = held.can;
	const reach = useWatch(configure?.reach);
	const routineKey = useWatch(configure?.routineKey);
	const keyed = useWatch(configure?.keyed);
	const connected = useWatch(configure?.connected);
	const address = useWatch(configure?.address);
	const port = useWatch(configure?.port);
	const problem = useWatch(configure?.problem);
	const action = useAction(configure);
	const options = useThroughs();
	const [url, setUrl] = useState<string>();
	const [secret, setSecret] = useState("");
	const [typedPort, setTypedPort] = useState<string>();
	const [key, setKey] = useState("");
	const [copied, setCopied] = useState(false);
	if (!configure || !reach || port === undefined) return null;
	const here = reach.through !== "bridge";
	const setReach = (next: Partial<Reach>, routine = "") =>
		action.run(async (ctx) => {
			await configure.setReach(
				{ reach: { ...reach, ...next }, routineKey: routine },
				ctx,
			);
			setUrl(undefined);
			setSecret("");
		});
	const newPort = typedPort === undefined ? undefined : portOf(typedPort);
	const typed = (url !== undefined && url !== reach.url) || secret;
	return (
		<>
			<RowHeading>{t("connection")}</RowHeading>
			<RowList>
				<PickRow
					label={t("through")}
					onPick={(through: Through) => void setReach({ through })}
					options={options}
					value={reach.through}
				/>
				<ValueRow
					label={t("state")}
					value={t(connected ? "connected" : "notConnected")}
				/>
				{reach.through === "grokbot" ? (
					<>
						<InputRow
							label={t("routineUrl")}
							onChange={setUrl}
							value={url ?? reach.url}
						/>
						<InputRow
							label={t("routineKey")}
							onChange={setSecret}
							{...(routineKey ? { placeholder: t("savedKey") } : {})}
							secret
							value={secret}
						/>
						{typed ? (
							<ActionRow
								disabled={action.pending}
								Icon={CheckIcon}
								label={t("save")}
								onChoose={() =>
									void setReach({ url: url ?? reach.url }, secret)
								}
							/>
						) : null}
						<SwitchRow
							checked={reach.several}
							label={t("several")}
							onChange={(several) => void setReach({ several })}
						/>
					</>
				) : null}
				{here ? (
					<>
						<InputRow
							label={t("port")}
							onChange={setTypedPort}
							value={typedPort ?? String(port)}
						/>
						{problem && (typedPort === undefined || newPort === port) ? (
							<ActionRow
								disabled={action.pending}
								Icon={RefreshIcon}
								label={t("again")}
								onChoose={() =>
									void action.run((ctx) => configure.setPort({ port }, ctx))
								}
							/>
						) : null}
						{typedPort !== undefined && newPort !== port ? (
							newPort ? (
								<ActionRow
									disabled={action.pending}
									Icon={CheckIcon}
									label={t("save")}
									onChoose={() =>
										void action.run(async (ctx) => {
											await configure.setPort({ port: newPort }, ctx);
											setTypedPort(undefined);
										})
									}
								/>
							) : (
								<RowNote>{t("portWrong")}</RowNote>
							)
						) : null}
						{address ? <TextRow empty="" text={address} whole /> : null}
					</>
				) : null}
				{key ? (
					<>
						<TextRow empty="" text={key} whole />
						<RowNote>{t("keyNote")}</RowNote>
						<ActionRow
							Icon={copied ? CheckIcon : KeyIcon}
							label={t(copied ? "copied" : "copyKey")}
							onChoose={() =>
								void navigator.clipboard
									?.writeText(key)
									.then(() => setCopied(true))
							}
						/>
					</>
				) : (
					<>
						<ActionRow
							disabled={action.pending}
							Icon={KeyIcon}
							label={t(keyed ? "replaceKey" : "newKey")}
							onChoose={() =>
								void action.run(async (ctx) => {
									const made = await configure.newKey({}, ctx);
									setCopied(false);
									setKey(made.key);
								})
							}
						/>
						{keyed ? <RowNote>{t("replaceNote")}</RowNote> : null}
					</>
				)}
			</RowList>
			{here && problem ? <ErrorLine text={problem} /> : null}
			{action.error ? <ErrorLine text={action.error} /> : null}
		</>
	);
}
