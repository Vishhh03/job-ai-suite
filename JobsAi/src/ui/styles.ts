export const BASE_STYLES = `
@layer reset, tokens, base, components, utilities;

@layer reset {
	:where(html, body, main, header, nav, section, article, aside, footer, div, dl, dt, dd, ul, ol, li, h1, h2, h3, p, a, span, code, pre, time, progress, details, summary, form, fieldset, legend, label, input, select, button, table, caption, thead, tbody, tr, th, td, dialog, search, kbd) {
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

	:where(button, input, select) {
		font: inherit;
		color: inherit;
	}
}

@layer tokens {
	:root {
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

		--info-fg-light: #15438e;
		--info-fg-dark: #93bbf9;
		--info-bg-light: #eaf0fb;
		--info-bg-dark: rgba(138, 180, 248, 0.14);
		--info-border-light: #89aee8;
		--info-border-dark: rgba(138, 180, 248, 0.42);

		--tag-fg-light: #3e3c35;
		--tag-fg-dark: #ccc9c0;
		--tag-bg-light: #efede7;
		--tag-bg-dark: rgba(162, 160, 152, 0.13);
		--tag-border-light: #d3cfc4;
		--tag-border-dark: rgba(162, 160, 152, 0.3);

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
		--info-fg: var(--info-fg-light);
		--info-bg: var(--info-bg-light);
		--info-border: var(--info-border-light);
		--tag-fg: var(--tag-fg-light);
		--tag-bg: var(--tag-bg-light);
		--tag-border: var(--tag-border-light);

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
			--info-fg: var(--info-fg-dark);
			--info-bg: var(--info-bg-dark);
			--info-border: var(--info-border-dark);
			--tag-fg: var(--tag-fg-dark);
			--tag-bg: var(--tag-bg-dark);
			--tag-border: var(--tag-border-dark);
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
			--info-fg: light-dark(var(--info-fg-light), var(--info-fg-dark));
			--info-bg: light-dark(var(--info-bg-light), var(--info-bg-dark));
			--info-border: light-dark(var(--info-border-light), var(--info-border-dark));
			--tag-fg: light-dark(var(--tag-fg-light), var(--tag-fg-dark));
			--tag-bg: light-dark(var(--tag-bg-light), var(--tag-bg-dark));
			--tag-border: light-dark(var(--tag-border-light), var(--tag-border-dark));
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

	:where(a:any-link, button, input, select, summary, [tabindex="0"]):focus-visible {
		outline: 2px solid var(--focus-ring);
		outline-offset: 2px;
	}

	:where(#main-content, #admin-section, #jobs-heading, #sources-heading) {
		scroll-margin-block-start: 4.75rem;
	}

	label {
		display: inline-block;
		font-size: 0.84rem;
		font-weight: 600;
		color: var(--text);
	}

	input,
	select {
		font-size: max(1rem, 1em);
		line-height: 1.3;
		min-block-size: 2.5rem;
		padding-block: 0.45rem;
		padding-inline: 0.7rem;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-control);
		background-color: var(--surface);
		color: var(--text);
	}

	input::placeholder {
		color: var(--muted);
		opacity: 1;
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
		z-index: 40;
		background-color: var(--surface);
		border-block-end: 1px solid var(--border);
	}

	.topbar-inner {
		max-inline-size: 1320px;
		margin-inline: auto;
		padding-block: 0.75rem;
		padding-inline: clamp(1rem, 3vw, 2rem);
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem 1rem;
	}

	.brand {
		display: inline-flex;
		align-items: center;
		gap: 0.65rem;
		color: var(--text);
		text-decoration: none;
	}

	.brand-mark {
		inline-size: 2.15rem;
		block-size: 2.15rem;
		border-radius: var(--radius-md);
		background-color: var(--accent);
		color: var(--accent-fg);
		display: grid;
		place-items: center;
		flex-shrink: 0;
	}

	.brand-copy {
		display: grid;
		gap: 0.08rem;
	}

	.brand-title {
		font-size: 1.02rem;
		font-weight: 700;
		line-height: 1.15;
	}

	.brand-sub {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.78rem;
		color: var(--muted);
	}

	.dot-live {
		inline-size: 0.45rem;
		block-size: 0.45rem;
		border-radius: 50%;
		background-color: var(--ok-fg);
	}

	.topbar-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	.inline-form {
		display: inline-flex;
		margin: 0;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4rem;
		min-block-size: 2.35rem;
		padding-block: 0.45rem;
		padding-inline: 0.85rem;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-control);
		background-color: var(--surface);
		color: var(--text);
		font-size: 0.875rem;
		font-weight: 600;
		line-height: 1.2;
		text-decoration: none;
		cursor: pointer;
		white-space: nowrap;
	}

	.btn:hover:not(:disabled) {
		background-color: var(--surface-hover);
		color: var(--text);
	}

	.btn:disabled {
		opacity: 0.55;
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
		background-color: var(--err-bg);
		border-color: var(--err-border);
		color: var(--err-fg);
	}

	.btn-quiet {
		border-color: transparent;
		background-color: transparent;
		color: var(--muted);
	}

	.btn-quiet:hover:not(:disabled) {
		background-color: var(--surface-subtle);
		color: var(--text);
	}

	.btn-sm {
		min-block-size: 1.95rem;
		padding-block: 0.25rem;
		padding-inline: 0.65rem;
		font-size: 0.8rem;
	}

	.menu-trigger {
		anchor-name: --menu-btn;
	}

	.workspace-menu[popover] {
		margin: 0;
		padding: 0.35rem;
		inline-size: max-content;
		min-inline-size: 13.5rem;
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
			position-anchor: --menu-btn;
			inset: auto;
			position-area: block-end span-inline-start;
			margin-block-start: 0.35rem;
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
		display: flex;
		align-items: center;
		gap: 0.5rem;
		inline-size: 100%;
		min-block-size: 2.25rem;
		padding-block: 0.45rem;
		padding-inline: 0.65rem;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--text);
		font-size: 0.86rem;
		font-weight: 500;
		text-align: start;
		text-decoration: none;
		cursor: pointer;
	}

	.menu-item:hover {
		background-color: var(--surface-hover);
	}

	.menu-divider {
		block-size: 1px;
		margin-block: 0.3rem;
		background-color: var(--border);
	}

	.when-dark,
	.when-light {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
	}

	:root:has(> head > meta[name="color-scheme"][content="dark"]) .when-light,
	:root:has(> head > meta[name="color-scheme"][content="light"]) .when-dark {
		display: none;
	}

	@media (prefers-color-scheme: dark) {
		:root:has(> head > meta[name="color-scheme"][content="light dark"]) .when-light {
			display: none;
		}
	}

	@media (prefers-color-scheme: light) {
		:root:has(> head > meta[name="color-scheme"][content="light dark"]) .when-dark {
			display: none;
		}
	}

	.page-main {
		max-inline-size: 1320px;
		margin-inline: auto;
		padding-block: clamp(1.25rem, 3vw, 2rem) 3rem;
		padding-inline: clamp(1rem, 3vw, 2rem);
		display: grid;
		gap: 1.25rem;
	}

	.page-intro {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem 1.25rem;
	}

	.page-title {
		font-size: clamp(1.35rem, 2.2vw, 1.75rem);
		font-weight: 700;
	}

	.page-subtitle {
		font-size: 0.9rem;
		color: var(--muted);
	}

	.alert {
		display: flex;
		align-items: flex-start;
		gap: 0.65rem;
		padding-block: 0.75rem;
		padding-inline: 1rem;
		border-radius: var(--radius-md);
		border: 1px solid var(--border);
		background-color: var(--surface);
		font-size: 0.9rem;
	}

	.alert-icon {
		flex-shrink: 0;
		margin-block-start: 0.12rem;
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

	.alert-ok {
		background-color: var(--ok-bg);
		border-color: var(--ok-border);
		color: var(--ok-fg);
	}

	.alert-warn {
		background-color: var(--warn-bg);
		border-color: var(--warn-border);
		color: var(--warn-fg);
	}

	.alert-err {
		background-color: var(--err-bg);
		border-color: var(--err-border);
		color: var(--err-fg);
	}

	.metric-strip {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		background-color: var(--surface);
		overflow: hidden;
	}

	.metric-cell {
		padding: 1rem 1.15rem;
		display: grid;
		gap: 0.35rem;
		align-content: start;
		border-block-end: 1px solid var(--border);
	}

	@media (min-width: 700px) {
		.metric-cell {
			border-inline-end: 1px solid var(--border);
		}
		.metric-cell:last-child {
			border-inline-end: 0;
		}
	}

	.metric-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--muted);
	}

	.metric-value {
		font-size: 1.7rem;
		font-weight: 700;
		line-height: 1.15;
		font-variant-numeric: tabular-nums;
	}

	.metric-value-sm {
		font-size: 1.1rem;
		font-weight: 700;
		line-height: 1.25;
		font-variant-numeric: tabular-nums;
	}

	.metric-unit {
		font-size: 0.85rem;
		font-weight: 500;
		color: var(--muted);
	}

	.metric-sub {
		font-size: 0.8rem;
		color: var(--muted);
	}

	.tablist {
		display: flex;
		align-items: stretch;
		gap: 0.25rem;
		overflow-x: auto;
		border-block-end: 1px solid var(--border);
		scrollbar-width: none;
	}

	.tablist::-webkit-scrollbar {
		display: none;
	}

	.tab-btn {
		position: relative;
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		min-block-size: 2.6rem;
		padding-block: 0.55rem;
		padding-inline: 0.9rem;
		border: 0;
		background: transparent;
		color: var(--muted);
		font-size: 0.92rem;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}

	.tab-btn:hover {
		color: var(--text);
		background-color: var(--surface-subtle);
	}

	.tab-btn[aria-selected="true"] {
		color: var(--accent);
	}

	.tab-btn[aria-selected="true"]::after {
		content: "";
		position: absolute;
		inset: auto 0 0;
		border-block-end: 3px solid var(--accent);
	}

	.tab-count {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-inline-size: 1.45rem;
		padding-block: 0.08rem;
		padding-inline: 0.4rem;
		border-radius: 999px;
		background-color: var(--surface-subtle);
		border: 1px solid var(--border);
		color: var(--muted);
		font-size: 0.74rem;
		font-variant-numeric: tabular-nums;
	}

	.tab-btn[aria-selected="true"] .tab-count {
		background-color: var(--info-bg);
		border-color: var(--info-border);
		color: var(--info-fg);
	}

	.tabs-shell {
		display: grid;
		gap: 0.9rem;
	}

	.tab-panels {
		display: block;
	}

	.chip-row-tight {
		margin-block-start: 0.25rem;
	}

	.sources-table {
		min-inline-size: 760px;
	}

	.source-link {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		font-weight: 500;
		word-break: break-word;
	}

	.feed-url {
		font-family: var(--font-mono);
		font-size: 0.76rem;
		overflow-wrap: anywhere;
		word-break: break-all;
	}

	.panel {
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		background-color: var(--surface);
		padding: clamp(1rem, 2.2vw, 1.4rem);
		display: grid;
		gap: 1rem;
	}

	.panel-header {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 0.75rem 1rem;
	}

	.panel-title {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		font-size: 1.08rem;
		font-weight: 700;
	}

	.panel-desc {
		font-size: 0.875rem;
		color: var(--muted);
		margin-block-start: 0.2rem;
	}

	.filter-toolbar {
		display: grid;
		gap: 0.75rem;
	}

	.filter-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.65rem;
	}

	.pill-group {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}

	.filter-pill {
		min-block-size: 2.05rem;
		padding-block: 0.3rem;
		padding-inline: 0.75rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		background-color: var(--surface-subtle);
		color: var(--text);
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
	}

	.filter-pill:hover {
		background-color: var(--surface-hover);
	}

	.filter-pill.active,
	.filter-pill[aria-pressed="true"] {
		background-color: var(--accent);
		border-color: var(--accent);
		color: var(--accent-fg);
	}

	.filter-controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.55rem;
		flex: 1 1 auto;
		justify-content: flex-end;
	}

	.filter-select {
		min-block-size: 2.2rem;
		font-size: 0.86rem;
	}

	.search-box {
		position: relative;
		inline-size: min(100%, 19rem);
	}

	.search-input {
		min-block-size: 2.2rem;
		inline-size: 100%;
		padding-inline-end: 2.2rem;
		font-size: 0.9rem;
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

	.js-save-job-btn[aria-pressed="true"] {
		background-color: var(--info-bg);
		border-color: var(--info-border);
		color: var(--info-fg);
	}

	.js-save-job-btn[aria-pressed="true"] svg path {
		fill: currentColor;
	}

	.table-wrap {
		overflow: auto;
		max-inline-size: 100%;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		container-type: inline-size;
	}

	table {
		inline-size: 100%;
		min-inline-size: 920px;
		border-collapse: separate;
		border-spacing: 0;
		font-size: 0.9rem;
	}

	thead th {
		position: sticky;
		inset-block-start: 0;
		z-index: 2;
		background-color: var(--surface-subtle);
		border-block-end: 1px solid var(--border);
		color: var(--muted);
		font-size: 0.78rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		text-align: start;
		padding-block: 0.6rem;
		padding-inline: 0.75rem;
		white-space: nowrap;
	}

	thead th:has(> button) {
		padding: 0;
	}

	.sort-btn {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.35rem;
		inline-size: 100%;
		min-block-size: 2.35rem;
		padding-block: 0.5rem;
		padding-inline: 0.75rem;
		border: 0;
		background: transparent;
		font: inherit;
		color: inherit;
		text-transform: inherit;
		letter-spacing: inherit;
		cursor: pointer;
	}

	.sort-btn:hover {
		color: var(--text);
		background-color: var(--surface-hover);
	}

	.sort-icon {
		opacity: 0.45;
		flex-shrink: 0;
	}

	th[aria-sort] .sort-icon {
		opacity: 1;
		color: var(--accent);
	}

	th[aria-sort="ascending"] .sort-down,
	th[aria-sort="descending"] .sort-up {
		opacity: 0.25;
	}

	tbody tr {
		content-visibility: auto;
		contain-intrinsic-size: auto 76px;
		view-transition-name: match-element;
	}

	tbody th,
	tbody td {
		padding-block: 0.8rem;
		padding-inline: 0.75rem;
		border-block-end: 1px solid var(--border);
		vertical-align: top;
		text-align: start;
	}

	tbody th[scope="row"] {
		font-weight: 600;
		background-color: var(--surface);
	}

	tbody tr:hover td,
	tbody tr:hover th[scope="row"] {
		background-color: var(--surface-hover);
	}

	@media (prefers-reduced-motion: reduce) {
		::view-transition-group(*),
		::view-transition-old(*),
		::view-transition-new(*) {
			animation: none;
		}
	}

	@container (width < 700px) {
		table {
			min-inline-size: 0;
		}
		table,
		thead,
		tbody,
		tr,
		th,
		td {
			display: block;
		}
		thead {
			display: none;
		}
		tbody tr {
			border-block-end: 2px solid var(--border);
			padding-block: 0.5rem;
		}
		tbody th,
		tbody td {
			border-block-end: 0;
			padding-block: 0.35rem;
			padding-inline: 0.75rem;
		}
		tbody td[data-label]::before {
			content: attr(data-label) ": ";
			font-weight: 700;
			font-size: 0.78rem;
			color: var(--muted);
			text-transform: uppercase;
			margin-inline-end: 0.35rem;
		}
	}

	.company-cell {
		display: flex;
		align-items: flex-start;
		gap: 0.65rem;
	}

	.avatar {
		inline-size: 2rem;
		block-size: 2rem;
		border-radius: var(--radius-sm);
		background-color: var(--info-bg);
		border: 1px solid var(--info-border);
		color: var(--info-fg);
		font-size: 0.75rem;
		font-weight: 700;
		display: grid;
		place-items: center;
		flex-shrink: 0;
	}

	.company-name {
		font-weight: 700;
		line-height: 1.25;
	}

	.company-loc {
		font-size: 0.8rem;
		color: var(--muted);
		font-weight: 400;
	}

	.role-title-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}

	.role-title {
		font-weight: 700;
		line-height: 1.3;
	}

	.summary-sub {
		font-size: 0.83rem;
		color: var(--muted);
		margin-block-start: 0.25rem;
		max-inline-size: 46ch;
	}

	.evidence-quote {
		font-size: 0.77rem;
		color: var(--muted);
		margin-block-start: 0.3rem;
		padding-inline-start: 0.5rem;
		border-inline-start: 2px solid var(--border-control);
	}

	.chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		margin-block-start: 0.45rem;
	}

	.chip {
		display: inline-block;
		padding-block: 0.12rem;
		padding-inline: 0.45rem;
		border-radius: var(--radius-sm);
		background-color: var(--tag-bg);
		border: 1px solid var(--tag-border);
		color: var(--tag-fg);
		font-size: 0.74rem;
		font-weight: 600;
	}

	.badge {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding-block: 0.16rem;
		padding-inline: 0.52rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		font-size: 0.76rem;
		font-weight: 600;
		white-space: nowrap;
	}

	.badge-ok {
		background-color: var(--ok-bg);
		border-color: var(--ok-border);
		color: var(--ok-fg);
	}

	.badge-warn {
		background-color: var(--warn-bg);
		border-color: var(--warn-border);
		color: var(--warn-fg);
	}

	.badge-err {
		background-color: var(--err-bg);
		border-color: var(--err-border);
		color: var(--err-fg);
	}

	.badge-info {
		background-color: var(--info-bg);
		border-color: var(--info-border);
		color: var(--info-fg);
	}

	.badge-neutral {
		background-color: var(--tag-bg);
		border-color: var(--tag-border);
		color: var(--tag-fg);
	}

	.num {
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.row-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}

	.empty-state {
		padding-block: 2rem;
		padding-inline: 1rem;
		text-align: center;
		color: var(--muted);
	}

	.settings-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
		gap: 1rem;
	}

	.settings-fieldset {
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		padding: 0.9rem 1rem;
		display: grid;
		gap: 0.7rem;
		min-inline-size: 0;
	}

	.settings-fieldset legend {
		padding-inline: 0.4rem;
		font-size: 0.85rem;
		font-weight: 700;
	}

	.field {
		display: grid;
		gap: 0.35rem;
		min-inline-size: 0;
	}

	.field-hint {
		font-size: 0.8rem;
		color: var(--muted);
	}

	.settings-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		align-items: center;
	}

	.input-grow {
		flex: 1 1 14rem;
		min-inline-size: 0;
	}

	.admin-table {
		min-inline-size: 720px;
	}

	.admin-table th,
	.admin-table td {
		padding-block: 0.55rem;
		padding-inline: 0.65rem;
	}

	dialog {
		margin: auto;
		max-inline-size: min(92vw, 28rem);
		padding: 1.35rem;
		border-radius: var(--radius-lg);
		border: 1px solid var(--border);
		background-color: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-dialog);
	}

	dialog::backdrop {
		background-color: rgba(17, 18, 20, 0.56);
	}

	.dialog-title {
		font-size: 1.1rem;
		font-weight: 700;
	}

	.dialog-body {
		margin-block-start: 0.5rem;
		font-size: 0.9rem;
		color: var(--muted);
	}

	.dialog-actions {
		margin-block-start: 1.15rem;
		display: flex;
		justify-content: flex-end;
		gap: 0.55rem;
	}

	.muted {
		color: var(--muted);
	}

	.nowrap {
		white-space: nowrap;
	}

	@media (prefers-reduced-motion: no-preference) {
		.btn:active:not(:disabled),
		.filter-pill:active:not(:disabled) {
			transform: scale(0.98);
		}
	}

	@media (forced-colors: active) {
		.metric-strip,
		.metric-cell,
		.panel,
		.settings-fieldset,
		.table-wrap,
		.badge,
		.chip,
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

		.dot-live {
			background-color: Highlight;
			border: 1px solid CanvasText;
		}
	}
}

@layer utilities {
	.visually-hidden:where(:not(:focus-within, :active)) {
		position: absolute !important;
		clip-path: inset(50%) !important;
		overflow: hidden !important;
		width: 1px !important;
		height: 1px !important;
		margin: -1px !important;
		padding: 0 !important;
		border: 0 !important;
		white-space: nowrap !important;
	}
}

@supports not (scrollbar-color: auto) {
	:root {
		scrollbar-width: auto;
	}
	::-webkit-scrollbar {
		width: 12px;
		height: 12px;
	}
	::-webkit-scrollbar-thumb {
		background: var(--scrollbar-thumb);
	}
	::-webkit-scrollbar-track {
		background: var(--scrollbar-track);
	}
}
`;
