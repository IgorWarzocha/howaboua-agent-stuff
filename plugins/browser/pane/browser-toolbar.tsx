import { Button, IconButton } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	CloseIcon,
	KeyboardIcon,
	RefreshIcon,
	SubdirectoryArrowRightIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AgentPresence, BrowserTab } from "../contract.ts";
import type { PaneControls } from "./browser-pane.tsx";
import styles from "./browser.module.css";
import { messages } from "../messages.ts";

const WHERE = {
	agent: "inAgentBrowser",
	private: "inPrivateBrowser",
	user: "inUserBrowser",
} as const;

export function Toolbar({
	tab,
	machine,
	agents,
	currentUrl,
	liveView,
	control,
	run,
}: PaneControls & {
	/** Without it nobody sees where their typing goes. */
	liveView: boolean;
	tab: BrowserTab;
	machine: string;
	agents: readonly AgentPresence[];
	currentUrl: string;
}) {
	const { t } = useMessages(messages);
	const [typing, setTyping] = useState(false);
	const tabId = tab.id;
	const manual = tab.control === "manual";
	const status = manual
		? t("manual")
		: tab.control === "occupied"
			? t("occupied", tab.controller)
			: agents.length
				? agents
						.map(({ name, action }) => (name || t("agent")) + " " + t(action))
						.join(" · ")
				: t(WHERE[tab.profile], machine);
	return (
		<>
			<div className={styles["toolbar"]}>
				{typing && control ? (
					<Typing
						onClose={() => setTyping(false)}
						onSend={(text) => {
							run(() =>
								text
									? control.type({ tabId, text }, BACKGROUND_CONTEXT)
									: control.pressKey(
											{ tabId, key: "Enter" },
											BACKGROUND_CONTEXT,
										),
							);
						}}
					/>
				) : (
					<>
						<div className={styles["navigation"]}>
							{(["back", "forward", "reload"] as const).map((action) => (
								<IconButton
									key={action}
									aria-label={t(action)}
									title={t(action)}
									disabled={!control}
									onClick={() =>
										control &&
										run(() => control[action]({ tabId }, BACKGROUND_CONTEXT))
									}
								>
									{action === "reload" ? (
										<RefreshIcon />
									) : (
										<ArrowBackIcon
											className={
												action === "forward" ? styles["forward"] : undefined
											}
										/>
									)}
								</IconButton>
							))}
						</div>
						<Address
							currentUrl={currentUrl}
							readOnly={!control}
							navigate={(url) =>
								control &&
								run(() => control.navigate({ tabId, url }, BACKGROUND_CONTEXT))
							}
						/>
						<div className={styles["actions"]}>
							{control && liveView ? (
								<IconButton
									aria-label={t("keyboard")}
									title={t("keyboard")}
									onClick={() => setTyping(true)}
								>
									<KeyboardIcon />
								</IconButton>
							) : null}
						</div>
					</>
				)}
			</div>
			<div className={styles["handoff"]}>
				<output data-present={agents.length > 0}>
					{status}
					{tab.request !== "none" ? (
						<strong>
							{tab.request === "control" ? t("needsControl") : t("needsInput")}
						</strong>
					) : null}
				</output>
				{control ? (
					<Button
						onClick={() =>
							run(() =>
								control.takeover(
									{ tabId, manual: !manual },
									BACKGROUND_CONTEXT,
								),
							)
						}
					>
						{!manual
							? t("takeover")
							: tab.request === "none"
								? t("release")
								: t("handBack")}
					</Button>
				) : null}
			</div>
		</>
	);
}
function displayHost(url: string) {
	const parsed = URL.parse(url);
	return parsed && (parsed.protocol === "http:" || parsed.protocol === "https:")
		? parsed.host
		: url;
}

function Address({
	currentUrl,
	readOnly,
	navigate,
}: {
	currentUrl: string;
	readOnly: boolean;
	navigate: (url: string) => void;
}) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<string>();
	const input = useRef<HTMLInputElement>(null);
	const editing = draft !== undefined;
	useEffect(() => {
		if (!currentUrl && !readOnly) input.current?.focus();
	}, [currentUrl, readOnly]);
	useLayoutEffect(() => {
		if (editing) input.current?.select();
	}, [editing]);
	return (
		<form
			className={styles["address"]}
			onSubmit={(e) => {
				e.preventDefault();
				const value = draft?.trim();
				if (!value || readOnly) return;
				input.current?.blur();
				navigate(/^https?:\/\//i.test(value) ? value : "https://" + value);
			}}
		>
			<input
				ref={input}
				readOnly={readOnly}
				aria-label={t("address")}
				inputMode="url"
				enterKeyHint="go"
				autoCapitalize="none"
				autoComplete="off"
				spellCheck={false}
				onFocus={() => setDraft(currentUrl)}
				onBlur={() => setDraft(undefined)}
				onKeyDown={(e) => {
					if (e.key === "Escape") e.currentTarget.blur();
				}}
				onChange={(e) => setDraft(e.currentTarget.value)}
				placeholder={t("urlPlaceholder")}
				type="text"
				dir="ltr"
				value={draft ?? displayHost(currentUrl)}
			/>
		</form>
	);
}

function Typing({
	onClose,
	onSend,
}: {
	onClose: () => void;
	onSend: (text: string) => void;
}) {
	const { t } = useMessages(messages);
	const [input, setInput] = useState("");
	const field = useRef<HTMLInputElement>(null);
	useEffect(() => {
		field.current?.focus();
	}, []);
	return (
		<form
			className={styles["typing"]}
			onSubmit={(e) => {
				e.preventDefault();
				onSend(input);
				setInput("");
				field.current?.focus();
			}}
		>
			<input
				ref={field}
				aria-label={t("keyboard")}
				placeholder={t("typeText")}
				autoComplete="off"
				value={input}
				onChange={(e) => setInput(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Escape") onClose();
				}}
			/>
			<IconButton type="submit" aria-label={t("send")} title={t("send")}>
				<SubdirectoryArrowRightIcon />
			</IconButton>
			<IconButton
				type="button"
				aria-label={t("closeKeyboard")}
				title={t("closeKeyboard")}
				onClick={onClose}
			>
				<CloseIcon />
			</IconButton>
		</form>
	);
}
