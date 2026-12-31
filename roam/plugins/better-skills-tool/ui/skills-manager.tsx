// The list in the settings: every skill in Roam by category, then the ones in files.
import { IconButton } from "@earendil-works/elanor-react";
import {
	type EpochMs,
	idOf,
	PI_WORKSPACE,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	AddThing,
	ErrorLine,
	InputRow,
	LayersIcon,
	NotAvailable,
	RowList,
	SearchField,
	useAction,
	useMessages,
	useNames,
	usePageSlot,
	useSelection,
	useTargetNames,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	type KeyboardEvent,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { messages } from "../messages.ts";
import { AllSkills, type Details, SkillKind } from "../skills/kind.ts";
import { type SkillRow, useSkillCalls } from "./calls.ts";
import { categoryOf, EmptyCategories, grouped, matches } from "./categories.ts";
import { CategoryGroup } from "./category-group.tsx";
import { DiskGroups } from "./disk-groups.tsx";
import { SkillActions } from "./skill-actions.tsx";
import styles from "./skills.module.css";

export type Shown = SkillRow & { place: string; touchedAt: EpochMs };

function useSkillRows() {
	const list = useSelection(AllSkills, { workspace: PI_WORKSPACE });
	const names = useNames();
	const { overlap } = useAction();
	const rows = list.kind === "ready" ? list.rows : undefined;
	const places = useTargetNames({
		workspaces: useMemo(
			() => [...new Set((rows ?? []).map(({ parent }) => parent))],
			[rows],
		),
	});
	const more = list.kind === "ready" && list.moreAfter ? list.more : undefined;
	// Categories only make sense over the whole list.
	useEffect(() => {
		if (more) void overlap((ctx) => more(ctx));
	}, [more, rows, overlap]);
	const shown = useMemo(
		() =>
			(rows ?? []).flatMap((row): Shown[] => {
				const id = idOf(SkillKind, { kind: row.kind, thing: row.row });
				if (!id) return [];
				const { description = "", category = "" } =
					(row.summary as Partial<Details> | null) ?? {};
				const at = places.workspaces.get(row.parent);
				return [
					{
						id,
						name: row.name,
						parent: row.parent,
						description,
						category,
						place: at ? names.place(at.kind, at.name) : "",
						touchedAt: row.touchedAt,
					},
				];
			}),
		[rows, places, names],
	);
	// Until the last page is here, a skill that seems missing may still come.
	return { list, shown, whole: list.kind === "ready" && !list.moreAfter };
}

// Only Roam skills have links. File rows offer a copy action, never a search result to open.
function useSearchKeys() {
	const manager = useRef<HTMLElement>(null);
	const current = () =>
		manager.current?.querySelector<HTMLAnchorElement>("a[data-skill-match]");
	function clearMatch() {
		current()?.removeAttribute("data-skill-match");
	}
	function navigate(event: KeyboardEvent) {
		if (
			!(event.target instanceof HTMLInputElement) ||
			event.nativeEvent.isComposing ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey ||
			!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)
		)
			return;
		const links = manager.current?.querySelectorAll<HTMLAnchorElement>(
			`a.${styles["skill"]}`,
		);
		if (!links?.length) return;
		event.preventDefault();
		event.stopPropagation();
		const selected = current();
		if (event.key === "Enter") {
			(selected ?? links[0])?.click();
			return;
		}
		const index = selected ? Array.from(links).indexOf(selected) : -1;
		const next =
			event.key === "ArrowDown"
				? Math.min(index + 1, links.length - 1)
				: index < 0
					? links.length - 1
					: Math.max(0, index - 1);
		clearMatch();
		const match = links[next];
		match?.setAttribute("data-skill-match", "");
		match?.scrollIntoView({ block: "nearest" });
	}
	return { manager, navigate, clearMatch };
}

export function SkillsManager() {
	const { manager, navigate, clearMatch } = useSearchKeys();
	const { t } = useMessages(messages);
	const { list, shown, whole } = useSkillRows();
	const calls = useSkillCalls();
	const action = useAction();
	const [search, setSearch] = useState("");
	const [empty, setEmpty] = usePageSlot(EmptyCategories, "page");
	const [adding, setAdding] = useState<"skill" | "category">();
	const [open, setOpen] = useState<Shown>();
	const root = useWorkspace(PI_WORKSPACE, ["info"]);
	const pi: WorkspaceId | undefined =
		root.kind === "ready" ? root.held.data.info.workspace : undefined;

	const found = shown.filter((row) =>
		matches(search, row.name, row.description, row.category, row.place),
	);
	const groups = grouped(found, search ? [] : empty);
	const categories = [
		...new Set([...shown.map(({ category }) => category), ...empty]),
	]
		.filter(Boolean)
		.sort();

	async function put(rows: readonly SkillRow[], category: string) {
		const moving = rows.filter((row) => row.category !== category);
		if (!moving.length) return;
		const { kind } = await action.run(async (ctx) => {
			const refused: string[] = [];
			for (const row of moving)
				await calls.change(row, { category }, ctx).catch((error: unknown) => {
					ctx.abortSignal?.throwIfAborted();
					refused.push(
						`${row.name}: ${error instanceof Error ? error.message : String(error)}`,
					);
				});
			if (refused.length) throw new Error(refused.join("\n"));
		});
		// A category stays where it is when its last skill leaves.
		if (kind === "done")
			setEmpty([
				...new Set([
					...empty.filter((name) => name !== category),
					...moving.map((row) => row.category).filter(Boolean),
				]),
			]);
	}
	async function rename(from: string, to: string) {
		if (from === to) return;
		await put(
			shown.filter((row) => row.category === from),
			to,
		);
		setEmpty(
			empty.includes(from) || !shown.some((row) => row.category === from)
				? [...new Set([...empty.filter((name) => name !== from), to])]
				: empty.filter((name) => name !== from),
		);
	}

	return (
		<section
			ref={manager}
			aria-label={t("kindTitle")}
			className={styles["manager"]}
		>
			<div
				className={styles["head"]}
				onKeyDownCapture={navigate}
				onBlur={clearMatch}
			>
				<SearchField
					placeholder={t("search")}
					value={search}
					onChange={(value) => {
						clearMatch();
						setSearch(value);
					}}
					autoFocus={false}
					clearLabel={t("clear")}
				/>
				<IconButton
					hierarchy="tertiary"
					aria-label={t("addCategory")}
					title={t("addCategory")}
					onClick={() => setAdding("category")}
				>
					<LayersIcon />
				</IconButton>
				<IconButton
					hierarchy="tertiary"
					aria-label={t("addSkill")}
					title={t("addSkill")}
					disabled={!pi}
					onClick={() => setAdding("skill")}
				>
					<AddIcon />
				</IconButton>
			</div>
			{adding === "category" && (
				<NewCategory
					add={(category) => {
						if (!categories.includes(category)) setEmpty([...empty, category]);
						setAdding(undefined);
					}}
				/>
			)}
			{action.error !== undefined && <ErrorLine text={action.error} />}
			{list.kind === "failed" ? (
				<ErrorLine text={list.error} />
			) : list.kind === "unavailable" ? (
				<NotAvailable />
			) : list.kind === "ready" && !groups.length ? (
				<p className={styles["muted"]}>{t(search ? "noMatch" : "empty")}</p>
			) : (
				groups.map(({ category, skills }) => (
					<CategoryGroup
						key={category}
						category={category}
						skills={skills}
						single={groups.length === 1 && !category}
						pending={action.pending}
						onDrop={(id) =>
							void put(
								shown.filter((row) => row.id === id),
								category,
							)
						}
						onOpen={setOpen}
						onRename={(to) => void rename(category, to)}
						onRemove={() => setEmpty(empty.filter((name) => name !== category))}
					/>
				))
			)}
			<DiskGroups search={search} inRoam={whole ? shown : undefined} />
			{adding === "skill" && pi && (
				<AddThing
					workspace={pi}
					kind={SkillKind}
					start={{ kind: SkillKind.name }}
					opens
					onAdded={() => setAdding(undefined)}
					onClose={() => setAdding(undefined)}
				/>
			)}
			{open && (
				<SkillActions
					row={open}
					category={shown.find(({ id }) => id === open.id)?.category ?? ""}
					categories={categories}
					onCategory={(category) => void put([open], category)}
					onClose={() => setOpen(undefined)}
				/>
			)}
		</section>
	);
}

function NewCategory({ add }: { add: (category: string) => void }) {
	const { t } = useMessages(messages);
	const [name, setName] = useState("");
	const category = categoryOf(name);
	return (
		<RowList>
			<InputRow
				label={t("addCategory")}
				value={name}
				onChange={setName}
				onSubmit={() => category && add(category)}
				// It opens from the button that asked for it.
				// oxlint-disable-next-line jsx-a11y/no-autofocus
				autoFocus
			/>
			{name.trim() && !category ? (
				<li>
					<ErrorLine text={t("badCategory")} />
				</li>
			) : null}
		</RowList>
	);
}
