import { IconButton } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	AutoAwesomeIcon,
	CloseIcon,
	KeyboardIcon,
	Menu,
	MoreHorizIcon,
	PersonIcon,
	RefreshIcon,
	SubdirectoryArrowRightIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import type { PaneControls } from "./browser-pane.tsx";
import styles from "./browser.module.css";
import { messages } from "./messages.ts";

export function Toolbar({
	tabId,
	currentUrl,
	manual,
	browsing,
	control,
	run,
	transfer,
	devices,
}: PaneControls & {
	tabId: string | undefined;
	currentUrl: string;
	manual: boolean;
	browsing: boolean;
	transfer: () => void;
	devices: ReactNode;
}) {
	const { t } = useMessages(messages);
	const [typingTab, setTypingTab] = useState<string>();
	const handoff = manual ? t("release") : t("takeover");
	const showHandoff = control && (manual || browsing);
	const typing = tabId && control && typingTab === tabId;
	return (
		<div className={styles.toolbar}>
			{typing ? (
				<Typing
					onClose={() => setTypingTab(undefined)}
					onSend={(text) => {
						run(() =>
							text
								? control.type({ tabId, text }, BACKGROUND_CONTEXT)
								: control.pressKey({ tabId, key: "Enter" }, BACKGROUND_CONTEXT),
						);
					}}
				/>
			) : (
				<>
					<div className={styles.navigation}>
						{(["back", "forward", "reload"] as const).map((action) => (
							<IconButton
								key={action}
								aria-label={t(action)}
								title={t(action)}
								disabled={!control}
								onClick={() =>
									control && run(() => control[action]({}, BACKGROUND_CONTEXT))
								}
							>
								{action === "reload" ? (
									<RefreshIcon />
								) : (
									<ArrowBackIcon
										className={
											action === "forward" ? styles.forward : undefined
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
							run(() => control.navigate({ url }, BACKGROUND_CONTEXT))
						}
					/>
					<div className={styles.actions}>
						{showHandoff ? (
							<IconButton
								title={handoff}
								aria-label={handoff}
								onClick={transfer}
							>
								{manual ? <AutoAwesomeIcon /> : <PersonIcon />}
							</IconButton>
						) : null}
						{control || devices ? (
							<Menu.Root>
								<Menu.Trigger
									render={
										<IconButton title={t("more")} aria-label={t("more")} />
									}
								>
									<MoreHorizIcon />
								</Menu.Trigger>
								<Menu.Portal>
									<Menu.Positioner align="end" sideOffset={4}>
										<Menu.Popup>
											{control && tabId ? (
												<Menu.Item
													icon={<KeyboardIcon />}
													onClick={() => setTypingTab(tabId)}
												>
													{t("keyboard")}
												</Menu.Item>
											) : null}
											{control && !showHandoff ? (
												<Menu.Item icon={<PersonIcon />} onClick={transfer}>
													{handoff}
												</Menu.Item>
											) : null}
											{devices}
											{control ? (
												<Menu.Item
													icon={<CloseIcon />}
													onClick={() =>
														run(() =>
															control.disconnect({}, BACKGROUND_CONTEXT),
														)
													}
												>
													{t("disconnect")}
												</Menu.Item>
											) : null}
										</Menu.Popup>
									</Menu.Positioner>
								</Menu.Portal>
							</Menu.Root>
						) : null}
					</div>
				</>
			)}
		</div>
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
	useLayoutEffect(() => {
		if (editing) input.current?.select();
	}, [editing]);
	return (
		<form
			className={styles.address}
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
			className={styles.typing}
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
				placeholder={t("keyboard")}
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
