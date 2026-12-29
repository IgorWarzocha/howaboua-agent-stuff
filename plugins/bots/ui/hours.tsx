import { PickRow, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { Hours } from "../contract.ts";
import { messages } from "../messages.ts";

const DAYS = ["weekdays", "weekends", "everyDay"] as const;
const FIRST = { from: 9, to: 17 };
const CLOCK = Array.from({ length: 24 }, (_, hour) => ({
	value: String(hour),
	label: new Date(2026, 0, 1, hour).toLocaleTimeString(undefined, {
		hour: "2-digit",
		minute: "2-digit",
	}),
}));

/** When people are usually there, for a bot that can't know yet. */
export function HoursRows({
	hours,
	save,
}: {
	hours: Hours | null;
	save?: ((hours: Hours | null) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<PickRow
				label={t("usuallyHere")}
				options={[
					{ value: "", label: t("findsOut") },
					...DAYS.map((days) => ({ value: days, label: t(days) })),
				]}
				presentation="dropdown"
				value={hours?.days ?? ""}
				{...(save && {
					onPick: (value: string) => {
						const days = DAYS.find((item) => item === value);
						save(days ? { ...FIRST, ...hours, days } : null);
					},
				})}
			/>
			{hours
				? (["from", "to"] as const).map((end) => (
						<PickRow
							key={end}
							label={t(end === "from" ? "hereFrom" : "hereTo")}
							options={CLOCK}
							presentation="dropdown"
							value={String(hours[end])}
							{...(save && {
								onPick: (value: string) =>
									save({ ...hours, [end]: Number(value) }),
							})}
						/>
					))
				: null}
		</>
	);
}
