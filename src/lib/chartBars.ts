// The columns for the "by decade" chart (BarChart.astro), shared by Books and Movies.
// One column per decade from the first to the last, empty ones included, plus "Before 1900" at the start
// if any. decadeOf() is the same function the Decade filter uses, so the chart and the filter agree.
import { decadeOf, decadeName, OLD_BEFORE } from './shelfOrder';

// years: each item's year (published / released). verb: "Published", "Released".
export function decadeBars(years: (number | undefined)[], verb: string) {
	const perDecade = new Map<string, number>();
	for (const year of years) {
		const decade = decadeOf(year);
		if (decade) perDecade.set(decade, (perDecade.get(decade) ?? 0) + 1);
	}
	const decades = [...perDecade.keys()].filter((d) => d !== 'old').map(Number);
	if (!decades.length) return [];
	const first = Math.min(...decades);
	const keys = [
		...(perDecade.has('old') ? ['old'] : []),
		...Array.from({ length: (Math.max(...decades) - first) / 10 + 1 }, (_, i) => String(first + i * 10)),
	];
	return keys.map((decade) => ({
		key: decade,
		label: decade === 'old' ? `<${OLD_BEFORE}` : decadeName(decade),
		name: decade === 'old' ? `${verb} before ${OLD_BEFORE}` : `${verb} in the ${decadeName(decade)}`,
		count: perDecade.get(decade) ?? 0,
		href: `?decade=${decade}`,
	}));
}
