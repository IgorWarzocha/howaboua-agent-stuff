import { int, obj, type Static } from "@earendil-works/pi-roam/v1";

const count = int();
export const Language = obj({
	courtesy: obj({
		please: count,
		thanks: count,
		appreciation: count,
		apology: count,
		softRequest: count,
		warmth: count,
	}),
	collaboration: obj({
		affirmation: count,
		context: count,
		delegation: count,
		review: count,
		repair: count,
		greeting: count,
	}),
	friction: obj({
		correction: count,
		stuck: count,
		urgency: count,
		exasperation: count,
		dismissal: count,
		profanity: count,
	}),
});
export type Language = Static<typeof Language>;

export function blankLanguage(): Language {
	return {
		courtesy: {
			please: 0,
			thanks: 0,
			appreciation: 0,
			apology: 0,
			softRequest: 0,
			warmth: 0,
		},
		collaboration: {
			affirmation: 0,
			context: 0,
			delegation: 0,
			review: 0,
			repair: 0,
			greeting: 0,
		},
		friction: {
			correction: 0,
			stuck: 0,
			urgency: 0,
			exasperation: 0,
			dismissal: 0,
			profanity: 0,
		},
	};
}

/* Vocabulary from pi-profile/src/analyzer.js.
MIT License

Copyright (c) 2026 Igor Warzocha

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
const PATTERNS = {
	courtesy: {
		please: /\b(?:please|pls|plz|kindly)\b/gi,
		thanks: /\b(?:thanks?|thank\s+you|thank\s+ya|thx|ty|ta)\b/gi,
		appreciation:
			/\b(?:appreciat(?:e|ed|ing)|grateful|much\s+obliged|means\s+a\s+lot)\b/gi,
		apology:
			/\b(?:sorry|apolog(?:y|ies|ise|ize|ised|ized)|excuse\s+me|pardon\s+me|my\s+(?:bad|mistake))\b/gi,
		softRequest:
			/\b(?:could\s+you|would\s+you|would\s+you\s+mind|if\s+possible|when\s+you\s+can|do\s+you\s+mind)\b/gi,
		warmth: /\b(?:cheers|no\s+worries|all\s+good|lovely|mate|pal)\b/gi,
	},
	collaboration: {
		affirmation:
			/\b(?:nice|great|excellent|perfect|brilliant|spot\s+on|exactly|good\s+(?:job|work|catch)|well\s+done|you(?:'|’)re\s+right)\b/gi,
		context:
			/\b(?:for\s+context|the\s+goal\s+is|what\s+i(?:'|’)m\s+after|the\s+point\s+is|to\s+clarify|more\s+specifically)\b/gi,
		delegation:
			/\b(?:go\s+ahead|crack\s+on|take\s+a\s+look|have\s+a\s+look|carry\s+on|run\s+with\s+it|use\s+your\s+judgment)\b/gi,
		review:
			/\b(?:double[- ]check|verify|review\s+(?:it|this|that)|test\s+(?:it|this|that)|make\s+sure|have\s+another\s+look)\b/gi,
		repair:
			/\b(?:i\s+was\s+wrong|i\s+forgot|let\s+me\s+rethink|i\s+misunderstood|that\s+makes\s+sense|fair\s+enough|you\s+were\s+right)\b/gi,
		greeting: /\b(?:hey|hiya|hello|morning|afternoon|evening|alrighty)\b/gi,
	},
	friction: {
		correction:
			/\b(?:no[,.! ]+(?:that|this|you|i|we)|wrong|that(?:'|’)s\s+not|not\s+what\s+i|you\s+(?:didn(?:'|’)t|haven(?:'|’)t|never)|do\s+it\s+again|start\s+again|stop\s+(?:doing|adding|trying))\b/gi,
		stuck:
			/\b(?:i(?:'|’)m\s+stuck|i(?:'|’)m\s+confused|this\s+makes\s+no\s+sense|why\s+is\s+this\s+happening|what\s+the\s+hell)\b/gi,
		urgency:
			/\b(?:just\s+do\s+it|right\s+now|immediately|asap|for\s+the\s+last\s+time)\b/gi,
		exasperation:
			/\b(?:seriously(?=\s*(?:[,.!?]|$))|come\s+on(?=\s*(?:[,.!?]|$))|ffs|are\s+you\s+(?:kidding|serious)|how\s+many\s+times|here\s+we\s+go\s+again|not\s+again|this\s+is\s+(?:ridiculous|absurd))\b/gi,
		dismissal:
			/\b(?:i\s+don(?:'|’)t\s+care(?!\s+(?:which|what|how|whether|where|who)\b)|who\s+cares|nobody\s+cares|whatever(?=\s*(?:[,.!?]|$))|forget\s+it|don(?:'|’)t\s+bother|this\s+is\s+(?:pointless|useless)|waste\s+of\s+time|completely\s+irrelevant)\b/gi,
		profanity:
			/\b(?:f+u+c+k+(?:ing|ed|er|s|up|off|wit|tard|face|head)?|motherf+u+c+k+(?:er|ing)?|clusterf+u+c+k+|fukc(?:ing|ed|er)?|fcuk(?:ing|ed)?|sh+i+t+(?:ty|ting|ted|s|show|head|hole|face|stain|bag)?|bullsh+i+t+|horsesh+i+t+|dipsh+i+t+|hsit|siht|shti|ass(?:es|hole|holes|hat|wipe)?|jackass|dumbass|badass|damn(?:ed|it)?|dammit|goddamn(?:it)?|bitch(?:es|ing|y|ass)?|bastards?|piss(?:ed|ing|off)?|dick(?:head)?|crap(?:py|ping)?|hell|wtf|stfu|lmao|lmfao|cunts?)\b/gi,
	},
};

function visit(
	target: Language,
	read: (family: keyof Language, key: string, pattern: RegExp) => number,
) {
	for (const group of ["courtesy", "collaboration", "friction"] as const) {
		const values: Record<string, number> = target[group];
		for (const [name, pattern] of Object.entries(PATTERNS[group]))
			values[name] = (values[name] ?? 0) + read(group, name, pattern);
	}
}

export function addLanguage(target: Language, source: Language) {
	visit(target, (group, key) => {
		const values: Record<string, number> = source[group];
		return values[key] ?? 0;
	});
}

export function classify(target: Language, input: string) {
	const text = input
		.replace(/\x60\x60\x60[\s\S]*?\x60\x60\x60/g, " ")
		.replace(/\x60[^\x60\n]+\x60/g, " ")
		.replace(/<tool_result>[\s\S]*?<\/tool_result>/gi, " ");
	visit(target, (_group, _key, pattern) => text.match(pattern)?.length ?? 0);
}
