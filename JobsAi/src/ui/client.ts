export const THEME_INIT_SCRIPT = `try{const s=localStorage.getItem("color-scheme");if(s==="light"||s==="dark"){document.querySelector('meta[name="color-scheme"]')?.setAttribute("content",s);}}catch{}`;

export const POPOVER_POLYFILL_SCRIPT = `if(!Object.hasOwn(HTMLElement.prototype,"popover")){import("https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js");}`;

export const CLIENT_SCRIPT = `
(() => {
	const metaScheme = document.querySelector('meta[name="color-scheme"]');
	const themeBtn = document.getElementById("theme-toggle");
	const mqlDark = window.matchMedia("(prefers-color-scheme: dark)");

	const syncMetaFromStorage = () => {
		if (!metaScheme) return;
		let saved = null;
		try {
			saved = localStorage.getItem("color-scheme");
		} catch {}
		metaScheme.setAttribute("content", saved === "light" || saved === "dark" ? saved : "light dark");
	};

	if (themeBtn && metaScheme) {
		themeBtn.addEventListener("click", () => {
			const systemScheme = mqlDark.matches ? "dark" : "light";
			const currentAttr = metaScheme.getAttribute("content");
			const rendered = currentAttr === "light" || currentAttr === "dark" ? currentAttr : systemScheme;
			const next = rendered === "light" ? "dark" : "light";

			if (next === systemScheme) {
				try {
					localStorage.removeItem("color-scheme");
				} catch {}
				metaScheme.setAttribute("content", "light dark");
			} else {
				try {
					localStorage.setItem("color-scheme", next);
				} catch {}
				metaScheme.setAttribute("content", next);
			}
		});
	}

	window.addEventListener("storage", (event) => {
		if (event.key === "color-scheme" || event.key === null) {
			syncMetaFromStorage();
		}
	});

	const menuTrigger = document.getElementById("menu-trigger");
	const workspaceMenu = document.getElementById("workspace-menu");
	if (menuTrigger && workspaceMenu) {
		workspaceMenu.addEventListener("toggle", (event) => {
			if ("newState" in event) {
				menuTrigger.setAttribute("aria-expanded", String(event.newState === "open"));
			}
		});
		for (const link of Array.from(workspaceMenu.querySelectorAll("a"))) {
			link.addEventListener("click", () => {
				if (typeof workspaceMenu.hidePopover === "function") {
					workspaceMenu.hidePopover();
				}
			});
		}
	}

	const tabs = Array.from(document.querySelectorAll('.tablist [role="tab"]'));
	const tabPanelsWrap = document.querySelector(".tab-panels");
	const tabPanels = tabs.map((tab) =>
		document.querySelector('[role="tabpanel"][aria-labelledby="' + tab.id + '"]'),
	);

	if (tabs.length > 0 && tabPanels.every((p) => p instanceof HTMLElement)) {
		const selectTab = (selected, { focus = false } = {}) => {
			for (let i = 0; i < tabs.length; i++) {
				const tab = tabs[i];
				const panel = tabPanels[i];
				const active = tab === selected;
				tab.setAttribute("aria-selected", String(active));
				tab.toggleAttribute("focusgroupstart", active);
				if (panel instanceof HTMLElement) {
					if (active) {
						panel.removeAttribute("hidden");
					} else {
						panel.hidden = "until-found";
					}
				}
			}
			if (typeof selected.scrollIntoView === "function") {
				try {
					selected.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
				} catch {
					selected.scrollIntoView({ block: "nearest", inline: "nearest" });
				}
			}
			if (focus && selected instanceof HTMLElement) {
				selected.focus();
			}
		};

		for (const tab of tabs) {
			tab.addEventListener("click", () => selectTab(tab));
			tab.addEventListener("focus", () => selectTab(tab));
			if (!Object.hasOwn(HTMLElement.prototype, "focusGroup")) {
				tab.addEventListener("keydown", (event) => {
					const idx = tabs.indexOf(tab);
					let nextIdx = -1;
					if (event.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
					else if (event.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
					else if (event.key === "Home") nextIdx = 0;
					else if (event.key === "End") nextIdx = tabs.length - 1;
					if (nextIdx >= 0) {
						event.preventDefault();
						selectTab(tabs[nextIdx], { focus: true });
					}
				});
			}
		}

		if (tabPanelsWrap) {
			tabPanelsWrap.addEventListener("beforematch", (event) => {
				const targetPanel = event.target instanceof Element ? event.target.closest('[role="tabpanel"]') : null;
				if (!targetPanel) return;
				const labelId = targetPanel.getAttribute("aria-labelledby");
				const matchingTab = tabs.find((t) => t.id === labelId);
				if (matchingTab) {
					selectTab(matchingTab);
				}
			});
		}
	}

	const sourceKindPills = Array.from(document.querySelectorAll("[data-source-kind-filter]"));
	const sourceSearchInput = document.getElementById("source-search");
	const sourceRows = Array.from(document.querySelectorAll("#sources-tbody tr[data-source-kind]"));
	const emptySourcesRow = document.getElementById("empty-sources-row");

	if (sourceRows.length > 0) {
		let activeSourceKind = "ALL";
		const filterSources = () => {
			const query = sourceSearchInput instanceof HTMLInputElement ? sourceSearchInput.value.trim().toLowerCase() : "";
			let shown = 0;
			for (const row of sourceRows) {
				const kind = row.dataset.sourceKind || "";
				const hay = row.dataset.sourceSearch || "";
				const show = (activeSourceKind === "ALL" || kind === activeSourceKind) && (!query || hay.includes(query));
				row.hidden = !show;
				if (show) shown++;
			}
			if (emptySourcesRow) {
				emptySourcesRow.hidden = shown > 0;
			}
		};

		for (const pill of sourceKindPills) {
			pill.addEventListener("click", () => {
				activeSourceKind = pill.getAttribute("data-source-kind-filter") || "ALL";
				for (const p of sourceKindPills) {
					const active = p === pill;
					p.classList.toggle("active", active);
					p.setAttribute("aria-pressed", String(active));
				}
				filterSources();
			});
		}

		if (sourceSearchInput instanceof HTMLInputElement) {
			sourceSearchInput.addEventListener("input", filterSources);
		}
	}

	const scrapeForm = document.getElementById("scrape-form");
	const scrapeBtn = document.getElementById("scrape-btn");
	if (scrapeForm && scrapeBtn instanceof HTMLButtonElement) {
		scrapeForm.addEventListener("submit", () => {
			scrapeBtn.disabled = true;
			scrapeBtn.textContent = "Starting scrape...";
		});
	}

	const table = document.getElementById("jobs-table");
	const tableBody = document.getElementById("jobs-tbody");
	const searchInput = document.getElementById("job-search");
	const regionPills = Array.from(document.querySelectorAll("[data-region-filter]"));
	const roleSelect = document.getElementById("role-filter");
	const sourceSelect = document.getElementById("source-filter");
	const stretchBtn = document.getElementById("stretch-toggle");
	const appliedBtn = document.getElementById("applied-toggle");
	const countLabel = document.getElementById("visible-count");
	const statusRegion = document.getElementById("table-status");
	const emptyFilterRow = document.getElementById("empty-filter-row");
	const resetFilterBtn = document.getElementById("reset-filters");

	if (table && tableBody) {
		const rows = Array.from(tableBody.querySelectorAll("tr[data-company]"));
		const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
		const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

		let activeRegion = table.dataset.defaultRegion || "INDIA_REMOTE";
		let includeStretch = stretchBtn ? stretchBtn.getAttribute("aria-pressed") !== "false" : true;
		let includeApplied = appliedBtn ? appliedBtn.getAttribute("aria-pressed") === "true" : false;
		let sortKey = "posted";
		let sortAsc = false;
		let announceTimer = 0;

		const moveRow = Object.hasOwn(Element.prototype, "moveBefore")
			? (row) => tableBody.moveBefore(row, null)
			: (row) => tableBody.append(row);

		const announceStatus = (message, immediate = false) => {
			if (!statusRegion) return;
			window.clearTimeout(announceTimer);
			if (immediate) {
				statusRegion.textContent = message;
				return;
			}
			announceTimer = window.setTimeout(() => {
				statusRegion.textContent = message;
			}, 350);
		};

		const reorderDom = (orderedRows) => {
			for (const row of orderedRows) {
				moveRow(row);
			}
			if (emptyFilterRow) {
				moveRow(emptyFilterRow);
			}
		};

		const compareRows = (a, b) => {
			if (sortKey === "exp") {
				const an = Number.parseFloat(a.dataset.expnum || "99");
				const bn = Number.parseFloat(b.dataset.expnum || "99");
				return sortAsc ? an - bn : bn - an;
			}
			const av = (a.dataset[sortKey] || "").trim();
			const bv = (b.dataset[sortKey] || "").trim();
			const cmp = collator.compare(av, bv);
			return sortAsc ? cmp : -cmp;
		};

		const applyFilterAndSort = ({ animate = false, announceMessage = "", immediateAnnounce = false } = {}) => {
			const query = searchInput instanceof HTMLInputElement ? searchInput.value.trim().toLowerCase() : "";
			const roleVal = roleSelect instanceof HTMLSelectElement ? roleSelect.value : "ALL";
			const sourceVal = sourceSelect instanceof HTMLSelectElement ? sourceSelect.value : "ALL";
			const visible = [];

			for (const row of rows) {
				const rowRegion = row.dataset.region || "";
				const isIndiaRemote = row.dataset.indiaremote === "1";
				const isStretch = row.dataset.stretch === "1";
				const isApplied = row.dataset.status === "applied";
				const rowRoleCat = row.dataset.category || "";
				const rowSource = row.dataset.sourceid || "";
				const hay = row.dataset.search || "";

				const regionOk =
					activeRegion === "ALL" ||
					(activeRegion === "INDIA_REMOTE" ? isIndiaRemote : rowRegion === activeRegion);
				const stretchOk = includeStretch || !isStretch;
				const appliedOk = includeApplied || !isApplied;
				const roleOk = roleVal === "ALL" || rowRoleCat === roleVal;
				const sourceOk = sourceVal === "ALL" || rowSource === sourceVal;
				const queryOk = !query || hay.includes(query);

				const show = regionOk && stretchOk && appliedOk && roleOk && sourceOk && queryOk;
				row.hidden = !show;
				if (show) visible.push(row);
			}

			visible.sort(compareRows);

			const updateDom = () => {
				reorderDom(visible);
				if (emptyFilterRow) {
					emptyFilterRow.hidden = !(rows.length > 0 && visible.length === 0);
				}
			};

			if (animate && rows.length <= 180 && !reducedMotionQuery.matches) {
				const startVt =
					typeof table.startViewTransition === "function"
						? () => table.startViewTransition(updateDom)
						: typeof document.startViewTransition === "function"
							? () => document.startViewTransition(updateDom)
							: null;

				if (startVt) {
					startVt();
				} else {
					updateDom();
				}
			} else {
				updateDom();
			}

			if (countLabel) {
				const poolSize = includeApplied ? rows.length : rows.filter((r) => r.dataset.status !== "applied").length;
				countLabel.textContent = visible.length + " of " + poolSize + " openings shown";
			}
			if (announceMessage) {
				announceStatus(announceMessage, immediateAnnounce);
			}
		};

		const sortBy = (button) => {
			const th = button.closest("th");
			if (!th || !table.tHead) return;
			const key = th.dataset.sort || "posted";
			const direction = th.getAttribute("aria-sort") === "ascending" ? "descending" : "ascending";

			for (const header of Array.from(table.tHead.rows[0]?.cells || [])) {
				header.removeAttribute("aria-sort");
			}
			th.setAttribute("aria-sort", direction);

			sortKey = key;
			sortAsc = direction === "ascending";
			const label = button.textContent ? button.textContent.trim() : key;
			const visibleCount = rows.filter((r) => !r.hidden).length;
			applyFilterAndSort({
				animate: true,
				announceMessage: "Sorted by " + label + ", " + direction + ", " + visibleCount + " shown",
				immediateAnnounce: true,
			});
		};

		table.addEventListener("command", (event) => {
			if (event.command === "--sort" && event.source instanceof HTMLElement) {
				sortBy(event.source);
			}
		});

		if (!("commandForElement" in HTMLButtonElement.prototype) && table.tHead) {
			for (const button of Array.from(table.tHead.querySelectorAll('button[command="--sort"]'))) {
				button.addEventListener("click", () => sortBy(button));
			}
		}

		for (const pill of regionPills) {
			pill.addEventListener("click", () => {
				activeRegion = pill.getAttribute("data-region-filter") || "ALL";
				for (const p of regionPills) {
					const active = p === pill;
					p.classList.toggle("active", active);
					p.setAttribute("aria-pressed", String(active));
				}
				applyFilterAndSort({
					announceMessage: "Filtered by " + (pill.textContent ? pill.textContent.trim() : activeRegion),
					immediateAnnounce: true,
				});
			});
		}

		if (stretchBtn) {
			stretchBtn.addEventListener("click", () => {
				includeStretch = !includeStretch;
				stretchBtn.setAttribute("aria-pressed", String(includeStretch));
				stretchBtn.classList.toggle("active", includeStretch);
				applyFilterAndSort({
					announceMessage: includeStretch ? "Including 1 to 3 year stretch roles" : "Strict under 3 year roles only",
					immediateAnnounce: true,
				});
			});
		}

		if (appliedBtn) {
			appliedBtn.addEventListener("click", () => {
				includeApplied = !includeApplied;
				appliedBtn.setAttribute("aria-pressed", String(includeApplied));
				appliedBtn.classList.toggle("active", includeApplied);
				applyFilterAndSort({
					announceMessage: includeApplied ? "Showing applied roles" : "Hiding applied roles",
					immediateAnnounce: true,
				});
			});
		}

		if (roleSelect instanceof HTMLSelectElement) {
			roleSelect.addEventListener("change", () => applyFilterAndSort({ immediateAnnounce: true }));
		}
		if (sourceSelect instanceof HTMLSelectElement) {
			sourceSelect.addEventListener("change", () => applyFilterAndSort({ immediateAnnounce: true }));
		}
		if (searchInput instanceof HTMLInputElement) {
			searchInput.addEventListener("input", () => {
				applyFilterAndSort({
					announceMessage: countLabel ? countLabel.textContent || "" : "",
					immediateAnnounce: false,
				});
			});
		}

		if (resetFilterBtn) {
			resetFilterBtn.addEventListener("click", () => {
				activeRegion = "ALL";
				includeStretch = true;
				includeApplied = false;
				if (searchInput instanceof HTMLInputElement) searchInput.value = "";
				if (roleSelect instanceof HTMLSelectElement) roleSelect.value = "ALL";
				if (sourceSelect instanceof HTMLSelectElement) sourceSelect.value = "ALL";
				if (stretchBtn) {
					stretchBtn.setAttribute("aria-pressed", "true");
					stretchBtn.classList.add("active");
				}
				if (appliedBtn) {
					appliedBtn.setAttribute("aria-pressed", "false");
					appliedBtn.classList.remove("active");
				}
				for (const p of regionPills) {
					const isAll = p.getAttribute("data-region-filter") === "ALL";
					p.classList.toggle("active", isAll);
					p.setAttribute("aria-pressed", String(isAll));
				}
				applyFilterAndSort({
					announceMessage: "All filters cleared, showing " + rows.length + " openings",
					immediateAnnounce: true,
				});
				searchInput?.focus();
			});
		}

		applyFilterAndSort();
	}

	const confirmDialog = document.getElementById("confirm-dialog");
	const confirmTitle = document.getElementById("confirm-title");
	const confirmDesc = document.getElementById("confirm-desc");
	const confirmSubmitBtn = document.getElementById("confirm-submit-btn");
	let pendingForm = null;

	if (confirmDialog instanceof HTMLDialogElement) {
		if (!("closedBy" in HTMLDialogElement.prototype)) {
			const outside = (e, dialog) => {
				const r = dialog.getBoundingClientRect();
				return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
			};
			let pressedOutside = false;
			confirmDialog.addEventListener("pointerdown", (e) => {
				pressedOutside = outside(e, confirmDialog);
			});
			confirmDialog.addEventListener("pointerup", (e) => {
				if (pressedOutside && outside(e, confirmDialog)) confirmDialog.close();
			});
		}

		confirmDialog.addEventListener("close", () => {
			const result = confirmDialog.returnValue;
			confirmDialog.returnValue = "";
			if (result === "confirm" && pendingForm instanceof HTMLFormElement) {
				pendingForm.dataset.confirmed = "1";
				const formToSubmit = pendingForm;
				pendingForm = null;
				formToSubmit.requestSubmit();
				return;
			}
			pendingForm = null;
		});

		for (const form of Array.from(document.querySelectorAll("form.js-confirm-form"))) {
			form.addEventListener("submit", (event) => {
				if (!(form instanceof HTMLFormElement) || form.dataset.confirmed === "1") return;
				event.preventDefault();
				pendingForm = form;
				if (confirmTitle) confirmTitle.textContent = form.dataset.confirmTitle || "Confirm action";
				if (confirmDesc) confirmDesc.textContent = form.dataset.confirmBody || "Are you sure?";
				if (confirmSubmitBtn) confirmSubmitBtn.textContent = form.dataset.confirmAction || "Confirm";
				confirmDialog.showModal();
			});
		}
	}
})();
`;
