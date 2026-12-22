import * as os from "node:os";
import { WebSocket } from "ws";
import { HttpsProxyAgent } from "https-proxy-agent";
import { getProxyForUrl } from "proxy-from-env";

export const osInfo = { current: os };
export const osInfoReady = Promise.resolve();
export const loadWebSocket = async () => ({ WebSocket });
export const loadProxyAgent = async () => ({ HttpsProxyAgent });
export const getProxyFromEnv = async () => getProxyForUrl;
