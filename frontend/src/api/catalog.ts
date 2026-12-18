import type { LibraryStatus } from './movies'

export type CatalogPage<T, S = never> = { items: T[]; totalItems: number; statistics?: S }

export function catalogParams(offset: number, limit: number, query: string, status: LibraryStatus | '') {
  const params = new URLSearchParams({ offset: String(offset), limit: String(limit) })
  if (query.trim()) params.set('query', query.trim())
  if (status) params.set('status', status)
  return params
}
