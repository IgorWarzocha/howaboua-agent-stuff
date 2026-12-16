const tl = gsap.timeline({ paused: true, defaults: { ease: "power3.out" } });
window.__timelines = { pi: tl };
function come(s, t, y = 48, duration = 0.46) {
	tl.from(s, { y, opacity: 0, duration, stagger: 0.055 }, t);
}
function go(s, t) {
	tl.to(s, { y: -28, opacity: 0, duration: 0.23 }, t);
}
const acid = getComputedStyle(document.documentElement)
	.getPropertyValue("--acid")
	.trim();
const rust = getComputedStyle(document.documentElement)
	.getPropertyValue("--rust")
	.trim();
tl.from("#progress div", { scaleX: 0, duration: 37.1, ease: "none" }, 0);
tl.from(
	"#front .book",
	{ x: 53, y: -28, rotation: 8, duration: 0.72, ease: "back.out(1.5)" },
	0,
);
tl.to(
	"#front .book",
	{ rotation: -6, y: -17, duration: 3.2, ease: "sine.inOut" },
	0.76,
);
come(".aside", 1.37);
tl.from(
	".arrow path",
	{ strokeDasharray: 540, strokeDashoffset: 540, duration: 0.78 },
	1.9,
);
tl.to(
	"#front .book",
	{ x: 780, y: -180, rotation: 25, duration: 0.37, ease: "power3.in" },
	3.72,
);
for (const [s, t] of [
	["#ask1", 4.1],
	["#ask2", 21.83],
]) {
	come(s + " .ask", t, 42);
	come(s + " .layer", t + 1.18);
	tl.from(
		s + " .line",
		{ opacity: 0, x: -20, stagger: 0.18, duration: 0.27 },
		t + 1.56,
	);
}
come(".cmd", 6.82);
come("#analyse .layer,#analyse h2", 8.73);
tl.from(
	"#analyse .dots i",
	{
		opacity: 0,
		scale: 0.2,
		stagger: 0.012,
		duration: 0.31,
		ease: "back.out(1.3)",
	},
	9.29,
);
come(".formula", 10.38);
tl.to(
	"#analyse .win",
	{ backgroundColor: acid, stagger: 0.017, duration: 0.14 },
	11.47,
);
tl.to(
	"#analyse .loss",
	{ backgroundColor: rust, stagger: 0.034, duration: 0.19 },
	12.56,
);
go(".formula", 13.08);
come(".verdict em", 13.38);
come(".verdict span", 14.2);
come("#analyse .foot", 13.55);
tl.to(
	"#analyse .loss",
	{ scale: 0.77, stagger: 0.02, duration: 0.27, yoyo: true, repeat: 1 },
	15.3,
);
tl.to(
	"#analyse .dots",
	{ scale: 0.41, rotation: 6, y: 35, duration: 0.43, ease: "power2.inOut" },
	17.04,
);
come("#restart h2:first-child", 17.47);
tl.from(
	"#restart .sticker,#restart .stamp",
	{ opacity: 0, duration: 0.12 },
	19.23,
);
tl.from("#restart .book", { rotation: -28, y: 650, duration: 0.48 }, 17.47);
tl.from(".slip", { scale: 0.86, y: 60, duration: 0.37 }, 17.47);
tl.to(".slip", { y: -24, rotation: 10, duration: 0.5 }, 18.04);
tl.to(
	".slip",
	{
		y: 70,
		rotation: -7,
		scale: 0.78,
		opacity: 0,
		duration: 0.37,
		ease: "power3.in",
	},
	18.82,
);
go("#restart h2:first-child", 19.28);
tl.to(
	"#restart .book",
	{ scale: 0.02, rotation: 40, duration: 0.33, ease: "power3.in" },
	19.31,
);
tl.to(
	"#restart .book",
	{ scale: 1, rotation: 6, duration: 0.55, ease: "back.out(1.35)" },
	19.64,
);
come("#restart .again", 19.64);
come("#restart .foot", 19.95);
come(".restored", 23.32);
come(".noread", 23.96);
come("#answer .layer,#answer h2", 26.19);
come(".explain", 26.83);
come(".bars div", 27.31);
tl.from(".bars u", { scaleX: 0, duration: 0.7, stagger: 0.48 }, 27.53);
come(".gain", 28.91);
come("#answer .foot", 29.11);
tl.fromTo(
	"#back .book",
	{ scale: 0.25, rotation: 17, y: 69 },
	{ scale: 0.68, rotation: -7, y: 0, duration: 0.65, ease: "back.out(1.6)" },
	32.74,
);
come(".finish,#back h2", 32.92);
come(".route", 33.55);
tl.from(
	".site i,.site b",
	{ opacity: 0, y: 15, stagger: 0.05, duration: 0.3 },
	34.14,
);
tl.to(
	"#back .book",
	{ rotation: -2, y: 11, duration: 2.9, ease: "sine.inOut" },
	33.44,
);
