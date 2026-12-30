export const THEME_INIT_SCRIPT = `try{const s=localStorage.getItem("color-scheme")||localStorage.getItem("emailai_theme");if(s==="light"||s==="dark"){document.querySelector('meta[name="color-scheme"]')?.setAttribute("content",s);}}catch{}`;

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
			saved = localStorage.getItem("color-scheme") || localStorage.getItem("emailai_theme");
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
					localStorage.removeItem("emailai_theme");
				} catch {}
				metaScheme.setAttribute("content", "light dark");
			} else {
				try {
					localStorage.setItem("color-scheme", next);
					localStorage.removeItem("emailai_theme");
				} catch {}
				metaScheme.setAttribute("content", next);
			}
		});
	}

	window.addEventListener("storage", (event) => {
		if (event.key === "color-scheme" || event.key === "emailai_theme" || event.key === null) {
			syncMetaFromStorage();
		}
	});

	for (const closeBtn of Array.from(document.querySelectorAll(".alert-close"))) {
		closeBtn.addEventListener("click", () => {
			const alertBox = closeBtn.closest(".alert");
			if (alertBox instanceof HTMLElement) {
				alertBox.hidden = true;
			}
		});
	}

	try {
		const cleanUrl = new URL(window.location.href);
		if (cleanUrl.searchParams.has("notice") || cleanUrl.searchParams.has("noticeType")) {
			cleanUrl.searchParams.delete("notice");
			cleanUrl.searchParams.delete("noticeType");
			window.history.replaceState(null, "", cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
		}
	} catch {}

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

	const syncForm = document.getElementById("sync-form");
	const syncBtn = document.getElementById("sync-btn");
	if (syncForm && syncBtn instanceof HTMLButtonElement) {
		syncForm.addEventListener("submit", () => {
			syncBtn.disabled = true;
			syncBtn.textContent = "Syncing Gmail...";
		});
	}

	const table = document.getElementById("apps-table");
	const tableBody = document.getElementById("apps-tbody");
	const searchInput = document.getElementById("app-search");
	const pills = Array.from(document.querySelectorAll("[data-status-filter]"));
	const countLabel = document.getElementById("visible-count");
	const statusRegion = document.getElementById("table-status");
	const emptyFilterRow = document.getElementById("empty-filter-row");
	const resetFilterBtn = document.getElementById("reset-filters");
	const exportXlsxLink = document.getElementById("export-xlsx-link");

	document.addEventListener("keydown", (event) => {
		if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
		const target = event.target;
		if (
			target instanceof HTMLElement &&
			(target.tagName === "INPUT" ||
				target.tagName === "TEXTAREA" ||
				target.tagName === "SELECT" ||
				target.isContentEditable)
		) {
			return;
		}
		if (document.querySelector("dialog[open]")) return;
		if (searchInput instanceof HTMLInputElement) {
			event.preventDefault();
			searchInput.focus();
			searchInput.select();
		}
	});

	if (table && tableBody) {
		const rows = Array.from(tableBody.querySelectorAll("tr[data-company]"));
		const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
		const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
		let activeStatus = "ALL";
		let sortKey = "applied";
		let sortAsc = false;
		let announceTimer = 0;

		try {
			const initParams = new URLSearchParams(window.location.search);
			const initStatus = initParams.get("status");
			const initQuery = initParams.get("q");
			if (initStatus && pills.some((p) => p.getAttribute("data-status-filter") === initStatus)) {
				activeStatus = initStatus;
				for (const p of pills) {
					const active = p.getAttribute("data-status-filter") === activeStatus;
					p.classList.toggle("active", active);
					p.setAttribute("aria-pressed", String(active));
				}
			}
			if (initQuery && searchInput instanceof HTMLInputElement) {
				searchInput.value = initQuery;
			}
		} catch {}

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
			if (sortKey === "status") {
				const ar = Number.parseInt(a.dataset.statusrank || "99", 10);
				const br = Number.parseInt(b.dataset.statusrank || "99", 10);
				if (ar !== br) return sortAsc ? ar - br : br - ar;
			}
			const av = (a.dataset[sortKey] || "").trim();
			const bv = (b.dataset[sortKey] || "").trim();
			const cmp = collator.compare(av, bv);
			return sortAsc ? cmp : -cmp;
		};

		const syncFilterUrlAndExport = (query) => {
			const params = new URLSearchParams();
			if (activeStatus !== "ALL") params.set("status", activeStatus);
			if (query) params.set("q", query);
			const qs = params.toString();
			if (exportXlsxLink instanceof HTMLAnchorElement) {
				exportXlsxLink.href = qs ? "/export.xlsx?" + qs : "/export.xlsx";
				exportXlsxLink.textContent = qs ? "Export Filtered .xlsx" : "Export .xlsx";
			}
			try {
				const nextUrl = window.location.pathname + (qs ? "?" + qs : "") + window.location.hash;
				window.history.replaceState(null, "", nextUrl);
			} catch {}
		};

		const applyFilterAndSort = ({ animate = false, announceMessage = "", immediateAnnounce = false } = {}) => {
			const query =
				searchInput instanceof HTMLInputElement ? searchInput.value.trim().toLowerCase() : "";
			const visible = [];

			for (const row of rows) {
				const rowStatus = row.dataset.status || "";
				const hay = row.dataset.search || "";
				const statusOk =
					activeStatus === "ALL" ||
					(activeStatus === "ACTIVE"
						? rowStatus === "Applied" ||
							rowStatus === "Assessment" ||
							rowStatus === "Interviewing" ||
							rowStatus === "Offer"
						: rowStatus === activeStatus);
				const queryOk = !query || hay.includes(query);
				const show = statusOk && queryOk;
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

			if (animate && rows.length <= 150 && !reducedMotionQuery.matches) {
				const startVt =
					typeof table.startViewTransition === "function"
						? () => table.startViewTransition(updateDom)
						: typeof document.startViewTransition === "function"
							? () => document.startViewTransition(updateDom)
							: null;

				if (startVt) {
					table.classList.add("is-sorting");
					const transition = startVt();
					Promise.resolve(transition?.finished).finally(() => {
						table.classList.remove("is-sorting");
					});
				} else {
					updateDom();
				}
			} else {
				updateDom();
			}

			if (countLabel) {
				countLabel.textContent = visible.length + " of " + rows.length + " shown";
			}

			syncFilterUrlAndExport(query);

			if (announceMessage) {
				announceStatus(announceMessage, immediateAnnounce);
			}
		};

		const sortBy = (button) => {
			const th = button.closest("th");
			if (!th || !table.tHead) return;
			const key = th.dataset.sort || "applied";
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

		for (const pill of pills) {
			pill.addEventListener("click", () => {
				activeStatus = pill.getAttribute("data-status-filter") || "ALL";
				for (const p of pills) {
					const active = p === pill;
					p.classList.toggle("active", active);
					p.setAttribute("aria-pressed", String(active));
				}
				applyFilterAndSort({
					announceMessage: "Filtered by " + (pill.textContent ? pill.textContent.trim() : activeStatus),
					immediateAnnounce: true,
				});
			});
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
				activeStatus = "ALL";
				if (searchInput instanceof HTMLInputElement) {
					searchInput.value = "";
				}
				for (const p of pills) {
					const isAll = p.getAttribute("data-status-filter") === "ALL";
					p.classList.toggle("active", isAll);
					p.setAttribute("aria-pressed", String(isAll));
				}
				applyFilterAndSort({
					announceMessage: "Filters cleared, showing all " + rows.length + " applications",
					immediateAnnounce: true,
				});
				searchInput?.focus();
			});
		}

		if (activeStatus !== "ALL" || (searchInput instanceof HTMLInputElement && searchInput.value)) {
			applyFilterAndSort();
		}
	}

	const installDialogLightDismiss = (dialog) => {
		if (!(dialog instanceof HTMLDialogElement) || "closedBy" in HTMLDialogElement.prototype) {
			return;
		}
		const outside = (e) => {
			const r = dialog.getBoundingClientRect();
			return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
		};
		let pressedOutside = false;
		dialog.addEventListener("pointerdown", (e) => {
			pressedOutside = outside(e);
		});
		dialog.addEventListener("pointerup", (e) => {
			if (pressedOutside && outside(e)) {
				dialog.close();
			}
		});
	};

	for (const closeBtn of Array.from(document.querySelectorAll("[data-close-dialog]"))) {
		closeBtn.addEventListener("click", () => {
			const dialogId = closeBtn.getAttribute("data-close-dialog");
			const dialog = dialogId ? document.getElementById(dialogId) : null;
			if (dialog instanceof HTMLDialogElement) {
				dialog.close();
			}
		});
	}

	const addAppDialog = document.getElementById("add-app-dialog");
	const openAddAppBtn = document.getElementById("open-add-app-btn");
	if (addAppDialog instanceof HTMLDialogElement && openAddAppBtn) {
		installDialogLightDismiss(addAppDialog);
		openAddAppBtn.addEventListener("click", () => {
			addAppDialog.showModal();
			const firstInput = document.getElementById("add-company");
			if (firstInput instanceof HTMLInputElement) {
				firstInput.focus();
			}
		});
	}

	const editAppDialog = document.getElementById("edit-app-dialog");
	const editAppForm = document.getElementById("edit-app-form");
	if (editAppDialog instanceof HTMLDialogElement && editAppForm instanceof HTMLFormElement) {
		installDialogLightDismiss(editAppDialog);
		for (const btn of Array.from(document.querySelectorAll(".js-edit-app-btn"))) {
			btn.addEventListener("click", () => {
				if (!(btn instanceof HTMLElement)) return;
				const appId = btn.dataset.appId || "";
				if (!appId) return;
				editAppForm.action = "/applications/" + encodeURIComponent(appId) + "/update";
				const setVal = (id, val) => {
					const el = document.getElementById(id);
					if (
						el instanceof HTMLInputElement ||
						el instanceof HTMLSelectElement ||
						el instanceof HTMLTextAreaElement
					) {
						el.value = val;
					}
				};
				setVal("edit-company", btn.dataset.company || "");
				setVal("edit-role", btn.dataset.role || "");
				setVal("edit-status", btn.dataset.status || "Applied");
				setVal("edit-location", btn.dataset.location || "");
				setVal("edit-source", btn.dataset.source || "");
				setVal("edit-notes", btn.dataset.notes || "");
				editAppDialog.showModal();
			});
		}
	}

	const confirmDialog = document.getElementById("confirm-dialog");
	const confirmTitle = document.getElementById("confirm-title");
	const confirmDesc = document.getElementById("confirm-desc");
	const confirmSubmitBtn = document.getElementById("confirm-submit-btn");
	let pendingForm = null;

	if (confirmDialog instanceof HTMLDialogElement) {
		installDialogLightDismiss(confirmDialog);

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
				if (!(form instanceof HTMLFormElement) || form.dataset.confirmed === "1") {
					return;
				}
				event.preventDefault();
				pendingForm = form;
				if (confirmTitle) {
					confirmTitle.textContent = form.dataset.confirmTitle || "Confirm action";
				}
				if (confirmDesc) {
					confirmDesc.textContent = form.dataset.confirmBody || "Are you sure you want to continue?";
				}
				if (confirmSubmitBtn) {
					confirmSubmitBtn.textContent = form.dataset.confirmAction || "Confirm";
				}
				confirmDialog.showModal();
			});
		}
	}
})();
`;
