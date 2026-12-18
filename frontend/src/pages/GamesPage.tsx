import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ChevronDown, Download, Gamepad2, Heart, ListChecks, Plus, RefreshCw, Search } from "lucide-react";
import {
  getGame,
  getGameCatalogPage,
  getGameCatalogOverview,
  getGameCopies,
  getGameLibrary,
  getGameLibraryCopy,
  getGameQuality,
  getPlatforms,
  getSources,
  getXboxAchievementGroups,
  syncRecentSteamProgress,
  syncLinkedXboxProgress,
  type CatalogGameCopy,
  type Game,
  type GameCatalogOverview,
  type GameQualityRow,
  type GameLibrary,
  type GameSession,
  type Reference,
  type SteamRecentSyncResult,
  type XboxBulkSyncResult,
  type XboxProgressInput,
} from "../api/games";
import type { LibraryStatus } from "../api/movies";
import { ErrorState, LoadingState } from "../components/AsyncState";
import { useToast } from "../components/ToastContext";
import { useLatestRequest } from "../hooks/useLatestRequest";
import { useCatalogPage } from "../hooks/useCatalogPage";
import { CatalogLoadMore } from "../components/CatalogLoadMore";
import { getApiErrorMessage } from "../api/client";
import { XboxImportDialog } from "../components/XboxImportDialog";
import { SteamImportDialog } from "../components/SteamImportDialog";
import { GameQualityDialog } from "../components/GameQualityDialog";
import { GameForm } from "../components/GameForm";
import { GameSessionForm } from "../components/GameSessionForm";
import "./GamesPage.css";

const statusLabels: Record<LibraryStatus, string> = {
  NOT_STARTED: "Не начато",
  PLANNED: "В планах",
  IN_PROGRESS: "Играю",
  COMPLETED: "Пройдено",
  PAUSED: "На паузе",
  DROPPED: "Брошено",
};
const isXbox = (code: string) =>
  code.startsWith("XBOX_") || code === "ORIGINAL_XBOX";
const supportsXboxProgress = (entry: GameLibrary) =>
  isXbox(entry.platform.code) ||
  (entry.platform.code === "PC" &&
    ["MICROSOFT_STORE", "GAME_PASS"].includes(entry.source.code));
type AchievementProvider = "XBOX" | "STEAM";
type GameFilters = {
  query: string;
  status: LibraryStatus | "GAME_PASS" | "";
  platform: string;
  source: string;
};

const GAME_FILTERS_STORAGE_KEY = "life-dashboard.games.filters";
const GAME_VISIBLE_COUNT_STORAGE_KEY = "life-dashboard.games.visible-count";
const GAME_PAGE_SIZE = 50;
const gameFilterStatuses = new Set<LibraryStatus | "GAME_PASS" | "">([
  "",
  "NOT_STARTED",
  "PLANNED",
  "IN_PROGRESS",
  "COMPLETED",
  "PAUSED",
  "DROPPED",
  "GAME_PASS",
]);
const emptyGameFilters: GameFilters = {
  query: "",
  status: "",
  platform: "",
  source: "",
};

function readGameFilters(): GameFilters {
  try {
    const saved = JSON.parse(
      sessionStorage.getItem(GAME_FILTERS_STORAGE_KEY) ?? "{}",
    ) as Partial<GameFilters>;
    return {
      query: typeof saved.query === "string" ? saved.query : "",
      status:
        typeof saved.status === "string" && gameFilterStatuses.has(saved.status)
          ? saved.status
          : "",
      platform: typeof saved.platform === "string" ? saved.platform : "",
      source: typeof saved.source === "string" ? saved.source : "",
    };
  } catch {
    return emptyGameFilters;
  }
}

function readVisibleGameCount() {
  const saved = Number(sessionStorage.getItem(GAME_VISIBLE_COUNT_STORAGE_KEY));
  return Number.isInteger(saved) && saved >= GAME_PAGE_SIZE
    ? saved
    : GAME_PAGE_SIZE;
}

function newestBy<T>(items: T[], timestamp: (item: T) => string) {
  return items.reduce<T | undefined>((latest, item) => {
    if (!latest) return item;
    return Date.parse(timestamp(item)) > Date.parse(timestamp(latest))
      ? item
      : latest;
  }, undefined);
}

export function GamesPage() {
  const navigate = useNavigate();
  const overviewRequests = useLatestRequest();
  const dialogRequests = useLatestRequest();
  const pageRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const sessionAddRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const dialogWasOpenRef = useRef(false);
  const [statisticsExpanded, setStatisticsExpanded] = useState(false);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [overview, setOverview] = useState<GameCatalogOverview>();
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [savedFilters] = useState(readGameFilters);
  const legacyGamePassFilterRef = useRef(savedFilters.status === "GAME_PASS");
  const [platforms, setPlatforms] = useState<Reference[]>([]);
  const [sources, setSources] = useState<Reference[]>([]);
  const [editing, setEditing] = useState<{
    game: Game; library?: GameLibrary; progress?: XboxProgressInput;
  } | "new" | null>(null);
  const [editingSession, setEditingSession] = useState<{
    session?: GameSession; library: GameLibrary[];
  } | null>(null);
  const [openingDialog, setOpeningDialog] = useState(false);
  const [steamImportOpen, setSteamImportOpen] = useState(false);
  const [xboxImportOpen, setXboxImportOpen] = useState(false);
  const [qualityRows, setQualityRows] = useState<GameQualityRow[] | null>(null);
  const [syncingSteamRecent, setSyncingSteamRecent] = useState(false);
  const [steamRecentResult, setSteamRecentResult] =
    useState<SteamRecentSyncResult | null>(null);
  const [syncingXbox, setSyncingXbox] = useState(false);
  const [xboxSyncResult, setXboxSyncResult] =
    useState<XboxBulkSyncResult | null>(null);
  const [achievementProviderByGame, setAchievementProviderByGame] = useState<
    Record<number, AchievementProvider>
  >({});
  const [query, setQuery] = useState(savedFilters.query);
  const [status, setStatus] = useState<LibraryStatus | "">(
    savedFilters.status === "GAME_PASS" ? "" : savedFilters.status,
  );
  const [platform, setPlatform] = useState(savedFilters.platform);
  const [source, setSource] = useState(savedFilters.source);
  const [initialCount] = useState(readVisibleGameCount);
  const fetchPage = useCallback((offset: number, limit: number) =>
    getGameCatalogPage(offset, limit, query, status, platform, source), [query, status, platform, source]);
  const catalogPage = useCatalogPage(fetchPage, "Не удалось загрузить игры", initialCount);
  const { items: visibleGames, total, loadingMore, moreError, reset, load: loadPage } = catalogPage;
  const loading = catalogPage.loading || (!overview && !overviewError);
  const error = catalogPage.error ?? overviewError;
  const loadOverview = useCallback(() => overviewRequests.run(
    () => Promise.all([getGameCatalogOverview(), getPlatforms(), getSources()]), {
      onStart: () => setOverviewError(null),
      onSuccess: ([data, platformList, sourceList]) => {
        setOverview(data);
        setPlatforms(platformList);
        setSources(sourceList);
        if (legacyGamePassFilterRef.current) {
          const gamePassSource = sourceList.find(item => item.code === "GAME_PASS");
          legacyGamePassFilterRef.current = false;
          setSource(gamePassSource ? String(gamePassSource.id) : "");
        }
      },
      onError: reason => setOverviewError(getApiErrorMessage(reason, "Не удалось загрузить статистику игр")),
    },
  ), [overviewRequests]);
  useEffect(() => { void loadOverview(); }, [loadOverview]);
  const load = () => Promise.all([loadOverview(), loadPage()]);
  const dialogOpen = Boolean(editing || editingSession || steamImportOpen || xboxImportOpen || qualityRows);
  useEffect(() => {
    if (dialogOpen) { dialogWasOpenRef.current = true; return; }
    if (!dialogWasOpenRef.current || loading) return;
    dialogWasOpenRef.current = false;
    const fallback = triggerRef.current?.dataset.sessionId ? sessionAddRef.current : addRef.current;
    (triggerRef.current?.isConnected ? triggerRef.current : fallback)?.focus({ preventScroll: true });
  }, [dialogOpen, loading]);
  useEffect(() => {
    setAchievementProviderByGame({});
  }, [platform, source]);
  useEffect(() => {
    if (legacyGamePassFilterRef.current) return;
    try {
      sessionStorage.setItem(
        GAME_FILTERS_STORAGE_KEY,
        JSON.stringify({ query, status, platform, source } satisfies GameFilters),
      );
    } catch {
      // Фильтры продолжат работать без сохранения, если хранилище недоступно.
    }
  }, [platform, query, source, status]);
  useEffect(() => {
    if (catalogPage.loading || catalogPage.error) return;
    try {
      sessionStorage.setItem(GAME_VISIBLE_COUNT_STORAGE_KEY, String(Math.max(GAME_PAGE_SIZE, visibleGames.length)));
    } catch {
      // Количество показанных игр сбросится после возврата, если хранилище недоступно.
    }
  }, [catalogPage.loading, catalogPage.error, visibleGames.length]);

  const openGame = useCallback((id: number, withLibrary: boolean) => dialogRequests.run(async () => {
    const [game, copies] = await Promise.all([getGame(id), withLibrary ? getGameCopies(id) : []]);
    if (game.itemType !== "GAME") throw new Error("Игра не найдена");
    const library = copies.at(-1);
    const progress = library && supportsXboxProgress(library)
      ? (await getXboxAchievementGroups(library.id)).find(group => group.groupType === "BASE_GAME")
      : undefined;
    return { game, library, progress };
  }, {
    onStart: () => setOpeningDialog(true),
    onSuccess: setEditing,
    onError: reason => showToast(getApiErrorMessage(reason, "Не удалось открыть игру"), "error"),
    onFinish: () => setOpeningDialog(false),
  }), [dialogRequests, showToast]);

  useEffect(() => {
    const edit = searchParams.get("edit");
    const id = Number(edit);
    if (!edit || !Number.isSafeInteger(id) || id < 1 || loading || error) return;
    setSearchParams({}, { replace: true });
    void openGame(id, true);
  }, [error, loading, openGame, searchParams, setSearchParams]);

  const openSession = (session?: GameSession) => dialogRequests.run(async () => ({
    session,
    library: session ? [await getGameLibraryCopy(session.libraryEntryId)] : await getGameLibrary(),
  }), {
    onStart: () => setOpeningDialog(true),
    onSuccess: setEditingSession,
    onError: reason => showToast(getApiErrorMessage(reason, "Не удалось открыть игровую сессию"), "error"),
    onFinish: () => setOpeningDialog(false),
  });
  const openQuality = () => dialogRequests.run(getGameQuality, {
    onStart: () => setOpeningDialog(true),
    onSuccess: rows => setQualityRows(rows.sort((left, right) => right.issues.length - left.issues.length ||
      left.game.title.localeCompare(right.game.title, "ru"))),
    onError: reason => showToast(getApiErrorMessage(reason, "Не удалось проверить библиотеку"), "error"),
    onFinish: () => setOpeningDialog(false),
  });

  const sessions = overview?.sessions.recent ?? [];
  const sessionPlaytime = overview?.sessions.totalMinutes ?? 0;
  const statistics = overview?.catalog;
  const copiesStats = overview?.copies;
  const qualityCount = overview?.qualityCount ?? 0;
  const updateRecentSteamProgress = async () => {
    setSyncingSteamRecent(true);
    try {
      const result = await syncRecentSteamProgress();
      setSteamRecentResult(result);
      if (result.updated + result.initiallySynced + result.playtimeUpdated > 0)
        await load();
      const message =
        `Steam: недавних обновлено ${result.updated}, впервые загружено ` +
        `${result.initiallySynced}, время обновлено у ${result.playtimeUpdated}, ` +
        `осталось ${result.remainingUnsynced}`;
      showToast(
        result.failed > 0 ? `${message}, ошибок ${result.failed}` : message,
        result.failed > 0 ? "error" : "success",
      );
    } catch (reason) {
      showToast(
        reason instanceof Error
          ? reason.message
          : "Не удалось обновить достижения Steam",
        "error",
      );
    } finally {
      setSyncingSteamRecent(false);
    }
  };
  const updateXboxProgress = async () => {
    setSyncingXbox(true);
    try {
      const result = await syncLinkedXboxProgress();
      setXboxSyncResult(result);
      if (
        result.updated +
          result.initialized +
          result.completionsRecorded +
          result.playtimeUpdated >
        0
      )
        await load();
      const message =
        `Xbox: обновлено ${result.updated}, впервые загружено ${result.initialized}, ` +
        `уже актуально ${result.upToDate}, время обновлено ${result.playtimeUpdated}, ` +
        `в историю добавлено время ${result.playthroughPlaytimeUpdated}, ` +
        `без связи ${result.skippedUnlinked}`;
      const hasErrors = result.failed > 0 || result.playtimeSyncFailed;
      showToast(
        hasErrors
          ? `${message}, ошибок достижений ${result.failed}${result.playtimeSyncFailed ? ", время не загружено" : ""}`
          : message,
        hasErrors ? "error" : "success",
      );
    } catch (reason) {
      showToast(
        reason instanceof Error
          ? reason.message
          : "Не удалось обновить достижения Xbox",
        "error",
      );
    } finally {
      setSyncingXbox(false);
    }
  };
  return (
    <div ref={pageRef} className="games-library-page" onClickCapture={event => { if (!dialogOpen && event.target instanceof Element) { const button = event.target.closest<HTMLButtonElement>("button"); if (button) triggerRef.current = button; } }}>
      <section className="games-catalog-toolbar" aria-label="Управление каталогом игр">
        <div className="games-catalog-tabs" role="group" aria-label="Статус игры">{([
          ["", "Все"], ["IN_PROGRESS", "Играю"], ["COMPLETED", "Пройдено"], ["NOT_STARTED", "Не начато"], ["PLANNED", "В планах"], ["PAUSED", "На паузе"], ["DROPPED", "Брошено"],
        ] as const).map(([value, label]) => <button type="button" key={value || "all"} aria-pressed={status === value} onClick={() => { if (value !== status) { reset(); setStatus(value); } }}>{label}</button>)}</div>
        <div className="games-catalog-search"><Search aria-hidden="true" /><input type="search" aria-label="Найти игру" value={query} onChange={event => { reset(); setQuery(event.target.value); }} placeholder="Найти игру" /></div>
        <button ref={addRef} type="button" className="primary-button icon-button games-catalog-add" disabled={loading || Boolean(error) || openingDialog || syncingXbox || syncingSteamRecent} onClick={() => setEditing("new")}><Plus aria-hidden="true" />Добавить игру</button>
        <div className="games-catalog-options">
          <div className="games-catalog-filters"><label>Платформа<select value={platform} onChange={event => { reset(); setPlatform(event.target.value); }}><option value="">Все платформы</option>{platforms.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Источник<select value={source} onChange={event => { reset(); setSource(event.target.value); }}><option value="">Все источники</option>{sources.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
          <div className="games-catalog-tools"><button type="button" className="games-catalog-tools-toggle" aria-expanded={toolsExpanded} aria-controls="games-catalog-tools" onClick={() => setToolsExpanded(value => !value)}>Импорт и синхронизация<ChevronDown aria-hidden="true" /></button><div id="games-catalog-tools" className="games-catalog-tools-actions" data-expanded={toolsExpanded}>
            <button type="button" className="secondary-button icon-button" disabled={loading || Boolean(error) || openingDialog || syncingXbox || syncingSteamRecent || !copiesStats?.xboxProgressGames} onClick={() => void updateXboxProgress()} title="Обновить достижения и время связанных Xbox-игр"><RefreshCw aria-hidden="true" className={syncingXbox ? "spinning" : undefined} />{syncingXbox ? "Обновляем Xbox…" : "Обновить Xbox"}</button>
            <button type="button" className="secondary-button icon-button" disabled={loading || Boolean(error) || openingDialog || syncingXbox || syncingSteamRecent} onClick={() => setXboxImportOpen(true)}><Download aria-hidden="true" />Импорт Xbox</button>
            <button type="button" className="secondary-button icon-button" disabled={loading || Boolean(error) || openingDialog || syncingSteamRecent || syncingXbox || !copiesStats?.steamGames} onClick={() => void updateRecentSteamProgress()} title="Обновить недавние игры и загрузить достижения для 10 новых"><RefreshCw aria-hidden="true" className={syncingSteamRecent ? "spinning" : undefined} />{syncingSteamRecent ? "Обновляем Steam…" : "Обновить Steam"}</button>
            <button type="button" className="secondary-button icon-button" disabled={loading || Boolean(error) || openingDialog || syncingXbox || syncingSteamRecent} onClick={() => setSteamImportOpen(true)}><Download aria-hidden="true" />Импорт Steam</button>
          </div></div>
        </div>
      </section>
      <section className="games-catalog-layout">
        <div className="games-catalog-main">
          {xboxSyncResult && (
            <div
              className={`notice steam-recent-sync-summary${xboxSyncResult.failed || xboxSyncResult.playtimeSyncFailed ? " error" : ""}`}
            >
              <strong>Данные Xbox проверены</strong>
              <span>
                Связано: {xboxSyncResult.linkedCopies} из {xboxSyncResult.totalXboxCopies} ·
                обновлено: {xboxSyncResult.updated} · впервые загружено:{" "}
                {xboxSyncResult.initialized} · уже актуально: {xboxSyncResult.upToDate} ·
                время обновлено: {xboxSyncResult.playtimeUpdated}
              </span>
              {xboxSyncResult.playtimeUnavailable > 0 && (
                <span>
                  Время недоступно: {xboxSyncResult.playtimeUnavailable}
                  {xboxSyncResult.playtimeSyncFailed ? " — запрос OpenXBL не выполнен" : ""}
                </span>
              )}
              {xboxSyncResult.playthroughPlaytimeUpdated > 0 && (
                <span>
                  Время добавлено в историю прохождений:{" "}
                  {xboxSyncResult.playthroughPlaytimeUpdated}
                </span>
              )}
              {xboxSyncResult.skippedUnlinked > 0 && (
                <span>Без связи с Xbox: {xboxSyncResult.skippedUnlinked}</span>
              )}
              {xboxSyncResult.completionsRecorded > 0 && (
                <span>
                  Добавлено прохождений: {xboxSyncResult.completionsRecorded}
                </span>
              )}
              {xboxSyncResult.games
                .filter((item) => item.status === "FAILED")
                .map((item) => (
                  <small key={item.libraryEntryId}>
                    {item.title}: {item.message}
                  </small>
                ))}
            </div>
          )}
          {steamRecentResult && (
            <div
              className={`notice steam-recent-sync-summary${steamRecentResult.failed ? " error" : ""}`}
            >
              <strong>Достижения Steam проверены</strong>
              <span>
                Недавних игр: {steamRecentResult.recentlyPlayed} · в библиотеке:{" "}
                {steamRecentResult.matchedLibraryCopies} · обновлено:{" "}
                {steamRecentResult.updated} · уже актуально:{" "}
                {steamRecentResult.upToDate}
                {steamRecentResult.playtimeUpdated > 0 &&
                  ` · время обновлено: ${steamRecentResult.playtimeUpdated}`}
                {steamRecentResult.notImported > 0 &&
                  ` · не импортировано: ${steamRecentResult.notImported}`}
              </span>
              {(steamRecentResult.initiallySynced > 0 ||
                steamRecentResult.remainingUnsynced > 0) && (
                <span>
                  Впервые синхронизировано:{" "}
                  {steamRecentResult.initiallySynced} · осталось без
                  синхронизации: {steamRecentResult.remainingUnsynced}
                </span>
              )}
              {steamRecentResult.games
                .filter((item) => item.status === "FAILED")
                .map((item) => (
                  <small key={item.libraryEntryId}>
                    {item.title}: {item.message}
                  </small>
                ))}
            </div>
          )}
          <div className="games-catalog-heading"><h2>Каталог</h2><output aria-live="polite" aria-atomic="true">{loading ? 'Загружаем игры…' : error ? 'Игры не загружены' : `Показано: ${visibleGames.length} из ${total}`}</output></div>
          {loading ? <LoadingState message="Загружаем игры…" /> : error ? <ErrorState title="Не удалось загрузить игры" message={error} onRetry={() => void load()} /> : visibleGames.length === 0 ? (
            <div className="games-catalog-empty"><Gamepad2 aria-hidden="true" /><h2>{query.trim() || status || platform || source ? "Игры не найдены" : "Каталог пока пуст"}</h2><p>{query.trim() || status || platform || source ? "Попробуйте изменить поиск или фильтры." : "Добавьте первую игру в каталог."}</p>{(query.trim() || status || platform || source) && <button type="button" className="secondary-button" onClick={() => { setQuery(""); setStatus(""); setPlatform(""); setSource(""); reset(); }}>Сбросить фильтры</button>}</div>
          ) : (
            <>
              <section className="games-catalog-grid">
              {visibleGames.map(({ game, copies }) => {
                const platformNames = [
                  ...new Set(copies.map((item) => item.platform.name)),
                ];
                const libraryLabels = [
                  ...new Set(copies.map((item) => item.source.name)),
                ];
                const matchesActiveFilter = (copy: CatalogGameCopy) =>
                  Boolean(platform || source) &&
                  (!platform || String(copy.platform.id) === platform) &&
                  (!source || String(copy.source.id) === source);
                const xboxCandidates = copies.flatMap(copy =>
                  copy.xbox && copy.xbox.totalAchievements > 0 ? [{ copy, progress: copy.xbox }] : []);
                const steamCandidates = copies.flatMap(copy =>
                  copy.steam && copy.steam.totalAchievements > 0 ? [{ copy, progress: copy.steam }] : []);
                const xboxCandidate =
                  xboxCandidates.find(({ copy }) =>
                    matchesActiveFilter(copy),
                  ) ??
                  xboxCandidates.find(
                    ({ copy }) => copy.status === "IN_PROGRESS",
                  ) ??
                  newestBy(xboxCandidates, ({ progress }) =>
                    progress.lastUpdatedAt,
                  );
                const steamCandidate =
                  steamCandidates.find(({ copy }) =>
                    matchesActiveFilter(copy),
                  ) ??
                  steamCandidates.find(
                    ({ copy }) => copy.status === "IN_PROGRESS",
                  ) ??
                  newestBy(steamCandidates, ({ progress }) =>
                    progress.lastSyncedAt,
                  );
                const hasFilteredXbox = xboxCandidates.some(({ copy }) =>
                  matchesActiveFilter(copy),
                );
                const hasFilteredSteam = steamCandidates.some(({ copy }) =>
                  matchesActiveFilter(copy),
                );
                const preferredProvider: AchievementProvider =
                  hasFilteredSteam !== hasFilteredXbox
                    ? hasFilteredSteam
                      ? "STEAM"
                      : "XBOX"
                    : xboxCandidate
                      ? "XBOX"
                      : "STEAM";
                const manuallySelected = achievementProviderByGame[game.id];
                const selectedProvider: AchievementProvider =
                  (manuallySelected === "STEAM" && steamCandidate) ||
                  (manuallySelected === "XBOX" && xboxCandidate)
                    ? manuallySelected
                    : preferredProvider;
                const selectedProgress =
                  selectedProvider === "STEAM"
                    ? steamCandidate?.progress
                    : xboxCandidate?.progress;
                const hasBothProviders = Boolean(
                  xboxCandidate && steamCandidate,
                );
                return <article className="games-catalog-card" key={game.id} data-game-id={game.id}>
                  <Link className="games-catalog-cover" to={`/games/${game.id}`} aria-label={`Открыть игру «${game.title}»`}><span className="games-catalog-cover-letter" aria-hidden="true">{game.title.slice(0, 1)}</span>{(game.coverUrl || game.backgroundUrl) && <img src={game.coverUrl || game.backgroundUrl!} alt="" loading="lazy" decoding="async" onLoad={event => { event.currentTarget.hidden = false; }} onError={event => { event.currentTarget.hidden = true; }} />}{game.favorite && <span className="games-catalog-favorite" role="img" aria-label="В избранном"><Heart aria-hidden="true" /></span>}</Link>
                  <div className="games-catalog-copy">
                    <h3><Link to={`/games/${game.id}`} title={game.title}>{game.title}</Link></h3>
                    <div className="games-catalog-platforms">{platformNames.length ? platformNames.map(name => <span key={name}>{name}</span>) : <span>Не в библиотеке</span>}</div>
                    <div className="games-catalog-meta"><span>{game.releaseYear ?? "Год не указан"}</span><p title={game.genre || undefined}>{game.genre || "Жанр не указан"}</p></div>
                    {libraryLabels.length > 0 && <p className="games-catalog-library" title={libraryLabels.join(" • ")}>{libraryLabels.join(" • ")}</p>}
                    {selectedProgress && <div className="games-catalog-progress" data-provider={selectedProvider}>
                      {hasBothProviders && <div className="games-catalog-provider" role="group" aria-label={`Источник достижений: ${game.title}`}>{(["XBOX", "STEAM"] as const).map(provider => <button type="button" key={provider} aria-pressed={selectedProvider === provider} onClick={() => setAchievementProviderByGame(current => ({ ...current, [game.id]: provider }))}>{provider === "XBOX" ? "Xbox" : "Steam"}</button>)}</div>}
                      <strong>Достижения: {selectedProgress.unlockedAchievements} из {selectedProgress.totalAchievements}</strong>
                      <div className="games-catalog-progress-bar" role="progressbar" aria-label={`Достижения ${selectedProvider === "XBOX" ? "Xbox" : "Steam"}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.max(0, Math.min(100, selectedProgress.achievementPercent)))}><span style={{ width: `${Math.max(0, Math.min(100, selectedProgress.achievementPercent))}%` }} /></div>
                      {selectedProvider === "XBOX" && xboxCandidate && <span className="games-catalog-gamerscore">{xboxCandidate.progress.earnedGamerscore} из {xboxCandidate.progress.totalGamerscore} G</span>}
                    </div>}
                  </div>
                  <div className="games-catalog-personal">{game.status ? <><span className={`games-catalog-status ${game.status.toLowerCase()}`}>{statusLabels[game.status]}</span><strong className="games-catalog-rating" data-rated={game.rating != null}>{game.rating != null ? `${game.rating}/10` : "Без оценки"}</strong></> : <button type="button" className="games-catalog-add-library" disabled={loading || openingDialog || syncingXbox || syncingSteamRecent} aria-label={`Добавить в библиотеку «${game.title}»`} onClick={() => void openGame(game.id, false)}><Plus aria-hidden="true" />В библиотеку</button>}</div>
                </article>;
              })}
              </section>
              <CatalogLoadMore remaining={total - visibleGames.length} loading={loadingMore} error={moreError}
                onClick={() => void loadPage(true)} className="games-catalog-load-more" />
            </>
          )}
        </div>
        <aside className="games-catalog-statistics"><p className="eyebrow">Общая статистика</p><h2>Игры <span>{statistics?.total ?? "—"}</span></h2>
          <button type="button" className="games-catalog-statistics-toggle" aria-expanded={statisticsExpanded} aria-controls="games-catalog-statistics" onClick={() => setStatisticsExpanded(value => !value)}>Общая статистика<ChevronDown aria-hidden="true" /></button>
          <div id="games-catalog-statistics" className="games-catalog-statistics-details" data-expanded={statisticsExpanded}><dl>{([
            ["Количество игр", statistics?.total], ["В библиотеке", statistics?.inLibrary],
            ["Не начато", statistics?.notStarted], ["В планах", statistics?.planned], ["Пройдено", statistics?.completed],
            ["Играю", statistics?.inProgress], ["На паузе", statistics?.paused], ["Брошено", statistics?.dropped],
            ["Xbox", copiesStats?.xboxGames], ["PC", copiesStats?.pcGames], ["Game Pass", copiesStats?.gamePassGames],
            ["Steam", copiesStats?.steamGames], ["EA", copiesStats?.eaGames], ["Epic Games", copiesStats?.epicGames],
            ["Ubisoft Connect", copiesStats?.ubisoftGames],
            ["Игровое время", overview && `${Math.floor(sessionPlaytime / 60)} ч ${sessionPlaytime % 60} мин`],
            ["Достижения Steam", copiesStats?.steamAchievements], ["Достижения Xbox", copiesStats?.xboxAchievements],
            ["Gamerscore", copiesStats && `${copiesStats.gamerscore} G`],
          ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? "—"}</dd></div>)}</dl></div>
          <button type="button" className="secondary-button icon-button games-catalog-quality" disabled={loading || Boolean(error) || openingDialog} onClick={() => void openQuality()}><ListChecks aria-hidden="true" />Проверить библиотеку{qualityCount > 0 && <b>{qualityCount}</b>}</button>
        </aside>
      </section>
      {visibleGames.some(({ game }) => game.rawgSlug) && (
        <a
          className="rawg-attribution rawg-catalog-attribution"
          href="https://rawg.io"
          target="_blank"
          rel="noreferrer"
        >
          Данные и изображения игр: <strong>RAWG</strong>
          <span aria-hidden="true">↗</span>
        </a>
      )}
      <section className="games-catalog-sessions">
        <div className="games-catalog-session-heading">
          <div>
            <p className="eyebrow">Игровая активность</p>
            <h2>Последние игровые сессии</h2>
          </div>
          <button
            ref={sessionAddRef} type="button" className="primary-button games-catalog-session-add"
            disabled={loading || Boolean(error) || openingDialog || syncingXbox || syncingSteamRecent || !statistics?.inLibrary}
            onClick={() => void openSession()}
          >
            + Добавить сессию
          </button>
        </div>
        {!overview ? loading ? <LoadingState message="Загружаем сессии…" compact /> : <p>Не удалось загрузить сессии.</p> : sessions.length === 0 ? (
          <p className="muted">Игровых сессий пока нет.</p>
        ) : (
          <div className="games-catalog-session-list">
            {sessions.map((session) => (
              <button
                key={session.id}
                type="button" data-session-id={session.id} disabled={loading || openingDialog || syncingXbox || syncingSteamRecent}
                onClick={() => void openSession(session)}
              >
                <span>
                  <strong>{session.title}</strong>
                  <small>
                    {new Date(session.startedAt).toLocaleString("ru-RU")}
                  </small>
                </span>
                <span className="games-catalog-session-achievements">
                  {session.unlockedAchievements > 0 && <span>Достижения: +{session.unlockedAchievements}</span>}
                  {session.earnedGamerscore > 0 && <span>+{session.earnedGamerscore} G</span>}
                </span>
                <b>
                  {Math.floor(session.durationMinutes / 60)} ч{" "}
                  {session.durationMinutes % 60} мин
                </b>
              </button>
            ))}
          </div>
        )}
      </section>
      {editing && (
        <GameForm
          game={editing === "new" ? undefined : editing.game}
          library={editing === "new" ? undefined : editing.library}
          platforms={platforms}
          sources={sources}
          progress={editing === "new" ? null : editing.progress}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
      {steamImportOpen && (
        <SteamImportDialog
          onClose={() => setSteamImportOpen(false)}
          onImported={() => {
            setSteamImportOpen(false);
            void load();
          }}
        />
      )}
      {xboxImportOpen && (
        <XboxImportDialog
          onClose={() => setXboxImportOpen(false)}
          onImported={() => {
            setXboxImportOpen(false);
            void load();
          }}
        />
      )}
      {editingSession && (
        <GameSessionForm
          session={editingSession.session}
          library={editingSession.library}
          onClose={() => setEditingSession(null)}
          onSaved={() => {
            setEditingSession(null);
            void load();
          }}
        />
      )}
      {qualityRows && (
        <GameQualityDialog
          rows={qualityRows}
          totalGames={statistics?.inLibrary ?? 0}
          onClose={() => setQualityRows(null)}
          onOpenGame={(gameId) => {
            setQualityRows(null);
            navigate(`/games/${gameId}`);
          }}
        />
      )}
    </div>
  );
}
