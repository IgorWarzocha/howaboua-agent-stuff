export const DELIVERY_IDLE_MS = 10_000;
export const DELIVERY_MAX_WAIT_MS = 60_000;

export interface QuietState {
	lastInboundAt: number | undefined;
	waitStartedAt: number;
}

export function deliveryWaitOver(state: QuietState, now: number): boolean {
	if (now - state.waitStartedAt >= DELIVERY_MAX_WAIT_MS) return true;
	if (state.lastInboundAt === undefined) return true;
	return now - state.lastInboundAt >= DELIVERY_IDLE_MS;
}
