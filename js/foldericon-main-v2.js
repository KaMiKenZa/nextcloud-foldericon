/*
 * SPDX-FileCopyrightText: 2026 KaMiKenZa
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

(function() {
	'use strict';

	const APP_ID = 'foldericon';

	// A cached answer is shown at once; after this long it is checked again in the background.
	const STALE_MS = 5 * 60 * 1000;
	const MAX_CACHE_ENTRIES = 5000;
	const MAX_IDS_PER_REQUEST = 60;
	const STORAGE_PREFIX = 'foldericon:v2:';

	const isThai = (document.documentElement.lang || navigator.language || '').toLowerCase().startsWith('th');
	const T = isThai
		? {
			choose: 'เลือกรูปไอคอนโฟลเดอร์',
			useAsIcon: 'ใช้เป็นไอคอนโฟลเดอร์',
			title: (name) => `ไอคอนของ “${name}”`,
			auto: 'อัตโนมัติ (รูปแรก)',
			none: 'ไอคอนโฟลเดอร์ปกติ',
			loading: 'กำลังโหลด…',
			empty: 'โฟลเดอร์นี้ไม่มีรูปภาพ',
			more: (shown, total) => `แสดง ${shown} จาก ${total} รูป`,
			readOnly: 'คุณไม่มีสิทธิ์แก้ไขโฟลเดอร์นี้',
			saved: 'ตั้งไอคอนโฟลเดอร์แล้ว',
			failed: 'บันทึกไม่สำเร็จ',
			close: 'ปิด',
		}
		: {
			choose: 'Choose folder icon',
			useAsIcon: 'Use as folder icon',
			title: (name) => `Icon for “${name}”`,
			auto: 'Automatic (first image)',
			none: 'Normal folder icon',
			loading: 'Loading…',
			empty: 'This folder has no images',
			more: (shown, total) => `Showing ${shown} of ${total} images`,
			readOnly: 'You cannot change this folder',
			saved: 'Folder icon updated',
			failed: 'Could not save',
			close: 'Close',
		};

	const SVG_IMAGE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M19 19H5V5h14m0-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2m-5.04 9.29-2.75 3.54-1.96-2.36L6.5 17h11z"/></svg>';

	/* ---------- Nextcloud helpers ---------- */

	const getCurrentUserId = () => {
		if (window.OC?.getCurrentUser && OC.getCurrentUser()) {
			return OC.getCurrentUser().uid;
		}
		return window.OC?.currentUser || document.head?.dataset?.user || null;
	};

	const generateUrl = (path) => {
		if (window.OC?.generateUrl) {
			return OC.generateUrl(`/apps/${APP_ID}${path}`);
		}
		const webroot = window.OC?.webroot || '';
		return `${webroot}/index.php/apps/${APP_ID}${path}`;
	};

	const requestToken = () => window.OC?.requestToken || document.head?.dataset?.requesttoken || '';

	const api = async (path, options = {}) => {
		const response = await fetch(generateUrl(path), {
			credentials: 'same-origin',
			...options,
			headers: {
				Accept: 'application/json',
				'Content-Type': 'application/json',
				requesttoken: requestToken(),
				...(options.headers || {}),
			},
		});
		const body = await response.json().catch(() => ({}));
		if (!response.ok) {
			throw new Error(body?.message || `HTTP ${response.status}`);
		}
		return body;
	};

	const notify = (message, isError = false) => {
		const toast = isError ? window.OCP?.Toast?.error : window.OCP?.Toast?.success;
		if (toast) {
			toast(message);
		} else if (window.OC?.Notification?.showTemporary) {
			OC.Notification.showTemporary(message);
		} else if (isError) {
			window.alert(message);
		}
	};

	const thumbUrl = (iconId, version, size) => generateUrl(`/thumb/${iconId}`) + `?s=${size}&v=${encodeURIComponent(version)}`;

	/* ---------- Cache: folder file id -> icon ---------- */

	const userId = getCurrentUserId();
	const storageKey = STORAGE_PREFIX + (userId || 'anonymous');

	// Entry: { i: iconId (0 = no icon), v: version, t: time checked }
	const cache = new Map();

	try {
		const stored = JSON.parse(window.localStorage.getItem(storageKey) || '{}');
		for (const [id, entry] of Object.entries(stored)) {
			if (entry && typeof entry.i === 'number') {
				cache.set(id, entry);
			}
		}
	} catch (e) {
		// Ignore a broken or blocked localStorage.
	}

	let saveTimer = null;
	const saveCache = () => {
		window.clearTimeout(saveTimer);
		saveTimer = window.setTimeout(() => {
			try {
				let entries = [...cache.entries()];
				if (entries.length > MAX_CACHE_ENTRIES) {
					entries.sort((a, b) => b[1].t - a[1].t);
					entries = entries.slice(0, MAX_CACHE_ENTRIES);
					cache.clear();
					entries.forEach(([id, entry]) => cache.set(id, entry));
				}
				window.localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(entries)));
			} catch (e) {
				// Storage full or disabled: the in-memory cache still works.
			}
		}, 500);
	};

	const setCacheEntry = (folderId, icon) => {
		cache.set(String(folderId), icon
			? { i: Number(icon.id), v: String(icon.v), t: Date.now() }
			: { i: 0, v: '', t: Date.now() });
		saveCache();
	};

	const markStale = (folderId) => {
		const entry = folderId && cache.get(String(folderId));
		if (entry) {
			entry.t = 0;
		}
	};

	/* ---------- Reading the Files list ---------- */

	const ROW_SELECTOR = '[data-cy-files-list-row], tr[data-file], .files-list__row';
	const ICON_SELECTOR = '[data-cy-files-list-row-icon], .files-list__row-icon, .filename .thumbnail, .thumbnail';

	const getRowFileId = (row) => {
		return row.getAttribute('data-cy-files-list-row-fileid')
			|| row.getAttribute('data-id')
			|| row.dataset.fileid
			|| null;
	};

	const getRowName = (row) => {
		return row.getAttribute('data-cy-files-list-row-name')
			|| row.getAttribute('data-file')
			|| row.querySelector('.files-list__row-name-text, .nametext, .innernametext')?.textContent?.trim()
			|| '';
	};

	const isFolderRow = (row) => {
		const type = row.dataset.type || row.getAttribute('data-type') || '';
		const mime = row.getAttribute('data-mime') || row.getAttribute('data-mimetype') || '';
		if (type === 'dir' || type === 'folder' || mime === 'httpd/unix-directory') {
			return true;
		}
		if (row.querySelector('.folder-icon, .icon-folder, [class*="folder-icon"]:not(.foldericon-pick-btn), [class*="icon-folder"]')) {
			return true;
		}
		return Boolean(row.querySelector('[aria-label^="Open folder "], [aria-label^="Toggle selection for folder "]'));
	};

	const findIconElement = (row) => row.querySelector(ICON_SELECTOR);

	const getCurrentFolderId = () => {
		const match = window.location.pathname.match(/\/apps\/files\/[^/]+\/(\d+)/);
		return match ? match[1] : (new URLSearchParams(window.location.search).get('fileid') || null);
	};

	/* ---------- Applying icons ---------- */

	const ensurePickButton = (iconElement) => {
		if (iconElement.querySelector(':scope > .foldericon-pick-btn')) {
			return;
		}
		const button = document.createElement('span');
		button.className = 'foldericon-pick-btn';
		button.setAttribute('role', 'button');
		button.setAttribute('tabindex', '0');
		button.setAttribute('title', T.choose);
		button.setAttribute('aria-label', T.choose);
		button.innerHTML = SVG_IMAGE;
		iconElement.appendChild(button);
	};

	const removePickButton = (iconElement) => {
		iconElement.querySelector(':scope > .foldericon-pick-btn')?.remove();
	};

	const applyIcon = (iconElement, url) => {
		if (iconElement.getAttribute('data-foldericon-url') === url) {
			return;
		}
		iconElement.setAttribute('data-foldericon-url', url);
		iconElement.style.setProperty('--foldericon-url', `url("${url.replace(/"/g, '\\"')}")`);
	};

	const clearIcon = (iconElement) => {
		if (!iconElement.hasAttribute('data-foldericon-url')) {
			return;
		}
		iconElement.removeAttribute('data-foldericon-url');
		iconElement.style.removeProperty('--foldericon-url');
	};

	const pendingIds = new Set();
	let lastFolderId = null;

	/*
	 * The Files list reuses row elements while scrolling, so a row can switch to another
	 * folder at any time. Everything here is decided from the row's file id *now*, never
	 * from what the row showed before, so an old answer can never land on the wrong folder.
	 */
	const reconcile = () => {
		const currentFolderId = getCurrentFolderId();
		if (currentFolderId !== lastFolderId) {
			// Leaving or entering a folder may have changed its images: check both again.
			markStale(lastFolderId);
			markStale(currentFolderId);
			lastFolderId = currentFolderId;
		}

		const now = Date.now();
		const rows = document.querySelectorAll(ROW_SELECTOR);
		for (const row of rows) {
			const iconElement = findIconElement(row);
			if (!iconElement) {
				continue;
			}

			const fileId = getRowFileId(row);
			if (!fileId || !isFolderRow(row)) {
				clearIcon(iconElement);
				removePickButton(iconElement);
				iconElement.removeAttribute('data-foldericon-id');
				continue;
			}

			iconElement.setAttribute('data-foldericon-id', fileId);
			ensurePickButton(iconElement);

			const entry = cache.get(fileId);
			if (entry && entry.i > 0) {
				const big = iconElement.clientWidth * (window.devicePixelRatio || 1) > 140;
				applyIcon(iconElement, thumbUrl(entry.i, entry.v, big ? 256 : 128));
			} else {
				clearIcon(iconElement);
			}

			if (!entry || now - entry.t > STALE_MS) {
				pendingIds.add(fileId);
			}
		}

		if (pendingIds.size > 0) {
			scheduleFetch();
		}
	};

	let fetchTimer = null;
	let fetchRunning = false;

	const scheduleFetch = () => {
		if (fetchRunning) {
			return;
		}
		window.clearTimeout(fetchTimer);
		fetchTimer = window.setTimeout(runFetch, 120);
	};

	const runFetch = async () => {
		if (fetchRunning || pendingIds.size === 0) {
			return;
		}
		fetchRunning = true;
		try {
			while (pendingIds.size > 0) {
				const ids = [...pendingIds].slice(0, MAX_IDS_PER_REQUEST);
				ids.forEach((id) => pendingIds.delete(id));
				try {
					const body = await api(`/api/icons?ids=${ids.join(',')}`, { method: 'GET' });
					for (const id of ids) {
						setCacheEntry(id, body?.icons?.[id] || null);
					}
				} catch (e) {
					// Server unreachable: try these again later instead of looping now.
					for (const id of ids) {
						const old = cache.get(id);
						cache.set(id, old ? { ...old, t: Date.now() - STALE_MS + 30000 } : { i: 0, v: '', t: Date.now() - STALE_MS + 30000 });
					}
				}
				reconcile();
			}
		} finally {
			fetchRunning = false;
		}
	};

	let frame = null;
	const scheduleReconcile = () => {
		if (frame === null) {
			frame = window.requestAnimationFrame(() => {
				frame = null;
				reconcile();
			});
		}
	};

	/* ---------- Picker window ---------- */

	let openDialog = null;

	const closePicker = () => {
		openDialog?.remove();
		openDialog = null;
		document.removeEventListener('keydown', onDialogKey, true);
	};

	const onDialogKey = (event) => {
		if (event.key === 'Escape') {
			event.stopPropagation();
			closePicker();
		}
	};

	const el = (tag, className, text) => {
		const node = document.createElement(tag);
		if (className) {
			node.className = className;
		}
		if (text !== undefined) {
			node.textContent = text;
		}
		return node;
	};

	const saveChoice = async (folderId, choice) => {
		try {
			const body = choice === null
				? await api(`/api/folder/${folderId}`, { method: 'DELETE' })
				: await api(`/api/folder/${folderId}`, { method: 'PUT', body: JSON.stringify({ iconId: choice }) });
			setCacheEntry(folderId, body.icon);
			reconcile();
			notify(T.saved);
			return true;
		} catch (e) {
			notify(`${T.failed}: ${e.message}`, true);
			return false;
		}
	};

	const openPicker = async (folderId, folderName) => {
		closePicker();

		const overlay = el('div', 'foldericon-dialog-backdrop');
		const dialog = el('div', 'foldericon-dialog');
		dialog.setAttribute('role', 'dialog');
		dialog.setAttribute('aria-modal', 'true');

		const header = el('div', 'foldericon-dialog__header');
		header.appendChild(el('h2', 'foldericon-dialog__title', T.title(folderName || '')));
		const closeButton = el('button', 'foldericon-dialog__close', '×');
		closeButton.type = 'button';
		closeButton.setAttribute('aria-label', T.close);
		closeButton.addEventListener('click', closePicker);
		header.appendChild(closeButton);

		const status = el('p', 'foldericon-dialog__status', T.loading);
		const grid = el('div', 'foldericon-dialog__grid');

		dialog.append(header, status, grid);
		overlay.appendChild(dialog);
		overlay.addEventListener('click', (event) => {
			if (event.target === overlay) {
				closePicker();
			}
		});
		document.body.appendChild(overlay);
		document.addEventListener('keydown', onDialogKey, true);
		openDialog = overlay;

		let data;
		try {
			data = await api(`/api/folder/${folderId}/images`, { method: 'GET' });
		} catch (e) {
			status.textContent = `${T.failed}: ${e.message}`;
			return;
		}
		if (openDialog !== overlay) {
			return;
		}

		status.textContent = !data.canEdit
			? T.readOnly
			: data.total === 0
				? T.empty
				: data.total > data.images.length ? T.more(data.images.length, data.total) : '';

		const selectedKey = data.choice === null || data.choice === undefined ? 'auto' : String(data.choice);

		const addTile = (key, label, imageUrl, choice) => {
			const tile = el('button', 'foldericon-tile');
			tile.type = 'button';
			tile.title = label;
			tile.disabled = !data.canEdit;
			if (key === selectedKey) {
				tile.classList.add('foldericon-tile--selected');
			}
			const preview = el('span', 'foldericon-tile__image');
			if (imageUrl) {
				const img = el('img');
				img.loading = 'lazy';
				img.decoding = 'async';
				img.alt = '';
				img.src = imageUrl;
				preview.appendChild(img);
			} else {
				preview.classList.add(key === 'auto' ? 'foldericon-tile__image--auto' : 'foldericon-tile__image--none');
			}
			tile.append(preview, el('span', 'foldericon-tile__label', label));
			tile.addEventListener('click', async () => {
				grid.querySelectorAll('.foldericon-tile').forEach((t) => { t.disabled = true; });
				if (await saveChoice(folderId, choice)) {
					closePicker();
				} else {
					grid.querySelectorAll('.foldericon-tile').forEach((t) => { t.disabled = !data.canEdit; });
				}
			});
			grid.appendChild(tile);
		};

		const autoIcon = data.current && data.current.mode !== 'chosen' ? data.current : (data.images[0] || null);
		addTile('auto', T.auto, autoIcon ? thumbUrl(autoIcon.id, autoIcon.v, 128) : null, null);
		addTile('0', T.none, null, 0);
		for (const image of data.images) {
			addTile(String(image.id), image.name, thumbUrl(image.id, image.v, 128), image.id);
		}
	};

	// The small image button on each folder icon. Capture phase, so the row does not open the folder.
	const pickButtonHandler = (event) => {
		const button = event.target instanceof Element && event.target.closest('.foldericon-pick-btn');
		if (!button) {
			return;
		}
		if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		event.stopImmediatePropagation();
		if (event.type === 'click' || event.type === 'keydown') {
			const row = button.closest(ROW_SELECTOR);
			const folderId = row && getRowFileId(row);
			if (folderId) {
				openPicker(folderId, getRowName(row));
			}
		}
	};
	['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'keydown'].forEach((type) => {
		window.addEventListener(type, pickButtonHandler, true);
	});

	/* ---------- Entries in the Files "…" menu ---------- */

	const nodesFrom = (args) => {
		const first = args[0];
		if (Array.isArray(first)) {
			return first;
		}
		if (first && Array.isArray(first.nodes)) {
			return first.nodes;
		}
		return first ? [first] : [];
	};

	const isFolderNode = (node) => node && (node.type === 'folder' || node.mime === 'httpd/unix-directory');
	const isImageNode = (node) => node && node.type !== 'folder' && typeof node.mime === 'string'
		&& node.mime.startsWith('image/') && node.mime !== 'image/svg+xml';

	/*
	 * Nextcloud 32 (@nextcloud/files 3) reads actions from window._nc_fileactions.
	 * Nextcloud 33+ (@nextcloud/files 4) reads them from window._nc_files_scope.v4_0.fileActions
	 * and refreshes its menus when the registry fires "register:action".
	 * Registering in both places is harmless: each version ignores the other one.
	 */
	const addLegacyAction = (action) => {
		if (!Array.isArray(window._nc_fileactions)) {
			window._nc_fileactions = [];
		}
		if (!window._nc_fileactions.some((existing) => existing?.id === action.id)) {
			window._nc_fileactions.push(action);
		}
	};

	const addScopedAction = (action) => {
		window._nc_files_scope ??= {};
		const scope = (window._nc_files_scope.v4_0 ??= {});
		scope.fileActions ??= new Map();
		if (scope.fileActions.has(action.id)) {
			return;
		}
		scope.fileActions.set(action.id, action);
		// Only notify a registry the Files app created; never create one, it must be its own class.
		if (scope.registry && typeof scope.registry.dispatchEvent === 'function') {
			scope.registry.dispatchEvent(new CustomEvent('register:action', { detail: action }));
		}
	};

	const registerActions = () => {
		const add = (action) => {
			addLegacyAction(action);
			addScopedAction(action);
		};

		add({
			id: 'foldericon-choose',
			displayName: () => T.choose,
			title: () => T.choose,
			iconSvgInline: () => SVG_IMAGE,
			order: 60,
			enabled: (...args) => {
				const nodes = nodesFrom(args);
				return nodes.length === 1 && isFolderNode(nodes[0]);
			},
			exec: async (...args) => {
				const node = nodesFrom(args)[0];
				openPicker(String(node.fileid), node.basename || node.displayname || '');
				return null;
			},
		});

		add({
			id: 'foldericon-use-image',
			displayName: () => T.useAsIcon,
			title: () => T.useAsIcon,
			iconSvgInline: () => SVG_IMAGE,
			order: 61,
			enabled: (...args) => {
				const nodes = nodesFrom(args);
				return nodes.length === 1 && isImageNode(nodes[0]);
			},
			exec: async (...args) => {
				const node = nodesFrom(args)[0];
				try {
					const body = await api(`/api/file/${node.fileid}/as-folder-icon`, { method: 'POST' });
					setCacheEntry(body.folderId, body.icon);
					reconcile();
					notify(T.saved);
				} catch (e) {
					notify(`${T.failed}: ${e.message}`, true);
				}
				return null;
			},
		});
	};

	/* ---------- Start ---------- */

	registerActions();

	const start = () => {
		reconcile();
		const observer = new MutationObserver(scheduleReconcile);
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ['data-cy-files-list-row-fileid', 'data-cy-files-list-row-name', 'data-id'],
		});
		window.addEventListener('popstate', scheduleReconcile);
		window.addEventListener('scroll', scheduleReconcile, { capture: true, passive: true });
	};

	if (document.body) {
		start();
	} else {
		document.addEventListener('DOMContentLoaded', start);
	}
})();
