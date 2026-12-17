import {
	auxiliaryToolRenderers,
	displayRecord,
	inlineToolText,
} from "../../ui/tool-rendering/auxiliary-tool.ts";

const TITLES: Record<string, { active: string; complete: string }> = {
	discovery: {
		active: "Listing notebook controls",
		complete: "Listed notebook controls",
	},
	status: { active: "Checking notebook", complete: "Checked notebook" },
	books: { active: "Listing notebooks", complete: "Listed notebooks" },
	open: { active: "Opening notebook", complete: "Opened notebook" },
	close: { active: "Closing notebook", complete: "Closed notebook" },
	history: { active: "Listing revisions", complete: "Listed revisions" },
	refresh: { active: "Refreshing notebook", complete: "Refreshed notebook" },
	fork: { active: "Forking notebook", complete: "Forked notebook" },
	cells: { active: "Listing cells", complete: "Listed cells" },
	cell: { active: "Reading cell", complete: "Read cell" },
	edit: {
		active: "Appending cell revision",
		complete: "Appended cell revision",
	},
	list: {
		active: "Listing notebook profiles",
		complete: "Listed notebook profiles",
	},
	checkpoint: {
		active: "Checkpointing notebook",
		complete: "Checkpointed notebook",
	},
	save: {
		active: "Saving notebook profile",
		complete: "Saved notebook profile",
	},
	load: {
		active: "Loading notebook profile",
		complete: "Loaded notebook profile",
	},
	pin: {
		active: "Pinning notebook bindings",
		complete: "Pinned notebook bindings",
	},
	unpin: {
		active: "Unpinning notebook bindings",
		complete: "Unpinned notebook bindings",
	},
	release: {
		active: "Releasing notebook bindings",
		complete: "Released notebook bindings",
	},
	prune: {
		active: "Pruning notebook state",
		complete: "Pruned notebook state",
	},
	restart: { active: "Restarting notebook", complete: "Restarted notebook" },
	diagnostics: {
		active: "Diagnosing notebook",
		complete: "Diagnosed notebook",
	},
	reset: { active: "Resetting notebook", complete: "Reset notebook" },
};

export const notebookRenderers = auxiliaryToolRenderers(
	"Notebook operation failed",
	(args, result) => {
		if (typeof args["input"] === "string") {
			try {
				args = displayRecord(JSON.parse(args["input"]));
			} catch {}
		}
		const action = String(
			args["action"] ?? (args["input"] == null ? "discovery" : ""),
		);
		const titles = TITLES[action] ?? {
			active: "Controlling notebook",
			complete: "Controlled notebook",
		};
		const target = inlineToolText(
			args["name"] ??
				(typeof args["number"] === "number"
					? `#${args["number"]}`
					: undefined) ??
				(Array.isArray(args["names"])
					? args["names"].join(", ")
					: args["query"]),
		);
		if (!result) return { ...titles, target };
		const details = displayRecord(result.details);
		const facts: string[] = [];
		const warnings: string[] = [];
		const count = (
			value: unknown,
			singular: string,
			plural = `${singular}s`,
		) => {
			if (typeof value === "number")
				facts.push(`${value} ${value === 1 ? singular : plural}`);
		};
		if (action === "status") {
			count(details["retainedBindings"], "retained binding");
			count(details["pinnedBindings"], "pinned", "pinned");
		}
		if (action === "list" && Array.isArray(details["profiles"]))
			count(details["profiles"].length, "saved profile");
		if (typeof details["warning"] === "string" && details["warning"])
			warnings.push(details["warning"]);
		if (typeof details["revision"] === "string") {
			facts.push(details["revision"]);
			if (details["conflict"])
				warnings.push("Head unchanged · saved as a candidate");
		}
		if (Array.isArray(details["liveOnly"]) && details["liveOnly"].length)
			warnings.push("Live-only: " + details["liveOnly"].join(", "));
		count(details["total"], "cell");
		if (action === "reset")
			warnings.push("Session checkpoint discarded · profiles preserved");
		return {
			...titles,
			target,
			summary: facts.join(" · ") || undefined,
			warning: warnings.join("\n") || undefined,
		};
	},
);
