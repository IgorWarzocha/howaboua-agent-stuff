import type { herdrTools } from "./herdr.ts";
import { post, object, type Fields } from "./relay.ts";
import setupTemplate from "./coordinator-guide.ts";

type GatewayTool = ReturnType<typeof herdrTools>[number];
type GatewayPath = GatewayTool["path"];

const refusalAdvice: Record<string, string> = {
	target_blocked: "Inspect the blocker with herdr_read.",
	target_finished: "Find a live agent with herdr_targets.",
	target_busy: "Check agent status with herdr_targets.",
	pane_not_found: "Refresh herdr_targets.",
	invalid_arguments: "Check target, workspace, request key and task.",
	bridge_unauthorized: "Check gateway credentials.",
	request_conflict: "Use a unique key for each task.",
};

function delegateGatewayResponse(
	request: string,
	job: Fields,
	replay: boolean,
	eventsEnabled: boolean,
) {
	const { state } = job;
	const receipt = { request, persisted: true, replay, job };
	if (state === "uncertain" || state === "failed" || state === "stopped") {
		return {
			...receipt,
			status: state === "uncertain" ? "unconfirmed" : state,
			reason: job.reason ?? state,
			next: "herdr_result(job.id)",
		};
	}
	const next =
		eventsEnabled && job.watching === true
			? "herdr_result(job.id) on herdr.activity or on demand"
			: "herdr_result(job.id)";
	if (state === "queued") {
		return {
			...receipt,
			status: "queued",
			reason: "agent_busy",
			next,
		};
	}
	if (state === "completed") {
		return {
			...receipt,
			status: "completed",
			reason: "already_completed",
			next: "herdr_result(job.id)",
		};
	}
	return {
		...receipt,
		status: "accepted",
		reason: "dispatched",
		next,
	};
}

function delegateFailureResponse(
	request: string,
	reason: string,
	status: "rejected" | "unconfirmed" = "rejected",
) {
	return {
		request,
		status,
		reason,
		persisted: false,
		next: refusalAdvice[reason] ?? "herdr_result by request key",
	};
}

function gatewayUnavailableResponse(path: Exclude<GatewayPath, "delegate">) {
	const actionByPath: Record<Exclude<GatewayPath, "delegate">, string> = {
		skill: "Manual unavailable.",
		targets: "Terminal list unavailable.",
		read: "Terminal output unavailable.",
		jobs: "Job list unavailable.",
		result: "Reply unavailable.",
		conversation: "Conversation unavailable.",
		watch: "Check job.watching.",
		cancel: "Check herdr_jobs.",
		spawn: "Check herdr_targets.",
		close: "Closure unconfirmed.",
	};
	return {
		status: "unavailable",
		reason: "bridge_offline",
		next: actionByPath[path],
	};
}

export async function callGateway(
	base: string | undefined,
	{ path: gatewayPath, gatewayToken }: GatewayTool,
	args: Fields,
	eventsEnabled: boolean,
) {
	const result = (text: string, isError = false) => ({
		content: [{ type: "text", text }],
		isError,
	});
	if (gatewayPath === "skill" && args.topic === "setup")
		return result(setupTemplate);
	if (
		["result", "conversation", "watch", "cancel"].includes(gatewayPath) &&
		args.id === undefined &&
		args.request === undefined
	)
		return result("Invalid arguments", true);
	const response = await post(base, gatewayPath, args, gatewayToken).catch(
		() => undefined,
	);
	const data = await response
		?.json()
		.then((body) => (object(body) ? body : null))
		.catch(() => null);
	if (gatewayPath === "delegate") {
		const requestKey = String(args.request);
		if (
			response?.ok &&
			data &&
			object(data.job) &&
			typeof data.job.id === "string" &&
			data.job.request === requestKey &&
			typeof data.job.state === "string"
		)
			return result(
				JSON.stringify(
					delegateGatewayResponse(
						requestKey,
						data.job,
						data.replay === true,
						eventsEnabled,
					),
				),
			);
		if (response?.status === 401 || response?.status === 403)
			return result(
				JSON.stringify(
					delegateFailureResponse(requestKey, "bridge_unauthorized"),
				),
				true,
			);
		if (response?.status === 400 && typeof data?.error === "string")
			return result(
				JSON.stringify(delegateFailureResponse(requestKey, data.error)),
				true,
			);
		return result(
			JSON.stringify(
				delegateFailureResponse(requestKey, "bridge_offline", "unconfirmed"),
			),
			true,
		);
	}
	if (!response)
		return result(
			JSON.stringify(gatewayUnavailableResponse(gatewayPath)),
			true,
		);
	if (response.status === 400 && typeof data?.error === "string")
		return result(data.error, true);
	if (gatewayPath === "skill" && response.ok && typeof data?.text === "string")
		return result(data.text);
	return response.ok && data
		? result(JSON.stringify(data))
		: result(JSON.stringify(gatewayUnavailableResponse(gatewayPath)), true);
}
