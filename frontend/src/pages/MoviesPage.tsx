import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ChevronDown, Download, Film, Heart, Plus, Search } from 'lucide-react'
import { getMovie, getMovieCards, type LibraryStatus, type Movie } from '../api/movies'
import { ErrorState, LoadingState } from '../components/AsyncState'
import { CatalogLoadMore } from '../components/CatalogLoadMore'
import { useToast } from '../components/ToastContext'
import { useLatestRequest } from '../hooks/useLatestRequest'
import { useCatalogPage } from '../hooks/useCatalogPage'
import { getApiErrorMessage } from '../api/client'
import { MovieForm } from '../components/MovieForm'
import { KinopoiskRatingsDialog } from '../components/KinopoiskRatingsDialog'
import './MoviesPage.css'

const statusLabels: Record<LibraryStatus, string> = { NOT_STARTED: 'Не начато', PLANNED: 'В планах', IN_PROGRESS: 'Смотрю', COMPLETED: 'Просмотрено', PAUSED: 'На паузе', DROPPED: 'Брошено' }
const formatDuration = (minutes: number | null) => minutes == null ? null : `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`

export function MoviesPage() {
  const requests = useLatestRequest()
  const { showToast } = useToast()
  const [editing, setEditing] = useState<Movie | 'new' | null>(null)
  const [importing, setImporting] = useState(false)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<LibraryStatus | ''>('')
  const [openingId, setOpeningId] = useState<number | null>(null)
  const [statisticsExpanded, setStatisticsExpanded] = useState(false)
  const catalogRef = useRef<HTMLDivElement>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const importButtonRef = useRef<HTMLButtonElement>(null)
  const formTriggerRef = useRef<HTMLButtonElement | null>(null)
  const formMovieIdRef = useRef<number | null>(null)
  const focusAfterFormRef = useRef(false)

  const fetchPage = useCallback((offset: number, limit: number) => getMovieCards(offset, limit, query, status), [query, status])
  const { items: movies, statistics, total: totalItems, loading, loadingMore, error, moreError, load } = useCatalogPage(fetchPage, 'Не удалось загрузить фильмы')
  const cancelOpening = () => { requests.invalidate(); setOpeningId(null) }
  const changeFilters = (nextQuery: string, nextStatus: LibraryStatus | '') => {
    if (nextQuery === query && nextStatus === status) return
    cancelOpening()
    setQuery(nextQuery)
    setStatus(nextStatus)
  }
  const filtered = Boolean(query.trim() || status)
  const openForm = (movie: number | 'new', trigger: HTMLButtonElement) => {
    formTriggerRef.current = trigger
    formMovieIdRef.current = movie === 'new' ? null : movie
    if (movie === 'new') {
      cancelOpening()
      setEditing(movie)
      return
    }
    void requests.run(() => getMovie(movie), {
      onStart: () => setOpeningId(movie),
      onSuccess: setEditing,
      onError: reason => showToast(getApiErrorMessage(reason, 'Не удалось открыть фильм'), 'error'),
      onFinish: () => setOpeningId(null),
    })
  }
  const savedForm = () => { focusAfterFormRef.current = true; setEditing(null); void load() }
  useEffect(() => {
    if (!focusAfterFormRef.current || loading || editing) return
    focusAfterFormRef.current = false
    const cardLink = formMovieIdRef.current == null ? null : catalogRef.current?.querySelector<HTMLAnchorElement>(`[data-movie-id="${formMovieIdRef.current}"] h3 a`)
    const trigger = formTriggerRef.current?.isConnected ? formTriggerRef.current : cardLink ?? addButtonRef.current
    trigger?.focus({ preventScroll: true })
  }, [loading, editing])

  return <div ref={catalogRef} className="movie-catalog-page">
    <section className="movies-catalog-toolbar" aria-label="Управление каталогом фильмов">
      <div className="movies-catalog-status-tabs" role="group" aria-label="Статус фильмов">{([['', 'Все'], ['PLANNED', 'В планах'], ['COMPLETED', 'Просмотрено']] as const).map(([value, label]) => <button type="button" key={value || 'all'} aria-pressed={status === value} onClick={() => changeFilters(query, value)}>{label}</button>)}</div>
      <div className="movies-catalog-search"><Search aria-hidden="true" /><input type="search" aria-label="Найти фильм" value={query} onChange={event => changeFilters(event.target.value, status)} placeholder="Найти фильм" /></div>
      <div className="movies-catalog-actions"><button type="button" className="secondary-button icon-button" ref={importButtonRef} onClick={() => { cancelOpening(); setImporting(true) }}><Download aria-hidden="true" />Импорт оценок</button><button type="button" ref={addButtonRef} className="primary-button icon-button" onClick={event => openForm('new', event.currentTarget)}><Plus aria-hidden="true" />Добавить фильм</button></div>
    </section>
    <section className="movies-catalog-layout">
      <div className="movies-catalog-main">
        <div className="movies-catalog-heading"><h2>Каталог</h2><output aria-live="polite" aria-atomic="true">{loading ? 'Загружаем фильмы…' : error ? 'Фильмы не загружены' : `Показано: ${movies.length} из ${totalItems}`}</output></div>
        {loading ? <LoadingState message="Загружаем фильмы…" /> : error ? <ErrorState title="Не удалось загрузить фильмы" message={error} onRetry={() => void load()} /> : movies.length === 0 ? <div className="movies-catalog-empty"><Film aria-hidden="true" /><h2>{filtered ? 'Фильмов не найдено' : 'Каталог пока пуст'}</h2><p>{filtered ? 'Попробуйте изменить поиск или статус.' : 'Добавьте первый фильм или импортируйте оценки.'}</p>{filtered && <button type="button" className="secondary-button" onClick={() => changeFilters('', '')}>Сбросить фильтры</button>}</div> : <>
          <section className="movies-catalog-grid" aria-label="Фильмы">{movies.map(movie => {
            return <article className="movies-catalog-card" data-movie-id={movie.id} key={movie.id}>
              <Link className="movies-catalog-cover" to={`/movies/${movie.id}`} aria-label={`Открыть фильм: ${movie.title}`}>
                <span className="movies-catalog-cover-letter" aria-hidden="true">{movie.title.slice(0, 1)}</span>
                {movie.coverUrl && <img key={movie.coverUrl} src={movie.coverUrl} loading="lazy" decoding="async" alt="" onError={event => { event.currentTarget.hidden = true }} />}
                {movie.favorite && <span className="movies-catalog-favorite" role="img" aria-label="В избранном"><Heart aria-hidden="true" /></span>}
              </Link>
              <div className="movies-catalog-copy">
                <h3><Link to={`/movies/${movie.id}`}>{movie.title}</Link></h3>
                {movie.originalTitle && <p className="movies-catalog-original">{movie.originalTitle}</p>}
                <div className="movies-catalog-meta"><span>{movie.releaseYear ?? 'Год неизвестен'}</span>{movie.durationMinutes != null && <span>{formatDuration(movie.durationMinutes)}</span>}</div>
                {movie.genre && <p className="movies-catalog-genre">{movie.genre}</p>}
                <span className="movies-catalog-format">{movie.format === 'ANIMATION' ? 'Мультфильм' : 'Фильм'}</span>
              </div>
              <div className="movies-catalog-personal">
                <span className={`movies-catalog-status ${movie.userStatus?.toLowerCase() ?? 'not_started'}`}>{movie.userStatus ? statusLabels[movie.userStatus] : 'Не в библиотеке'}</span>
                {movie.userStatus ? <strong className="movies-catalog-rating" data-rated={movie.rating != null} aria-label={movie.rating != null ? `Моя оценка: ${movie.rating} из 10` : 'Без оценки'}>{movie.rating != null ? `${movie.rating}/10` : 'Без оценки'}</strong> : <button type="button" className="movies-catalog-add-library" disabled={openingId === movie.id} aria-label={`Добавить в библиотеку: ${movie.title}`} onClick={event => openForm(movie.id, event.currentTarget)}><Plus aria-hidden="true" />В библиотеку</button>}
              </div>
            </article>
          })}</section>
          <CatalogLoadMore remaining={totalItems - movies.length} loading={loadingMore} error={moreError} onClick={() => void load(true)} className="movies-catalog-load-more" />
        </>}
      </div>
      <aside className="movies-catalog-statistics" aria-label="Общая статистика фильмов">
        <p className="eyebrow">Весь каталог</p><h2>Фильмы <span>{statistics?.totalMovies ?? '—'}</span></h2>
        <button type="button" className="movies-catalog-statistics-toggle" aria-expanded={statisticsExpanded} aria-controls="movies-catalog-statistics-details" onClick={() => setStatisticsExpanded(expanded => !expanded)}>Общая статистика<ChevronDown aria-hidden="true" /></button>
        <dl id="movies-catalog-statistics-details" data-expanded={statisticsExpanded}>{([['Количество фильмов', statistics?.totalMovies], ['В библиотеке', statistics?.inLibrary], ['Просмотрено', statistics?.completed], ['В планах', statistics?.planned], ['Фильмы', statistics?.liveAction], ['Мультфильмы', statistics?.animation]] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>
      </aside>
    </section>
    {editing && <MovieForm movie={editing === 'new' ? undefined : editing} existingMovieIds={movies.map((item) => item.id)} returnFocusTo={formTriggerRef.current} onClose={() => setEditing(null)} onSaved={savedForm} />}
    {importing && <KinopoiskRatingsDialog returnFocusTo={importButtonRef.current} onClose={() => setImporting(false)} onImported={() => { void load() }} />}
  </div>
}
