// Skills of the connected servers. Loading one needs the person's approval, which holds for exactly the
// files they approved.
import type { LlmContent } from "@earendil-works/pi-mcp";
import type {
	ExtensionContext,
	McpServerEntry,
} from "@earendil-works/pi-coding-agent";
import { saveOutput, textContent } from "./content.ts";
import type { DialogQueue } from "./dialogs.ts";
import { approveSkill, readSettings } from "./settings.ts";
import type { McpConnection } from "./shared/connection.ts";
import { SKILLS_EXTENSION } from "./shared/protocol.ts";
import {
	getSkill,
	listSkills,
	readSkillFile,
	readSkillInstructions,
	type Skill,
	skillRoot,
	skillVersion,
} from "./shared/skills.ts";
import {
	SKILLS_TOOL,
	skillInstructions,
	skillList,
} from "./shared/tool-copy.ts";

const MAX_SECTION_CHARS = 8_000;
const MAX_DESCRIPTION_CHARS = 300;

interface SkillServer {
	readonly connection: McpConnection;
	/** The server as configured: another address or program under the same name is another server. */
	readonly identity: string;
	skills: readonly Skill[];
}

export class SkillShelf {
	readonly #dialogs: DialogQueue;
	readonly #onChange: () => void;
	readonly #servers = new Map<string, SkillServer>();
	/** Skills the agent is acting on, as they were when loaded. Their files are read against these. */
	readonly #loaded = new Map<string, Skill>();
	readonly #approvedOnce = new Set<string>();

	constructor(dialogs: DialogQueue, onChange: () => void) {
		this.#dialogs = dialogs;
		this.#onChange = onChange;
	}

	reset(): void {
		this.#loaded.clear();
		this.#approvedOnce.clear();
	}

	get offered(): boolean {
		return this.#servers.size > 0;
	}

	attach(entry: McpServerEntry, connection: McpConnection): void {
		if (!connection.extension(SKILLS_EXTENSION)) return;
		const { config, name } = entry;
		const server: SkillServer = {
			connection,
			identity: JSON.stringify([
				name,
				...("url" in config
					? [config.url]
					: [config.command, ...(config.args ?? [])]),
			]),
			skills: [],
		};
		this.#servers.set(name, server);
		connection.closed.addEventListener(
			"abort",
			() => {
				if (this.#servers.get(name) === server) this.#servers.delete(name);
				this.#onChange();
			},
			{ once: true },
		);
		this.#onChange();
		void this.#refresh(server).catch(() => undefined);
	}

	/** The system prompt's list of skills; undefined when there are none. */
	section(): string | undefined {
		const lines = this.#listed().map(({ server, skill }) => {
			const description = skill.description.replaceAll(/\s+/g, " ");
			return `- ${server}: ${skill.name} (${skill.uri}): ${
				description.length > MAX_DESCRIPTION_CHARS
					? `${description.slice(0, MAX_DESCRIPTION_CHARS)}…`
					: description
			}`;
		});
		if (lines.length === 0) return undefined;
		const intro = `Skills published by MCP servers. When one fits the task, load it with ${SKILLS_TOOL.name} first.`;
		const kept: string[] = [];
		let length = intro.length;
		for (const line of lines) {
			length += line.length + 1;
			if (length > MAX_SECTION_CHARS) break;
			kept.push(line);
		}
		const left = lines.length - kept.length;
		return [
			intro,
			...kept,
			...(left > 0 ? [`- … ${left} more; use ${SKILLS_TOOL.name} list`] : []),
		].join("\n");
	}

	async list(server: string | undefined): Promise<string> {
		const servers = server
			? [this.#server(server)]
			: [...this.#servers.values()];
		await Promise.all(servers.map((each) => this.#refresh(each)));
		return skillList(
			this.#listed().filter((each) => !server || each.server === server),
		);
	}

	async load(
		server: string,
		uri: string,
		ctx: ExtensionContext,
		signal: AbortSignal | undefined,
	): Promise<LlmContent[]> {
		const { connection, identity } = this.#server(server);
		// Asked for again at each load: what the list said may be out of date.
		const skill = await getSkill(connection, uri, signal);
		const instructions = await readSkillInstructions(connection, skill, signal);
		const key = `${identity}|${uri}`;
		const version = skillVersion(skill);
		const approved =
			version !== undefined &&
			(readSettings().approvedSkills[key] === version ||
				this.#approvedOnce.has(`${key}|${version}`));
		if (!approved)
			await this.#approve(
				ctx,
				server,
				skill,
				instructions,
				key,
				version,
				signal,
			);
		this.#loaded.set(key, skill);
		return textContent(skillInstructions(server, skill, instructions));
	}

	async read(
		server: string,
		uri: string,
		file: string,
		signal: AbortSignal | undefined,
	): Promise<LlmContent[]> {
		const { connection, identity } = this.#server(server);
		const skill = this.#loaded.get(`${identity}|${uri}`);
		if (!skill) throw new Error(`Load ${uri} first`);
		const root = skillRoot(skill.uri);
		const path = file.replace(/^\.\//, "");
		const content = await readSkillFile(
			connection,
			skill,
			path.startsWith(root + "/") ? path : `${root}/${path}`,
			signal,
		);
		if (content.text !== undefined) return textContent(content.text);
		const extension = /\.[A-Za-z0-9]{1,8}$/.exec(path)?.[0] ?? ".bin";
		return textContent(
			`Not text. Saved to ${await saveOutput(content.bytes, extension)}`,
		);
	}

	#approve(
		ctx: ExtensionContext,
		server: string,
		skill: Skill,
		instructions: string,
		key: string,
		version: string | undefined,
		signal: AbortSignal | undefined,
	): Promise<void> {
		if (!ctx.hasUI)
			throw new Error(
				`The user has to approve ${skill.name} from ${server} in an interactive session first`,
			);
		const known = readSettings().approvedSkills[key] !== undefined;
		const files = skill.files === "dynamic" ? undefined : skill.files.length;
		const title = [
			`Load the skill "${skill.name}" from ${server}?`,
			"",
			skill.description,
			"",
			...(known ? ["It changed since you approved it."] : []),
			files === undefined
				? "The server makes its content on request, so it can differ each time."
				: `${files} ${files === 1 ? "file" : "files"}.`,
			"Its instructions can have the agent run commands on this machine.",
		].join("\n");
		const once = "Load for this session";
		const always = "Always load this version";
		const show = "Show its instructions";
		const refuse = "Don't load";
		return this.#dialogs.run(async () => {
			for (;;) {
				const choice = await ctx.ui.select(
					title,
					[once, ...(version === undefined ? [] : [always]), show, refuse],
					{ ...(signal ? { signal } : {}), blockedKind: "permission" },
				);
				if (choice === show) {
					await ctx.ui.editor(`${skill.name}: SKILL.md`, instructions);
					continue;
				}
				if (choice === always && version !== undefined)
					approveSkill(key, version);
				else if (choice === once) {
					if (version !== undefined)
						this.#approvedOnce.add(`${key}|${version}`);
				} else throw new Error(`The user declined the skill ${skill.name}`);
				return;
			}
		});
	}

	async #refresh(server: SkillServer): Promise<void> {
		server.skills = await listSkills(server.connection);
	}

	#listed(): { readonly server: string; readonly skill: Skill }[] {
		return [...this.#servers].flatMap(([server, { skills }]) =>
			skills.map((skill) => ({ server, skill })),
		);
	}

	#server(name: string): SkillServer {
		const server = this.#servers.get(name);
		if (server) return server;
		const names = [...this.#servers.keys()].join(", ");
		throw new Error(
			`${name} offers no skills${names ? `. Servers that do: ${names}` : ""}`,
		);
	}
}
