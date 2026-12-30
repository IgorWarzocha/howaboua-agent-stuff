import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import {
	contribute,
	type defineFacet,
	idOf,
	mayMake,
} from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import {
	ConversationChoice,
	type SendPart,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	BoltIcon,
	Components,
	componentOf,
	ErrorLine,
	inEffectOf,
	useAction,
	useHeld,
	useMakeIn,
	useMessages,
	useThing,
	useThings,
	useWatch,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	Composer,
	type ComposerProps,
	composerPart,
	type SessionPartProps,
	type TextSourceProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, useEffect } from "react";
import {
	FastModeKind,
	type FastTier,
	OpenAIResponsesKind,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { openaiResponsesPlugin } from "../plugin.ts";
import {
	resolveCodexModelFamily,
	supportsUltrafastModel,
} from "../shared/fast-mode.ts";
import styles from "./fast-command.module.css";
import { changeFast, isSubscription } from "./fast-rules.ts";

type Facet = Parameters<Parameters<typeof defineFacet>[0]>;
type Context = Parameters<ComposerProps["send"]>[2];
type ComponentEntry = ReturnType<typeof componentOf>;
type RunFast = (argument: string, ctx: Context) => Promise<void>;

const COMMAND = /^\/fast(?:\s+([\s\S]*))?$/;

/** What `/fast` does in each conversation shown now. Absent where its model has no Fast mode to change. */
const running = new Map<string, RunFast>();
const keyOf = ({
	session,
	conversation,
}: {
	session?: string | undefined;
	conversation?: string | undefined;
}) => session + "/" + conversation;

/** `/fast`: Fast mode for this session, switched as the person who sends it and without a turn. */
export function fastCommand(...[host, self]: Facet) {
	composerPart(self, {
		slot: "footer",
		part: openaiResponsesPlugin.id("fast"),
		component: ({ where }) =>
			where.session && where.conversation ? (
				<FastState session={where.session} conversation={where.conversation} />
			) : null,
	});
	composerPart(self, {
		slot: "suggestions",
		part: openaiResponsesPlugin.id("fast-command"),
		trigger: { character: "/", position: "start" },
		completes: {
			kind: "text",
			title: messages.message("fastMode"),
			source: FastSource,
		},
	});
	// Roam sends everything but its own /compact to the agent. Stand in front of
	// the composer there is, and hand it all other messages untouched.
	contribute(host, openaiResponsesPlugin.id("fast-composer"), (part) => {
		const replacement = part.writable<readonly ComponentEntry[]>([]);
		part.contribute(Components, replacement);
		let ours: unknown;
		let behind: unknown;
		part.on(part.registry(Components), ({ value }) => {
			const current = value.get(Composer.name)?.value.component;
			if (!current || current === ours || current === behind) return;
			behind = current;
			// The registry erases props. This entry is the composer's by its name.
			const component = withFast(
				current as unknown as ComponentType<ComposerProps>,
			);
			ours = component;
			replacement.set([componentOf(Composer, component, { replaces: true })]);
		});
	});
}

function withFast(BuiltIn: ComponentType<ComposerProps>) {
	return function FastComposer(props: ComposerProps) {
		return (
			<BuiltIn
				{...props}
				send={(parts, how, ctx, handOver) => {
					const argument = how.to === "people" ? undefined : fastAsked(parts);
					const run = running.get(keyOf(props.where));
					return argument !== undefined && run
						? run(argument, ctx)
						: props.send(parts, how, ctx, handOver);
				}}
			/>
		);
	};
}

function fastAsked(parts: readonly SendPart[]) {
	if (!parts.every((part) => typeof part === "string")) return undefined;
	const command = COMMAND.exec(parts.join(""));
	return command ? (command[1] ?? "").trim().toLowerCase() : undefined;
}

function FastSource({ query, where, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	const hint = t("fastCommandHint");
	const key = keyOf(where);
	useEffect(() => {
		const score = running.has(key) ? rankLabel(query, "fast") : 0;
		report({
			query,
			items:
				score > 0
					? [{ key: "fast", label: "fast", hint, score, insert: "/fast " }]
					: [],
			done: true,
		});
	}, [query, report, hint, key]);
	return null;
}

/** Runs `/fast` for its conversation, and toggles the same session override. */
function FastState({ session, conversation }: SessionPartProps) {
	const { t } = useMessages(messages);
	const fast = useFastMode({ session, conversation });
	const action = useAction();
	const key = keyOf({ session, conversation });
	useEffect(() => {
		if (!fast) return;
		const run: RunFast = async (argument, ctx) => {
			const tier = tierAsked(argument, fast.tier);
			if (!tier) throw new Error(t("fastCommandUsage"));
			await fast.set(tier, ctx);
		};
		running.set(key, run);
		return () => {
			if (running.get(key) === run) running.delete(key);
		};
	});
	if (!fast) return null;
	const on = fast.tier !== "off";
	const label = t(
		!on
			? "fastModeOff"
			: fast.tier === "ultrafast"
				? "fastUltrafastOn"
				: "fastPriorityOn",
	);
	return (
		<>
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<IconButton
							aria-label={t("fastMode")}
							aria-pressed={on}
							aria-busy={action.pending}
							className={styles["fast"]}
							disabled={action.pending}
							focusableWhenDisabled
							hierarchy="tertiary"
							semantic={on ? "information" : "neutral"}
							onClick={() =>
								void action.run((ctx) => fast.set(on ? "off" : "priority", ctx))
							}
						/>
					}
				>
					<BoltIcon />
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup>{label}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
			{action.error && <ErrorLine text={action.error} />}
		</>
	);
}

function tierAsked(argument: string, now: FastTier): FastTier | undefined {
	switch (argument) {
		case "":
			return now === "off" ? "priority" : "off";
		case "on":
		case "priority":
			return "priority";
		case "off":
		case "ultrafast":
			return argument;
		default:
			return undefined;
	}
}

/** The tier the next request uses, and the switch for this session. Nothing where the person can't change it. */
function useFastMode({ session, conversation }: SessionPartProps) {
	const { t } = useMessages(messages);
	const choice = useHeld(ConversationChoice, { session, conversation }, [
		"model",
	]);
	const model = choice.kind === "ready" ? choice.held.data.model : undefined;
	const providers = useThings(session, { kind: OpenAIResponsesKind });
	const row =
		providers.kind === "ready"
			? providers.rows.find((item) => item.thing === model?.provider)
			: undefined;
	const provider = row && idOf(OpenAIResponsesKind, row);
	const account = useThing(OpenAIResponsesKind, session, provider, ["info"]);
	const held = account.kind === "ready" ? account.held : undefined;
	const options = useWatch(held?.can.edit?.options);

	const policies = useThings(session, { kind: FastModeKind });
	const own = useThings(session, { kind: FastModeKind, from: "here" });
	const effective =
		policies.kind === "ready"
			? inEffectOf(policies.rows, FastModeKind.name)
			: undefined;
	const policy = useThing(
		FastModeKind,
		session,
		effective && idOf(FastModeKind, effective),
		[],
	);
	const heldPolicy = policy.kind === "ready" ? policy.held : undefined;
	const saved = useWatch(heldPolicy?.can.read?.rules);
	const workspace = useWorkspace(session, ["makes"]);
	const makeIn = useMakeIn();

	if (!model || !provider || !held || !options) return undefined;
	if (!isSubscription(held.data.info)) return undefined;
	// Until the rules are known, a switch could drop what a project set.
	if (policies.kind !== "ready" || own.kind !== "ready") return undefined;
	if (effective && !saved) return undefined;
	const rules = saved ?? [];
	const family = resolveCodexModelFamily(model.model) ?? "other";
	const chosen =
		rules.find((rule) => rule.provider === provider && rule.family === family)
			?.tier ?? options.fast[family];
	const tier =
		chosen === "ultrafast" && !supportsUltrafastModel(model.model)
			? "priority"
			: chosen;
	const here = own.rows.some((item) => item.thing === effective?.thing);
	const edit = here ? heldPolicy?.can.edit : undefined;
	const makes =
		!here &&
		workspace.kind === "ready" &&
		mayMake(workspace.held.data.makes, FastModeKind);
	if (!edit && !makes) return undefined;
	return {
		tier,
		async set(next: FastTier, ctx: Context) {
			// Every family, so another Codex model in this session keeps the choice.
			const change = { provider, family: "all", tier: next } as const;
			if (edit) await edit.setFast(change, ctx);
			else
				await makeIn(
					session,
					FastModeKind,
					{
						name: t("fastPolicy"),
						input: { rules: changeFast(rules, change) },
					},
					ctx,
				);
		},
	};
}
