import { apiRequest, ApiClientError } from "./client";
import type { LibraryInput, LibraryStatus, ReleaseStatus } from "./movies";
import { catalogParams, type CatalogPage } from "./catalog";

export type Game = {
  id: number;
  title: string;
  originalTitle: string | null;
  itemType: "GAME";
  format: null;
  releaseYear: number | null;
  description: string | null;
  coverUrl: string | null;
  backgroundUrl: string | null;
  durationMinutes: null;
  releaseStatus: ReleaseStatus;
  genre: string | null;
  developer: string | null;
  releaseDate: string | null;
  xboxPlayAnywhere: boolean;
  rawgId: number | null;
  rawgSlug: string | null;
  steamGridDbGameId: number | null;
  steamGridDbGridId: number | null;
};
export type GameInput = Omit<Game, "id" | "rawgId" | "rawgSlug">;
export type RawgGameCandidate = {
  rawgId: number;
  slug: string;
  title: string;
  releaseDate: string | null;
  backgroundUrl: string | null;
  platforms: string[];
  existingContentId: number | null;
};
export type RawgGameDetails = {
  rawgId: number;
  slug: string;
  rawgUrl: string;
  title: string;
  originalTitle: string | null;
  releaseYear: number | null;
  releaseDate: string | null;
  description: string | null;
  backgroundUrl: string | null;
  genre: string | null;
  developer: string | null;
  releaseStatus: ReleaseStatus;
  platforms: string[];
  existingContentId: number | null;
};
export type SteamGridDbGameCandidate = {
  steamGridDbId: number;
  name: string;
  verified: boolean;
  types: string[];
};
export type SteamGridDbCoverCandidate = {
  steamGridDbGameId: number;
  gridId: number;
  imageUrl: string;
  thumbnailUrl: string | null;
  score: number;
  style: string | null;
  authorName: string | null;
};
export type SteamImportMatch =
  | "ALREADY_IMPORTED"
  | "MATCHED"
  | "REVIEW"
  | "NEW";
export type SteamImportPreviewItem = {
  appId: number;
  title: string;
  playtimeMinutes: number;
  lastPlayedAt: string | null;
  iconUrl: string | null;
  match: SteamImportMatch;
  matchedContentId: number | null;
  matchedContentTitle: string | null;
  matchedLibraryEntryId: number | null;
};
export type SteamImportPreview = {
  profileName: string;
  totalGames: number;
  totalPlaytimeMinutes: number;
  alreadyImported: number;
  matchedExisting: number;
  reviewRequired: number;
  newGames: number;
  games: SteamImportPreviewItem[];
};
export type SteamImportResult = {
  requested: number;
  imported: number;
  catalogCreated: number;
  linkedExistingCatalog: number;
  skippedAlreadyImported: number;
  rawgEnriched: number;
  steamGridDbCovers: number;
  backupFile: string;
};
export type SteamImportPreparation = {
  backupToken: string;
  backupFile: string;
};
export type SteamImportSelection = {
  appId: number;
  resolution?: "SUGGESTED_MATCH" | "NEW_GAME";
};
export type XboxImportMatch =
  | "ALREADY_IMPORTED"
  | "MATCHED"
  | "REVIEW"
  | "NEW";
export type XboxImportPreviewItem = {
  titleId: number;
  title: string;
  platformCode: "PC" | "ORIGINAL_XBOX" | "XBOX_360" | "XBOX_ONE" | "XBOX_SERIES";
  lastPlayedAt: string | null;
  imageUrl: string | null;
  unlockedAchievements: number;
  totalAchievements: number;
  earnedGamerscore: number;
  totalGamerscore: number;
  suggestedSourceCode: "XBOX_STORE" | "MICROSOFT_STORE" | "GAME_PASS";
  sharedAchievementSet: boolean;
  match: XboxImportMatch;
  matchedContentId: number | null;
  matchedContentTitle: string | null;
  matchedLibraryEntryId: number | null;
};
export type XboxImportPreview = {
  totalGames: number;
  alreadyImported: number;
  matchedExisting: number;
  reviewRequired: number;
  newGames: number;
  games: XboxImportPreviewItem[];
};
export type XboxImportPreparation = {
  backupToken: string;
  backupFile: string;
};
export type XboxImportSelection = {
  titleId: number;
  sourceCode: "XBOX_STORE" | "MICROSOFT_STORE" | "GAME_PASS";
  resolution?: "SUGGESTED_MATCH" | "NEW_GAME";
};
export type XboxImportResult = {
  requested: number;
  imported: number;
  catalogCreated: number;
  linkedExistingCatalog: number;
  skippedAlreadyImported: number;
  rawgEnriched: number;
  steamGridDbCovers: number;
  backupFile: string;
};
export type Reference = {
  id: number;
  code: string;
  name: string;
  type: "DIGITAL_STORE" | "PHYSICAL" | "SUBSCRIPTION" | null;
};
export type AccessType = "OWNED" | "SUBSCRIPTION";
export type GameLibrary = {
  id: number;
  contentId: number;
  title: string;
  platform: Reference;
  source: Reference;
  accessType: AccessType;
  edition: string | null;
  acquiredAt: string | null;
  note: string | null;
  status: LibraryStatus;
  rating: number | null;
  favorite: boolean;
  startedAt: string | null;
  completedAt: string | null;
  personalNote: string | null;
  legacyPlaytimeMinutes: number;
  steamAppId: number | null;
  xboxTitleId: number | null;
};
export type GameLibraryInput = Pick<
  GameLibrary,
  | "accessType"
  | "edition"
  | "acquiredAt"
  | "note"
  | "legacyPlaytimeMinutes"
  | "status"
  | "startedAt"
  | "completedAt"
> & { platformId: number; sourceId: number };
export type XboxAchievementDetailsStatus =
  | "NOT_SYNCHRONIZED"
  | "AVAILABLE"
  | "NO_ACHIEVEMENTS"
  | "LEGACY_NOT_SUPPORTED"
  | "DETAILS_UNAVAILABLE"
  | "POSSIBLE_PC_VERSION"
  | "TITLE_PLATFORM_MISMATCH";
export type XboxProgress = {
  id: number;
  libraryEntryId: number;
  totalAchievements: number;
  unlockedAchievements: number;
  achievementPercent: number;
  totalGamerscore: number;
  earnedGamerscore: number;
  gamerscorePercent: number;
  lastUnlockedAt: string | null;
  lastUpdatedAt: string;
  achievementDetailsStatus: XboxAchievementDetailsStatus;
};
export type XboxAchievement = {
  achievementId: string;
  displayName: string;
  description: string | null;
  lockedDescription: string | null;
  iconUrl: string | null;
  gamerscore: number;
  hidden: boolean;
  unlocked: boolean;
  unlockedAt: string | null;
};
export type XboxProgressInput = Pick<
  XboxProgress,
  | "totalAchievements"
  | "unlockedAchievements"
  | "totalGamerscore"
  | "earnedGamerscore"
>;
export type XboxProgressSyncResult = {
  xboxTitleId: number;
  xboxTitle: string;
  exactAchievementDetails: boolean;
  manualDlcGroupsPreserved: boolean;
  lastUnlockedAt: string | null;
  completionRecorded: boolean;
  progress: XboxProgress;
};
export type XboxBulkSyncGame = {
  libraryEntryId: number;
  xboxTitleId: number;
  title: string;
  status: "UPDATED" | "INITIALIZED" | "UP_TO_DATE" | "FAILED";
  unlockedAchievements: number | null;
  totalAchievements: number | null;
  message: string | null;
};
export type XboxBulkSyncResult = {
  totalXboxCopies: number;
  linkedCopies: number;
  updated: number;
  initialized: number;
  upToDate: number;
  skippedUnlinked: number;
  failed: number;
  completionsRecorded: number;
  playtimeUpdated: number;
  playtimeUnavailable: number;
  playthroughPlaytimeUpdated: number;
  playtimeSyncFailed: boolean;
  games: XboxBulkSyncGame[];
};
export type SteamAchievement = {
  apiName: string;
  displayName: string;
  description: string | null;
  iconUrl: string | null;
  lockedIconUrl: string | null;
  hidden: boolean;
  unlocked: boolean;
  unlockedAt: string | null;
};
export type SteamProgress = {
  id: number;
  libraryEntryId: number;
  steamAppId: number;
  totalAchievements: number;
  unlockedAchievements: number;
  achievementPercent: number;
  lastUnlockedAt: string | null;
  lastSyncedAt: string;
  achievements: SteamAchievement[];
};
export type SteamLibrarySummary = Omit<SteamProgress, "id" | "achievements">;
export type SteamRecentSyncGame = {
  libraryEntryId: number;
  steamAppId: number;
  title: string;
  status: "UPDATED" | "INITIALIZED" | "UP_TO_DATE" | "FAILED";
  unlockedAchievements: number | null;
  totalAchievements: number | null;
  message: string | null;
};
export type SteamRecentSyncResult = {
  recentlyPlayed: number;
  matchedLibraryCopies: number;
  playtimeUpdated: number;
  updated: number;
  upToDate: number;
  initiallySynced: number;
  remainingUnsynced: number;
  notImported: number;
  failed: number;
  games: SteamRecentSyncGame[];
};
export type XboxLibrarySummary = {
  libraryEntryId: number;
  progress: XboxProgress;
  baseGame: XboxAchievementGroup | null;
};
export type GameSession = {
  id: number;
  libraryEntryId: number;
  contentId: number;
  title: string;
  startedAt: string;
  durationMinutes: number;
  note: string | null;
  unlockedAchievements: number;
  earnedGamerscore: number;
  achievementGroupId: number | null;
  achievementGroupName: string | null;
};
export type GameSessionInput = Pick<
  GameSession,
  | "startedAt"
  | "durationMinutes"
  | "note"
  | "unlockedAchievements"
  | "earnedGamerscore"
  | "achievementGroupId"
>;
export type GamePlaythrough = {
  id: number;
  libraryEntryId: number;
  playthroughNumber: number;
  completedAt: string;
  playtimeMinutes: number;
  completionSource: "MANUAL" | "STEAM_ACHIEVEMENTS" | "XBOX_ACHIEVEMENTS";
  note: string | null;
};
export type GamePlaythroughInput = Pick<
  GamePlaythrough,
  "completedAt" | "note"
>;
export type XboxAchievementGroup = {
  id: number;
  libraryEntryId: number;
  name: string;
  groupType: "BASE_GAME" | "DLC";
  totalAchievements: number;
  unlockedAchievements: number;
  achievementPercent: number;
  totalGamerscore: number;
  earnedGamerscore: number;
  gamerscorePercent: number;
  completedAt: string | null;
};
export type XboxAchievementGroupInput = Pick<
  XboxAchievementGroup,
  | "name"
  | "totalAchievements"
  | "unlockedAchievements"
  | "totalGamerscore"
  | "earnedGamerscore"
  | "completedAt"
>;

export const getGameCatalog = () =>
  apiRequest<Game[]>("/api/content?type=GAME");
export type CatalogGame = Pick<Game, "id" | "title" | "coverUrl" | "backgroundUrl" | "releaseYear" | "genre" | "rawgSlug"> & {
  status: LibraryStatus | null; rating: number | null; favorite: boolean;
};
export type CatalogGameCopy = Pick<GameLibrary, "id" | "status"> & {
  platform: Pick<Reference, "id" | "name">;
  source: Pick<Reference, "id" | "name">;
  xbox: Pick<XboxProgress, "totalAchievements" | "unlockedAchievements" | "achievementPercent" |
    "totalGamerscore" | "earnedGamerscore" | "lastUpdatedAt"> | null;
  steam: Pick<SteamLibrarySummary, "totalAchievements" | "unlockedAchievements" | "achievementPercent" | "lastSyncedAt"> | null;
};
export type GameCatalogOverview = {
  catalog: {
    total: number; inLibrary: number; notStarted: number; planned: number; completed: number; inProgress: number;
    paused: number; dropped: number;
  };
  copies: {
    xboxGames: number; xboxProgressGames: number; pcGames: number; gamePassGames: number; steamGames: number;
    eaGames: number; epicGames: number; ubisoftGames: number; steamAchievements: number; xboxAchievements: number; gamerscore: number;
  };
  qualityCount: number;
  sessions: { totalMinutes: number; recent: GameSession[] };
};
export type GameQualityIssueKind = "RAWG" | "COVER" | "STEAM_LINK" | "XBOX_LINK" | "STEAM_PROGRESS" | "XBOX_PROGRESS" | "XBOX_DETAILS";
export type GameQualityRow = { game: Pick<Game, "id" | "title" | "coverUrl" | "releaseYear">; issues: GameQualityIssueKind[] };
export const getGameCatalogPage = async (offset: number, limit: number, query: string, status: LibraryStatus | "",
  platformId: string, sourceId: string) => {
  const params = catalogParams(offset, limit, query, status);
  if (/^[1-9]\d*$/.test(platformId)) params.set("platformId", platformId);
  if (/^[1-9]\d*$/.test(sourceId)) params.set("sourceId", sourceId);
  const page = await apiRequest<CatalogPage<{ game: CatalogGame; copies: CatalogGameCopy[] }>>(`/api/games/catalog?${params}`);
  return { ...page, items: page.items.map(item => ({ ...item, id: item.game.id })) };
};
export const getGameCatalogOverview = () => apiRequest<GameCatalogOverview>("/api/games/catalog/overview");
export const getGameQuality = () => apiRequest<GameQualityRow[]>("/api/games/catalog/quality");
export const getGame = (id: number) =>
  apiRequest<Game>(`/api/content/${id}`);
export const getGameCopies = (id: number) =>
  apiRequest<GameLibrary[]>(`/api/games/content/${id}/library`);
export const getSessionsForGame = (id: number) =>
  apiRequest<GameSession[]>(`/api/games/content/${id}/sessions`);
export const getPlaythroughsForGame = (id: number) =>
  apiRequest<GamePlaythrough[]>(`/api/games/content/${id}/playthroughs`);
export const createGame = (input: GameInput) =>
  apiRequest<Game>("/api/content", {
    method: "POST",
    body: JSON.stringify(input),
  });
export const updateGame = (id: number, input: GameInput) =>
  apiRequest<Game>(`/api/content/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
export const searchRawgGames = (query: string) =>
  apiRequest<RawgGameCandidate[]>(
    `/api/games/rawg/search?query=${encodeURIComponent(query)}`,
  );
export const previewRawgGame = (rawgId: number) =>
  apiRequest<RawgGameDetails>(`/api/games/rawg/${rawgId}`);
export const createRawgGame = (rawgId: number, input: GameInput) =>
  apiRequest<Game>(`/api/games/rawg/${rawgId}`, {
    method: "POST",
    body: JSON.stringify(input),
  });
export const updateRawgGame = (
  contentId: number,
  rawgId: number,
  input: GameInput,
) =>
  apiRequest<Game>(`/api/games/rawg/${rawgId}/content/${contentId}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
export const searchSteamGridDbGames = (query: string) =>
  apiRequest<SteamGridDbGameCandidate[]>(
    `/api/games/steamgriddb/search?query=${encodeURIComponent(query)}`,
  );
export const getSteamGridDbCovers = (steamGridDbGameId: number) =>
  apiRequest<SteamGridDbCoverCandidate[]>(
    `/api/games/steamgriddb/${steamGridDbGameId}/covers`,
  );
export const previewSteamImport = () =>
  apiRequest<SteamImportPreview>("/api/games/import/steam/preview");
export const prepareSteamImport = (appIds: number[]) =>
  apiRequest<SteamImportPreparation>("/api/games/import/steam/prepare", {
    method: "POST",
    body: JSON.stringify({ appIds }),
  });
export const importSteamGames = (
  backupToken: string,
  games: SteamImportSelection[],
) =>
  apiRequest<SteamImportResult>("/api/games/import/steam", {
    method: "POST",
    body: JSON.stringify({ backupToken, games }),
  });
export const previewXboxImport = () =>
  apiRequest<XboxImportPreview>("/api/games/import/xbox/preview");
export const prepareXboxImport = (titleIds: number[]) =>
  apiRequest<XboxImportPreparation>("/api/games/import/xbox/prepare", {
    method: "POST",
    body: JSON.stringify({ titleIds }),
  });
export const importXboxGames = (
  backupToken: string,
  games: XboxImportSelection[],
) =>
  apiRequest<XboxImportResult>("/api/games/import/xbox", {
    method: "POST",
    body: JSON.stringify({ backupToken, games }),
  });
export const deleteGame = (id: number) =>
  apiRequest<void>(`/api/content/${id}`, { method: "DELETE" });
export const getPlatforms = () =>
  apiRequest<Reference[]>("/api/games/platforms");
export const getSources = () => apiRequest<Reference[]>("/api/games/sources");
export const getGameLibrary = () =>
  apiRequest<GameLibrary[]>("/api/games/library");
export const getGameLibraryCopy = (id: number) =>
  apiRequest<GameLibrary>(`/api/games/library/${id}`);
export const createGameLibrary = (contentId: number, input: GameLibraryInput) =>
  apiRequest<GameLibrary>(`/api/games/library/${contentId}`, {
    method: "POST",
    body: JSON.stringify(input),
  });
export const updateGameLibrary = (id: number, input: GameLibraryInput) =>
  apiRequest<GameLibrary>(`/api/games/library/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
export const deleteGameLibrary = (id: number) =>
  apiRequest<void>(`/api/games/library/${id}`, { method: "DELETE" });
export const putGameProfile = (contentId: number, input: LibraryInput) =>
  apiRequest(`/api/games/profile/${contentId}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
export const getXboxProgress = async (libraryId: number) => {
  try {
    return await apiRequest<XboxProgress>(
      `/api/games/library/${libraryId}/xbox-progress`,
    );
  } catch (error) {
    if (error instanceof ApiClientError && error.payload.status === 404)
      return null;
    throw error;
  }
};
export const getXboxAchievements = async (libraryId: number) => {
  try {
    return await apiRequest<XboxAchievement[]>(
      `/api/games/library/${libraryId}/xbox-progress/achievements`,
    );
  } catch (error) {
    if (error instanceof ApiClientError && error.payload.status === 404) return [];
    throw error;
  }
};
export const getXboxLibrarySummary = () =>
  apiRequest<XboxLibrarySummary[]>("/api/games/xbox-summary");
export const getSteamLibrarySummary = () =>
  apiRequest<SteamLibrarySummary[]>("/api/games/steam-summary");
export const putXboxProgress = (libraryId: number, input: XboxProgressInput) =>
  apiRequest<XboxProgress>(`/api/games/library/${libraryId}/xbox-progress`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
export const initializeXboxProgress = (libraryId: number) =>
  apiRequest<void>(
    `/api/games/library/${libraryId}/xbox-progress/initialize`,
    { method: "POST" },
  );
export const syncXboxProgress = (libraryId: number) =>
  apiRequest<XboxProgressSyncResult>(
    `/api/games/library/${libraryId}/xbox-progress/sync`,
    { method: "POST" },
  );
export const syncLinkedXboxProgress = () =>
  apiRequest<XboxBulkSyncResult>("/api/games/xbox-progress/sync-linked", {
    method: "POST",
  });
export const getSteamProgress = async (libraryId: number) => {
  try {
    return await apiRequest<SteamProgress>(
      `/api/games/library/${libraryId}/steam-progress`,
    );
  } catch (error) {
    if (error instanceof ApiClientError && error.payload.status === 404)
      return null;
    throw error;
  }
};
export const syncSteamProgress = (libraryId: number) =>
  apiRequest<SteamProgress>(
    `/api/games/library/${libraryId}/steam-progress/sync`,
    { method: "POST" },
  );
export const syncRecentSteamProgress = () =>
  apiRequest<SteamRecentSyncResult>("/api/games/steam-progress/sync-recent", {
    method: "POST",
  });
export const getGameSessions = (from?: string, to?: string) => {
  const query = new URLSearchParams();
  if (from) query.set("from", from);
  if (to) query.set("to", to);
  return apiRequest<GameSession[]>(
    `/api/games/sessions${query.size ? `?${query}` : ""}`,
  );
};
export const createGameSession = (libraryId: number, input: GameSessionInput) =>
  apiRequest<GameSession>(`/api/games/library/${libraryId}/sessions`, {
    method: "POST",
    body: JSON.stringify(input),
  });
export const updateGameSession = (id: number, input: GameSessionInput) =>
  apiRequest<GameSession>(`/api/games/sessions/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
export const deleteGameSession = (id: number) =>
  apiRequest<void>(`/api/games/sessions/${id}`, { method: "DELETE" });
export const getGamePlaythroughs = (libraryId: number) =>
  apiRequest<GamePlaythrough[]>(`/api/games/library/${libraryId}/playthroughs`);
export const createGamePlaythrough = (
  libraryId: number,
  input: GamePlaythroughInput,
) =>
  apiRequest<GamePlaythrough>(`/api/games/library/${libraryId}/playthroughs`, {
    method: "POST",
    body: JSON.stringify(input),
  });
export const updateGamePlaythrough = (
  id: number,
  input: GamePlaythroughInput,
) =>
  apiRequest<GamePlaythrough>(`/api/games/playthroughs/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
export const deleteGamePlaythrough = (id: number) =>
  apiRequest<void>(`/api/games/playthroughs/${id}`, { method: "DELETE" });
export const getXboxAchievementGroups = (libraryId: number) =>
  apiRequest<XboxAchievementGroup[]>(
    `/api/games/library/${libraryId}/achievement-groups`,
  );
export const createXboxAchievementGroup = (
  libraryId: number,
  input: XboxAchievementGroupInput,
) =>
  apiRequest<XboxAchievementGroup>(
    `/api/games/library/${libraryId}/achievement-groups`,
    { method: "POST", body: JSON.stringify(input) },
  );
export const updateXboxAchievementGroup = (
  id: number,
  input: XboxAchievementGroupInput,
) =>
  apiRequest<XboxAchievementGroup>(`/api/games/achievement-groups/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
export const deleteXboxAchievementGroup = (id: number) =>
  apiRequest<void>(`/api/games/achievement-groups/${id}`, { method: "DELETE" });
