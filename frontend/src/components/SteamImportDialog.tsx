import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { importSteamGames, prepareSteamImport, previewSteamImport, type SteamImportMatch, type SteamImportPreview, type SteamImportSelection } from '../api/games'
import { getApiErrorMessage } from '../api/client'
import { useLatestRequest } from '../hooks/useLatestRequest'
import { useFormMutation } from '../hooks/useFormMutation'
import { MovieDialog } from './MovieDialog'
import { LoadingState } from './AsyncState'
import { useToast } from './ToastContext'
import './SteamImportDialog.css'

const PAGE_SIZE = 50
const matchLabels: Record<SteamImportMatch, string> = { ALREADY_IMPORTED: 'Уже в библиотеке', MATCHED: 'Найдена карточка', REVIEW: 'Нужно проверить', NEW: 'Новая игра' }
const formatPlaytime = (minutes: number) => minutes <= 0 ? 'Не запускалась' : minutes >= 60 ? `${Math.floor(minutes / 60)} ч ${minutes % 60} мин` : `${minutes} мин`
type Resolution = NonNullable<SteamImportSelection['resolution']>

export function SteamImportDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const { showToast } = useToast()
  const [trigger] = useState(() => document.activeElement instanceof HTMLElement ? document.activeElement : null)
  const [preview, setPreview] = useState<SteamImportPreview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [filter, setFilter] = useState<SteamImportMatch | ''>('')
  const [query, setQuery] = useState('')
  const [excluded, setExcluded] = useState<Set<number>>(new Set())
  const [resolutions, setResolutions] = useState<Record<number, Resolution>>({})
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [reviewFocusVersion, setReviewFocusVersion] = useState(0)
  const [progress, setProgress] = useState<{ completed: number; total: number } | null>(null)
  const [creatingBackup, setCreatingBackup] = useState(false)
  const requests = useLatestRequest()
  const mutations = useFormMutation()
  const { pending } = mutations
  const activeRef = useRef(true)
  const changedRef = useRef(false)
  const errorRef = useRef<HTMLDivElement>(null)
  const importErrorRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const restoreRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const focusRowRef = useRef<number | null>(null)
  const focusReviewRef = useRef(false)
  const focusSearchRef = useRef(false)

  const loadPreview = useCallback(() => requests.run(previewSteamImport, {
    onStart: () => { setLoading(true); setError(null); setPreview(null) },
    onSuccess: data => {
      setPreview(data); setExcluded(new Set()); setVisibleCount(PAGE_SIZE)
      setResolutions(Object.fromEntries(data.games.filter(game => game.match === 'MATCHED').map(game => [game.appId, 'SUGGESTED_MATCH' as const])))
    },
    onError: reason => setError(getApiErrorMessage(reason, 'Не удалось загрузить библиотеку Steam')),
    onFinish: () => setLoading(false),
  }), [requests])
  useEffect(() => { activeRef.current = true; void loadPreview(); return () => { activeRef.current = false; requests.invalidate() } }, [loadPreview, requests])
  useEffect(() => { if (error) { errorRef.current?.scrollIntoView({ block: 'nearest' }); errorRef.current?.focus({ preventScroll: true }) } }, [error])
  useEffect(() => { if (importError) { importErrorRef.current?.scrollIntoView({ block: 'nearest' }); importErrorRef.current?.focus({ preventScroll: true }) } }, [importError])

  const included = useMemo(() => preview?.games.filter(game => !excluded.has(game.appId)) ?? [], [preview, excluded])
  const summary = useMemo(() => ({
    total: included.length, playtime: included.reduce((sum, game) => sum + game.playtimeMinutes, 0),
    already: included.filter(game => game.match === 'ALREADY_IMPORTED').length,
    matched: included.filter(game => game.match === 'MATCHED').length,
    review: included.filter(game => game.match === 'REVIEW').length,
    fresh: included.filter(game => game.match === 'NEW').length,
  }), [included])
  const selected = included.filter(game => game.match !== 'ALREADY_IMPORTED')
  const unresolved = selected.filter(game => game.match === 'REVIEW' && resolutions[game.appId] == null)
  const filtered = useMemo(() => {
    const text = query.trim().toLocaleLowerCase('ru-RU')
    return included.filter(game => (!filter || game.match === filter) && (!text || game.title.toLocaleLowerCase('ru-RU').includes(text) || game.matchedContentTitle?.toLocaleLowerCase('ru-RU').includes(text)))
  }, [included, filter, query])
  const visible = filtered.slice(0, visibleCount)
  useEffect(() => {
    if (focusRowRef.current != null) {
      const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('[data-import-exclude]')
      const target = buttons?.[Math.min(focusRowRef.current, buttons.length - 1)] ?? restoreRef.current ?? searchRef.current
      focusRowRef.current = null; target?.focus({ preventScroll: true })
    }
    if (focusSearchRef.current) { focusSearchRef.current = false; searchRef.current?.focus({ preventScroll: true }) }
    if (focusReviewRef.current) {
      focusReviewRef.current = false
      listRef.current?.querySelector<HTMLSelectElement>('select[data-unresolved="true"]')?.focus()
    }
  }, [excluded, filter, query, visibleCount, reviewFocusVersion])

  const close = () => {
    if (pending) return
    requests.dispose(); mutations.dispose(); activeRef.current = false
    if (changedRef.current) onImported(); else onClose()
  }
  const excludeGame = (appId: number) => {
    if (pending) return
    focusRowRef.current = visible.findIndex(game => game.appId === appId)
    setExcluded(current => new Set([...current, appId]))
  }
  const showReviews = () => {
    const firstUnresolved = included.filter(game => game.match === 'REVIEW').findIndex(game => !resolutions[game.appId])
    focusReviewRef.current = true
    setFilter('REVIEW'); setQuery(''); setVisibleCount(Math.max(PAGE_SIZE, Math.ceil((firstUnresolved + 1) / PAGE_SIZE) * PAGE_SIZE))
    setReviewFocusVersion(version => version + 1)
  }
  const runImport = async (event: FormEvent) => {
    event.preventDefault()
    if (pending || loading || error || !preview || !selected.length || unresolved.length) return
    let processed = 0
    const selections: SteamImportSelection[] = selected.map(game => ({ appId: game.appId, ...(game.match === 'MATCHED' || game.match === 'REVIEW' ? { resolution: resolutions[game.appId] } : {}) }))
    await mutations.run('save', async () => {
      if (!window.confirm(`Импортировать ${selections.length} игр? Перед импортом создадим резервную копию. Данные и горизонтальные обложки загрузятся из RAWG, вертикальные — из SteamGridDB.`)) return null
      setCreatingBackup(true); setImportError(null); setProgress({ completed: 0, total: selections.length })
      try {
        const preparation = await prepareSteamImport(selections.map(game => game.appId))
        if (activeRef.current) setCreatingBackup(false)
        const total = { imported: 0, rawg: 0, covers: 0 }
        for (let offset = 0; offset < selections.length; offset += 5) {
          const batch = selections.slice(offset, offset + 5)
          const result = await importSteamGames(preparation.backupToken, batch)
          changedRef.current = true
          total.imported += result.imported; total.rawg += result.rawgEnriched; total.covers += result.steamGridDbCovers
          processed = Math.min(offset + batch.length, selections.length)
          if (activeRef.current) {
            setProgress({ completed: processed, total: selections.length })
            const completedIds = new Set(batch.map(game => game.appId))
            setPreview(current => current ? { ...current, games: current.games.map(game => completedIds.has(game.appId) ? { ...game, match: 'ALREADY_IMPORTED' } : game) } : null)
          }
        }
        return total
      } finally { if (activeRef.current) setCreatingBackup(false) }
    }, {
      onSuccess: total => { if (total) { showToast(`Импортировано: ${total.imported}. RAWG: ${total.rawg}, SteamGridDB: ${total.covers}. Бэкап создан.`); onImported() } },
      onError: reason => setImportError(`${getApiErrorMessage(reason, 'Не удалось импортировать библиотеку Steam')}${processed ? ` Обработано: ${processed} из ${selections.length}.` : ''}`),
    })
  }

  return <MovieDialog title="Импорт из Steam" eyebrow="Библиотека игр" wide returnFocusTo={trigger} closeDisabled={pending} onClose={close} onSubmit={event => void runImport(event)} actions={<>
    {preview && <div className="steam-library-import-footer" role="status" aria-live="polite">
      <span>{pending ? creatingBackup ? 'Создаём резервную копию…' : `Обработано: ${progress?.completed ?? 0} из ${progress?.total ?? selected.length}` : unresolved.length ? `Нужно проверить: ${unresolved.length}` : `Выбрано к импорту: ${selected.length}`}</span>
      {pending && progress && <progress max={progress.total} value={progress.completed} aria-label="Ход импорта Steam" />}
    </div>}
    <button type="button" className="secondary-button" disabled={pending} onClick={close}>Закрыть</button>
    <button type="submit" className="primary-button" disabled={pending || loading || Boolean(error) || !selected.length || unresolved.length > 0}>{pending ? 'Импортируем…' : 'Импортировать'}</button>
  </>}>
    <div className="steam-library-import">
      {loading && <LoadingState message="Загружаем библиотеку Steam…" compact />}
      {error && <div ref={errorRef} tabIndex={-1} className="steam-library-import-error" role="alert"><strong>Не удалось получить библиотеку</strong><p>{error}</p><button type="button" className="secondary-button" onClick={() => void loadPreview()}>Повторить</button></div>}
      {importError && <div ref={importErrorRef} tabIndex={-1} className="steam-library-import-error" role="alert"><strong>Импорт не завершён</strong><p>{importError}</p><p>Успешно обработанные игры отмечены как добавленные. Проверьте выбор и повторите импорт оставшихся.</p></div>}
      {preview && <>
        <p className="steam-library-import-profile">Профиль <strong>{preview.profileName}</strong> · {summary.total} из {preview.totalGames} игр · {Math.round(summary.playtime / 60).toLocaleString('ru-RU')} ч</p>
        <p className="steam-library-import-hint">Перед импортом создаётся резервная копия. Steam передаёт библиотеку и игровое время, RAWG — данные об играх, SteamGridDB — вертикальные обложки.</p>
        <dl className="steam-library-import-summary">{([['Всего', summary.total], ['Уже добавлены', summary.already], ['Совпадения', summary.matched], ['Проверить', summary.review], ['Новые', summary.fresh]] as const).map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
        <fieldset className="steam-library-import-fields" disabled={pending} aria-label="Выбор игр Steam">
          <div className="steam-library-import-tabs" role="group" aria-label="Фильтр игр">{([['', 'Все'], ['ALREADY_IMPORTED', 'Добавлены'], ['MATCHED', 'Совпадения'], ['REVIEW', 'Проверить'], ['NEW', 'Новые']] as const).map(([value, label]) => <button type="button" key={value || 'all'} aria-pressed={filter === value} onClick={() => { setFilter(value); setVisibleCount(PAGE_SIZE) }}>{label}</button>)}</div>
          <label>Найти в предпросмотре<input ref={searchRef} type="search" value={query} onChange={event => { setQuery(event.target.value); setVisibleCount(PAGE_SIZE) }} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} placeholder="Название игры или карточки каталога" /></label>
          {unresolved.length > 0 && <div className="steam-library-import-review"><p>Выберите действие для игр со статусом «Нужно проверить»: {unresolved.length}.</p><button type="button" className="secondary-button" onClick={showReviews}>Проверить совпадения</button></div>}
          <div className="steam-library-import-list-heading"><p>Показано: {visible.length} из {filtered.length}</p>{excluded.size > 0 && <button ref={restoreRef} type="button" className="secondary-button" onClick={() => { focusSearchRef.current = true; setExcluded(new Set()); setVisibleCount(PAGE_SIZE) }}>Вернуть исключённые ({excluded.size})</button>}</div>
          {visible.length ? <ul ref={listRef} className="steam-library-import-list" aria-label="Игры Steam">{visible.map(game => <li key={game.appId} data-app-id={game.appId}>
            <span className="steam-library-import-icon" aria-hidden="true">{game.title.slice(0, 1)}{game.iconUrl && <img src={game.iconUrl} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true }} />}</span>
            <div className="steam-library-import-info"><a href={`https://store.steampowered.com/app/${game.appId}`} target="_blank" rel="noreferrer">{game.title}</a><p>App ID {game.appId} · {formatPlaytime(game.playtimeMinutes)}{game.lastPlayedAt ? ` · запускалась ${new Intl.DateTimeFormat('ru-RU').format(new Date(game.lastPlayedAt))}` : ''}</p>{game.matchedContentTitle && <p className="steam-library-import-catalog">В каталоге: {game.matchedContentTitle}</p>}</div>
            <div className="steam-library-import-actions">
              {(game.match === 'MATCHED' || game.match === 'REVIEW') && <label>Способ добавления<select data-unresolved={game.match === 'REVIEW' && !resolutions[game.appId]} value={resolutions[game.appId] ?? ''} aria-label={`Способ добавления ${game.title}`} onChange={event => { const value = event.target.value as Resolution | ''; setResolutions(current => { const next = { ...current }; if (value) next[game.appId] = value; else delete next[game.appId]; return next }) }}><option value="">Выберите действие</option><option value="SUGGESTED_MATCH" disabled={game.matchedContentId == null}>Связать: {game.matchedContentTitle ?? 'карточка не найдена'}</option><option value="NEW_GAME">Создать отдельную игру</option></select></label>}
              <span className="steam-library-import-match" data-match={game.match}>{matchLabels[game.match]}</span><button type="button" className="steam-library-import-exclude" data-import-exclude={game.appId} aria-label={`Исключить ${game.title} из импорта`} title="Исключить из импорта" onClick={() => excludeGame(game.appId)}><X aria-hidden="true" /></button>
            </div>
          </li>)}</ul> : <p className="steam-library-import-empty">{!preview.games.length ? 'В библиотеке Steam пока нет игр.' : excluded.size === preview.games.length ? 'Все игры исключены из импорта.' : 'По выбранным условиям игр не найдено.'}</p>}
          {visibleCount < filtered.length && <button type="button" className="secondary-button steam-library-import-more" onClick={() => setVisibleCount(count => count + PAGE_SIZE)}>Показать ещё {Math.min(PAGE_SIZE, filtered.length - visibleCount)}</button>}
        </fieldset>
      </>}
    </div>
  </MovieDialog>
}
