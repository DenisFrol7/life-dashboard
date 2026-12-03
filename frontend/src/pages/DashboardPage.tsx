import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import {
  AlarmClock, ArrowRight, CalendarDays, CheckSquare2, Clapperboard, Clock3, Film,
  Footprints, Gamepad2, ListChecks, Moon, NotebookPen, Tv,
} from 'lucide-react'
import { getDashboard, type Dashboard } from '../api/dashboard'
import { getApiErrorMessage } from '../api/client'
import { ErrorState, LoadingState } from '../components/AsyncState'
import { useToday } from '../hooks/useToday'
import { useLatestRequest } from '../hooks/useLatestRequest'
import './DashboardPage.css'

const formatDistance = (meters: number | null) => meters == null ? 'Нет данных' : `${(meters / 1000).toFixed(1)} км`
const formatDuration = (minutes: number) => minutes > 0 ? `${Math.floor(minutes / 60)} ч ${minutes % 60} мин` : 'Нет данных'
const getGreeting = (hour: number) => {
  if (hour >= 5 && hour < 12) return 'Доброе утро!'
  if (hour >= 12 && hour < 18) return 'Добрый день!'
  if (hour >= 18 && hour < 23) return 'Добрый вечер!'
  return 'Доброй ночи!'
}

export function DashboardPage() {
  const today = useToday()
  const requests = useLatestRequest()
  const [data, setData] = useState<Dashboard | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    await requests.run(() => getDashboard(), {
      onStart: () => { setLoading(true); setError(null) },
      onSuccess: setData,
      onError: (reason) => setError(getApiErrorMessage(reason, 'Не удалось загрузить обзор.')),
      onFinish: () => setLoading(false),
    })
  }, [requests])
  useEffect(() => { void load(); return () => requests.invalidate() }, [load, requests, today])

  if (loading && !data) return <div className="dashboard-page dashboard-state"><LoadingState message="Загружаем сводку дня…" /></div>
  if (error || !data) return <div className="dashboard-page dashboard-state"><ErrorState title="Не удалось загрузить обзор" message={error ?? 'Данные не получены.'} onRetry={() => void load()} /></div>

  const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'full' }).format(new Date(`${data.date}T12:00:00`))
  const mediaTotal = data.media.currentMovies + data.media.currentSeries + data.media.currentAnime + data.media.currentGames
  const greeting = getGreeting(new Date().getHours())

  return (
    <div className="dashboard-page">
      <section className="dashboard-welcome">
        <div className="dashboard-welcome-copy">
          <p className="eyebrow">Сегодня, {date}</p>
          <h2>{greeting}</h2>
          <p>Короткая сводка активности, планов и отдыха за сегодняшний день.</p>
        </div>
        <Link className="dashboard-progress-ring" to="/habits" aria-label={`Выполнено ${Math.round(data.habits.completionPercent)}% привычек. Открыть привычки`} style={{ '--progress': `${data.habits.completionPercent * 3.6}deg` } as CSSProperties}>
          <span>{Math.round(data.habits.completionPercent)}%</span><small>привычек</small>
        </Link>
        <Link className="dashboard-text-link" to="/journal">Открыть журнал активности <ArrowRight aria-hidden="true" /></Link>
      </section>

      <section className="dashboard-metrics" aria-label="Показатели за сегодня">
        <Metric to="/activity" icon={<Footprints />} tone="mint" label="Шаги" value={data.activity.steps?.toLocaleString('ru-RU') ?? '—'} note={formatDistance(data.activity.distanceMeters)} />
        <Metric to="/sleep" icon={<Moon />} tone="violet" label="Сон" value={formatDuration(data.sleep.durationMinutes)} note={data.sleep.qualityRating ? `Качество ${data.sleep.qualityRating}/5` : 'Нет оценки'} />
        <Metric to="/habits" icon={<ListChecks />} tone="amber" label="Привычки" value={`${data.habits.completed} из ${data.habits.scheduled}`} note={data.habits.skipped ? `Пропущено: ${data.habits.skipped}` : 'Без пропусков'} />
        <Metric to="/games" icon={<Gamepad2 />} tone="blue" label="Игровое время" value={formatDuration(data.gaming.durationMinutes)} note={`${data.gaming.sessions} ${sessionWord(data.gaming.sessions)}`} />
      </section>

      <section className="dashboard-main-grid">
        <article className="dashboard-panel dashboard-schedule">
          <PanelHeading eyebrow="Расписание" title="Сегодня" count={data.calendar.scheduled} to="/calendar" />
          <ScheduleRow icon={<CalendarDays />} tone="blue" title="События" note="Запланировано на сегодня" value={data.calendar.events} />
          <ScheduleRow icon={<CheckSquare2 />} tone="amber" title="Задачи" note={`Выполнено: ${data.calendar.completedTasks}`} value={data.calendar.pendingTasks} suffix="осталось" />
          <ScheduleRow icon={<AlarmClock />} tone="violet" title="Напоминания" note="Требуют внимания сегодня" value={data.calendar.reminders} />
        </article>
        <article className="dashboard-panel dashboard-media">
          <PanelHeading eyebrow="Медиатека" title="Сейчас в процессе" count={mediaTotal} />
          <MediaRow to="/movies" label="Фильмы" value={data.media.currentMovies} color="coral" />
          <MediaRow to="/series" label="Сериалы" value={data.media.currentSeries} paused={data.media.pausedSeries} color="blue" />
          <MediaRow to="/anime" label="Аниме" value={data.media.currentAnime} paused={data.media.pausedAnime} color="violet" />
          <MediaRow to="/games" label="Игры" value={data.media.currentGames} color="mint" />
        </article>
        <DashboardShortcut to="/journal" eyebrow="Активность дня" title="Журнал активности" text="Просмотры, тренировки, привычки и игровые сессии в одной хронологии." action="Открыть ленту" />
        <DashboardShortcut to="/blog" eyebrow="Мысли и заметки" title="Блог" text={data.journalEntries ? `Сегодня добавлено записей: ${data.journalEntries}.` : 'Сегодня записей пока нет.'} action="Перейти к записям" accent />
      </section>
    </div>
  )
}

function Metric({ to, icon, tone, label, value, note }: { to: string; icon: ReactNode; tone: string; label: string; value: string; note: string }) {
  return <Link className="dashboard-metric" to={to}><span className={`dashboard-metric-icon ${tone}`} aria-hidden="true">{icon}</span><small>{label}</small><strong>{value}</strong><p>{note}</p><ArrowRight className="dashboard-arrow" aria-hidden="true" /></Link>
}

function PanelHeading({ eyebrow, title, count, to }: { eyebrow: string; title: string; count: number; to?: string }) {
  return <div className="dashboard-panel-heading"><div><p className="eyebrow">{eyebrow}</p><h3>{title}</h3></div><div className="dashboard-heading-actions"><span className="dashboard-count">{count.toLocaleString('ru-RU')}</span>{to && <Link to={to} aria-label="Открыть календарь">Открыть <ArrowRight aria-hidden="true" /></Link>}</div></div>
}

function ScheduleRow({ icon, tone, title, note, value, suffix }: { icon: ReactNode; tone: string; title: string; note: string; value: number; suffix?: string }) {
  return <div className="dashboard-schedule-row"><span className={`dashboard-list-icon ${tone}`} aria-hidden="true">{icon}</span><div><strong>{title}</strong><small>{note}</small></div><b>{value.toLocaleString('ru-RU')}{suffix && <small>{suffix}</small>}</b></div>
}

function MediaRow({ to, label, value, paused, color }: { to: string; label: string; value: number; paused?: number; color: string }) {
  const Icon = label === 'Фильмы' ? Film : label === 'Сериалы' ? Tv : label === 'Игры' ? Gamepad2 : Clapperboard
  return <Link className="dashboard-media-row" to={to}><span className={`dashboard-media-icon ${color}`} aria-hidden="true"><Icon /></span><strong>{label}</strong><span className="dashboard-media-status">{value.toLocaleString('ru-RU')} активно{paused ? ` · ${paused.toLocaleString('ru-RU')} на паузе` : ''}</span><ArrowRight aria-hidden="true" /></Link>
}

function DashboardShortcut({ to, eyebrow, title, text, action, accent = false }: { to: string; eyebrow: string; title: string; text: string; action: string; accent?: boolean }) {
  const Icon = accent ? NotebookPen : Clock3
  return <Link className={`dashboard-shortcut${accent ? ' accent' : ''}`} to={to}><span className="dashboard-shortcut-icon" aria-hidden="true"><Icon /></span><div><p className="eyebrow">{eyebrow}</p><h3>{title}</h3><p>{text}</p></div><span>{action} <ArrowRight aria-hidden="true" /></span></Link>
}

function sessionWord(count: number): ReactNode {
  const mod100 = count % 100
  const mod10 = count % 10
  if (mod100 >= 11 && mod100 <= 14) return 'сессий'
  if (mod10 === 1) return 'сессия'
  if (mod10 >= 2 && mod10 <= 4) return 'сессии'
  return 'сессий'
}
