import { repo } from "./templates.mjs";
import { terminalInstall } from "./terminal-install.mjs";

const esc = Bun.escapeHTML;
const chain = (...commands) => commands.filter(Boolean).join(" &&\n");
const dependencies = "bun install --frozen-lockfile --ignore-scripts";

function roamInstall(project, development) {
	if (!development)
		return { commands: "pi-roam plugin install npm:" + project.name };
	const { path, manifest } = project;
	const sync = manifest.scripts?.["sync:shared"];
	// Only the plain shared-file copy can run without workspace build tools.
	const needsWorkspace =
		Object.keys(manifest.dependencies ?? {}).length > 0 ||
		(sync && sync !== "node ../../../scripts/sync-shared.mjs");
	return {
		before: "Run this on the computer running Pi Roam.",
		tools: needsWorkspace
			? "Git, Node.js with npm and Bun"
			: sync
				? "Git and Node.js with npm"
				: "Git",
		commands: chain(
			needsWorkspace && dependencies,
			sync && "npm --prefix " + path + " run sync:shared",
			"pi-roam plugin install ./" + path,
		),
	};
}

function mcpInstall({ path, name }, development) {
	if (path === "mcp/herdr")
		return {
			before:
				"Use a Bash terminal on the computer running Herdr Core. Choose a new folder for the server.",
			commands: chain(
				'mkdir "$HOME/herdr-mcp"',
				'git archive HEAD:mcp/herdr | tar -xf - -C "$HOME/herdr-mcp"',
				'cd "$HOME/herdr-mcp"',
				"npm ci --omit=dev --ignore-scripts",
			),
			after:
				"Follow the setup guide to secure the connection before starting the server.",
		};
	const library = path === "mcp/comms/core";
	const before = library
		? "Run this in the project that uses Agent Comms Core."
		: undefined;
	if (!development)
		return {
			before,
			commands: (library ? "npm install " : "npm install -g ") + name,
		};
	return {
		before,
		commands: chain(
			dependencies,
			path === "mcp/comms/server" && "bun run --cwd mcp/comms/core build",
			"bun run --cwd " + path + " build",
			library
				? "cd .. && npm install ./howaboua-agent-stuff/" + path
				: "npm install -g ./" + path,
		),
	};
}

function appInstall({ path }) {
	switch (path) {
		case "apps/agent-bridge":
			return {
				commands: chain("cd " + path, "npm ci --ignore-scripts"),
				after:
					"Use the guide to choose your connections and install the ones you enable.",
			};
		case "apps/herdr-proactive":
			return {
				before:
					"Install on each Linux or macOS computer that hosts your agents.",
				commands: chain("cd " + path, "node scripts/install.mjs"),
				after: "Follow the guide to start the service and add it to Herdr.",
			};
		case "apps/herdr-voice":
			return {
				before:
					"You’ll need Rust, Cargo and the system libraries listed in the guide.",
				commands: chain("cd " + path, "node build.mjs"),
				after:
					"Open the new folder in dist and follow the guide to install the voice panel.",
			};
		default:
			throw new Error("Missing app installation for " + path);
	}
}

function instructions(project, development) {
	switch (project.group) {
		case "pi":
		case "skills":
			return terminalInstall(project, development);
		case "roam":
			return roamInstall(project, development);
		case "mcp":
			return mcpInstall(project, development);
		case "apps":
			return appInstall(project);
		case "cursor": {
			const folder = project.path.split("/").at(-1);
			return {
				before: "Use a Bash terminal. Cursor must allow local plugins.",
				commands: chain(
					'mkdir -p "$HOME/.cursor/plugins/local"',
					'mkdir "$HOME/.cursor/plugins/local/' + folder + '"',
					"cp -R " +
						project.path +
						'/. "$HOME/.cursor/plugins/local/' +
						folder +
						'/"',
				),
				after: "Reload Cursor and look for " + folder + " in Customize.",
			};
		}
		default:
			throw new Error("Missing installation for " + project.path);
	}
}

export function installation(project, development) {
	const { before, commands, after, tools } = instructions(project, development);
	if (!commands || (!development && !commands.includes(project.name)))
		throw new Error("Invalid installation for " + project.path);
	const command = development
		? chain(
				"git clone --depth 1 --branch dev --single-branch " + repo + ".git",
				"cd howaboua-agent-stuff",
				commands,
			)
		: commands;
	const prerequisites =
		tools ?? (commands.includes("bun ") ? "Git and Bun" : "Git");
	const localPlugin = development && project.group === "roam";
	const heading = localPlugin
		? "Install this plugin from a folder"
		: development
			? "Install the development version"
			: "Install the published version";
	const intro = development
		? `You'll need ${prerequisites}. Leave the new <code>howaboua-agent-stuff</code> folder in place after installation.`
		: "";
	return `<section class="install">
	<h2>${heading}</h2>
	${localPlugin ? '<p>For the whole set, <a href="roam.html#install-all-development-plugins">install all development plugins from GitHub</a> instead.</p>' : ""}
	${before || intro ? `<p>${esc(before ?? "")} ${intro}</p>` : ""}
	<pre><code>${esc(command)}</code></pre>
	${after ? `<p>${esc(after)}</p>` : ""}
	</section>`;
}
