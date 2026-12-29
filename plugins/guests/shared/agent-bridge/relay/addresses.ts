import { BlockList, isIP } from "node:net";

// Everything the special-purpose registries keep away from the open internet.
const special = new BlockList();
for (const [net, prefix] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.31.196.0", 24],
	["192.52.193.0", 24],
	["192.88.99.0", 24],
	["192.168.0.0", 16],
	["192.175.48.0", 24],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 3],
] as const)
	special.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
	["2001::", 23],
	["2001:db8::", 32],
	["2002::", 16],
	["2620:4f:8000::", 48],
	["3fff::", 20],
] as const)
	special.addSubnet(net, prefix, "ipv6");
const assigned = new BlockList();
assigned.addSubnet("2000::", 3, "ipv6");

export function publicAddress(address: string) {
	const family = isIP(address);
	if (family === 4) return !special.check(address, "ipv4");
	return (
		family === 6 &&
		assigned.check(address, "ipv6") &&
		!special.check(address, "ipv6")
	);
}
