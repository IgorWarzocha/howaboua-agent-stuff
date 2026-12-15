import type { herdrTools } from "./herdr.ts";
import { post, object, type Fields } from "./relay.ts";
import setupTemplate from "./coordinator-guide.ts";

type GatewayTool = ReturnType<typeof herdrTools>[number];
type GatewayPath = GatewayTool["path"];

const refusalAdvice: Record<string, string> = {
	target_blocked:
		"Agent blocked on decision. Ask the user to resolve it. Do not resubmit.",
	target_finished:
		"Agent exited. Check herdr_targets and confirm new target with the user before submitting a new request.",
	target_busy:
		"Agent not ready. Check herdr_targets and notify the user. Do not resubmit.",
	pane_not_found:
		"No matching target. Refresh herdr_targets and confirm with the user before submitting a new request.",
	invalid_arguments:
		"Bridge rejected arguments. Before new request, check target, workspace, request key and plain-text task.",
	bridge_unauthorized:
		"Tell the user: gateway rejected the plugin’s delegation credentials. Do not resubmit.",
};

function delegateGatewayResponse(
	request: string,
	job: Fields,
	replay: boolean,
	eventsEnabled: boolean,
) {
	const { state } = job;
	const receipt = { request, persisted: true, retry: false, replay, job };
	if (state === "uncertain" || state === "failed" || state === "stopped") {
		return {
			...receipt,
			status: state === "uncertain" ? "unconfirmed" : state,
			reason: job.reason ?? state,
			next: "Check herdr_result with job.id. Do not resubmit.",
		};
	}
	const next =
		eventsEnabled && job.watching === true
			? "Wait for herdr.activity only if this client has an active subscription. Otherwise check on demand. Use herdr_result with job.id. No polling or resubmission."
			: "On demand only: herdr_result with job.id. No polling or resubmission.";
	if (state === "queued") {
		return {
			...receipt,
			status: "queued",
			reason: "agent_busy",
			next: "Tell the user: agent busy, assignment queued by bridge. " + next,
		};
	}
	if (state === "completed") {
		return {
			...receipt,
			status: "completed",
			reason: "already_completed",
			next: "Read reply via herdr_result with job.id. Do not resubmit.",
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
	const nextByReason: Record<string, string> = {
		...refusalAdvice,
		request_conflict:
			"Key belongs to another assignment. New task → new key. Check original → repeat identical arguments.",
		bridge_offline:
			"Tell the user: assignment unconfirmed. Check herdr_result by request when the bridge returns. Recover later only with same request key and identical arguments. Never switch targets.",
	};
	return {
		request,
		status,
		reason,
		persisted: false,
		retry: false,
		next:
			nextByReason[reason] ??
			"Assignment unconfirmed by bridge. Notify the user. Recover only with same request key and identical arguments.",
	};
}

function gatewayUnavailableResponse(path: Exclude<GatewayPath, "delegate">) {
	const actionByPath: Record<Exclude<GatewayPath, "delegate">, string> = {
		skill: "installed manual unavailable. No automatic retries.",
		targets: "active terminal list unavailable. Do not poll.",
		read: "terminal output unavailable. Do not poll.",
		jobs: "gateway job list unavailable. Do not poll.",
		result: "reply unavailable. Do not poll.",
		conversation: "conversation unavailable. Do not poll.",
		watch:
			"notice change unconfirmed. Server back online → check job.watching.",
		cancel: "cancellation unconfirmed. Server back online → check herdr_jobs.",
		spawn: "agent launch unconfirmed. Check herdr_targets before retrying.",
		close: "terminal closure unconfirmed.",
	};
	return {
		status: "unavailable",
		reason: "bridge_offline",
		retry: false,
		next: `Tell the user: Herdr server offline, ${actionByPath[path]}`,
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
