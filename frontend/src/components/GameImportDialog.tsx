import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { importSteamGames, importXboxGames, prepareSteamImport, prepareXboxImport, previewSteamImport, previewXboxImport, type SteamImportMatch, type SteamImportPreviewItem, type SteamImportSelection, type XboxImportPreviewItem, type XboxImportSelection } from '../api/games'
import { getApiErrorMessage } from '../api/client'
import { useLatestRequest } from '../hooks/useLatestRequest'
import { useFormMutation } from '../hooks/useFormMutation'
import { MovieDialog } from './MovieDialog'
import { LoadingState } from './AsyncState'
import { useToast } from './ToastContext'
import './GameImportDialog.css'

const PAGE_SIZE = 50
const matchLabels: Record<SteamImportMatch, string> = { ALREADY_IMPORTED: 'Уже в библиотеке', MATCHED: 'Найдена карточка', REVIEW: 'Нужно проверить', NEW: 'Новая игра' }
const formatPlaytime = (minutes: number) => minutes <= 0 ? 'Не запускалась' : minutes >= 60 ? `${Math.floor(minutes / 60)} ч ${minutes % 60} мин` : `${minutes} мин`
type Resolution = NonNullable<SteamImportSelection['resolution']>
type ImportGame = SteamImportPreviewItem | XboxImportPreviewItem
type ImportPreview = { profileName?: string; totalGames: number; games: ImportGame[] }
type Source = XboxImportSelection['sourceCode']
const gameId = (game: ImportGame) => 'appId' in game ? game.appId : game.titleId
const platformLabels: Record<string, string> = { PC: 'PC', ORIGINAL_XBOX: 'Original Xbox', XBOX_360: 'Xbox 360', XBOX_ONE: 'Xbox One', XBOX_SERIES: 'Xbox Series X|S' }
export type GameImportDialogProps = { onClose: () => void; onImported: () => void }

export function GameImportDialog({ provider, onClose, onImported }: GameImportDialogProps & { provider: 'STEAM' | 'XBOX' }) {
  const { showToast } = useToast()
  const providerName = provider === 'STEAM' ? 'Steam' : 'Xbox'
  const [trigger] = useState(() => document.activeElement instanceof HTMLElement ? document.activeElement : null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [filter, setFilter] = useState<SteamImportMatch | ''>('')
  const [query, setQuery] = useState('')
  const [excluded, setExcluded] = useState<Set<number>>(new Set())
  const [resolutions, setResolutions] = useState<Record<number, Resolution>>({})
  const [sources, setSources] = useState<Record<number, Source>>({})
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

  const loadPreview = useCallback(() => requests.run<ImportPreview>(provider === 'STEAM' ? previewSteamImport : previewXboxImport, {
    onStart: () => { setLoading(true); setError(null); setPreview(null) },
    onSuccess: data => {
      setPreview(data); setExcluded(new Set()); setVisibleCount(PAGE_SIZE)
      setResolutions(Object.fromEntries(data.games.filter(game => 'appId' in game && game.match === 'MATCHED').map(game => [gameId(game), 'SUGGESTED_MATCH' as const])))
      setSources(Object.fromEntries(data.games.filter(game => 'titleId' in game).map(game => [game.titleId, game.suggestedSourceCode])))
    },
    onError: reason => setError(getApiErrorMessage(reason, provider === 'STEAM' ? 'Не удалось загрузить библиотеку Steam' : 'Не удалось загрузить историю Xbox')),
    onFinish: () => setLoading(false),
  }), [requests, provider])
  useEffect(() => { activeRef.current = true; void loadPreview(); return () => { activeRef.current = false; requests.invalidate() } }, [loadPreview, requests])
  useEffect(() => { if (error) { errorRef.current?.scrollIntoView({ block: 'nearest' }); errorRef.current?.focus({ preventScroll: true }) } }, [error])
  useEffect(() => { if (importError) { importErrorRef.current?.scrollIntoView({ block: 'nearest' }); importErrorRef.current?.focus({ preventScroll: true }) } }, [importError])

  const included = useMemo(() => preview?.games.filter(game => !excluded.has(gameId(game))) ?? [], [preview, excluded])
  const summary = useMemo(() => ({
    total: included.length, playtime: included.reduce((sum, game) => sum + ('appId' in game ? game.playtimeMinutes : 0), 0),
    already: included.filter(game => game.match === 'ALREADY_IMPORTED').length,
    matched: included.filter(game => game.match === 'MATCHED').length,
    review: included.filter(game => game.match === 'REVIEW').length,
    fresh: included.filter(game => game.match === 'NEW').length,
  }), [included])
  const selected = included.filter(game => game.match !== 'ALREADY_IMPORTED')
  const unresolved = selected.filter(game => game.match === 'REVIEW' && resolutions[gameId(game)] == null)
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
  const excludeGame = (id: number) => {
    if (pending) return
    focusRowRef.current = visible.findIndex(game => gameId(game) === id)
    setExcluded(current => new Set([...current, id]))
  }
  const showReviews = () => {
    const firstUnresolved = included.filter(game => game.match === 'REVIEW').findIndex(game => !resolutions[gameId(game)])
    focusReviewRef.current = true
    setFilter('REVIEW'); setQuery(''); setVisibleCount(Math.max(PAGE_SIZE, Math.ceil((firstUnresolved + 1) / PAGE_SIZE) * PAGE_SIZE))
    setReviewFocusVersion(version => version + 1)
  }
  const setAllSources = (store: boolean) => setSources(current => ({
    ...current,
    ...Object.fromEntries(selected.filter(game => 'titleId' in game).map(game => [game.titleId, store ? game.platformCode === 'PC' ? 'MICROSOFT_STORE' : 'XBOX_STORE' : 'GAME_PASS'])),
  }))
  const runImport = async (event: FormEvent) => {
    event.preventDefault()
    if (pending || loading || error || !preview || !selected.length || unresolved.length) return
    let processed = 0
    const selections = selected.map(game => 'appId' in game
      ? { provider: 'STEAM' as const, id: game.appId, input: { appId: game.appId, ...(game.match === 'MATCHED' || game.match === 'REVIEW' ? { resolution: resolutions[game.appId] } : {}) } }
      : { provider: 'XBOX' as const, id: game.titleId, input: { titleId: game.titleId, sourceCode: sources[game.titleId] ?? game.suggestedSourceCode, ...(game.match === 'REVIEW' ? { resolution: resolutions[game.titleId] } : {}) } })
    await mutations.run('save', async () => {
      if (!window.confirm(provider === 'STEAM' ? `Импортировать ${selections.length} игр? Перед импортом создадим резервную копию. Данные и горизонтальные обложки загрузятся из RAWG, вертикальные — из SteamGridDB.` : `Импортировать ${selections.length} игр из истории Xbox? Перед импортом создадим резервную копию. Проверьте источник Microsoft/Xbox Store или Game Pass у выбранных игр.`)) return null
      setCreatingBackup(true); setImportError(null); setProgress({ completed: 0, total: selections.length })
      try {
        const ids = selections.map(game => game.id)
        const preparation = provider === 'STEAM' ? await prepareSteamImport(ids) : await prepareXboxImport(ids)
        if (activeRef.current) setCreatingBackup(false)
        const total = { imported: 0, rawg: 0, covers: 0 }
        for (let offset = 0; offset < selections.length; offset += 5) {
          const batch = selections.slice(offset, offset + 5)
          const result = provider === 'STEAM'
            ? await importSteamGames(preparation.backupToken, batch.filter(game => game.provider === 'STEAM').map(game => game.input))
            : await importXboxGames(preparation.backupToken, batch.filter(game => game.provider === 'XBOX').map(game => game.input))
          changedRef.current = true
          total.imported += result.imported; total.rawg += result.rawgEnriched; total.covers += result.steamGridDbCovers
          processed = Math.min(offset + batch.length, selections.length)
          if (activeRef.current) {
            setProgress({ completed: processed, total: selections.length })
            const completedIds = new Set(batch.map(game => game.id))
            setPreview(current => current ? { ...current, games: current.games.map(game => completedIds.has(gameId(game)) ? { ...game, match: 'ALREADY_IMPORTED' } : game) } : null)
          }
        }
        return total
      } finally { if (activeRef.current) setCreatingBackup(false) }
    }, {
      onSuccess: total => { if (total) { showToast(`Импортировано: ${total.imported}. RAWG: ${total.rawg}, SteamGridDB: ${total.covers}. Бэкап создан.`); onImported() } },
      onError: reason => setImportError(`${getApiErrorMessage(reason, provider === 'STEAM' ? 'Не удалось импортировать библиотеку Steam' : 'Не удалось импортировать историю Xbox')}${processed ? ` Обработано: ${processed} из ${selections.length}.` : ''}`),
    })
  }

  return <MovieDialog title={`Импорт из ${providerName}`} eyebrow="Библиотека игр" wide returnFocusTo={trigger} closeDisabled={pending} onClose={close} onSubmit={event => void runImport(event)} actions={<>
    {preview && <div className="game-library-import-footer" role="status" aria-live="polite">
      <span>{pending ? creatingBackup ? 'Создаём резервную копию…' : `Обработано: ${progress?.completed ?? 0} из ${progress?.total ?? selected.length}` : unresolved.length ? `Нужно проверить: ${unresolved.length}` : `Выбрано к импорту: ${selected.length}`}</span>
      {pending && progress && <progress max={progress.total} value={progress.completed} aria-label={`Ход импорта ${providerName}`} />}
    </div>}
    <button type="button" className="secondary-button" disabled={pending} onClick={close}>Закрыть</button>
    <button type="submit" className="primary-button" disabled={pending || loading || Boolean(error) || !selected.length || unresolved.length > 0}>{pending ? 'Импортируем…' : 'Импортировать'}</button>
  </>}>
    <div className="game-library-import" data-provider={provider}>
      {loading && <LoadingState message={provider === 'STEAM' ? 'Загружаем библиотеку Steam…' : 'Загружаем историю Xbox…'} compact />}
      {error && <div ref={errorRef} tabIndex={-1} className="game-library-import-error" role="alert"><strong>{provider === 'STEAM' ? 'Не удалось получить библиотеку' : 'Не удалось получить историю Xbox'}</strong><p>{error}</p><button type="button" className="secondary-button" onClick={() => void loadPreview()}>Повторить</button></div>}
      {importError && <div ref={importErrorRef} tabIndex={-1} className="game-library-import-error" role="alert"><strong>Импорт не завершён</strong><p>{importError}</p><p>Успешно обработанные игры отмечены как добавленные. Проверьте выбор и повторите импорт оставшихся.</p></div>}
      {preview && <>
        <p className="game-library-import-profile">{provider === 'STEAM' ? <>Профиль <strong>{preview.profileName}</strong> · {summary.total} из {preview.totalGames} игр · {Math.round(summary.playtime / 60).toLocaleString('ru-RU')} ч</> : <>История профиля · {summary.total} из {preview.totalGames} игр Xbox-профиля</>}</p>
        <p className="game-library-import-hint">{provider === 'STEAM' ? 'Перед импортом создаётся резервная копия. Steam передаёт библиотеку и игровое время, RAWG — данные об играх, SteamGridDB — вертикальные обложки.' : 'Импортируется история запуска игр, а не полный список покупок. Перед импортом создаётся резервная копия. RAWG добавляет данные об играх, SteamGridDB — вертикальные обложки.'}</p>
        <dl className="game-library-import-summary">{([['Всего', summary.total], ['Уже добавлены', summary.already], ['Совпадения', summary.matched], ['Проверить', summary.review], ['Новые', summary.fresh]] as const).map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
        <fieldset className="game-library-import-fields" disabled={pending} aria-label={`Выбор игр ${providerName}`}>
          {provider === 'XBOX' && <fieldset className="game-library-import-sources"><legend>Источник для добавляемых игр</legend><p className="game-library-import-hint">Применяется ко всем выбранным играм, включая скрытые фильтром.</p><div><button type="button" className="secondary-button" onClick={() => setAllSources(true)}>Все — магазин</button><button type="button" className="secondary-button" onClick={() => setAllSources(false)}>Все — Game Pass</button></div></fieldset>}
          <div className="game-library-import-tabs" role="group" aria-label="Фильтр игр">{([['', 'Все'], ['ALREADY_IMPORTED', 'Добавлены'], ['MATCHED', 'Совпадения'], ['REVIEW', 'Проверить'], ['NEW', 'Новые']] as const).map(([value, label]) => <button type="button" key={value || 'all'} aria-pressed={filter === value} onClick={() => { setFilter(value); setVisibleCount(PAGE_SIZE) }}>{label}</button>)}</div>
          <label>Найти в предпросмотре<input ref={searchRef} type="search" value={query} onChange={event => { setQuery(event.target.value); setVisibleCount(PAGE_SIZE) }} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} placeholder="Название игры или карточки каталога" /></label>
          {unresolved.length > 0 && <div className="game-library-import-review"><p>Выберите действие для игр со статусом «Нужно проверить»: {unresolved.length}.</p><button type="button" className="secondary-button" onClick={showReviews}>Проверить совпадения</button></div>}
          <div className="game-library-import-list-heading"><p>Показано: {visible.length} из {filtered.length}</p>{excluded.size > 0 && <button ref={restoreRef} type="button" className="secondary-button" onClick={() => { focusSearchRef.current = true; setExcluded(new Set()); setVisibleCount(PAGE_SIZE) }}>Вернуть исключённые ({excluded.size})</button>}</div>
          {visible.length ? <ul ref={listRef} className="game-library-import-list" aria-label={`Игры ${providerName}`}>{visible.map(game => <li key={gameId(game)} data-import-id={gameId(game)}>
            <span className="game-library-import-icon" aria-hidden="true">{game.title.slice(0, 1)}{('appId' in game ? game.iconUrl : game.imageUrl) && <img src={('appId' in game ? game.iconUrl : game.imageUrl)!} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true }} />}</span>
            <div className="game-library-import-info">{'appId' in game ? <><a href={`https://store.steampowered.com/app/${game.appId}`} target="_blank" rel="noreferrer">{game.title}</a><p>App ID {game.appId} · {formatPlaytime(game.playtimeMinutes)}{game.lastPlayedAt ? ` · запускалась ${new Intl.DateTimeFormat('ru-RU').format(new Date(game.lastPlayedAt))}` : ''}</p></> : <>
              <strong>{game.title}</strong><p>{platformLabels[game.platformCode] ?? game.platformCode} · Title ID {game.titleId}</p><p>{game.totalAchievements > 0 ? `${game.unlockedAchievements}/${game.totalAchievements} достижений` : `Получено достижений: ${game.unlockedAchievements}`}{game.totalGamerscore > 0 ? ` · ${game.earnedGamerscore}/${game.totalGamerscore} G` : ''}</p>
              {game.lastPlayedAt && <p>Запускалась {new Intl.DateTimeFormat('ru-RU').format(new Date(game.lastPlayedAt))}</p>}{game.sharedAchievementSet && <p className="game-library-import-catalog">Общий набор достижений PC и Xbox</p>}
            </>}{game.matchedContentTitle && <p className="game-library-import-catalog">В каталоге: {game.matchedContentTitle}</p>}</div>
            <div className="game-library-import-actions">
              {('appId' in game && game.match === 'MATCHED' || game.match === 'REVIEW') && <label>Способ добавления<select data-unresolved={game.match === 'REVIEW' && !resolutions[gameId(game)]} value={resolutions[gameId(game)] ?? ''} aria-label={`Способ добавления ${game.title}`} onChange={event => { const value = event.target.value as Resolution | ''; setResolutions(current => { const next = { ...current }; if (value) next[gameId(game)] = value; else delete next[gameId(game)]; return next }) }}><option value="">Выберите действие</option><option value="SUGGESTED_MATCH" disabled={game.matchedContentId == null}>Связать: {game.matchedContentTitle ?? 'карточка не найдена'}</option><option value="NEW_GAME">Создать отдельную игру</option></select></label>}
              {'titleId' in game && game.match !== 'ALREADY_IMPORTED' && <label>Источник<select aria-label={`Источник ${game.title}`} value={sources[game.titleId] ?? game.suggestedSourceCode} onChange={event => setSources(current => ({ ...current, [game.titleId]: event.target.value as Source }))}><option value={game.platformCode === 'PC' ? 'MICROSOFT_STORE' : 'XBOX_STORE'}>{game.platformCode === 'PC' ? 'Microsoft Store' : 'Xbox Store'}</option><option value="GAME_PASS">Game Pass</option></select></label>}
              <span className="game-library-import-match" data-match={game.match}>{matchLabels[game.match]}</span><button type="button" className="game-library-import-exclude" data-import-exclude={gameId(game)} aria-label={`Исключить ${game.title} из импорта`} title="Исключить из импорта" onClick={() => excludeGame(gameId(game))}><X aria-hidden="true" /></button>
            </div>
          </li>)}</ul> : <p className="game-library-import-empty">{!preview.games.length ? provider === 'STEAM' ? 'В библиотеке Steam пока нет игр.' : 'В истории Xbox пока нет игр.' : excluded.size === preview.games.length ? 'Все игры исключены из импорта.' : 'По выбранным условиям игр не найдено.'}</p>}
          {visibleCount < filtered.length && <button type="button" className="secondary-button game-library-import-more" onClick={() => setVisibleCount(count => count + PAGE_SIZE)}>Показать ещё {Math.min(PAGE_SIZE, filtered.length - visibleCount)}</button>}
        </fieldset>
      </>}
    </div>
  </MovieDialog>
}
