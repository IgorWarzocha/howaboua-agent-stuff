import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const directory = "../../../pi/extensions/chatgpt-sites/src/docs";
const guides = {};
for (const file of readdirSync(directory).sort()) {
	if (file.endsWith(".md"))
		guides[file.slice(0, -3)] = readFileSync(directory + "/" + file, "utf8");
}
writeFileSync("shared/docs.json", JSON.stringify(guides, null, 2) + "\n");
