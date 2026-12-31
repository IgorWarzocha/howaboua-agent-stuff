const paths = {
	start: '<path d="m4 7 8-4 8 4-8 4ZM4 7v10l8 4 8-4V7M12 11v10"/>',
	talk: '<path d="M20 14a3 3 0 0 1-3 3H9l-6 4V6a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3ZM7 8h9m-9 4h5"/>',
	people:
		'<circle cx="9" cy="8" r="4"/><path d="M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 4a4 4 0 0 1 0 8m2 3a5 5 0 0 1 4 5v1"/>',
	create:
		'<path d="m4 16 12-12a2.83 2.83 0 0 1 4 4L8 20l-5 1ZM14 6l4 4m-5 11h8"/>',
	connect:
		'<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"/>',
	settings:
		'<path d="M4 7h8m5 0h3M4 17h3m5 0h8"/><circle cx="14.5" cy="7" r="2.5"/><circle cx="9.5" cy="17" r="2.5"/>',
	search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
	arrow: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
	out: '<path d="M5 19 19 5M7 5h12v12"/>',
	zoom: '<path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/>',
	close: '<path d="m6 6 12 12M18 6 6 18"/>',
	copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1"/>',
	check: '<path d="m4 12 5 5L20 6"/>',
	terminal: '<path d="m4 5 7 7-7 7m9 0h7"/>',
	roam: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 9h20M8 9v11"/>',
	list: '<path d="M4 6h16M4 12h16M4 18h16"/>',
};
export function icon(name) {
	if (!paths[name]) throw new Error("Unknown icon: " + name);
	return `<svg class="icon ${name}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
}
