// The controls every shelves page shares (Books, Movies, Games): Hide stats, Cool | Simple, Sort by, the filters,
// the count, the chart columns and stat links that filter, and keeping all of it in the address.
// The page gives it its items and its 3D scene (anything with arrange() and setPaused()); the markup comes
// from src/components/ShelfControls.astro plus the page's own stats, and the ids below are shared by both.
import gsap from 'gsap';
import { sortBooks, filterBooks, ratingFiltered, reshuffle, type SortMode, type Filters, type Sortable } from '../lib/shelfOrder';

type Item = Sortable & { id: string };
export type Shelf<T> = {
	// The sort is passed along too, for scenes that show it (the movie wall's signs follow it).
	arrange(order: T[], animate: boolean, mode: SortMode): unknown;
	setPaused(paused: boolean): void;
};

// groupOf (optional): the group an item belongs to under a sort ("Drama", "★★★★½"…). With it, the list view
// starts each group on a new line under its name. An empty name means no headings (Random).
export function initShelfControls<T extends Item>(
	items: T[],
	shelf: Shelf<T>,
	noun: string,
	groupOf?: (item: T, mode: SortMode) => string,
) {
	// --- Hide stats / Show stats (the class on <html> hides them; an inline script on the page sets it
	// before the stats are drawn, so they never flash up first).
	const statsToggle = document.getElementById('stats-toggle')!;
	function showStatsButton() {
		const hidden = document.documentElement.classList.contains('stats-hidden');
		statsToggle.textContent = hidden ? 'Show stats' : 'Hide stats';
		statsToggle.setAttribute('aria-expanded', String(!hidden));
	}
	statsToggle.addEventListener('click', () => {
		const hidden = document.documentElement.classList.toggle('stats-hidden');
		localStorage.setItem('stats', hidden ? 'hidden' : 'shown');
		showStatsButton();
	});
	showStatsButton();

	// --- Cool view (the 3D scene) / simple view (the grid of covers). The Cool | Simple switch in the header
	// puts the class "simple" on <html>, and the CSS hides one and shows the other. This does what CSS can't:
	// load the grid's covers the first time it's shown (they use data-src, so they don't download unless
	// someone opens it), and pause the 3D drawing while it's hidden.
	const toolbar = document.querySelector<HTMLElement>('.shelf-toolbar')!;
	function applyView(scroll: boolean) {
		const simple = document.documentElement.classList.contains('simple');
		if (simple) {
			for (const img of document.querySelectorAll<HTMLImageElement>('.shelf-list img[data-src]')) {
				img.src = img.dataset.src!;
				img.removeAttribute('data-src');
			}
		}
		shelf.setPaused(simple);
		// If you'd scrolled down past the toolbar, bring it back to the top of the screen.
		const toolbarTop = toolbar.getBoundingClientRect().top + window.scrollY;
		if (scroll && window.scrollY > toolbarTop) window.scrollTo(0, toolbarTop);
	}
	window.addEventListener('viewchange', () => applyView(true));
	applyView(false);

	// --- Sorting and filtering. Every change runs update(): filter the items, sort what's left, then show
	// that in both views. The list hides the other covers and moves these into order (instant); the 3D
	// scene shuffles (animated, unless the list is showing).
	// The choices go in the address (?sort=title&rating=4…), so a refresh or a shared link keeps them.
	const sortSelect = document.getElementById('sort') as HTMLSelectElement;
	const defaultSort = sortSelect.options[0].value as SortMode; // Random
	const searchInput = document.getElementById('filter-search') as HTMLInputElement;
	const searchClear = document.getElementById('search-clear')!;
	const yearSelect = document.getElementById('filter-year') as HTMLSelectElement | null; // (not on Games until plays are logged)
	const decadeSelect = document.getElementById('filter-decade') as HTMLSelectElement;
	const genreSelect = document.getElementById('filter-genre') as HTMLSelectElement | null; // (Movies only)
	const pickBox = document.getElementById('filter-pick') as HTMLInputElement | null; // the Favorites checkbox (Movies only)
	// (Games only:)
	const playersSelect = document.getElementById('filter-players') as HTMLSelectElement | null;
	const timeSelect = document.getElementById('filter-time') as HTMLSelectElement | null;
	const weightSelect = document.getElementById('filter-weight') as HTMLSelectElement | null;
	const ownedBox = document.getElementById('filter-owned') as HTMLInputElement | null;
	const charts = [...document.querySelectorAll<HTMLElement>('.chart')];
	const ratingMin = document.getElementById('rating-min') as HTMLInputElement;
	const ratingMax = document.getElementById('rating-max') as HTMLInputElement;
	const ratingLabel = document.getElementById('rating-label')!;
	const ratingTrack = document.getElementById('rating-track')!;
	const clearButton = document.getElementById('filter-clear')!;
	const status = document.getElementById('shelf-status')!;
	const listElement = document.querySelector('.shelf-list ul')!;
	const listItems = new Map(
		[...listElement.querySelectorAll<HTMLElement>(':scope > li')].map((li) => [li.dataset.id!, li]),
	);

	function update(animate: boolean) {
		const mode = sortSelect.value as SortMode;
		const filters: Filters = {
			search: searchInput.value,
			year: yearSelect?.value ?? '',
			decade: decadeSelect.value,
			minRating: Number(ratingMin.value),
			maxRating: Number(ratingMax.value),
			genre: genreSelect?.value ?? '',
			pick: pickBox?.checked ? 'favorites' : '',
			players: playersSelect?.value ?? '',
			time: timeSelect?.value ?? '',
			weight: weightSelect?.value ?? '',
			owned: ownedBox?.checked ?? false,
		};
		const order = sortBooks(filterBooks(items, filters), mode);

		const shown = new Set(order.map((item) => item.id));
		for (const [id, li] of listItems) li.hidden = !shown.has(id);
		for (const heading of listElement.querySelectorAll(':scope > .list-group')) heading.remove();
		let group = '';
		for (const item of order) {
			// A new group: its heading first (a full-width row in the grid, so the group starts on a new line).
			const name = groupOf?.(item, mode) ?? '';
			if (name && name !== group) {
				const heading = document.createElement('li');
				heading.className = 'list-group';
				const title = document.createElement('h3');
				title.textContent = name;
				heading.append(title);
				listElement.append(heading);
			}
			group = name;
			listElement.append(listItems.get(item.id)!); // append() moves an existing element
		}

		const filtering = Boolean(
			filters.search.trim() ||
				filters.year ||
				filters.decade ||
				filters.genre ||
				filters.pick ||
				filters.players ||
				filters.time ||
				filters.weight ||
				filters.owned ||
				ratingFiltered(filters),
		);

		// The charts: mark the column of the active year / decade (the others fade). Clicking it again
		// turns the filter off: its link goes to the page with no filters while it's selected.
		for (const chart of charts) {
			const value = chart.dataset.chart === 'year' ? filters.year : filters.decade;
			let any = false;
			for (const bar of chart.querySelectorAll<HTMLAnchorElement>('a.bar')) {
				const selected = bar.dataset.key === value;
				any ||= selected;
				bar.classList.toggle('selected', selected);
				bar.href = selected ? location.pathname : bar.dataset.href!;
				bar.setAttribute('aria-current', String(selected));
			}
			chart.classList.toggle('active', any);
		}
		clearButton.hidden = !filtering;
		searchClear.hidden = !searchInput.value;
		status.textContent = !order.length
			? `No ${noun} match.`
			: filtering
				? `Showing ${order.length} of ${items.length} ${noun}`
				: `${items.length} ${noun}`;

		// Only what differs from the defaults goes in the address.
		const url = new URL(location.href);
		const param = (name: string, value: string) =>
			value ? url.searchParams.set(name, value) : url.searchParams.delete(name);
		param('sort', mode === defaultSort ? '' : mode);
		param('q', filters.search.trim());
		param('year', filters.year);
		param('decade', filters.decade);
		param('genre', filters.genre ?? '');
		param('only', filters.pick ?? '');
		param('players', filters.players ?? '');
		param('time', filters.time ?? '');
		param('weight', filters.weight ?? '');
		param('owned', filters.owned ? 'yes' : '');
		// "rating=3-5", or "rating=4" when both ends are the same.
		param(
			'rating',
			!ratingFiltered(filters)
				? ''
				: filters.minRating === filters.maxRating
					? String(filters.minRating)
					: `${filters.minRating}-${filters.maxRating}`,
		);
		history.replaceState(history.state, '', url);

		shelf.arrange(order, animate, mode);
	}

	const menus = [sortSelect, yearSelect, decadeSelect, genreSelect, pickBox, playersSelect, timeSelect, weightSelect, ownedBox];
	for (const select of menus.filter((menu) => menu !== null)) {
		select.addEventListener('change', () => {
			if (select === sortSelect && sortSelect.value === 'random') reshuffle(); // picking Random = a new shuffle
			update(true);
		});
	}

	// The rating range. While a handle is dragged ("input"), only the label and the highlighted part of
	// the track follow it; the items re-sort once it's let go ("change"), not at every step on the way.
	// The handles can't cross: pushing one past the other moves the other along.
	function showRatingRange(moved?: HTMLInputElement) {
		if (Number(ratingMin.value) > Number(ratingMax.value)) {
			if (moved === ratingMin) ratingMax.value = ratingMin.value;
			else ratingMin.value = ratingMax.value;
		}
		const low = Number(ratingMin.value);
		const high = Number(ratingMax.value);
		ratingLabel.textContent = low === 1 && high === 5 ? 'Any rating' : low === high ? `${low}★` : `${low}–${high}★`;
		// Where the handles sit along the track (0–100%), for the highlight between them (see the CSS).
		ratingTrack.style.setProperty('--low', `${((low - 1) / 4) * 100}%`);
		ratingTrack.style.setProperty('--high', `${((high - 1) / 4) * 100}%`);
		// With both handles at the far right, the lower one would sit on top and could never move back left.
		ratingMin.style.zIndex = low === 5 ? '2' : '';
	}
	for (const handle of [ratingMin, ratingMax]) {
		handle.addEventListener('input', () => showRatingRange(handle));
		handle.addEventListener('change', () => update(true));
	}
	// The search waits until you pause typing, so the shelf doesn't reshuffle on every letter.
	let typing: ReturnType<typeof setTimeout>;
	searchInput.addEventListener('input', () => {
		searchClear.hidden = !searchInput.value; // the × shows up right away, not after the pause
		clearTimeout(typing);
		typing = setTimeout(() => update(true), 400);
	});
	searchClear.addEventListener('click', () => {
		clearTimeout(typing);
		searchInput.value = '';
		searchInput.focus(); // ready to type a new search
		update(true);
	});
	clearButton.addEventListener('click', () => {
		searchInput.value = decadeSelect.value = '';
		for (const menu of [yearSelect, genreSelect, playersSelect, timeSelect, weightSelect]) if (menu) menu.value = '';
		if (pickBox) pickBox.checked = false;
		if (ownedBox) ownedBox.checked = false;
		ratingMin.value = '1';
		ratingMax.value = '5';
		showRatingRange();
		update(true);
	});

	// Set every filter from address-style parameters (?q=…&year=…&rating=…). A filter that isn't
	// mentioned goes back to its default, so this also clears whatever was set before.
	// A value a menu doesn't offer leaves it blank, so those fall back to the default too.
	function setFilters(params: URLSearchParams) {
		searchInput.value = params.get('q') ?? '';
		if (yearSelect) yearSelect.value = params.get('year') ?? '';
		decadeSelect.value = params.get('decade') ?? '';
		if (genreSelect) genreSelect.value = params.get('genre') ?? '';
		if (pickBox) pickBox.checked = params.get('only') === 'favorites';
		// (In an address a "+" means a space, so "?players=8+" typed by hand arrives as "8 ": read it as "8+".)
		if (playersSelect) playersSelect.value = (params.get('players') ?? '').replace(/ $/, '+');
		if (timeSelect) timeSelect.value = params.get('time') ?? '';
		if (weightSelect) weightSelect.value = params.get('weight') ?? '';
		if (ownedBox) ownedBox.checked = params.get('owned') === 'yes';
		// "rating=3-5" or "rating=4" (range inputs clamp anything outside 1–5 by themselves).
		const [low, high = low] = (params.get('rating') ?? '1-5').split('-');
		ratingMin.value = low;
		ratingMax.value = high;
		showRatingRange();
	}

	// Start from the address. Every control is set (to its default when the address doesn't say),
	// because the browser may have restored other choices from an earlier visit.
	const params = new URLSearchParams(location.search);
	sortSelect.value = params.get('sort') ?? defaultSort;
	if (!sortSelect.value) sortSelect.value = defaultSort; // (an unknown ?sort= leaves the menu empty)
	setFilters(params);
	update(false);

	// The stat links at the top ("read in 2026", a rating, an author…): instead of loading the page again,
	// set the filters from the link's address (clearing the others; the sort stays as it is), glide down
	// to the shelf, and shuffle once it's in view.
	for (const link of document.querySelectorAll<HTMLAnchorElement>('a[data-filter]')) {
		link.addEventListener('click', (event) => {
			event.preventDefault();
			setFilters(new URL(link.href).searchParams);
			const target = toolbar.getBoundingClientRect().top + window.scrollY - 16;
			const scroll = { y: window.scrollY };
			gsap.to(scroll, {
				y: target,
				duration: Math.min(0.8, 0.3 + Math.abs(target - scroll.y) / 3000),
				ease: 'power2.inOut',
				onUpdate: () => window.scrollTo(0, scroll.y),
				onComplete: () => update(true),
			});
		});
	}

	// Testing aid: ?slowmo=0.1 plays every animation at a tenth of its speed (to check the shuffle frame by frame).
	const slowmo = Number(params.get('slowmo'));
	if (slowmo > 0) gsap.globalTimeline.timeScale(slowmo);
}
