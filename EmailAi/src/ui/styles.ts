export const BASE_STYLES = `
@layer reset, tokens, base, components, utilities;

@layer reset {
	:where(html, body, main, header, nav, section, article, aside, footer, div, dl, dt, dd, ul, ol, li, h1, h2, h3, p, a, span, code, pre, time, progress, details, summary, form, fieldset, legend, label, input, select, textarea, button, table, caption, thead, tbody, tr, th, td, dialog, search, kbd) {
		box-sizing: border-box;
	}

	body {
		margin: 0;
	}

	:where(h1, h2, h3, p, dl, dd, figure) {
		margin: 0;
	}

	:where(ul, ol) {
		margin: 0;
		padding-inline-start: 1.25rem;
	}

	:where(button, input, select, textarea) {
		font: inherit;
		color: inherit;
	}
}

@layer tokens {
	:root {
		--in-oklab: ;
		--bg-light: #f6f5f1;
		--bg-dark: #111214;
		--surface-light: #ffffff;
		--surface-dark: #181a1e;
		--surface-subtle-light: #efede7;
		--surface-subtle-dark: #141519;
		--surface-hover-light: #f2f0ea;
		--surface-hover-dark: #21242b;
		--border-light: #dfdcd3;
		--border-dark: #2a2d35;
		--border-control-light: #726f67;
		--border-control-dark: #7d828e;
		--text-light: #171715;
		--text-dark: #edebe6;
		--muted-light: #57554e;
		--muted-dark: #a2a098;
		--accent-light: #174ea6;
		--accent-dark: #8ab4f8;
		--accent-hover-light: #123e86;
		--accent-hover-dark: #a5c5fa;
		--accent-fg-light: #ffffff;
		--accent-fg-dark: #0d1626;
		--focus-light: #174ea6;
		--focus-dark: #93bbf9;

		--ok-fg-light: #166534;
		--ok-fg-dark: #6ee7b7;
		--ok-bg-light: #eaf7ef;
		--ok-bg-dark: rgba(34, 197, 94, 0.14);
		--ok-border-light: #7cc996;
		--ok-border-dark: rgba(52, 211, 153, 0.45);

		--warn-fg-light: #92400e;
		--warn-fg-dark: #fcd34d;
		--warn-bg-light: #fef5e7;
		--warn-bg-dark: rgba(245, 158, 11, 0.14);
		--warn-border-light: #d99b43;
		--warn-border-dark: rgba(251, 191, 36, 0.45);

		--err-fg-light: #991b1b;
		--err-fg-dark: #fca5a5;
		--err-bg-light: #fdecec;
		--err-bg-dark: rgba(239, 68, 68, 0.15);
		--err-border-light: #d97c7c;
		--err-border-dark: rgba(248, 113, 113, 0.48);

		--applied-fg-light: #15438e;
		--applied-fg-dark: #93bbf9;
		--applied-bg-light: #eaf0fb;
		--applied-bg-dark: rgba(138, 180, 248, 0.14);
		--applied-border-light: #89aee8;
		--applied-border-dark: rgba(138, 180, 248, 0.42);

		--assess-fg-light: #5b21b6;
		--assess-fg-dark: #c4b5fd;
		--assess-bg-light: #f3efff;
		--assess-bg-dark: rgba(167, 139, 250, 0.14);
		--assess-border-light: #b69af3;
		--assess-border-dark: rgba(167, 139, 250, 0.42);

		--closed-fg-light: #494740;
		--closed-fg-dark: #b4b2aa;
		--closed-bg-light: #efede7;
		--closed-bg-dark: rgba(162, 160, 152, 0.12);
		--closed-border-light: #a39f95;
		--closed-border-dark: rgba(162, 160, 152, 0.36);

		--bg: var(--bg-light);
		--surface: var(--surface-light);
		--surface-subtle: var(--surface-subtle-light);
		--surface-hover: var(--surface-hover-light);
		--border: var(--border-light);
		--border-control: var(--border-control-light);
		--text: var(--text-light);
		--muted: var(--muted-light);
		--accent: var(--accent-light);
		--accent-hover: var(--accent-hover-light);
		--accent-fg: var(--accent-fg-light);
		--focus-ring: var(--focus-light);
		--ok-fg: var(--ok-fg-light);
		--ok-bg: var(--ok-bg-light);
		--ok-border: var(--ok-border-light);
		--warn-fg: var(--warn-fg-light);
		--warn-bg: var(--warn-bg-light);
		--warn-border: var(--warn-border-light);
		--err-fg: var(--err-fg-light);
		--err-bg: var(--err-bg-light);
		--err-border: var(--err-border-light);
		--applied-fg: var(--applied-fg-light);
		--applied-bg: var(--applied-bg-light);
		--applied-border: var(--applied-border-light);
		--assess-fg: var(--assess-fg-light);
		--assess-bg: var(--assess-bg-light);
		--assess-border: var(--assess-border-light);
		--closed-fg: var(--closed-fg-light);
		--closed-bg: var(--closed-bg-light);
		--closed-border: var(--closed-border-light);

		--seg-applied: #2563eb;
		--seg-assessment: #7c3aed;
		--seg-interview: #d97706;
		--seg-offer: #16a34a;
		--seg-closed: #78756d;

		--scrollbar-thumb: #9b988e;
		--scrollbar-track: #e8e5dc;

		--font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
		--font-mono: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;

		--radius-sm: 0.375rem;
		--radius-md: 0.5rem;
		--radius-lg: 0.75rem;
		--shadow-menu: 0 8px 24px -6px rgba(17, 18, 20, 0.16), 0 1px 3px rgba(17, 18, 20, 0.08);
		--shadow-dialog: 0 20px 44px -12px rgba(17, 18, 20, 0.28);

		color-scheme: light dark;
		accent-color: var(--accent);
		scrollbar-color: var(--scrollbar-thumb) var(--scrollbar-track);
	}

	@media (prefers-color-scheme: dark) {
		:root {
			--bg: var(--bg-dark);
			--surface: var(--surface-dark);
			--surface-subtle: var(--surface-subtle-dark);
			--surface-hover: var(--surface-hover-dark);
			--border: var(--border-dark);
			--border-control: var(--border-control-dark);
			--text: var(--text-dark);
			--muted: var(--muted-dark);
			--accent: var(--accent-dark);
			--accent-hover: var(--accent-hover-dark);
			--accent-fg: var(--accent-fg-dark);
			--focus-ring: var(--focus-dark);
			--ok-fg: var(--ok-fg-dark);
			--ok-bg: var(--ok-bg-dark);
			--ok-border: var(--ok-border-dark);
			--warn-fg: var(--warn-fg-dark);
			--warn-bg: var(--warn-bg-dark);
			--warn-border: var(--warn-border-dark);
			--err-fg: var(--err-fg-dark);
			--err-bg: var(--err-bg-dark);
			--err-border: var(--err-border-dark);
			--applied-fg: var(--applied-fg-dark);
			--applied-bg: var(--applied-bg-dark);
			--applied-border: var(--applied-border-dark);
			--assess-fg: var(--assess-fg-dark);
			--assess-bg: var(--assess-bg-dark);
			--assess-border: var(--assess-border-dark);
			--closed-fg: var(--closed-fg-dark);
			--closed-bg: var(--closed-bg-dark);
			--closed-border: var(--closed-border-dark);
			--scrollbar-thumb: #636773;
			--scrollbar-track: #1b1d22;
		}
	}

	@supports (color: light-dark(white, black)) {
		:root {
			--bg: light-dark(var(--bg-light), var(--bg-dark));
			--surface: light-dark(var(--surface-light), var(--surface-dark));
			--surface-subtle: light-dark(var(--surface-subtle-light), var(--surface-subtle-dark));
			--surface-hover: light-dark(var(--surface-hover-light), var(--surface-hover-dark));
			--border: light-dark(var(--border-light), var(--border-dark));
			--border-control: light-dark(var(--border-control-light), var(--border-control-dark));
			--text: light-dark(var(--text-light), var(--text-dark));
			--muted: light-dark(var(--muted-light), var(--muted-dark));
			--accent: light-dark(var(--accent-light), var(--accent-dark));
			--accent-hover: light-dark(var(--accent-hover-light), var(--accent-hover-dark));
			--accent-fg: light-dark(var(--accent-fg-light), var(--accent-fg-dark));
			--focus-ring: light-dark(var(--focus-light), var(--focus-dark));
			--ok-fg: light-dark(var(--ok-fg-light), var(--ok-fg-dark));
			--ok-bg: light-dark(var(--ok-bg-light), var(--ok-bg-dark));
			--ok-border: light-dark(var(--ok-border-light), var(--ok-border-dark));
			--warn-fg: light-dark(var(--warn-fg-light), var(--warn-fg-dark));
			--warn-bg: light-dark(var(--warn-bg-light), var(--warn-bg-dark));
			--warn-border: light-dark(var(--warn-border-light), var(--warn-border-dark));
			--err-fg: light-dark(var(--err-fg-light), var(--err-fg-dark));
			--err-bg: light-dark(var(--err-bg-light), var(--err-bg-dark));
			--err-border: light-dark(var(--err-border-light), var(--err-border-dark));
			--applied-fg: light-dark(var(--applied-fg-light), var(--applied-fg-dark));
			--applied-bg: light-dark(var(--applied-bg-light), var(--applied-bg-dark));
			--applied-border: light-dark(var(--applied-border-light), var(--applied-border-dark));
			--assess-fg: light-dark(var(--assess-fg-light), var(--assess-fg-dark));
			--assess-bg: light-dark(var(--assess-bg-light), var(--assess-bg-dark));
			--assess-border: light-dark(var(--assess-border-light), var(--assess-border-dark));
			--closed-fg: light-dark(var(--closed-fg-light), var(--closed-fg-dark));
			--closed-bg: light-dark(var(--closed-bg-light), var(--closed-bg-dark));
			--closed-border: light-dark(var(--closed-border-light), var(--closed-border-dark));
			--scrollbar-thumb: light-dark(#9b988e, #636773);
			--scrollbar-track: light-dark(#e8e5dc, #1b1d22);
		}
	}

	:root:has(> head > meta[name="color-scheme"][content="dark"]) {
		color-scheme: dark;
	}

	:root:has(> head > meta[name="color-scheme"][content="light"]) {
		color-scheme: light;
	}

	@supports (background: linear-gradient(in oklab, white, black)) {
		:root {
			--in-oklab: in oklab;
		}
	}
}

@layer base {
	body {
		min-block-size: 100dvh;
		font-family: var(--font-sans);
		font-size: 1rem;
		line-height: 1.5;
		background-color: var(--bg);
		color: var(--text);
		text-align: start;
		-webkit-font-smoothing: antialiased;
	}

	a {
		color: var(--accent);
		text-decoration-thickness: 1px;
		text-underline-offset: 0.18em;
	}

	a:hover {
		color: var(--accent-hover);
	}

	code {
		font-family: var(--font-mono);
		font-size: 0.875em;
		padding: 0.1em 0.35em;
		border-radius: var(--radius-sm);
		background-color: var(--surface-subtle);
		border: 1px solid var(--border);
	}

	:where(h1, h2, h3) {
		text-wrap: balance;
		line-height: 1.25;
		letter-spacing: -0.018em;
	}

	p {
		text-wrap: pretty;
		overflow-wrap: break-word;
	}

	:where(a:any-link, button, input, select, textarea, summary, [tabindex="0"]):focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}

	:where(#main-content, #settings-section, #apps-heading) {
		scroll-margin-block-start: 4.75rem;
	}

	label {
		display: inline-block;
		font-size: 0.84rem;
		font-weight: 600;
		color: var(--text);
	}

	input,
	select,
	textarea {
		font-size: max(1rem, 1em);
		line-height: 1.3;
		min-block-size: 2.5rem;
		padding-block: 0.45rem;
		padding-inline: 0.7rem;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-control);
		background-color: var(--surface);
		color: var(--text);
		transition: border-color 0.14s ease;
	}

	textarea {
		line-height: 1.45;
		resize: vertical;
	}

	input::placeholder,
	textarea::placeholder {
		color: var(--muted);
		opacity: 1;
	}

	input:user-invalid,
	select:user-invalid,
	textarea:user-invalid {
		border-color: var(--err-fg);
	}

	progress {
		display: block;
		inline-size: 100%;
		block-size: 0.5rem;
		accent-color: var(--accent);
	}

	@media (pointer: coarse) {
		input,
		select {
			min-block-size: 2.85rem;
		}
	}
}

@layer components {
	.skip-link {
		position: fixed;
		inset-block-start: 0.75rem;
		inset-inline-start: 0.75rem;
		z-index: 100;
		padding-block: 0.55rem;
		padding-inline: 0.9rem;
		border-radius: var(--radius-sm);
		background-color: var(--accent);
		color: var(--accent-fg);
		font-weight: 600;
		text-decoration: none;
	}

	.topbar {
		position: sticky;
		inset-block-start: 0;
		z-index: 20;
		background-color: color-mix(in oklab, var(--bg) 92%, transparent);
		backdrop-filter: blur(8px);
		border-block-end: 1px solid var(--border);
	}

	.topbar-inner {
		max-inline-size: 76rem;
		margin-inline: auto;
		padding-block: 0.65rem;
		padding-inline: 1.25rem;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}

	.brand {
		display: inline-flex;
		align-items: center;
		gap: 0.7rem;
		text-decoration: none;
		color: var(--text);
		min-inline-size: 0;
	}

	.brand-mark {
		inline-size: 2.15rem;
		block-size: 2.15rem;
		border-radius: var(--radius-md);
		display: grid;
		place-items: center;
		background-color: var(--surface);
		border: 1px solid var(--border);
		color: var(--accent);
		flex-shrink: 0;
	}

	.brand-copy {
		display: flex;
		flex-direction: column;
		min-inline-size: 0;
	}

	.brand-title {
		font-weight: 700;
		font-size: 0.98rem;
		letter-spacing: -0.015em;
		line-height: 1.2;
	}

	.brand-sub {
		font-size: 0.78rem;
		color: var(--muted);
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.dot-live {
		inline-size: 0.44rem;
		block-size: 0.44rem;
		border-radius: 999px;
		background-color: var(--ok-fg);
		flex-shrink: 0;
	}

	.topbar-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	.inline-form {
		margin: 0;
		display: inline-flex;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.45rem;
		min-block-size: 2.25rem;
		min-inline-size: 1.5rem;
		padding-block: 0.4rem;
		padding-inline: 0.85rem;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-control);
		background-color: var(--surface);
		color: var(--text);
		font-size: 0.875rem;
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
		transition: background-color 0.14s ease, border-color 0.14s ease;
	}

	.btn:hover:not(:disabled) {
		background-color: var(--surface-hover);
		border-color: var(--text);
		color: var(--text);
		text-decoration: none;
	}

	.btn:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.btn-primary {
		background-color: var(--accent);
		border-color: var(--accent);
		color: var(--accent-fg);
	}

	.btn-primary:hover:not(:disabled) {
		background-color: var(--accent-hover);
		border-color: var(--accent-hover);
		color: var(--accent-fg);
	}

	.btn-danger {
		background-color: var(--err-fg);
		border-color: var(--err-fg);
		color: #ffffff;
	}

	.btn-danger:hover:not(:disabled) {
		filter: brightness(1.08);
		border-color: var(--err-fg);
		background-color: var(--err-fg);
		color: #ffffff;
	}

	.btn-quiet {
		background-color: transparent;
		border-color: transparent;
		color: var(--muted);
	}

	.btn-quiet:hover:not(:disabled) {
		background-color: var(--surface-subtle);
		border-color: var(--border);
		color: var(--text);
	}

	.btn-sm {
		min-block-size: 2rem;
		padding-block: 0.3rem;
		padding-inline: 0.65rem;
		font-size: 0.82rem;
	}

	.btn-google {
		background-color: #ffffff;
		color: #171715;
		border-color: #726f67;
		min-block-size: 2.75rem;
		padding-inline: 1.15rem;
		font-size: 0.95rem;
	}

	.btn-google:hover:not(:disabled) {
		background-color: #f4f3ef;
		border-color: #171715;
		color: #171715;
	}

	@media (pointer: coarse) {
		.btn {
			min-block-size: 2.75rem;
		}
		.btn-sm {
			min-block-size: 2.5rem;
		}
	}

	.menu-trigger {
		anchor-name: --workspace-menu-trigger;
	}

	.workspace-menu[popover] {
		margin: 0;
		padding: 0.4rem;
		inline-size: max-content;
		min-inline-size: 14.5rem;
		max-inline-size: calc(100dvw - 1.5rem);
		border-radius: var(--radius-md);
		border: 1px solid var(--border-control);
		background-color: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-menu);
		inset: auto;
		inset-block-start: 3.75rem;
		inset-inline-end: 1.25rem;
	}

	@supports (anchor-name: --x) {
		.workspace-menu[popover] {
			position-anchor: --workspace-menu-trigger;
			inset: auto;
			position-area: block-end span-inline-start;
			margin-block-start: 0.4rem;
		}
	}

	@supports not selector(:popover-open) {
		[popover]:not(.\\:popover-open) {
			display: none;
		}
	}

	.workspace-menu:where(:popover-open, .\\:popover-open) {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}

	.workspace-menu .inline-form {
		display: flex;
		inline-size: 100%;
	}

	.menu-item {
		box-sizing: border-box;
		display: flex;
		align-items: center;
		gap: 0.55rem;
		inline-size: 100%;
		min-block-size: 2.4rem;
		padding-block: 0.4rem;
		padding-inline: 0.65rem;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--text);
		font-size: 0.875rem;
		font-weight: 500;
		text-decoration: none;
		text-align: start;
		white-space: nowrap;
		cursor: pointer;
	}

	.menu-item:hover {
		background-color: var(--surface-subtle);
		color: var(--text);
		text-decoration: none;
	}

	.menu-divider {
		block-size: 1px;
		margin-block: 0.25rem;
		background-color: var(--border);
	}

	.when-light,
	.when-dark {
		align-items: center;
		gap: 0.55rem;
	}

	.when-dark {
		display: none;
	}

	.when-light {
		display: inline-flex;
	}

	:root:has(> head > meta[name="color-scheme"][content="dark"]) .when-light {
		display: none;
	}

	:root:has(> head > meta[name="color-scheme"][content="dark"]) .when-dark {
		display: inline-flex;
	}

	@media (prefers-color-scheme: dark) {
		:root:not(:has(> head > meta[name="color-scheme"][content="light"])) .when-light {
			display: none;
		}
		:root:not(:has(> head > meta[name="color-scheme"][content="light"])) .when-dark {
			display: inline-flex;
		}
	}

	.page-main {
		max-inline-size: 76rem;
		margin-inline: auto;
		padding-block: 1.5rem 3.5rem;
		padding-inline: 1.25rem;
	}

	.page-intro {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem 1rem;
		margin-block-end: 1.15rem;
	}

	.page-title {
		font-size: clamp(1.35rem, 1.15rem + 0.8vw, 1.7rem);
		font-weight: 700;
	}

	.page-subtitle {
		font-size: 0.875rem;
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}

	.alert {
		display: flex;
		align-items: flex-start;
		gap: 0.65rem;
		padding-block: 0.75rem;
		padding-inline: 0.95rem;
		margin-block-end: 1.15rem;
		border-radius: var(--radius-md);
		border: 1px solid var(--border-control);
		background-color: var(--surface);
		font-size: 0.9rem;
	}

	.alert-icon {
		flex-shrink: 0;
		margin-block-start: 0.12rem;
	}

	.alert-ok {
		border-color: var(--ok-border);
		background-color: var(--ok-bg);
		color: var(--ok-fg);
	}

	.alert-warn {
		border-color: var(--warn-border);
		background-color: var(--warn-bg);
		color: var(--warn-fg);
	}

	.alert-err {
		border-color: var(--err-border);
		background-color: var(--err-bg);
		color: var(--err-fg);
	}

	.alert-body {
		color: var(--text);
		min-inline-size: 0;
		flex: 1 1 auto;
	}

	.alert-close {
		flex-shrink: 0;
		display: inline-grid;
		place-items: center;
		inline-size: 1.65rem;
		block-size: 1.65rem;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: currentColor;
		font-size: 1.15rem;
		line-height: 1;
		cursor: pointer;
		opacity: 0.75;
	}

	.alert-close:hover {
		opacity: 1;
		background-color: var(--surface-subtle);
	}

	.metric-strip {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 1px;
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		background-color: var(--border);
		margin-block-end: 1.25rem;
		overflow: clip;
	}

	@media (min-width: 36rem) {
		.metric-strip {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	@media (min-width: 62rem) {
		.metric-strip {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}

	.metric-cell {
		padding-block: 1rem;
		padding-inline: 1.15rem;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		background-color: var(--surface);
		min-inline-size: 0;
	}

	.metric-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		font-size: 0.82rem;
		font-weight: 600;
		color: var(--muted);
	}

	.metric-value {
		font-size: 1.55rem;
		font-weight: 700;
		letter-spacing: -0.025em;
		line-height: 1.15;
		font-variant-numeric: tabular-nums;
	}

	.metric-value-sm {
		font-size: 1.05rem;
		font-weight: 650;
		line-height: 1.3;
		font-variant-numeric: tabular-nums;
	}

	.metric-sub {
		font-size: 0.81rem;
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}

	.metric-unit {
		font-size: 0.85rem;
		font-weight: 500;
		color: var(--muted);
	}

	.metric-error {
		font-size: 0.8rem;
		color: var(--err-fg);
		overflow-wrap: break-word;
	}

	.seg-track {
		display: flex;
		block-size: 0.4rem;
		border-radius: 999px;
		background-color: var(--surface-subtle);
		overflow: hidden;
		gap: 1px;
	}

	.seg {
		block-size: 100%;
		inline-size: var(--seg-w, 0%);
	}

	.seg-applied { background-color: var(--seg-applied); }
	.seg-assessment { background-color: var(--seg-assessment); }
	.seg-interview { background-color: var(--seg-interview); }
	.seg-offer { background-color: var(--seg-offer); }
	.seg-closed { background-color: var(--seg-closed); }

	.neuron-progress.is-warn {
		accent-color: var(--warn-fg);
	}

	.neuron-progress.is-err {
		accent-color: var(--err-fg);
	}

	.panel {
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		background-color: var(--surface);
		padding: 1.25rem;
		margin-block-end: 1.25rem;
		min-inline-size: 0;
	}

	.panel-review {
		border-color: var(--warn-border);
		background-color: color-mix(in oklab, var(--surface) 95%, var(--warn-bg));
	}

	.panel-header {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.75rem 1rem;
		margin-block-end: 1rem;
	}

	.panel-title {
		font-size: 1.05rem;
		font-weight: 700;
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
	}

	.panel-desc {
		font-size: 0.86rem;
		color: var(--muted);
		margin-block-start: 0.2rem;
		max-inline-size: 62ch;
	}

	.badge {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding-block: 0.18rem;
		padding-inline: 0.55rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		font-size: 0.78rem;
		font-weight: 600;
		white-space: nowrap;
	}

	.badge-applied {
		color: var(--applied-fg);
		background-color: var(--applied-bg);
		border-color: var(--applied-border);
	}

	.badge-assessment {
		color: var(--assess-fg);
		background-color: var(--assess-bg);
		border-color: var(--assess-border);
	}

	.badge-interview {
		color: var(--warn-fg);
		background-color: var(--warn-bg);
		border-color: var(--warn-border);
	}

	.badge-offer {
		color: var(--ok-fg);
		background-color: var(--ok-bg);
		border-color: var(--ok-border);
	}

	.badge-closed {
		color: var(--closed-fg);
		background-color: var(--closed-bg);
		border-color: var(--closed-border);
	}

	.badge-err {
		color: var(--err-fg);
		background-color: var(--err-bg);
		border-color: var(--err-border);
	}

	.review-list {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}

	.review-item {
		padding: 0.95rem;
		border-radius: var(--radius-md);
		border: 1px solid var(--border);
		background-color: var(--surface-subtle);
	}

	.review-top {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.5rem 0.75rem;
	}

	.review-subject {
		font-weight: 650;
		font-size: 0.95rem;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.45rem;
	}

	.review-meta {
		font-size: 0.81rem;
		color: var(--muted);
		margin-block-start: 0.25rem;
		font-variant-numeric: tabular-nums;
	}

	.review-reason {
		font-size: 0.86rem;
		margin-block: 0.55rem 0.8rem;
		max-inline-size: 70ch;
	}

	.review-form {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(11rem, 100%), 1fr));
		gap: 0.65rem;
		align-items: end;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 0.28rem;
		min-inline-size: 0;
	}

	.field :where(input, select, textarea) {
		min-inline-size: 0;
		inline-size: 100%;
	}

	.field .settings-actions :where(input, select) {
		inline-size: auto;
	}

	.field .settings-actions .input-days {
		inline-size: 6.25rem;
	}

	.field-hint {
		font-size: 0.82rem;
		color: var(--muted);
		max-inline-size: 56ch;
	}

	.review-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
	}

	.filter-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem 1rem;
		margin-block-end: 0.9rem;
	}

	.pill-group {
		display: flex;
		flex-wrap: wrap;
		flex-wrap: balance;
		gap: 0.4rem;
	}

	.filter-pill {
		min-block-size: 2.1rem;
		padding-block: 0.28rem;
		padding-inline: 0.7rem;
		border-radius: 999px;
		border: 1px solid var(--border-control);
		background-color: transparent;
		color: var(--text);
		font-size: 0.82rem;
		font-weight: 550;
		cursor: pointer;
		font-variant-numeric: tabular-nums;
		transition: background-color 0.14s ease, border-color 0.14s ease;
	}

	.filter-pill:hover {
		background-color: var(--surface-subtle);
	}

	.filter-pill.active,
	.filter-pill[aria-pressed="true"] {
		background-color: var(--accent);
		border-color: var(--accent);
		color: var(--accent-fg);
		font-weight: 600;
	}

	.search-box {
		position: relative;
		inline-size: min(21rem, 100%);
	}

	.search-input {
		inline-size: 100%;
		padding-inline-end: 2.2rem;
	}

	.kbd-hint {
		position: absolute;
		inset-block-start: 50%;
		inset-inline-end: 0.55rem;
		transform: translateY(-50%);
		display: inline-grid;
		place-items: center;
		min-inline-size: 1.3rem;
		block-size: 1.3rem;
		padding-inline: 0.3rem;
		border-radius: 0.25rem;
		border: 1px solid var(--border);
		background-color: var(--surface-subtle);
		color: var(--muted);
		font-family: var(--font-mono);
		font-size: 0.72rem;
		line-height: 1;
		pointer-events: none;
	}

	.search-input:focus + .kbd-hint {
		opacity: 0;
	}

	.table-wrap {
		overflow-x: auto;
		max-inline-size: 100%;
		container-type: inline-size;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		scrollbar-gutter: stable;
	}

	table {
		inline-size: 100%;
		border-collapse: separate;
		border-spacing: 0;
		font-size: 0.88rem;
	}

	thead th {
		position: sticky;
		inset-block-start: 0;
		z-index: 2;
		background-color: var(--surface-subtle);
		color: var(--muted);
		font-size: 0.8rem;
		font-weight: 650;
		text-align: start;
		border-block-end: 1px solid var(--border);
		white-space: nowrap;
	}

	thead th:not(:has(> button)),
	tbody td,
	tbody th {
		padding-block: 0.68rem;
		padding-inline: 0.6rem;
		border-block-end: 1px solid var(--border);
		vertical-align: middle;
	}

	thead th:has(> button) {
		padding: 0;
	}

	.sort-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		inline-size: 100%;
		min-block-size: 2.5rem;
		padding-block: 0.55rem;
		padding-inline: 0.6rem;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		font-weight: 650;
		text-align: start;
		cursor: pointer;
	}

	.sort-btn:hover {
		color: var(--text);
		background-color: var(--surface-hover);
	}

	.sort-icon {
		flex-shrink: 0;
	}

	.sort-up,
	.sort-down {
		opacity: 0.35;
	}

	th[aria-sort="ascending"] .sort-up,
	th[aria-sort="descending"] .sort-down {
		opacity: 1;
		color: var(--accent);
	}

	th[aria-sort="ascending"] .sort-down,
	th[aria-sort="descending"] .sort-up {
		opacity: 0.18;
	}

	tbody tr {
		transition: background-color 0.12s ease;
	}

	#apps-table.is-sorting tbody tr {
		view-transition-name: match-element;
	}

	tbody tr[hidden] {
		display: none;
	}

	tbody tr:hover {
		background-color: var(--surface-hover);
	}

	tbody tr:last-child :where(th, td) {
		border-block-end: 0;
	}

	tbody th {
		font-weight: 600;
		text-align: start;
	}

	.company-cell {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-inline-size: 8.5rem;
	}

	.avatar {
		inline-size: 2rem;
		block-size: 2rem;
		border-radius: var(--radius-sm);
		display: grid;
		place-items: center;
		font-size: 0.74rem;
		font-weight: 700;
		flex-shrink: 0;
		background-color: var(--surface-subtle);
		color: var(--text);
		border: 1px solid var(--border);
	}

	.company-name {
		font-weight: 650;
		color: var(--text);
	}

	.company-loc {
		font-size: 0.78rem;
		font-weight: 450;
		color: var(--muted);
	}

	.role-title {
		font-weight: 600;
		color: var(--text);
	}

	.summary-sub {
		font-size: 0.8rem;
		color: var(--muted);
		max-inline-size: 32ch;
		margin-block-start: 0.15rem;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		line-clamp: 2;
		overflow: clip;
	}

	.note-sub {
		font-size: 0.78rem;
		color: var(--text);
		max-inline-size: 36ch;
		margin-block-start: 0.28rem;
		padding-block: 0.16rem;
		padding-inline: 0.45rem;
		border-radius: var(--radius-sm);
		background-color: var(--surface-subtle);
		border: 1px solid var(--border);
		overflow-wrap: break-word;
	}

	.num {
		font-family: var(--font-mono);
		font-size: 0.8rem;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		color: var(--muted);
	}

	.source-tag {
		display: inline-block;
		padding-block: 0.14rem;
		padding-inline: 0.45rem;
		border-radius: var(--radius-sm);
		font-size: 0.78rem;
		background-color: var(--surface-subtle);
		border: 1px solid var(--border);
		color: var(--text);
		white-space: nowrap;
	}

	.row-actions {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		flex-wrap: nowrap;
	}

	.empty-state {
		text-align: center;
		padding-block: 2.5rem;
		padding-inline: 1rem;
		color: var(--muted);
	}

	.empty-reset {
		margin-block-start: 0.75rem;
	}

	@container (inline-size < 56rem) {
		.table-wrap table,
		.table-wrap tbody,
		.table-wrap tr:not([hidden]),
		.table-wrap th,
		.table-wrap td {
			display: block;
		}

		.table-wrap thead {
			display: none;
		}

		.table-wrap tr:not([hidden]) {
			padding: 0.85rem;
			border-block-end: 1px solid var(--border);
		}

		.table-wrap tr:last-child {
			border-block-end: 0;
		}

		.table-wrap tbody th,
		.table-wrap tbody td {
			border-block-end: 0;
			padding-block: 0.28rem;
			padding-inline: 0;
		}

		.table-wrap tbody th {
			padding-block-end: 0.45rem;
			margin-block-end: 0.35rem;
			border-block-end: 1px solid var(--border);
		}

		.table-wrap tbody td[data-label]::before {
			content: attr(data-label) ": ";
			font-weight: 600;
			font-size: 0.78rem;
			color: var(--muted);
			margin-inline-end: 0.35rem;
		}

		.summary-sub {
			max-inline-size: none;
		}
	}

	.settings-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr));
		gap: 1rem;
	}

	.settings-fieldset {
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background-color: var(--surface-subtle);
		padding: 1rem;
		margin: 0;
		min-inline-size: 0;
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
	}

	.settings-fieldset legend {
		float: inline-start;
		inline-size: 100%;
		font-weight: 650;
		font-size: 0.92rem;
		padding: 0;
		margin-block-end: 0.2rem;
		color: var(--text);
	}

	.settings-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
	}

	.cf-analytics-form {
		margin-block-start: 1rem;
	}

	.settings-head-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		flex-wrap: wrap;
	}

	.input-grow {
		flex: 1 1 13rem;
		min-inline-size: 0;
	}

	.input-days {
		inline-size: 6.25rem;
	}

	dialog {
		margin: auto;
		padding: 1.35rem;
		inline-size: min(27rem, calc(100dvw - 2rem));
		border: 1px solid var(--border-control);
		border-radius: var(--radius-lg);
		background-color: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-dialog);
	}

	dialog.dialog-wide {
		inline-size: min(36rem, calc(100dvw - 2rem));
	}

	.dialog-form {
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
	}

	@media (prefers-reduced-motion: no-preference) {
		.btn:active:not(:disabled),
		.filter-pill:active:not(:disabled) {
			transform: scale(0.98);
		}
	}

	dialog:modal {
		overscroll-behavior: contain;
	}

	dialog::backdrop {
		background-color: rgba(17, 18, 20, 0.56);
		overflow: hidden;
		overscroll-behavior: contain;
	}

	.dialog-title {
		font-size: 1.1rem;
		font-weight: 700;
		margin-block-end: 0.45rem;
	}

	.dialog-body {
		font-size: 0.9rem;
		color: var(--muted);
		margin-block-end: 1.15rem;
	}

	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.55rem;
	}

	.login-main {
		min-block-size: calc(100dvh - 3.5rem);
		max-inline-size: 64rem;
		margin-inline: auto;
		padding-block: 2.5rem;
		padding-inline: 1.25rem;
		display: grid;
		align-items: center;
	}

	.login-sheet {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		background-color: var(--surface);
		overflow: clip;
	}

	.login-primary {
		padding: clamp(1.5rem, 1rem + 2vw, 2.5rem);
		display: flex;
		flex-direction: column;
		gap: 1.15rem;
	}

	.login-header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}

	.login-heading {
		font-size: clamp(1.4rem, 1.15rem + 1.1vw, 1.95rem);
		font-weight: 700;
	}

	.login-copy {
		color: var(--muted);
		max-inline-size: 54ch;
	}

	.login-cta {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.55rem;
	}

	.login-specs {
		padding: clamp(1.5rem, 1rem + 2vw, 2.5rem);
		background-color: var(--surface-subtle);
		border-inline-start: 1px solid var(--border);
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 1rem;
	}

	.spec-heading {
		font-size: 0.85rem;
		font-weight: 700;
		color: var(--muted);
	}

	.spec-list {
		display: flex;
		flex-direction: column;
	}

	.spec-item {
		padding-block: 0.75rem;
		border-block-start: 1px solid var(--border);
	}

	.spec-item:last-child {
		padding-block-end: 0;
	}

	.spec-item dt {
		font-weight: 650;
		font-size: 0.9rem;
		color: var(--text);
	}

	.spec-item dd {
		font-size: 0.83rem;
		color: var(--muted);
		margin-block-start: 0.15rem;
	}

	details.helper {
		font-size: 0.86rem;
		color: var(--muted);
		border-block-start: 1px solid var(--border);
		padding-block-start: 0.85rem;
	}

	details.helper summary {
		cursor: pointer;
		font-weight: 600;
		color: var(--text);
	}

	details.helper ul {
		margin-block-start: 0.55rem;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	@media (max-width: 640px) {
		.topbar-inner {
			padding-inline: 0.9rem;
		}
		.page-main {
			padding-block: 1rem 2.5rem;
			padding-inline: 0.9rem;
		}
		.login-specs {
			border-inline-start: 0;
			border-block-start: 1px solid var(--border);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		::view-transition-group(*),
		::view-transition-old(*),
		::view-transition-new(*) {
			animation: none;
		}
	}

	@media (forced-colors: active) {
		.metric-strip,
		.metric-cell,
		.panel,
		.review-item,
		.settings-fieldset,
		.login-sheet,
		.table-wrap,
		.badge,
		.btn,
		.filter-pill,
		.workspace-menu,
		dialog {
			border-color: CanvasText;
		}

		.btn-primary,
		.filter-pill.active,
		.filter-pill[aria-pressed="true"] {
			background-color: Highlight;
			color: HighlightText;
			border-color: Highlight;
		}

		.seg,
		.dot-live {
			background-color: Highlight;
			border: 1px solid CanvasText;
		}
	}
}

@layer utilities {
	.visually-hidden {
		position: absolute !important;
		clip-path: inset(50%) !important;
		overflow: hidden !important;
		inline-size: 1px !important;
		block-size: 1px !important;
		margin: -1px !important;
		padding: 0 !important;
		border: 0 !important;
		white-space: nowrap !important;
	}

	.skip-link.visually-hidden:is(:focus-within, :active) {
		position: fixed !important;
		clip-path: none !important;
		overflow: visible !important;
		inline-size: auto !important;
		block-size: auto !important;
		margin: 0 !important;
		padding-block: 0.55rem !important;
		padding-inline: 0.9rem !important;
		white-space: normal !important;
	}

	.muted {
		color: var(--muted);
	}

	.nowrap {
		white-space: nowrap;
	}
}
`;
