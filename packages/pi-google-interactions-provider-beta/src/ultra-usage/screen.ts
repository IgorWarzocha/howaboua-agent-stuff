import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import {
	Key,
	matchesKey,
	truncateToWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { fetchUltraUsage, type UltraUsageSnapshot } from "./client.ts";

function formatPercent(value: number): string {
	const rounded = Math.round(value * 10) / 10;
	return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

function formatResetShort(resetAtMs: number | undefined): string {
	if (resetAtMs === undefined) return "?";
	const minutes = Math.max(0, Math.round((resetAtMs - Date.now()) / 60_000));
	if (minutes < 90) return `${minutes}m`;
	if (minutes < 60 * 48) return `${Math.round(minutes / 60)}h`;
	return `${Math.round(minutes / 1440)}d`;
}

function formatResetLocal(
	resetAtMs: number | undefined,
	fallback?: string,
): string {
	if (resetAtMs === undefined) return fallback ?? "unknown";
	return new Date(resetAtMs).toLocaleString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
	});
}

function formatTable(headers: string[], rows: string[][]): string[] {
	const widths = headers.map((header, index) =>
		Math.max(header.length, ...rows.map((row) => (row[index] ?? "").length)),
	);
	return [headers, ...rows].map((row) =>
		row
			.map((cell, index) =>
				index === 0
					? cell.padEnd(widths[index] ?? 0)
					: cell.padStart(widths[index] ?? 0),
			)
			.join("  ")
			.trimEnd(),
	);
}

function renderBar(
	remainingPercent: number,
	width: number,
	theme: Theme,
): string {
	const barWidth = Math.max(10, Math.min(32, width));
	const filled = Math.round((remainingPercent / 100) * barWidth);
	const empty = Math.max(0, barWidth - filled);
	const color =
		remainingPercent <= 10
			? "error"
			: remainingPercent <= 25
				? "warning"
				: "accent";
	return `${theme.fg(color, "█".repeat(filled))}${theme.fg("dim", "░".repeat(empty))}`;
}

export function formatUltraUsageText(snapshot: UltraUsageSnapshot): string {
	const used = Math.max(0, Math.min(100, 100 - snapshot.remainingPercentage));
	const lines = [
		`Google AI Ultra allowance: ${formatPercent(snapshot.remainingPercentage)} left (${formatPercent(used)} used)`,
		`Resets: ${formatResetLocal(snapshot.resetAtMs, snapshot.resetTime)} (in ${formatResetShort(snapshot.resetAtMs)})`,
	];
	if (snapshot.modelUsages.length > 0) {
		const share = snapshot.modelUsages
			.map((m) => `${m.modelId} ${formatPercent(m.usedPercentage)}`)
			.join(", ");
		lines.push(`Share of usage so far: ${share}`);
	}
	return lines.join("\n");
}

export async function openUltraUsageScreen(
	ctx: ExtensionContext,
): Promise<void> {
	const abort = new AbortController();
	const signal = ctx.signal
		? AbortSignal.any([ctx.signal, abort.signal])
		: abort.signal;
	await ctx.ui
		.custom<void>((tui, theme, _kb, done) => {
			let state: UltraUsageSnapshot | { error: string } | undefined;
			let loading = false;

			const requestRender = () => {
				if (!signal.aborted) tui.requestRender();
			};

			const load = () => {
				if (loading || signal.aborted) return;
				loading = true;
				requestRender();
				fetchUltraUsage(ctx, { signal })
					.then((snapshot) => {
						if (signal.aborted) return;
						state = snapshot;
					})
					.catch((error) => {
						if (signal.aborted) return;
						state = {
							error: error instanceof Error ? error.message : String(error),
						};
					})
					.finally(() => {
						loading = false;
						requestRender();
					});
			};

			load();

			return {
				render: (width: number) => {
					const rule = theme.fg("accent", "─".repeat(width));
					const wrap = (text: string) =>
						wrapTextWithAnsi(text, Math.max(1, width - 2)).map(
							(line) => `  ${line}`,
						);
					const body: string[] = [];
					if (loading && !state) {
						body.push(
							...wrap(theme.fg("dim", "Loading Google AI Ultra usage...")),
						);
					} else if (state && "error" in state) {
						body.push(...wrap(theme.fg("error", state.error)));
					} else if (state) {
						const used = Math.max(
							0,
							Math.min(100, 100 - state.remainingPercentage),
						);
						const summaryTable = formatTable(
							["Pool", "Left", "Used", "Resets"],
							[
								[
									"Third-party pilot",
									formatPercent(state.remainingPercentage),
									formatPercent(used),
									formatResetShort(state.resetAtMs),
								],
							],
						);
						for (let i = 0; i < summaryTable.length; i += 1) {
							const line = summaryTable[i]!;
							body.push(`  ${i === 0 ? theme.fg("dim", line) : line}`);
						}
						body.push(
							`  ${renderBar(state.remainingPercentage, width - 4, theme)}`,
						);
						body.push(
							...wrap(
								theme.fg(
									"dim",
									`Resets ${formatResetLocal(state.resetAtMs, state.resetTime)}${loading ? " · Refreshing..." : ""}`,
								),
							),
						);
						if (state.modelUsages.length > 0) {
							body.push("");
							const modelTable = formatTable(
								["Model", "Share of usage"],
								state.modelUsages.map((entry) => [
									entry.modelId,
									formatPercent(entry.usedPercentage),
								]),
							);
							for (let i = 0; i < modelTable.length; i += 1) {
								const line = modelTable[i]!;
								body.push(`  ${i === 0 ? theme.fg("dim", line) : line}`);
							}
						}
						body.push("");
						body.push(
							...wrap(
								theme.fg(
									"dim",
									"Shared pool across third-party apps; per-model percentages show share of usage so far, not separate limits.",
								),
							),
						);
					}
					const footer = theme.fg("dim", "  R refresh · Esc close");
					return [
						rule,
						`  ${theme.bold("Google AI Ultra")}  ${theme.fg("dim", "Usage")}`,
						"",
						...body,
						"",
						footer,
						rule,
					].map((line) => truncateToWidth(line, width, ""));
				},
				invalidate: () => {},
				handleInput: (data: string) => {
					if (matchesKey(data, Key.escape) || data.toLowerCase() === "q") {
						done(undefined);
						return;
					}
					if (data.toLowerCase() === "r") {
						load();
						return;
					}
				},
			};
		})
		.finally(() => abort.abort());
}
