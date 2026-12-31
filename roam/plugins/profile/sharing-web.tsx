import type {
	PersonId,
	ThingId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	ConfirmSheet,
	ErrorLine,
	GroupIcon,
	type Held,
	ManageDialog,
	NotAvailable,
	type ThingViewProps,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { Dashboard } from "./presentation.tsx";
import type { Snapshot } from "./profile.ts";
import { SharedProfileKind, ShareProfile, sharingMessages } from "./sharing.ts";
import styles from "./profile.module.css";

export function ShareButton() {
	const hold = useHeld(ShareProfile, {}, []);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	return hold.kind === "ready" ? <ShareAction held={hold.held} /> : null;
}

function ShareAction({
	held,
}: {
	held: Held<typeof ShareProfile, readonly []>;
}) {
	const { run, error, pending } = useAction(held);
	const { t } = useMessages(sharingMessages);
	const [confirming, confirm] = useState(false);
	const [target, setTarget] = useState<{
		thing: ThingId;
		workspace: WorkspaceId;
	}>();
	async function open() {
		const result = await run((ctx) =>
			held.plain.prepare({ create: false }, ctx),
		);
		if (result.kind !== "done") return;
		if (result.value) setTarget(result.value);
		else confirm(true);
	}
	return (
		<>
			<button
				type="button"
				className={styles["share"]}
				aria-label={t("share")}
				title={t("share")}
				disabled={pending}
				onClick={() => void open()}
			>
				<GroupIcon />
			</button>
			{error && <ErrorLine text={error} />}
			{confirming ? (
				<ConfirmSheet
					data={{ "data-profile-confirm": "" }}
					title={t("share")}
					text={t("visibility")}
					act={t("create")}
					danger={false}
					onClose={() => confirm(false)}
					onConfirm={async (ctx) => {
						const created = await held.plain.prepare({ create: true }, ctx);
						if (created && !ctx.abortSignal?.aborted) setTarget(created);
					}}
				/>
			) : (
				target && (
					<ManageDialog
						workspace={target.workspace}
						thing={target.thing}
						onClose={() => setTarget(undefined)}
					/>
				)
			)}
		</>
	);
}

export function SharedScreen({
	held,
	thing,
}: ThingViewProps<typeof SharedProfileKind>) {
	const [project, onPick] = useState("");
	const read = held.can.read;
	const { overlap, error, pending } = useAction(held);
	const [result, setResult] = useState<{
		name: string;
		person: PersonId;
		data: Snapshot;
		grant: typeof read;
		project: string;
		thing: ThingId;
	}>();
	useEffect(() => {
		if (!read) return;
		let active = true;
		void overlap((ctx) => read.readProfile({ project }, ctx)).then(
			(response) => {
				if (active && response.kind === "done")
					setResult({ ...response.value, grant: read, project, thing });
			},
		);
		return () => {
			active = false;
		};
	}, [read, thing, project, overlap]);
	if (!read) return <NotAvailable />;
	if (error) return <ErrorLine text={error} />;
	if (
		!result ||
		result.grant !== read ||
		result.thing !== thing ||
		result.project !== project
	)
		return null;
	if (!result.data.schedule.enabled) return <NotAvailable />;
	return (
		<div className={styles["screen"]}>
			<div className={styles["content"]}>
				<Dashboard
					key={project}
					data={result.data}
					publisher={result}
					updating={pending}
					project={project}
					onPick={onPick}
				/>
			</div>
		</div>
	);
}
