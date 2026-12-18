import { useCallback, useEffect, useRef, useState } from 'react'
import type { CatalogPage } from '../api/catalog'
import { getApiErrorMessage } from '../api/client'
import { useLatestRequest } from './useLatestRequest'
import { fetchCatalogWindow } from '../utils/catalogPaging'

export const CATALOG_PAGE_SIZE = 50

export function useCatalogPage<T extends { id: number }, S>(
  fetchPage: (offset: number, limit: number) => Promise<CatalogPage<T, S>>,
  errorMessage: string,
  initialCount?: number,
) {
  const requests = useLatestRequest()
  const [items, setItems] = useState<T[]>([])
  const [statistics, setStatistics] = useState<S>()
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [moreError, setMoreError] = useState<string | null>(null)
  const count = useRef(initialCount ?? CATALOG_PAGE_SIZE)
  const offset = useRef(0)
  const fetching = useRef(false)

  const load = useCallback(async (append = false) => {
    if (append && fetching.current) return
    const start = append ? offset.current : 0
    const limit = append ? CATALOG_PAGE_SIZE : count.current
    fetching.current = true
    await requests.run(current => fetchCatalogWindow(fetchPage, start, limit, current), {
      onStart: () => {
        if (append) setLoadingMore(true)
        else {
          setLoading(true)
          setLoadingMore(false)
        }
        setError(null)
        setMoreError(null)
      },
      onSuccess: page => {
        offset.current = start + page.items.length
        if (append && initialCount !== undefined) count.current = Math.max(CATALOG_PAGE_SIZE, offset.current)
        setItems(previous => [...new Map([...(append ? previous : []), ...page.items].map(item => [item.id, item])).values()])
        setStatistics(page.statistics)
        setTotal(page.totalItems)
      },
      onError: reason => {
        const message = getApiErrorMessage(reason, errorMessage)
        if (append) setMoreError(message)
        else setError(message)
      },
      onFinish: () => {
        fetching.current = false
        setLoading(false)
        setLoadingMore(false)
      },
    })
  }, [errorMessage, fetchPage, initialCount, requests])

  useEffect(() => {
    void load()
    return () => requests.invalidate()
  }, [load, requests])

  const reset = () => {
    count.current = CATALOG_PAGE_SIZE
    requests.invalidate()
    setLoading(true)
    setLoadingMore(false)
  }

  return { items, statistics, total, loading, loadingMore, error, moreError, load, reset }
}
