// What Roam's page and a card's sealed page say to each other.
export type CardState = Record<string, unknown>;

export type CardImage = {
	readonly alias: string;
	readonly bytes: Uint8Array;
	readonly mime: string;
};

export type CardTheme = {
	readonly dark: boolean;
	readonly font: string;
	/** `@font-face` rules with the files inside: a sealed page can't load them. */
	readonly faces: string;
	readonly radius: string;
	readonly colors: Readonly<Record<string, string>>;
};

export type ToFrame =
	| { readonly kind: "code"; readonly code: string }
	| {
			readonly kind: "show";
			readonly card: string;
			readonly images?: readonly CardImage[] | undefined;
			readonly state?: CardState | undefined;
			readonly theme: CardTheme;
	  }
	| { readonly kind: "theme"; readonly theme: CardTheme };

export type FromFrame =
	| { readonly kind: "boot" }
	| { readonly kind: "ready" }
	| { readonly kind: "size"; readonly height: number }
	| { readonly kind: "state"; readonly state: CardState }
	| { readonly kind: "say"; readonly text: string }
	| { readonly kind: "open"; readonly url: string }
	| { readonly kind: "failed"; readonly error: string };
