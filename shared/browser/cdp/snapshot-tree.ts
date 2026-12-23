import { asRecord } from "./types.ts";

interface AxNode {
	nodeId: string;
	parentId?: string | undefined;
	childIds: string[];
	backendNodeId?: number | undefined;
	ignored: boolean;
	role: string;
	name: string;
	/** The name with its own spaces and line breaks. */
	raw: string;
	value: unknown;
	properties: Map<string, unknown>;
}

const INTERACTIVE_ROLES = new Set([
	"button",
	"checkbox",
	"combobox",
	"link",
	"listbox",
	"menuitem",
	"option",
	"menuitemcheckbox",
	"menuitemradio",
	"radio",
	"searchbox",
	"slider",
	"spinbutton",
	"switch",
	"tab",
	"textbox",
	"treeitem",
	// Chrome's own names for native controls.
	"ColorWell",
	"Date",
	"DateTime",
	"DisclosureTriangle",
	"InputTime",
]);
/** Filled as a whole, whatever Chrome draws inside them. */
const PICKERS = new Set(["ColorWell", "Date", "DateTime", "InputTime"]);
const ROLE_NAMES: Record<string, string> = {
	ColorWell: "color",
	Date: "date",
	DateTime: "datetime",
	DisclosureTriangle: "disclosure",
	InputTime: "time",
};
const FIELDS = new Set(["textbox", "searchbox", "spinbutton"]);
/** Bullets and dividers with nothing beside them. */
const SEPARATORS = /^[-–—|·•/,.()\s]*$/;
const LINE_LENGTH = 700;
const HREF_LENGTH = 160;
const MAX_CHOICES = 12;

const field = (value: unknown) =>
	typeof value === "object" && value !== null
		? (value as Record<string, unknown>)["value"]
		: undefined;

function normalize(value: unknown): string {
	return String(value ?? "")
		.replace(/\s+/g, " ")
		.trim();
}

function axNode(value: unknown): AxNode {
	const record = asRecord(value, "accessibility node");
	if (typeof record["nodeId"] !== "string")
		throw new Error("Accessibility node has no nodeId");
	const properties = new Map<string, unknown>();
	if (Array.isArray(record["properties"]))
		for (const item of record["properties"]) {
			const property = asRecord(item, "accessibility property");
			properties.set(String(property["name"]), field(property["value"]));
		}
	return {
		nodeId: record["nodeId"],
		parentId:
			typeof record["parentId"] === "string" ? record["parentId"] : undefined,
		childIds: Array.isArray(record["childIds"])
			? record["childIds"].filter((id) => typeof id === "string")
			: [],
		backendNodeId:
			typeof record["backendDOMNodeId"] === "number"
				? record["backendDOMNodeId"]
				: undefined,
		ignored: record["ignored"] === true,
		role: String(field(record["role"]) ?? ""),
		name: normalize(field(record["name"])),
		raw: String(field(record["name"]) ?? ""),
		value: field(record["value"]),
		properties,
	};
}

/** What the DOM knows and the accessibility tree doesn't. */
export interface DomFacts {
	/** Elements that react to a click without saying so. */
	clickable: ReadonlySet<number>;
	/** Elements that start a new line on the page. */
	block: ReadonlySet<number>;
	/** Elements drawn apart from the text beside them, on the same line. */
	apart: ReadonlySet<number>;
}

export interface Renderer {
	facts: DomFacts;
	/** The page's address, to shorten links within the same site. */
	url: string;
	/** Gives an element its number. */
	number(backendNodeId: number): number;
	/** The lines of the document embedded by this element, if any. */
	embedded(backendNodeId: number): readonly string[] | undefined;
}

const holds = ({ value }: AxNode) =>
	typeof value === "string" ? value.trim() !== "" : value != null;

function shortHref(value: unknown, base: string): string {
	if (typeof value !== "string" || !value) return "";
	const url = URL.parse(value);
	const here = URL.parse(base);
	const text =
		url && here && url.origin === here.origin
			? url.pathname + url.search + url.hash
			: value;
	return text.length > HREF_LENGTH ? "" : " → " + text;
}

function states({ properties, role }: AxNode): string {
	const is = (name: string) => {
		const value = properties.get(name);
		return value === true || value === "true";
	};
	const checked = properties.get("checked");
	const expanded = properties.get("expanded");
	const words = [
		checked === "mixed"
			? "partly checked"
			: checked === undefined
				? undefined
				: is("checked")
					? "checked"
					: "unchecked",
		is("pressed") && "pressed",
		is("selected") && role !== "option" && "selected",
		expanded === undefined || role === "combobox"
			? undefined
			: is("expanded")
				? "expanded"
				: "collapsed",
		is("disabled") && "disabled",
		is("readonly") && "read-only",
		is("required") && "required",
		is("invalid") && "invalid",
	].filter(Boolean);
	return words.length ? " (" + words.join(", ") + ")" : "";
}

export function renderSnapshotTree(
	rawNodes: unknown[],
	{ facts, url, number, embedded }: Renderer,
): string[] {
	const nodes = new Map<string, AxNode>();
	for (const raw of rawNodes) {
		const node = axNode(raw);
		nodes.set(node.nodeId, node);
	}
	const childrenOf = (node: AxNode) =>
		node.childIds.flatMap((id) => nodes.get(id) ?? []);

	const lines: string[] = [];
	const names = new Set<string>();
	for (const node of nodes.values())
		if (!node.ignored && node.name && INTERACTIVE_ROLES.has(node.role))
			names.add(node.name);

	// Text collects until something on the page starts a new line.
	let open = "";
	/** Inside text that keeps its line breaks, such as code. */
	let preserved = false;
	const flush = () => {
		let text = preserved ? open.trimEnd() : normalize(open);
		const blank = preserved ? !text : SEPARATORS.test(text);
		open = "";
		preserved = false;
		if (blank) return;
		while (text.length > LINE_LENGTH) {
			const space = text.lastIndexOf(" ", LINE_LENGTH);
			const end = space > LINE_LENGTH / 2 ? space : LINE_LENGTH;
			lines.push(text.slice(0, end));
			text = text.slice(end).trimStart();
		}
		lines.push(text);
	};
	const write = (raw: string) => {
		for (const [index, part] of raw.split("\n").entries()) {
			if (index) {
				preserved = true;
				flush();
				preserved = true;
			}
			open += part;
		}
	};
	const line = (text: string) => {
		flush();
		open = text;
		flush();
	};

	const isApart = ({ backendNodeId: id }: AxNode) =>
		id !== undefined && (facts.block.has(id) || facts.apart.has(id));
	const rawOf = (node: AxNode): string => {
		if (node.role === "StaticText") return node.raw;
		if (node.role === "LineBreak") return " ";
		const text = childrenOf(node).map(rawOf).join("");
		return isApart(node) ? " " + text + " " : text;
	};
	const textOf = (node: AxNode) => normalize(rawOf(node));
	/** Has something of its own to click, so it is a container rather than a button. */
	const holdsControl = (node: AxNode): boolean =>
		childrenOf(node).some(
			(child) =>
				(!child.ignored && INTERACTIVE_ROLES.has(child.role)) ||
				(child.backendNodeId !== undefined &&
					facts.clickable.has(child.backendNodeId)) ||
				holdsControl(child),
		);

	const control = (node: AxNode, id: number) => {
		const { role, name, value } = node;
		const choices =
			role === "combobox"
				? childrenOf(node)
						.flatMap((child) =>
							child.role === "MenuListPopup" ? childrenOf(child) : [],
						)
						.filter((child) => child.role === "option")
						.map((child) => child.name)
				: [];
		const listed = choices.slice(0, MAX_CHOICES).join(", ");
		const rest = choices.length - MAX_CHOICES;
		line(
			`[${id}] ${ROLE_NAMES[role] ?? role}` +
				(name ? " " + name : "") +
				(holds(node) ? " = " + JSON.stringify(value) : "") +
				states(node) +
				(role === "link" ? shortHref(node.properties.get("url"), url) : "") +
				(listed
					? ` {${listed}${rest > 0 ? ", … " + rest + " more" : ""}}`
					: ""),
		);
	};

	const seen = new Set<string>();
	const visit = (node: AxNode, within: string, labelled: boolean): void => {
		if (seen.has(node.nodeId)) return;
		seen.add(node.nodeId);
		const { role, name, backendNodeId: id } = node;
		const kids = (inside = within, label = labelled) => {
			for (const child of childrenOf(node)) visit(child, inside, label);
		};
		if (role === "InlineTextBox") return;
		if (role === "StaticText") {
			// A control already says its name, and its label repeats it.
			if (name && (within.includes(name) || (labelled && names.has(name))))
				return;
			write(node.raw);
			return;
		}
		if (role === "LineBreak") {
			flush();
			return;
		}
		const frame = id === undefined ? undefined : embedded(id);
		if (frame) {
			line("frame: " + (name || "untitled"));
			lines.push(...frame);
			lines.push("end of frame");
			return;
		}
		if (!node.ignored && id !== undefined && INTERACTIVE_ROLES.has(role)) {
			control(node, number(id));
			// What a field holds is already on its line.
			const told = PICKERS.has(role) || (FIELDS.has(role) && !!holds(node));
			if (!told && !childrenOf(node).some(isPopup)) kids(name);
			flush();
			return;
		}
		if (
			id !== undefined &&
			!within &&
			facts.clickable.has(id) &&
			!holdsControl(node)
		) {
			const text = name || textOf(node);
			// A label is worth a number only when its control can't be seen.
			if (text && text.length <= 200 && !names.has(text)) {
				line(`[${number(id)}] clickable ${text}`);
				return;
			}
		}
		if (!node.ignored) {
			if (role === "heading" && name) {
				const level = Number(node.properties.get("level")) || 1;
				line("#".repeat(Math.min(6, level)) + " " + name);
				kids(name);
				flush();
				return;
			}
			if (role === "image") {
				if (name && !within.includes(name)) line("image: " + name);
				return;
			}
			if (role === "row") {
				const cells = childrenOf(node);
				if (cells.length > 1 && !holdsControl(node)) {
					line(cells.map(textOf).join(" | "));
					return;
				}
			}
			if (role === "listitem") {
				flush();
				open = "- ";
				kids();
				flush();
				return;
			}
			if (role === "ListMarker") return;
			if ((role === "dialog" || role === "alertdialog") && name)
				line("dialog: " + name);
		}
		const breaks = id !== undefined && facts.block.has(id);
		const apart = isApart(node);
		if (breaks) flush();
		else if (apart) open += " ";
		kids(within, labelled || role === "LabelText");
		if (breaks) flush();
		else if (apart) open += " ";
	};
	for (const node of nodes.values())
		if (!node.parentId || !nodes.has(node.parentId)) visit(node, "", false);
	flush();
	return lines;
}

const isPopup = (node: AxNode) => node.role === "MenuListPopup";
