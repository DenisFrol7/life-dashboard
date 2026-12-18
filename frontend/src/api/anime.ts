import { apiRequest } from './client'
import type { LibraryInput, LibraryStatus, ReleaseStatus } from './movies'
import type { SerialCard, SerialCatalogStatistics, ViewingStructure } from './series'
import { catalogParams, type CatalogPage } from './catalog'

export type AnimeSummary = { id: number; title: string; originalTitle: string | null; releaseYear: number | null; coverUrl: string | null; releaseStatus: ReleaseStatus; userStatus: LibraryStatus | null; rating: number | null; favorite: boolean; seasonCount: number; episodeCount: number; watchedEpisodeCount: number; watchedMinutes: number }
export type AnimeEpisode = { id: number; episodeNumber: number; title: string; durationMinutes: number | null; releaseDate: string | null; watched: boolean; watchCount: number }
export type AnimeSeason = { id: number; seasonNumber: number; title: string | null; releaseYear: number | null; episodes: AnimeEpisode[] }
export type AnimeDetails = Omit<AnimeSummary, 'seasonCount' | 'episodeCount' | 'watchedEpisodeCount'> & { description: string | null; startedAt: string | null; completedAt: string | null; personalNote: string | null; seasons: AnimeSeason[] }
export type AnimeMetadata = Omit<AnimeDetails, 'seasons' | 'watchedMinutes'>
export type ShikimoriPreviewItem = { shikimoriId: number; title: string; originalTitle: string | null; status: string; score: number | null; watchedEpisodes: number; rewatches: number; existingContentId: number | null }
export type ShikimoriImportPreview = { token: string; total: number; completed: number; watching: number; planned: number; existing: number; items: ShikimoriPreviewItem[]; warnings: string[] }
export type ShikimoriImportResult = { total: number; animeCreated: number; moviesCreated: number; updated: number; skipped: number; episodeWatches: number; backupFile: string }
export type ShikimoriAnimeCandidate = { shikimoriId: number; title: string; originalTitle: string | null; kind: string | null; status: string | null; coverUrl: string | null; existingContentId: number | null }
export type ShikimoriAnimeDetails = { shikimoriId: number; title: string; originalTitle: string | null; releaseYear: number | null; description: string | null; coverUrl: string | null; releaseStatus: ReleaseStatus; genre: string | null; durationMinutes: number | null; episodeCount: number; existingContentId: number | null }
export type AnimeInput = Pick<AnimeDetails, 'title' | 'originalTitle' | 'releaseYear' | 'description' | 'coverUrl' | 'releaseStatus'>

export const getAnime = () => apiRequest<AnimeSummary[]>('/api/anime')
export const getAnimeCatalogPage = (offset: number, limit: number, query: string, status: LibraryStatus | '') =>
  apiRequest<CatalogPage<SerialCard, SerialCatalogStatistics>>(`/api/anime/page?${catalogParams(offset, limit, query, status)}`)
export const getAnimeDetails = (id: number) => apiRequest<AnimeDetails>(`/api/anime/${id}`)
export const getAnimeView = (id: number) => apiRequest<ViewingStructure & { anime: AnimeMetadata }>(`/api/anime/${id}/view`)
export const createAnime = (input: AnimeInput) => apiRequest<AnimeDetails>('/api/anime', { method: 'POST', body: JSON.stringify(input) })
export const updateAnime = (id: number, input: AnimeInput) => apiRequest<AnimeDetails>(`/api/anime/${id}`, { method: 'PUT', body: JSON.stringify(input) })
export const deleteAnime = (id: number) => apiRequest<void>(`/api/anime/${id}`, { method: 'DELETE' })
export const putAnimeLibrary = (id: number, input: LibraryInput) => apiRequest<AnimeDetails>(`/api/anime/${id}/library`, { method: 'PUT', body: JSON.stringify(input) })
export const removeAnimeLibrary = (id: number) => apiRequest<void>(`/api/anime/${id}/library`, { method: 'DELETE' })
export const createAnimeSeason = (id: number, seasonNumber: number) => apiRequest<AnimeDetails>(`/api/anime/${id}/seasons`, { method: 'POST', body: JSON.stringify({ seasonNumber, title: null, releaseYear: null }) })
export const createAnimeEpisode = (seasonId: number, episodeNumber: number, title: string) => apiRequest<AnimeDetails>(`/api/anime/seasons/${seasonId}/episodes`, { method: 'POST', body: JSON.stringify({ episodeNumber, title, durationMinutes: null, releaseDate: null }) })
export const watchAnimeEpisode = (episodeId: number) => apiRequest<AnimeDetails>(`/api/anime/episodes/${episodeId}/watches`, { method: 'POST', body: JSON.stringify({ watchedAt: null }) })
export const previewShikimoriImport = (file: File) => { const body = new FormData(); body.append('file', file); return apiRequest<ShikimoriImportPreview>('/api/anime/shikimori/preview', { method: 'POST', body }) }
export const importShikimori = (token: string) => apiRequest<ShikimoriImportResult>(`/api/anime/shikimori/import/${encodeURIComponent(token)}`, { method: 'POST' })
export const searchShikimoriAnime = (query: string) => apiRequest<ShikimoriAnimeCandidate[]>(`/api/anime/shikimori/search?query=${encodeURIComponent(query)}`)
export const previewShikimoriAnime = (id: number) => apiRequest<ShikimoriAnimeDetails>(`/api/anime/shikimori/${id}`)
export const createShikimoriAnime = (id: number, input: AnimeInput) => apiRequest<AnimeDetails>(`/api/anime/shikimori/${id}`, { method: 'POST', body: JSON.stringify(input) })
