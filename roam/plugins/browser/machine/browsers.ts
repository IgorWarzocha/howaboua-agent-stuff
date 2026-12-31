import { DEFAULT_CDP_URL } from "../contract.ts";
import { ArdiaCommandMissingError, findArdia } from "../shared/ardia/find.ts";
import { UserArdia } from "./ardia.ts";
import { type BrowserControl, portControl } from "./control.ts";
import type { BrowserMachine } from "./machine.ts";
import { errorMessage } from "../shared/cdp/types.ts";

/** A browser on a machine: the person's, or the agents' own. */
export interface Browser {
	/** Tabs live in one browser. Its tab list says nothing about the other's. */
	readonly own: boolean;
	/** How to reach it while it runs. */
	control(signal: AbortSignal): Promise<BrowserControl>;
	/** Opens it when it isn't running. */
	start(signal: AbortSignal): Promise<void>;
	/** Ends what keeps running for us on the machine. */
	release?(): Promise<void>;
}

export type UserBrowserConfig = {
	url: string;
	command: string;
	profileDirectory: string;
};

export function userBrowser(
	machine: BrowserMachine,
	config: UserBrowserConfig,
): Browser {
	// Whoever set an address chose a browser that listens there.
	const ardia =
		config.url === DEFAULT_CDP_URL ? new UserArdia(machine) : undefined;
	const port = portControl(machine, config.url);
	return {
		own: false,
		control: async () => (await ardia?.control()) ?? port,
		release: async () => ardia?.release(),
		async start(signal) {
			let isArdia: boolean | undefined;
			let problem = "";
			try {
				isArdia = await ardia?.isDefault();
			} catch (error) {
				if (error instanceof ArdiaCommandMissingError && !config.command)
					throw error;
				problem = " " + errorMessage(error);
			}
			if (isArdia) return ardia?.start(signal);
			const name = machine.machine.ref.name.value;
			const address = URL.parse(config.url);
			if (
				!config.command ||
				!address ||
				!["127.0.0.1", "localhost", "[::1]"].includes(address.hostname)
			)
				throw new Error(
					"The user’s browser on " +
						name +
						" is closed or doesn’t accept control. Ask them to open it, or use your own browser." +
						problem,
				);
			const { code } = await machine.run(
				OPEN,
				[
					config.command,
					"--remote-debugging-address=" + address.hostname,
					"--remote-debugging-port=" + (address.port || "9222"),
					...(config.profileDirectory
						? ["--profile-directory=" + config.profileDirectory]
						: []),
				],
				signal,
			);
			if (code) throw new Error("Could not open the browser on " + name);
		},
	};
}

// The person's browser outlives this session, so it never belongs to our process.
const OPEN = String.raw`
import {spawn} from "node:child_process";
const [command,...args]=process.argv.slice(1);
const child=spawn(command,args,{detached:true,stdio:"ignore"});
child.on("error",()=>process.exit(1));
child.on("spawn",()=>{child.unref();process.exit(0)});
`;

// Every session on a machine shares one Chromium with a saved profile of its own.
// Its keeper closes it after ten minutes without a page, or a day without a change.
const KEEPER = String.raw`
import {spawn} from "node:child_process";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
const [binary,dir]=process.argv.slice(1);
const child=spawn(binary,["--headless=new","--user-data-dir="+dir,"--remote-debugging-address=127.0.0.1","--remote-debugging-port=0","--no-first-run","--no-default-browser-check","--password-store=basic","--window-size=1280,900","about:blank"],{stdio:"ignore"});
child.on("error",()=>process.exit(1));
child.on("exit",()=>process.exit(0));
let seen="",since=Date.now();
setInterval(async()=>{
 try{
  const port=(await readFile(join(dir,"DevToolsActivePort"),"utf8")).split("\n")[0];
  const list=await(await fetch("http://127.0.0.1:"+port+"/json/list")).json();
  const pages=list.filter(p=>p.type==="page"&&p.url!=="about:blank").map(p=>p.id+p.url).sort().join();
  if(pages!==seen){seen=pages;since=Date.now()}
  if(Date.now()-since>(pages?864e5:6e5))child.kill();
 }catch{}
},60000);
`;

const OWN = String.raw`
import {spawn} from "node:child_process";
import {access,constants,mkdir,readFile} from "node:fs/promises";
import {homedir} from "node:os";
import {delimiter,join} from "node:path";
const [mode,keeper,preferred]=process.argv.slice(1);
const home=homedir(),{platform,env}=process;
const data=platform==="darwin"?join(home,"Library","Application Support"):platform==="win32"?env.LOCALAPPDATA||join(home,"AppData","Local"):env.XDG_DATA_HOME||join(home,".local","share");
const dir=join(data,"howaboua-browser","agent");
async function live(){
 try{
  const port=(await readFile(join(dir,"DevToolsActivePort"),"utf8")).split("\n")[0];
  const reply=await fetch("http://127.0.0.1:"+port+"/json/version",{signal:AbortSignal.timeout(1500)});
  if(reply.ok)return port;
 }catch{}
}
async function find(){
 const apps=platform==="darwin"
  ?["Google Chrome","Chromium","Brave Browser","Microsoft Edge"].map(n=>"/Applications/"+n+".app/Contents/MacOS/"+n)
  :platform==="win32"
   ?[env.PROGRAMFILES,env["PROGRAMFILES(X86)"],env.LOCALAPPDATA].filter(Boolean).flatMap(r=>[join(r,"Google","Chrome","Application","chrome.exe"),join(r,"Microsoft","Edge","Application","msedge.exe")])
   :[];
 const names=["chromium","chromium-browser","google-chrome-stable","google-chrome","brave","brave-browser","microsoft-edge-stable"];
 if(preferred)names.push(preferred);
 for(const name of names)for(const folder of(env.PATH||"").split(delimiter))apps.push(name.includes("/")?name:join(folder,name));
 for(const app of apps)try{await access(app,constants.X_OK);return app}catch{}
}
let port=await live();
if(!port&&mode==="start"){
 const binary=await find();
 if(!binary)process.exit(4);
 await mkdir(dir,{recursive:true,mode:0o700});
 spawn(process.execPath,["--input-type=module","-e",keeper,"--",binary,dir],{detached:true,stdio:"ignore"}).unref();
 for(let i=0;i<80&&!port;i++){await new Promise(r=>setTimeout(r,150));port=await live()}
}
if(!port)process.exit(3);
process.stdout.write(port);
`;

export function ownBrowser(machine: BrowserMachine, command: string): Browser {
	let known: string | undefined;
	async function locate(mode: "find" | "start", signal: AbortSignal) {
		const { code, output } = await machine.run(
			OWN,
			[mode, KEEPER, command],
			signal,
		);
		const name = machine.machine.ref.name.value;
		if (code === 4)
			throw new Error(
				"No Chromium, Chrome, Brave or Edge on " +
					name +
					". Ask the user to install one.",
			);
		if (code || !/^\d+$/.test(output))
			throw new Error("Your browser isn’t running on " + name);
		return (known = "http://127.0.0.1:" + output);
	}
	return {
		own: true,
		control: async (signal) =>
			portControl(machine, known ?? (await locate("find", signal))),
		async start(signal) {
			known = undefined;
			await locate("start", signal);
		},
	};
}

const PROBE_OWN = String.raw`
import {access,constants,readFile} from "node:fs/promises";
import {homedir} from "node:os";
import {delimiter,join} from "node:path";
const [preferred]=process.argv.slice(1);
const home=homedir(),{platform,env}=process;
const data=platform==="darwin"?join(home,"Library","Application Support"):platform==="win32"?env.LOCALAPPDATA||join(home,"AppData","Local"):env.XDG_DATA_HOME||join(home,".local","share");
const dir=join(data,"howaboua-browser","agent");
async function live(){
 try{
  const port=(await readFile(join(dir,"DevToolsActivePort"),"utf8")).split("\n")[0];
  const reply=await fetch("http://127.0.0.1:"+port+"/json/version",{signal:AbortSignal.timeout(1500)});
  if(reply.ok)return true;
 }catch{}
 return false;
}
async function hasBinary(){
 const apps=platform==="darwin"
  ?["Google Chrome","Chromium","Brave Browser","Microsoft Edge"].map(n=>"/Applications/"+n+".app/Contents/MacOS/"+n)
  :platform==="win32"
   ?[env.PROGRAMFILES,env["PROGRAMFILES(X86)"],env.LOCALAPPDATA].filter(Boolean).flatMap(r=>[join(r,"Google","Chrome","Application","chrome.exe"),join(r,"Microsoft","Edge","Application","msedge.exe")])
   :[];
 const names=["chromium","chromium-browser","google-chrome-stable","google-chrome","brave","brave-browser","microsoft-edge-stable"];
 if(preferred)names.push(preferred);
 for(const name of names)for(const folder of(env.PATH||"").split(delimiter))apps.push(name.includes("/")?name:join(folder,name));
 for(const app of apps)try{await access(app,constants.X_OK);return true}catch{}
 return false;
}
const running=await live();
const available=running||await hasBinary();
process.stdout.write(JSON.stringify({running,available}));
`;

const PROBE_TIMEOUT_MS = 3_000;

/** Passive readiness check for the agent browser; never spawns Chromium. */
export async function probeOwnBrowser(
	machine: BrowserMachine,
	command: string,
	signal?: AbortSignal,
): Promise<{ running: boolean; available: boolean }> {
	const probeSignal = signal
		? AbortSignal.any([signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)])
		: AbortSignal.timeout(PROBE_TIMEOUT_MS);
	try {
		const { code, output } = await machine.run(
			PROBE_OWN,
			[command],
			probeSignal,
		);
		if (code !== 0) return { running: false, available: false };
		const parsed = JSON.parse(output) as {
			running?: unknown;
			available?: unknown;
		};
		return {
			running: Boolean(parsed.running),
			available: Boolean(parsed.available),
		};
	} catch {
		return { running: false, available: false };
	}
}

/** Passive readiness check for the user's browser; never spawns Chromium or reads cookies. */
export async function probeUserBrowser(
	machine: BrowserMachine,
	config: UserBrowserConfig,
	signal?: AbortSignal,
): Promise<{
	ardiaDefault: boolean;
	cdpReachable: boolean;
	cdpUrl: string;
	launchCommandSet: boolean;
	profileDirectorySet: boolean;
}> {
	const probeSignal = signal
		? AbortSignal.any([signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)])
		: AbortSignal.timeout(PROBE_TIMEOUT_MS);
	const cdpReachable = await machine
		.fetch(config.url + "/json/version", {
			signal: probeSignal,
			redirect: "error",
		})
		.then((res) => res.ok)
		.catch(() => false);
	let ardiaDefault = false;
	if (config.url === DEFAULT_CDP_URL) {
		try {
			const found = await findArdia(
				(argv, s) => machine.exec(argv, s ?? probeSignal),
				probeSignal,
			);
			ardiaDefault = Boolean(found);
		} catch {
			ardiaDefault = false;
		}
	}
	return {
		ardiaDefault,
		cdpReachable,
		cdpUrl: config.url,
		launchCommandSet: Boolean(config.command),
		profileDirectorySet: Boolean(config.profileDirectory),
	};
}
