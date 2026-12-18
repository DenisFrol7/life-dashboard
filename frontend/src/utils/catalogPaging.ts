import type { CatalogPage } from '../api/catalog'

export async function fetchCatalogWindow<T, S>(
  fetchPage: (offset: number, limit: number) => Promise<CatalogPage<T, S>>,
  offset: number,
  count: number,
  isCurrent: () => boolean,
) {
  const first = await fetchPage(offset, Math.min(count, 100))
  const items = [...first.items]
  const end = Math.min(offset + count, first.totalItems)
  while (isCurrent() && items.length > 0 && offset + items.length < end) {
    const nextOffset = offset + items.length
    const next = await fetchPage(nextOffset, Math.min(100, end - nextOffset))
    if (!next.items.length) break
    items.push(...next.items)
  }
  return { ...first, items }
}
