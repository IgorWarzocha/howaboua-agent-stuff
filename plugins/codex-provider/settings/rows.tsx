// Rows shared by the account's settings and the ones for other providers.

import {
	PickRow,
	RowHeading,
	RowList,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type {
	CacheKeepalive,
	CodexVerbosity,
	Compaction,
	CompactionMethod,
	FastModeConfig,
	FastTier,
	Keepalive,
	KeptUserMessages,
	LunaKeepalive,
	LunaKeepaliveInterval,
} from "../contract.ts";
import { messages } from "../messages.ts";

export function VerbosityRow({
	value,
	pending,
	set,
}: {
	value: CodexVerbosity;
	pending: boolean;
	set: ((verbosity: CodexVerbosity) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const verbosityOptions: readonly { value: CodexVerbosity; label: string }[] =
		[
			{ value: "low", label: t("verbosityLow") },
			{ value: "medium", label: t("verbosityMedium") },
			{ value: "high", label: t("verbosityHigh") },
		];
	return (
		<PickRow
			description={t("verbosityLine")}
			label={t("verbosity")}
			{...(set ? { onPick: set } : {})}
			options={verbosityOptions}
			pending={pending}
			presentation="dropdown"
			value={value}
		/>
	);
}

type TierRows<T> = {
	pending: boolean;
	set: ((family: keyof FastModeConfig, tier: T) => void) | undefined;
};

export function FastRows(
	props:
		| (TierRows<FastTier> & { account?: never; fast: FastModeConfig })
		| (TierRows<FastTier | null> & {
				account: string;
				fast: Partial<FastModeConfig>;
		  }),
) {
	const { t } = useMessages(messages);
	const fastOptions: { value: FastTier | "default"; label: string }[] = [
		{ value: "off", label: t("fastOff") },
		{ value: "priority", label: t("fastPriority") },
		{ value: "ultrafast", label: t("fastUltrafast") },
	];
	if (props.account !== undefined)
		fastOptions.unshift({ value: "default", label: t("fastDefault") });
	const families = {
		astra: t("fastAstra"),
		sol: t("fastSol"),
		terra: t("fastTerra"),
		luna: t("fastLuna"),
		other: t("fastOther"),
	} satisfies Record<keyof FastModeConfig, string>;
	return (
		<>
			<RowHeading>{props.account ?? t("fastMode")}</RowHeading>
			<RowList>
				{(Object.keys(families) as (keyof FastModeConfig)[]).map((family) => (
					<PickRow
						key={family}
						label={families[family]}
						{...(family === "astra" ? { description: t("fastAstraLine") } : {})}
						{...(props.set
							? {
									onPick: (tier: FastTier | "default") => {
										if (tier !== "default") props.set?.(family, tier);
										else if (props.account !== undefined)
											props.set?.(family, null);
									},
								}
							: {})}
						options={fastOptions}
						pending={props.pending}
						presentation="dropdown"
						value={props.fast[family] ?? "default"}
					/>
				))}
			</RowList>
		</>
	);
}

export function CompactionRows({
	value,
	pending,
	set,
}: {
	value: Compaction;
	pending: boolean;
	set: ((value: Compaction) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const row = { pending, presentation: "dropdown" as const };
	const methods: { value: CompactionMethod; label: string }[] = [
		{ value: "pi", label: t("compactionPi") },
		{ value: "v2", label: t("compactionV2") },
		{ value: "both", label: t("compactionBoth") },
	];
	return (
		<>
			<RowHeading>{t("compaction")}</RowHeading>
			<RowList>
				<PickRow
					{...row}
					label={t("compactionMethod")}
					description={t("compactionMethodLine")}
					options={methods}
					value={value.method}
					{...(set && {
						onPick: (method: CompactionMethod) => set({ ...value, method }),
					})}
				/>
				{value.method === "pi" ? null : (
					<PickRow
						{...row}
						label={t("compactionKeep")}
						description={t("compactionKeepLine")}
						options={(["8", "16", "32", "64"] as const).map((keep) => ({
							value: keep,
							label: keep + "k",
						}))}
						value={value.keep}
						{...(set && {
							onPick: (keep: KeptUserMessages) => set({ ...value, keep }),
						})}
					/>
				)}
			</RowList>
		</>
	);
}

export function KeepaliveRows({
	value,
	pending,
	set,
}: {
	value: Keepalive;
	pending: boolean;
	set: ((value: Keepalive) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const row = { pending, presentation: "dropdown" as const };
	return (
		<>
			<RowHeading>{t("keepalive")}</RowHeading>
			<RowList>
				<PickRow
					{...row}
					label={t("keepaliveStandard")}
					description={t("keepaliveStandardLine")}
					options={(["off", "25", "55"] as const).map((minutes) => ({
						value: minutes,
						label:
							minutes === "off" ? t("fastOff") : t("keepaliveEvery", minutes),
					}))}
					value={value.standard}
					{...(set && {
						onPick: (standard: CacheKeepalive) => set({ ...value, standard }),
					})}
				/>
				<PickRow
					{...row}
					label={t("keepaliveLuna")}
					description={t("keepaliveLunaLine")}
					options={(["off", "5", "10", "15"] as const).map((minutes) => ({
						value: minutes,
						label:
							minutes === "off" ? t("fastOff") : t("keepaliveFor", minutes),
					}))}
					value={value.luna}
					{...(set && {
						onPick: (luna: LunaKeepalive) => set({ ...value, luna }),
					})}
				/>
				{value.luna === "off" ? null : (
					<PickRow
						{...row}
						label={t("keepaliveLunaInterval")}
						options={(["2.5", "4.5"] as const).map((minutes) => ({
							value: minutes,
							label: t("keepaliveEvery", minutes),
						}))}
						value={value.lunaInterval}
						{...(set && {
							onPick: (lunaInterval: LunaKeepaliveInterval) =>
								set({ ...value, lunaInterval }),
						})}
					/>
				)}
			</RowList>
		</>
	);
}
