import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ChevronDown, Heart, Plus, Search, Tv, Upload } from 'lucide-react'
import { getAnimeCatalogPage, getAnimeDetails, type AnimeDetails } from '../api/anime'
import type { LibraryStatus, ReleaseStatus } from '../api/movies'
import { getApiErrorMessage } from '../api/client'
import { ErrorState, LoadingState } from '../components/AsyncState'
import { CatalogLoadMore } from '../components/CatalogLoadMore'
import { useLatestRequest } from '../hooks/useLatestRequest'
import { useCatalogPage } from '../hooks/useCatalogPage'
import { AnimeForm } from '../components/AnimeForm'
import { ShikimoriImportDialog } from '../components/ShikimoriImportDialog'
import './AnimePage.css'

const statusLabels: Record<LibraryStatus, string> = { NOT_STARTED: 'Не начато', PLANNED: 'В планах', IN_PROGRESS: 'Смотрю', COMPLETED: 'Просмотрено', PAUSED: 'На паузе', DROPPED: 'Брошено' }
const releaseLabels: Record<ReleaseStatus, string> = { ANNOUNCED: 'Анонсировано', ONGOING: 'Выходит', RELEASED: 'Вышло', ENDED: 'Завершено', CANCELLED: 'Отменено' }
const formatSeasonCount = (count: number) => {
  const lastTwo = count % 100, last = count % 10
  return `${count} ${lastTwo >= 11 && lastTwo <= 14 ? 'сезонов' : last === 1 ? 'сезон' : last >= 2 && last <= 4 ? 'сезона' : 'сезонов'}`
}

export function AnimePage() {
  const editRequests = useLatestRequest()
  const [editing, setEditing] = useState<AnimeDetails | 'new' | null>(null)
  const [importing, setImporting] = useState(false)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<LibraryStatus | ''>('')
  const [openingId, setOpeningId] = useState<number | null>(null)
  const [openError, setOpenError] = useState<{ id: number; message: string } | null>(null)
  const [statisticsExpanded, setStatisticsExpanded] = useState(false)
  const pageRef = useRef<HTMLDivElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const importRef = useRef<HTMLButtonElement>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const focusTargetRef = useRef<'new' | 'import' | number>('new')
  const focusAfterDialogRef = useRef(false)
  const openingIdRef = useRef<number | null>(null)
  const openErrorRef = useRef<HTMLDivElement>(null)

  const fetchPage = useCallback((offset: number, limit: number) => getAnimeCatalogPage(offset, limit, query, status), [query, status])
  const { items: visible, statistics, total, loading, loadingMore, error, moreError, load } = useCatalogPage(fetchPage, 'Не удалось загрузить аниме')
  useEffect(() => {
    if (!focusAfterDialogRef.current || loading || editing || importing) return
    focusAfterDialogRef.current = false
    const target = focusTargetRef.current
    const fallback = target === 'import' ? importRef.current : target === 'new' ? addRef.current : pageRef.current?.querySelector<HTMLAnchorElement>(`[data-anime-id="${target}"] h3 a`) ?? addRef.current
    const trigger = triggerRef.current?.isConnected ? triggerRef.current : fallback
    trigger?.focus({ preventScroll: true })
  }, [loading, editing, importing])
  useEffect(() => {
    if (openError) { openErrorRef.current?.scrollIntoView({ block: 'nearest' }); openErrorRef.current?.focus({ preventScroll: true }) }
  }, [openError])
  const cancelOpening = () => {
    editRequests.invalidate()
    openingIdRef.current = null
    setOpeningId(null)
    setOpenError(null)
  }
  const captureTrigger = (trigger: HTMLButtonElement, target: 'new' | 'import' | number) => { triggerRef.current = trigger; focusTargetRef.current = target }
  const openNew = (trigger: HTMLButtonElement) => { cancelOpening(); captureTrigger(trigger, 'new'); setEditing('new') }
  const openImport = (trigger: HTMLButtonElement) => { cancelOpening(); captureTrigger(trigger, 'import'); setImporting(true) }
  const openEdit = async (id: number, trigger: HTMLButtonElement) => {
    if (editing || importing || openingIdRef.current === id) return
    captureTrigger(trigger, id)
    await editRequests.run(() => getAnimeDetails(id), {
      onStart: () => { openingIdRef.current = id; setOpeningId(id); setOpenError(null) },
      onSuccess: setEditing,
      onError: reason => setOpenError({ id, message: getApiErrorMessage(reason, 'Не удалось открыть аниме') }),
      onFinish: () => { openingIdRef.current = null; setOpeningId(null) },
    })
  }
  const finishDialog = (refresh = false) => {
    cancelOpening()
    focusAfterDialogRef.current = true
    setEditing(null); setImporting(false)
    if (refresh) void load()
  }
  const changeFilters = (nextQuery: string, nextStatus: LibraryStatus | '') => {
    if (nextQuery === query && nextStatus === status) return
    cancelOpening()
    setQuery(nextQuery); setStatus(nextStatus)
  }
  const watchedMinutes = statistics?.watchedMinutes ?? 0
  const watchTime = `${Math.floor(watchedMinutes / 60)} ч ${watchedMinutes % 60} мин`
  const filtered = Boolean(query.trim() || status)

  return <div ref={pageRef} className="anime-library-page">
    <section className="anime-catalog-toolbar" aria-label="Управление каталогом аниме">
      <div className="anime-catalog-tabs" role="group" aria-label="Статус аниме">{([['', 'Все'], ['IN_PROGRESS', 'Смотрю'], ['PLANNED', 'В планах'], ['COMPLETED', 'Просмотрено'], ['PAUSED', 'На паузе'], ['DROPPED', 'Брошено']] as const).map(([value, label]) => <button type="button" key={value || 'all'} aria-pressed={status === value} onClick={() => changeFilters(query, value)}>{label}</button>)}</div>
      <div className="anime-catalog-search"><Search aria-hidden="true" /><input type="search" aria-label="Найти аниме" value={query} onChange={event => changeFilters(event.target.value, status)} placeholder="Найти аниме" /></div>
      <div className="anime-catalog-actions"><button ref={importRef} type="button" className="secondary-button icon-button" onClick={event => openImport(event.currentTarget)}><Upload aria-hidden="true" />Импорт Shikimori</button><button ref={addRef} type="button" className="primary-button icon-button" onClick={event => openNew(event.currentTarget)}><Plus aria-hidden="true" />Добавить аниме</button></div>
    </section>
    <section className="anime-catalog-layout">
      <div className="anime-catalog-main">
        {openError && <div ref={openErrorRef} className="anime-catalog-notice" tabIndex={-1} role="alert"><strong>Не удалось открыть аниме</strong><span>{openError.message}</span><button type="button" className="secondary-button" onClick={event => void openEdit(openError.id, event.currentTarget)}>Повторить открытие</button></div>}
        {openingId != null && <p className="anime-catalog-notice" role="status">Открываем сведения об аниме…</p>}
        <div className="anime-catalog-heading"><h2>Каталог</h2><output aria-live="polite" aria-atomic="true">{loading ? 'Загружаем аниме…' : error ? 'Аниме не загружено' : `Показано: ${visible.length} из ${total}`}</output></div>
        {loading ? <LoadingState message="Загружаем аниме…" /> : error ? <ErrorState title="Не удалось загрузить аниме" message={error} onRetry={() => void load()} /> : visible.length === 0 ? <div className="anime-catalog-empty"><Tv aria-hidden="true" /><h2>{filtered ? 'Аниме не найдено' : 'Каталог пока пуст'}</h2><p>{filtered ? 'Попробуйте изменить поиск или статус.' : 'Добавьте первый многосерийный тайтл или импортируйте данные Shikimori.'}</p>{filtered && <button type="button" className="secondary-button" onClick={() => changeFilters('', '')}>Сбросить фильтры</button>}</div> : <section className="anime-catalog-grid" aria-label="Аниме">{visible.map(item => {
          const watched = item.watchedEpisodeCount ?? 0, total = item.episodeCount ?? 0
          const percent = total ? Math.min(100, Math.max(0, watched / total * 100)) : 0
          const progressText = total ? `${watched} из ${total} эпизодов` : 'Эпизоды не добавлены'
          return <article className="anime-catalog-card" data-anime-id={item.id} key={item.id}>
            <Link className="anime-catalog-cover" to={`/anime/${item.id}`} aria-label={`Открыть аниме: ${item.title}`}><span className="anime-catalog-cover-letter" aria-hidden="true">{item.title.slice(0, 1)}</span>{item.coverUrl && <img key={item.coverUrl} src={item.coverUrl} alt="" loading="lazy" decoding="async" onError={event => { event.currentTarget.hidden = true }} />}{item.favorite && <span className="anime-catalog-favorite" role="img" aria-label="В избранном"><Heart aria-hidden="true" /></span>}<span className="anime-catalog-release">{releaseLabels[item.releaseStatus]}</span></Link>
            <div className="anime-catalog-copy"><h3><Link to={`/anime/${item.id}`}>{item.title}</Link></h3>{item.originalTitle && <p className="anime-catalog-original">{item.originalTitle}</p>}<div className="anime-catalog-meta"><span>{item.releaseYear ?? 'Год неизвестен'}</span><span>{formatSeasonCount(item.seasonCount ?? 0)}</span></div><div className="anime-catalog-progress"><span>{progressText}</span><div role="progressbar" aria-label={`Просмотрено эпизодов: ${item.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} aria-valuetext={total ? `Просмотрено ${watched} из ${total} эпизодов` : progressText}><span style={{ width: `${percent}%` }} /></div></div></div>
            <div className="anime-catalog-personal"><span className={`anime-catalog-status ${item.userStatus?.toLowerCase() ?? 'not_started'}`}>{item.userStatus ? statusLabels[item.userStatus] : 'Не в библиотеке'}</span>{item.userStatus ? <strong className="anime-catalog-rating" data-rated={item.rating != null} aria-label={item.rating != null ? `Моя оценка: ${item.rating} из 10` : 'Без оценки'}>{item.rating != null ? `${item.rating}/10` : 'Без оценки'}</strong> : <button type="button" className="anime-catalog-add-library" disabled={openingId === item.id} aria-busy={openingId === item.id} aria-label={`Добавить в библиотеку: ${item.title}`} onClick={event => void openEdit(item.id, event.currentTarget)}><Plus aria-hidden="true" />{openingId === item.id ? 'Загружаем…' : 'В библиотеку'}</button>}</div>
          </article>
        })}</section>}
        {!loading && !error && <CatalogLoadMore remaining={total - visible.length} loading={loadingMore} error={moreError} onClick={() => void load(true)} />}
      </div>
      <aside className="anime-catalog-statistics" aria-label="Общая статистика аниме"><p className="eyebrow">Весь каталог</p><h2>Аниме <span>{statistics?.total ?? '—'}</span></h2><button type="button" className="anime-catalog-statistics-toggle" aria-expanded={statisticsExpanded} aria-controls="anime-catalog-statistics-details" onClick={() => setStatisticsExpanded(expanded => !expanded)}>Общая статистика<ChevronDown aria-hidden="true" /></button>
        <div id="anime-catalog-statistics-details" className="anime-catalog-statistics-details" data-expanded={statisticsExpanded}><dl>{([
          ['Количество аниме', statistics?.total], ['Просмотрено', statistics?.completed], ['Смотрю', statistics?.inProgress], ['В планах', statistics?.planned], ['На паузе', statistics?.paused], ['Брошено', statistics?.dropped], ['Просмотрено эпизодов', statistics?.watchedEpisodeCount], ['Общее время', statistics && watchTime],
        ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl></div>
      </aside>
    </section>
    {editing && <AnimeForm returnFocusTo={triggerRef.current} anime={editing === 'new' ? undefined : editing} onClose={() => finishDialog()} onSaved={() => finishDialog(true)} />}
    {importing && <ShikimoriImportDialog returnFocusTo={importRef.current} onClose={() => finishDialog()} onChanged={() => { void load() }} />}
  </div>
}
