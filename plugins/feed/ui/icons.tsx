import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { readonly size?: number };

const base = (size: number) => ({
	width: size,
	height: size,
	viewBox: "0 0 24 24",
	fill: "none",
	stroke: "currentColor",
	strokeWidth: 1.85,
	strokeLinecap: "round" as const,
	strokeLinejoin: "round" as const,
	"aria-hidden": true,
});

export function HeartIcon({ size = 18, ...props }: IconProps) {
	return (
		<svg {...base(size)} {...props}>
			<path d="M12 20.3s-7.5-4.7-9.4-9.1C1.2 7.8 3.2 4.5 6.8 4.5c2 0 3.7 1.1 5.2 2.8 1.5-1.7 3.2-2.8 5.2-2.8 3.6 0 5.6 3.3 4.2 6.7-1.9 4.4-9.4 9.1-9.4 9.1Z" />
		</svg>
	);
}

export function HeartFilledIcon({ size = 18, ...props }: IconProps) {
	return (
		<svg {...base(size)} fill="currentColor" stroke="currentColor" {...props}>
			<path d="M12 20.3s-7.5-4.7-9.4-9.1C1.2 7.8 3.2 4.5 6.8 4.5c2 0 3.7 1.1 5.2 2.8 1.5-1.7 3.2-2.8 5.2-2.8 3.6 0 5.6 3.3 4.2 6.7-1.9 4.4-9.4 9.1-9.4 9.1Z" />
		</svg>
	);
}

export function RepostIcon({ size = 18, ...props }: IconProps) {
	return (
		<svg {...base(size)} {...props}>
			<path d="m17 3 3 3-3 3" />
			<path d="M4 11V9a3 3 0 0 1 3-3h13" />
			<path d="m7 21-3-3 3-3" />
			<path d="M20 13v2a3 3 0 0 1-3 3H4" />
		</svg>
	);
}

export function BookmarkIcon({ size = 18, ...props }: IconProps) {
	return (
		<svg {...base(size)} {...props}>
			<path d="M6 4h12v16l-6-4-6 4V4Z" />
		</svg>
	);
}

export function BookmarkFilledIcon({ size = 18, ...props }: IconProps) {
	return (
		<svg {...base(size)} fill="currentColor" stroke="currentColor" {...props}>
			<path d="M6 4h12v16l-6-4-6 4V4Z" />
		</svg>
	);
}

export function BellIcon({ size = 20, ...props }: IconProps) {
	return (
		<svg {...base(size)} {...props}>
			<path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" />
			<path d="M13.73 20a2 2 0 0 1-3.46 0" />
		</svg>
	);
}

export function PhoneIcon({ size = 16, ...props }: IconProps) {
	return (
		<svg {...base(size)} {...props}>
			<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.58 2.81.7A2 2 0 0 1 22 16.92Z" />
		</svg>
	);
}

export function PollIcon({ size = 18, ...props }: IconProps) {
	return (
		<svg {...base(size)} {...props}>
			<path d="M4 6h10" />
			<path d="M4 12h16" />
			<path d="M4 18h6" />
		</svg>
	);
}

export function SmilePlusIcon({ size = 18, ...props }: IconProps) {
	return (
		<svg {...base(size)} {...props}>
			<circle cx="12" cy="12" r="9" />
			<path d="M8.5 14.5s1.3 1.7 3.5 1.7 3.5-1.7 3.5-1.7" />
			<circle cx="9" cy="10" fill="currentColor" r="0.8" stroke="none" />
			<circle cx="15" cy="10" fill="currentColor" r="0.8" stroke="none" />
		</svg>
	);
}

export function CardIcon({ size = 18, ...props }: IconProps) {
	return (
		<svg {...base(size)} {...props}>
			<rect height="14" rx="2" width="18" x="3" y="5" />
			<path d="M3 10h18" />
			<path d="M7 15h4" />
		</svg>
	);
}

export function HashIcon({ size = 16, ...props }: IconProps) {
	return (
		<svg {...base(size)} {...props}>
			<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" />
		</svg>
	);
}

export function MuteIcon({ size = 16, ...props }: IconProps) {
	return (
		<svg {...base(size)} {...props}>
			<path d="M11 5 6 9H2v6h4l5 4V5Z" />
			<path d="m22 9-6 6M16 9l6 6" />
		</svg>
	);
}

export function QuoteIcon({ size = 16, ...props }: IconProps) {
	return (
		<svg {...base(size)} {...props}>
			<path d="M10 11H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v6c0 2.5-1.5 4.5-4 5" />
			<path d="M19 11h-4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v6c0 2.5-1.5 4.5-4 5" />
		</svg>
	);
}

export function SparkleIcon({ size = 18, ...props }: IconProps) {
	return (
		<svg {...base(size)} {...props}>
			<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" />
		</svg>
	);
}
