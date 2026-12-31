import { IconButton } from "@earendil-works/elanor-react";
import {
	CheckIcon,
	ErrorLine,
	type Held,
	PickRow,
	SwitchRow,
	useAction,
	useHeld,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useId, useState } from "react";
import { Profile, type Schedule } from "./profile.ts";
import styles from "./profile.module.css";

function RefreshSchedule({
	held,
}: {
	held: Held<typeof Profile, readonly []>;
}) {
	const { overlap, error } = useAction(held);
	const save = useAction(held);
	const [schedule, setSchedule] = useState<Schedule>();
	const read = held.plain.schedule;
	useEffect(() => {
		let active = true;
		void overlap((ctx) => read({}, ctx)).then((result) => {
			if (active && result.kind === "done") setSchedule(result.value);
		});
		return () => {
			active = false;
		};
	}, [read, overlap]);
	return (
		<>
			{error && <ErrorLine text={error} />}
			{schedule && (
				<ScheduleRows
					schedule={schedule}
					pending={save.pending}
					onSave={(next) => {
						void save
							.run((ctx) => held.plain.configure(next, ctx))
							.then((result) => {
								if (result.kind === "done") setSchedule(result.value);
							});
					}}
				/>
			)}
			{save.error && <ErrorLine text={save.error} />}
		</>
	);
}

export function ScheduleSetting() {
	const hold = useHeld(Profile, {}, []);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	return hold.kind === "ready" ? <RefreshSchedule held={hold.held} /> : null;
}

function ScheduleRows({
	schedule,
	pending,
	onSave,
}: {
	schedule: Schedule;
	pending: boolean;
	onSave: (next: Schedule) => void;
}) {
	const id = useId();
	const [time, setTime] = useState(schedule.time);
	const [zone, setZone] = useState(schedule.zone);
	const zones = Array.from(
		new Set(["UTC", zone, ...Intl.supportedValuesOf("timeZone")]),
		(value) => ({ value, label: value }),
	);
	return (
		<>
			<SwitchRow
				label="Collect profile statistics"
				description="Read local chats daily and when Profile opens. Includes archived chats. Archived projects keep their last counts without new scans. Turning this off deletes collected statistics."
				checked={schedule.enabled}
				disabled={pending}
				onChange={(enabled) => onSave({ ...schedule, enabled })}
			/>
			{schedule.enabled && (
				<>
					<ValueRow
						label={<label htmlFor={id}>Refresh at</label>}
						control={
							<>
								<input
									className={styles["time"]}
									id={id}
									type="time"
									required
									disabled={pending}
									value={time}
									onChange={(event) => setTime(event.target.value)}
								/>
								<IconButton
									title="Save refresh schedule"
									aria-label="Save refresh schedule"
									disabled={
										pending ||
										!time ||
										(time === schedule.time && zone === schedule.zone)
									}
									onClick={() => onSave({ enabled: true, time, zone })}
								>
									<CheckIcon />
								</IconButton>
							</>
						}
					/>
					<PickRow
						label="Time zone"
						value={zone}
						options={zones}
						{...(pending ? {} : { onPick: setZone })}
					/>
				</>
			)}
		</>
	);
}
