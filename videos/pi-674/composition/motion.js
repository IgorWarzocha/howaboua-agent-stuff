const tl = gsap.timeline({ paused: true, defaults: { ease: "power3.out" } });
window.__timelines = { pi: tl };
const rise = (s, t, y = 46) =>
	tl.from(s, { y, opacity: 0, duration: 0.43, stagger: 0.06 }, t);
const pop = (s, t) =>
	tl.from(
		s,
		{
			scale: 0.65,
			rotation: -6,
			duration: 0.47,
			ease: "back.out(1.6)",
			opacity: 0,
		},
		t,
	);
tl.from("#rail div", { scaleX: 0, duration: 30.55, ease: "none" }, 0);
tl.from(".feed", { y: 570, duration: 4.1, ease: "power1.out" }, 0);
tl.from("h1", { scale: 0.95, duration: 0.52 }, 0);
tl.from(
	"h1 em",
	{ scale: 0.94, rotation: -3, duration: 0.48, ease: "back.out(2)" },
	0.27,
);
rise(".ago", 1.37);
pop("#intro .bot", 0.82);
tl.to(
	"#intro .bot",
	{
		rotation: 11,
		y: -16,
		yoyo: true,
		repeat: 3,
		duration: 0.64,
		ease: "sine.inOut",
	},
	1.42,
);
tl.to(
	".eyes",
	{
		scaleY: 0.08,
		transformOrigin: "center",
		duration: 0.09,
		repeat: 1,
		yoyo: true,
	},
	2.46,
);
rise("#find .kicker,#find h2", 4.1);
rise(".query", 4.43);
tl.from(
	".query i",
	{ clipPath: "inset(0 100% 0 0)", duration: 0.82, ease: "steps(9)" },
	4.82,
);
tl.from(".query s", { x: -271, duration: 0.82, ease: "steps(9)" }, 4.82);
tl.from(".scan u", { scaleY: 0, stagger: 0.009, duration: 0.24 }, 5.19);
tl.to(".scan u", { scaleY: 0, stagger: 0.004, duration: 0.18 }, 6.03);
pop(".hit", 6.35);
tl.from("mark", { backgroundColor: "transparent", duration: 0.23 }, 6.82);
for (const [id, t] of [
	["#history", 8.73],
	["#notes", 13.11],
]) {
	rise(id + " .kicker," + id + " h2", t);
	pop(id + " .big", t + 0.33);
	rise(id + " .faster", t + 0.55);
	rise(id + " .plot div", t + 0.73, 20);
	tl.from(id + " aside", { scaleX: 0, duration: 0.6, stagger: 0.25 }, t + 0.82);
	rise(id + " .source", t + 1.1, 15);
	tl.to(
		id + " .big",
		{ scale: 1.04, duration: 2.6, transformOrigin: "left center" },
		t + 1,
	);
}
tl.set("#brand", { opacity: 0 }, 13.11);
tl.set("#brand", { opacity: 1 }, 17.47);
rise("#book .kicker,#save", 17.47);
rise(".editor", 17.77, 110);
tl.from(
	".code:not(.second)",
	{ clipPath: "inset(0 100% 0 0)", duration: 1.06, ease: "steps(24)" },
	18.35,
);
rise(".saved", 19.64);
pop("#book .bot", 20.19);
tl.to("#save,.saved", { opacity: 0, y: -15, duration: 0.21 }, 21.46);
tl.to(
	".editor",
	{ scaleY: 0.01, duration: 0.29, ease: "power3.in", yoyo: true, repeat: 1 },
	21.54,
);
rise("#resume", 21.83);
rise(".load", 22.13);
tl.from(
	".second",
	{ clipPath: "inset(0 100% 0 0)", duration: 0.55, ease: "steps(12)" },
	22.92,
);
pop(".out", 24.01);
tl.to(
	"#book .bot",
	{ rotation: -12, y: -20, yoyo: true, repeat: 1, duration: 0.38 },
	24.01,
);
pop("#end .bot", 26.19);
rise("#end h2", 26.34);
tl.from(
	"#sign i",
	{ y: 37, opacity: 0, duration: 0.36, stagger: 0.055 },
	26.85,
);
rise(".dev", 27.32);
rise(".cta", 27.65);
tl.to(
	"#end .bot",
	{
		rotation: 8,
		y: 10,
		duration: 0.68,
		yoyo: true,
		repeat: 3,
		ease: "sine.inOut",
	},
	27.52,
);
tl.to(
	"#end .eyes",
	{
		scaleY: 0.08,
		transformOrigin: "center",
		duration: 0.09,
		repeat: 1,
		yoyo: true,
	},
	29.45,
);
