import { useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { Game } from '../api/games'
import { MovieDialog } from './MovieDialog'
import './GameQualityDialog.css'

export type GameQualityIssueKind = 'RAWG' | 'COVER' | 'STEAM_LINK' | 'XBOX_LINK' | 'STEAM_PROGRESS' | 'XBOX_PROGRESS' | 'XBOX_DETAILS'
export type GameQualityRow = { game: Game; issues: GameQualityIssueKind[] }
const PAGE_SIZE = 50
const issueLabels: Record<GameQualityIssueKind, string> = {
  RAWG: 'Нет RAWG', COVER: 'Нет вертикальной обложки', STEAM_LINK: 'Steam не привязан', XBOX_LINK: 'Xbox не привязан',
  STEAM_PROGRESS: 'Steam-достижения не проверены', XBOX_PROGRESS: 'Xbox-достижения не проверены', XBOX_DETAILS: 'Нет списка Xbox',
}
const filters: readonly (readonly [GameQualityIssueKind | 'ALL', string])[] = [
  ['ALL', 'Все'], ['RAWG', 'RAWG'], ['COVER', 'Обложки'], ['STEAM_LINK', 'Steam-связь'], ['XBOX_LINK', 'Xbox-связь'],
  ['STEAM_PROGRESS', 'Steam-достижения'], ['XBOX_PROGRESS', 'Xbox-достижения'], ['XBOX_DETAILS', 'Список Xbox'],
]

export function GameQualityDialog({ rows, totalGames, onClose, onOpenGame }: {
  rows: GameQualityRow[]; totalGames: number; onClose: () => void; onOpenGame: (gameId: number) => void
}) {
  const [trigger] = useState(() => document.activeElement instanceof HTMLElement ? document.activeElement : null)
  const [filter, setFilter] = useState<GameQualityIssueKind | 'ALL'>('ALL')
  const [query, setQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const searchRef = useRef<HTMLInputElement>(null)
  const issueCount = (kind: GameQualityIssueKind) => rows.filter(row => row.issues.includes(kind)).length
  const linkedIssues = rows.filter(row => row.issues.some(issue => issue === 'STEAM_LINK' || issue === 'XBOX_LINK')).length
  const progressIssues = rows.filter(row => row.issues.some(issue => issue === 'STEAM_PROGRESS' || issue === 'XBOX_PROGRESS')).length
  const normalized = query.trim().toLocaleLowerCase('ru-RU')
  const filtered = rows.filter(row => (filter === 'ALL' || row.issues.includes(filter)) && (!normalized || row.game.title.toLocaleLowerCase('ru-RU').includes(normalized)))
  const visible = filtered.slice(0, visibleCount)
  const reset = () => { setFilter('ALL'); setQuery(''); setVisibleCount(PAGE_SIZE); searchRef.current?.focus({ preventScroll: true }) }

  return <MovieDialog title="Проверка игровой библиотеки" eyebrow="Контроль данных" wide returnFocusTo={trigger} onClose={onClose} onSubmit={event => event.preventDefault()} actions={<button type="button" className="secondary-button" onClick={onClose}>Закрыть</button>}>
    <div className="game-quality-check">
      <p className="game-quality-description">Проверено {totalGames} игр. Откройте игру из списка, чтобы дополнить данные или выполнить синхронизацию.</p>
      <dl className="game-quality-summary">{([['Требуют внимания', rows.length], ['Без RAWG', issueCount('RAWG')], ['Без обложки', issueCount('COVER')], ['Нет привязки', linkedIssues], ['Нет синхронизации', progressIssues]] as const).map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
      <div className="game-quality-tabs" role="group" aria-label="Тип проблемы">{filters.map(([value, label]) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => { setFilter(value); setVisibleCount(PAGE_SIZE) }}>{label} · {value === 'ALL' ? rows.length : issueCount(value)}</button>)}</div>
      <label>Найти игру<input ref={searchRef} type="search" value={query} onChange={event => { setQuery(event.target.value); setVisibleCount(PAGE_SIZE) }} placeholder="Название игры" onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} /></label>
      <p className="game-quality-result-count" role="status">Показано: {visible.length} из {filtered.length}</p>
      {visible.length ? <ul className="game-quality-list" aria-label="Игры, требующие внимания">{visible.map(({ game, issues }) => <li key={game.id}><button type="button" data-quality-game={game.id} onClick={() => onOpenGame(game.id)}>
        <span className="game-quality-cover" aria-hidden="true">{game.title.slice(0, 1)}{game.coverUrl && <img src={game.coverUrl} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true }} />}</span>
        <span className="game-quality-info"><strong>{game.title}</strong><small>{game.releaseYear ?? 'Год не указан'}</small><span className="game-quality-issues">{issues.map(issue => <span key={issue} data-issue={issue}>{issueLabels[issue]}</span>)}</span></span>
        <span className="game-quality-open">Открыть<ChevronRight aria-hidden="true" /></span>
      </button></li>)}</ul> : <div className="game-quality-empty"><p>{totalGames === 0 ? 'В библиотеке пока нет игр для проверки.' : rows.length === 0 ? 'Все игры заполнены и синхронизированы.' : 'По выбранным условиям игр не найдено.'}</p>{rows.length > 0 && <button type="button" className="secondary-button" onClick={reset}>Сбросить фильтры</button>}</div>}
      {visibleCount < filtered.length && <button type="button" className="secondary-button game-quality-more" onClick={() => setVisibleCount(count => count + PAGE_SIZE)}>Показать ещё {Math.min(PAGE_SIZE, filtered.length - visibleCount)}</button>}
    </div>
  </MovieDialog>
}
