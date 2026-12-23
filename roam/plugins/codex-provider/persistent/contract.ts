import { openaiResponsesPlugin } from "../plugin.ts";
import { persistentContract } from "../shared/roam-persistent/contract.ts";

export const persistent = persistentContract(openaiResponsesPlugin);
