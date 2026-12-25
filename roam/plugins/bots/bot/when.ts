const UNITS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

/** "in 40m" or a date and time on this machine. */
export function momentOf(text: string, now: number) {
	const written = text.trim();
	const ahead = /^in (\d+) ?(m|h|d)[a-z]*$/i.exec(written);
	const unit = ahead?.[2]?.toLowerCase() as keyof typeof UNITS | undefined;
	const at = unit
		? now + Number(ahead![1]) * UNITS[unit]
		: /^\d{4}-\d{2}-\d{2}/.test(written)
			? new Date(written.replace(" ", "T")).getTime()
			: Number.NaN;
	if (!Number.isFinite(at))
		throw new Error(
			'until takes "in 40m", "in 3h", "in 2d" or "2027-01-05 09:00"',
		);
	if (at <= now) throw new Error("until is in the past");
	return at;
}
