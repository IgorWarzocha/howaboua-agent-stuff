import {
	allow,
	arr,
	bool,
	checkValue,
	int,
	nullable,
	obj,
	str,
	type Schema,
	constant,
	deny,
	until,
	withAbortSignal,
	type Context,
} from "@earendil-works/pi-roam/v1";
import {
	MachineProcesses,
	type MachineProcessStarter,
} from "@earendil-works/pi-roam/v1/worker/environments";
import {
	SessionHarness,
	type OpenHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	defineDoc,
	type ExecutionEnv,
} from "@earendil-works/pi-roam/v1/worker";
import {
	type RoamFacetHost,
	githubWatchPlugin,
	WatchNotice,
} from "./plugin.ts";
import { GitHubReader, type Request } from "./protocol.ts";
import { temporaryFailure, TemporaryGitHubFailure } from "./shared/retries.ts";
import { inspect } from "./shared/feedback.ts";
import { githubResponses } from "./shared/responses.ts";
import {
	parseTarget,
	resolveRepo,
	resolveTarget,
	githubHost,
} from "./shared/targets.ts";

const responses = githubResponses({
	arr,
	bool,
	nullable,
	obj,
	str,
	count: int({ min: 0 }),
	check<T>(schema: Schema<T>) {
		return (value: unknown): value is T =>
			checkValue(schema, value) === undefined;
	},
});

function requireRepo(repo: string, filter: string) {
	const allowed = filter
		.toLowerCase()
		.split(",")
		.map((x) => x.trim())
		.filter(Boolean);
	if (allowed.length && !allowed.includes(repo))
		throw new Error("Repository excluded by the GitHub Watch filter");
}

const quotaReceipts = defineDoc<{ latest: Record<string, string> }>({
	kind: "howaboua.github-watch.quota-receipts",
	version: 1,
	scope: "conversation",
	checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64,
	history: "latest",
	fork: "initial",
	initial: () => ({ latest: {} }),
});

export function github(
	starter: MachineProcessStarter,
	env: ExecutionEnv,
	host: string,
	seconds: number,
	ctx: Context,
) {
	return async (args: string[]) => {
		const timeout = AbortSignal.timeout(seconds * 1000);
		const context = withAbortSignal(timeout, ctx);
		const chunks: Uint8Array[] = [];
		let diagnostic = "";
		let size = 0;
		const child = await starter.start(
			env,
			{
				argv: ["gh", ...args],
				env: { GH_HOST: githubHost(host), GH_PROMPT_DISABLED: "1" },
				onStderr(bytes) {
					if (diagnostic.length < 2048)
						diagnostic += Buffer.from(bytes.subarray(0, 2048)).toString("utf8");
				},
				onStdout(bytes) {
					size += bytes.length;
					if (size <= 8 * 1024 * 1024) chunks.push(bytes);
				},
			},
			context,
		);
		const close = () => child.close();
		const signal = context.abortSignal;
		signal?.addEventListener("abort", close, { once: true });
		try {
			if (signal?.aborted) close();
			else child.closeStdin();
			const code = await child.exited;
			signal?.throwIfAborted();
			if (code !== 0 && temporaryFailure(diagnostic))
				throw new TemporaryGitHubFailure();
			if (code !== 0 || size > 8 * 1024 * 1024)
				throw new Error(
					"GitHub request failed. Check gh authentication and access.",
				);
			return Buffer.concat(chunks).toString("utf8").trim();
		} finally {
			signal?.removeEventListener("abort", close);
		}
	};
}

type Authority = (settings: Request["settings"], host: string) => string;
async function source(
	harness: OpenHarness,
	starter: MachineProcessStarter,
	input: Request,
	authority: Authority,
	ctx: Context,
) {
	const { conversation, host, timeoutSeconds, pin, environment } = input;
	await harness.ready(ctx);
	const at = await harness.location(conversation, ctx);
	if (!at || harness.closing || (pin && pin.machine !== at.machine))
		throw new Error("Original conversation machine unavailable");
	const env = await harness.env(at, ctx);
	if (!env || (environment !== undefined && env.id !== environment))
		throw new Error("Conversation environment unavailable");
	const parsed = parseTarget(input.thread, host);
	if (!parsed.repo) throw new Error("Repository required");
	const launch = github(starter, env, host, timeoutSeconds, ctx);
	const repo = await resolveRepo(launch, parsed.repo);
	const gh = async (args: string[]) => {
		requireRepo(repo, authority(input.settings, host));
		return launch(args);
	};
	const identity = () => gh(["api", "user", "--jq", ".node_id"]);
	const account = await identity();
	if (
		!/^[\w=-]+$/.test(account) ||
		account === "null" ||
		(pin && pin.account !== account)
	)
		throw new Error("Original GitHub account unavailable");

	return { account, at, repo, parsed, gh, identity };
}
async function check(
	harness: OpenHarness,
	starter: MachineProcessStarter,
	input: Request,
	authority: Authority,
	ctx: Context,
) {
	const { conversation, host, pin } = input;
	const { account, at, repo, parsed, gh, identity } = await source(
		harness,
		starter,
		input,
		authority,
		ctx,
	);
	const target = pin
		? targetFromUrl(input.thread, repo, parsed)
		: await resolveTarget(gh, host, repo, parsed.number, parsed.run);
	const result = await inspect(gh, target, responses);
	if (
		(await identity()) !== account ||
		(await harness.location(conversation, ctx))?.machine !== at.machine
	)
		throw new Error("GitHub account or machine changed during check");
	requireRepo(repo, authority(input.settings, host));
	return { ...result, target, pin: { machine: at.machine, account } };
}

function targetFromUrl(
	url: string,
	repo: string,
	{ number, run }: ReturnType<typeof parseTarget>,
) {
	const kind = run ? "run" : url.endsWith("/pull/" + number) ? "pr" : "issue";
	return { url, repo, number, kind } as const;
}

export function serveReader(host: RoamFacetHost, authority: Authority) {
	host.serve(
		GitHubReader,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const processes = self.registry(MachineProcesses);
			const open = async (ctx: Context) => {
				const opened = await until(harness, (v) => v !== undefined, ctx);
				if (!opened) throw new Error("Session unavailable");
				return opened;
			};
			return {
				deliver: async (
					{ input, text, summary, requestId, noticeOnly },
					ctx,
				) => {
					const opened = await open(ctx);
					const { settings, host, pin, conversation } = input;
					const { repo } = parseTarget(input.thread, host);
					if (!repo) throw new Error("Missing repository");
					if (pin) {
						await source(opened, processes.value, input, authority, ctx);
						if (
							(await opened.location(conversation, ctx))?.machine !==
							pin.machine
						)
							throw new Error("Machine changed before delivery");
					}
					requireRepo(repo, authority(settings, host));
					ctx.abortSignal?.throwIfAborted();
					if (noticeOnly) {
						const id = conversationId(conversation);
						await opened.durable.commit(async (tx) => {
							const receipts = await tx.doc(quotaReceipts, id);
							if (receipts.latest[input.thread] === requestId) return;
							await tx.appendEntry(WatchNotice, id, { data: { summary } });
							receipts.latest[input.thread] = requestId;
						}, ctx);
						return null;
					}
					await opened.submit(
						conversation,
						{
							text,
							requestId,
							author: {
								kind: "plugin",
								plugin: githubWatchPlugin.name,
								name: "GitHub Watch",
							},
							entry: { kind: WatchNotice.kind, data: { summary } },
							whenBusy: "steer",
						},
						ctx,
					);
					return null;
				},
				check: async (input, ctx) => {
					const opened = await open(ctx);
					try {
						return await check(opened, processes.value, input, authority, ctx);
					} catch (error) {
						if (error instanceof TemporaryGitHubFailure)
							return { retry: true as const };
						throw error;
					}
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("Server only")),
		},
	);
}
