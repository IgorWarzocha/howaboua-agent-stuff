import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import {
	compact,
	nativeActivity,
	toolLabel,
	traceActivity,
} from "./evidence.js";

interface RunningTool {
	name: string;
	input: unknown;
	baseLabel: string | undefined;
	activeTrace: string[];
	hasNested: boolean;
	parent: string | undefined;
}

const HEADING_LINE_RE = /^\s*(?:#{1,6}\s+(.+)|\*\*(.+?)\*\*)\s*$/;

function firstNonSpaceCharCode(value: string): number {
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		if (code !== 0x20 && code !== 0x09 && code !== 0x0d && code !== 0x0c)
			return code;
	}
	return -1;
}

function extractHeadingLine(line: string): string | undefined {
	const first = firstNonSpaceCharCode(line);
	// Only Markdown ATX headings (#) and standalone bold lines (**) qualify.
	if (first !== 0x23 && first !== 0x2a) return undefined;
	const match = HEADING_LINE_RE.exec(line);
	if (!match) return undefined;
	return compact(match[1] ?? match[2] ?? "");
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

export class CurrentStage {
	version = 0;
	private readonly running = new Map<string, RunningTool>();
	private readonly completed: string[] = [];
	private readonly seenCompletions = new Set<string>();
	private phase:
		| { type: "thinking"; heading?: string | undefined }
		| { type: "activity"; labels: string[] } = { type: "thinking" };
	private thinkingBlockIndex: number | undefined;
	private thinkingLine = "";
	private thinkingSkipLine = false;
	private committedHeading: string | undefined;

	private resetThinkingStream(blockIndex?: number): void {
		this.thinkingBlockIndex = blockIndex;
		this.thinkingLine = "";
		this.thinkingSkipLine = false;
		this.committedHeading = undefined;
	}

	private setThinkingHeading(heading: string): boolean {
		if (this.phase.type === "thinking" && this.phase.heading === heading)
			return false;
		this.phase = { type: "thinking", heading };
		this.version++;
		return true;
	}

	private appendThinkingSegment(segment: string): void {
		if (this.thinkingSkipLine || !segment) return;
		if (this.thinkingLine.length === 0) {
			const first = firstNonSpaceCharCode(segment);
			if (first === -1) return;
			if (first !== 0x23 && first !== 0x2a) {
				this.thinkingSkipLine = true;
				return;
			}
		}
		this.thinkingLine += segment;
	}

	startThinking(blockIndex: number): void {
		this.resetThinkingStream(blockIndex);
	}

	thinkingDelta(delta: string, blockIndex: number): boolean {
		if (this.thinkingBlockIndex !== blockIndex)
			this.resetThinkingStream(blockIndex);
		if (!delta) return false;
		let newline = delta.indexOf("\n");
		if (newline === -1) {
			if (this.thinkingSkipLine) return false;
			this.appendThinkingSegment(delta);
			if (this.thinkingSkipLine) return false;
			const next =
				extractHeadingLine(this.thinkingLine) ?? this.committedHeading;
			return next !== undefined ? this.setThinkingHeading(next) : false;
		}
		let start = 0;
		while (newline !== -1) {
			this.appendThinkingSegment(delta.slice(start, newline));
			if (!this.thinkingSkipLine && this.thinkingLine.length > 0) {
				const found = extractHeadingLine(this.thinkingLine);
				if (found !== undefined) this.committedHeading = found;
			}
			this.thinkingLine = "";
			this.thinkingSkipLine = false;
			start = newline + 1;
			newline = delta.indexOf("\n", start);
		}
		if (start < delta.length) this.appendThinkingSegment(delta.slice(start));
		const trailing =
			this.thinkingSkipLine || this.thinkingLine.length === 0
				? undefined
				: extractHeadingLine(this.thinkingLine);
		const next = trailing ?? this.committedHeading;
		return next !== undefined ? this.setThinkingHeading(next) : false;
	}

	thinking(content: string): boolean {
		this.resetThinkingStream();
		// Only new displayable evidence replaces the last label.
		if (!content) return false;
		const windowStart = Math.max(0, content.length - 8192);
		// A real Markdown heading is evidence. Arbitrary reasoning prose is not a title.
		// Scan backwards from the tail so we stop at the latest heading line.
		let lineEnd = content.length;
		while (lineEnd > windowStart) {
			const prevNewline = content.lastIndexOf("\n", lineEnd - 1);
			const lineStart =
				prevNewline >= windowStart ? prevNewline + 1 : windowStart;
			const found = extractHeadingLine(content.slice(lineStart, lineEnd));
			if (found !== undefined) return this.setThinkingHeading(found);
			if (prevNewline < windowStart) break;
			lineEnd = prevNewline;
		}
		return false;
	}

	private runningLabel(tool: RunningTool): string {
		return (tool.baseLabel ??= toolLabel(tool.name, tool.input));
	}

	start(id: string, name: string, input: unknown, parent?: string): boolean {
		this.running.set(id, {
			name,
			input,
			baseLabel: undefined,
			activeTrace: [],
			hasNested: false,
			parent,
		});
		const outer = parent ? this.running.get(parent) : undefined;
		if (outer) outer.hasNested = true;
		return this.showRunning();
	}

	update(id: string, result: unknown): boolean {
		const tool = this.running.get(id);
		if (!tool) return false;
		const trace = traceActivity(tool.name, result, this.seenCompletions);
		if (!trace) return false;
		tool.activeTrace = trace.active;
		tool.hasNested = true;
		this.remember(trace.completed);
		return this.showRunning();
	}

	end(id: string, result: unknown, error: boolean): boolean {
		const tool = this.running.get(id);
		if (!tool) return false;
		this.running.delete(id);
		const nested = traceActivity(tool.name, result, this.seenCompletions);
		const native = nativeActivity(result);
		const label = toolLabel(
			tool.name,
			tool.input,
			true,
			error ? "failed" : undefined,
		);
		const parent = tool.parent ? this.running.get(tool.parent) : undefined;
		if (parent && parent.activeTrace.length > 0) {
			const activeLabel = this.runningLabel(tool);
			parent.activeTrace = parent.activeTrace.filter(
				(item) => item !== activeLabel,
			);
		}
		if (native) this.remember(native);
		if (nested) this.remember(nested.completed);
		if (
			(!nested && !native && !tool.hasNested) ||
			(error && !nested?.hasCompleted && !native?.length)
		)
			this.remember([{ id, label }]);
		return this.showRunning();
	}

	private remember(actions: { id: string; label: string }[]): void {
		for (const { id, label } of actions) {
			if (this.seenCompletions.has(id)) continue;
			this.seenCompletions.add(id);
			if (this.seenCompletions.size > 100) {
				const oldest = this.seenCompletions.values().next().value;
				if (oldest !== undefined) this.seenCompletions.delete(oldest);
			}
			const prior = this.completed.indexOf(label);
			if (prior >= 0) this.completed.splice(prior, 1);
			this.completed.push(label);
			if (this.completed.length > 8) this.completed.shift();
		}
	}

	finish(): void {
		this.running.clear();
		this.seenCompletions.clear();
		this.resetThinkingStream();
		this.version++;
	}

	private showRunning(): boolean {
		// A wrapper with observed children is not an extra task. Keep completed
		// child evidence during gaps rather than falling back to "Running exec".
		const seen = new Set<string>();
		const labels: string[] = [];
		for (const tool of this.running.values()) {
			if (tool.activeTrace.length) {
				for (const item of tool.activeTrace) {
					if (!seen.has(item)) {
						seen.add(item);
						labels.push(item);
					}
				}
			} else if (!tool.hasNested) {
				const item = this.runningLabel(tool);
				if (!seen.has(item)) {
					seen.add(item);
					labels.push(item);
				}
			}
		}
		for (let i = this.completed.length - 1; i >= 0; i--) {
			const item = this.completed[i]!;
			if (!seen.has(item)) {
				seen.add(item);
				labels.push(item);
			}
		}
		if (
			this.phase.type === "activity" &&
			sameStringList(this.phase.labels, labels)
		)
			return false;
		this.phase = { type: "activity", labels };
		this.version++;
		return true;
	}

	summary(width = 100, format = (label: string) => label): string {
		return this.fit(this.completed.slice().reverse(), width, format);
	}

	label(width = 100, format = (label: string) => label): string {
		return this.phase.type === "thinking"
			? this.phase.heading || ""
			: this.fit(this.phase.labels, width, format);
	}

	private fit(
		labels: string[],
		width: number,
		format: (label: string) => string,
	): string {
		const seen = new Set<string>();
		labels = labels.filter((label) => {
			const name =
				label
					.split(" · ")[0]
					?.replace(/^(Running|Used|Failed|Needs attention) /, "") ?? label;
			if (seen.has(name)) return false;
			seen.add(name);
			return true;
		});
		if (!labels.length || width <= 0) return "";
		const full = labels.join(", ");
		if (visibleWidth(full) <= width) return labels.map(format).join(", ");
		const names = labels.map((label) => label.split(" · ")[0] ?? label);
		for (let count = names.length; count > 0; count--) {
			const suffix = count < names.length ? `, +${names.length - count}` : "";
			const text = names.slice(0, count).join(", ") + suffix;
			if (visibleWidth(text) <= width)
				return names.slice(0, count).map(format).join(", ") + suffix;
		}
		const suffix = names.length > 1 ? ` +${names.length - 1}` : "";
		return truncateToWidth(
			truncateToWidth(
				format(names[0] ?? ""),
				Math.max(0, width - visibleWidth(suffix)),
			) + suffix,
			width,
		);
	}
}
