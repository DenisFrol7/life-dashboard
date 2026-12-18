import { CATALOG_PAGE_SIZE } from '../hooks/useCatalogPage'

export function CatalogLoadMore({ remaining, loading, error, onClick, className }: {
  remaining: number; loading: boolean; error: string | null; onClick: () => void; className?: string
}) {
  if (remaining <= 0) return null
  return <>
    {error && <p className="notice error" role="alert">{error}</p>}
    <button type="button" className={`secondary-button ${className ?? ''}`} disabled={loading} onClick={onClick}>
      {loading ? 'Загружаем…' : error ? 'Повторить загрузку' : `Показать ещё ${Math.min(CATALOG_PAGE_SIZE, remaining)}`}
    </button>
  </>
}
