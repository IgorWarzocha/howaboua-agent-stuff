// The checking half of OpenUI, for the worker. Built into shared/card-parser.js.
import { createParser } from "@openuidev/lang-core";
import described from "../shared/card-schema.json" with { type: "json" };

type Schema = Parameters<typeof createParser>[0];
const schema = described.schema as unknown as Schema;
const parser = createParser(schema, described.root);

export const parseCard = (card: string) => parser.parse(card);

export const requiredProps = (component: string): readonly string[] =>
	(described.required as Record<string, string[]>)[component] ?? [];
