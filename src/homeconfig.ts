/** Stable ids across languages. Catalog ids follow homeRows in api/tmdb.ts. */
export const catalogIds = ['trending', 'cinema', 'watchMovies', 'watchSeries', 'popular', 'topSeries', 'topMovies'];
export const homeIds = ['updates', 'history', ...catalogIds, 'similar'];

export function layout(raw: string) {
  const [order, hidden = ''] = raw.split('|');
  const ids = [...new Set([...order.split(','), ...homeIds])].filter(id => homeIds.includes(id));
  const off = new Set(hidden.split(',').filter(id => homeIds.includes(id)));
  // Personal rows may all be empty on a new device.
  if (catalogIds.every(id => off.has(id))) off.delete('trending');
  return { ids, off };
}

/** `memory` in GB. A device sold with 2 GB reports 1.7–1.95 and is not a weak one: a Mi TV runs the full quality. */
export function lowPower(mode: string, memory?: number, cores?: number) {
  return mode === 'eco' || (mode !== 'quality' && ((!!memory && memory <= 1.5) || (!!cores && cores <= 2)));
}
