const dynamicImport = (specifier: string) => import(specifier);

export const loadWebSocket = () => import("ws");
export const loadProxyAgent = () => import("https-proxy-agent");
export type GetProxyForUrl = (url: string | object | URL) => string;
let proxyFromEnvPromise: Promise<GetProxyForUrl> | undefined;
export function getProxyFromEnv(): Promise<GetProxyForUrl> {
	proxyFromEnvPromise ??= dynamicImport("proxy-from-env").then(
		(module) => (module as { getProxyForUrl: GetProxyForUrl }).getProxyForUrl,
	);
	return proxyFromEnvPromise;
}

export const osInfo: {
	current: { platform(): string; release(): string; arch(): string } | null;
} = { current: null };

export const osInfoReady =
	typeof process !== "undefined" &&
	(process.versions?.node || process.versions["bun"]!)
		? dynamicImport("node:os")
				.then((module) => {
					osInfo.current = module;
				})
				.catch(() => {
					osInfo.current = null;
				})
		: Promise.resolve();
