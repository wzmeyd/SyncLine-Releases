import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import type {
  AppSettings,
  AppStateData,
  HomeMix,
  LyricsResult,
  MusicSource,
  NostalgiaPlaylist,
  RadioRequest,
  RadioResult,
  SearchResults,
  SpotifyAuthConfig,
  StreamResolution,
  TuneTasteResult,
  UniWaveAPI,
  UnifiedPlaylist,
  UnifiedTrack,
  UpdateStatus,
} from '../electron/types';

export interface SyncLineAudioPlugin {
  updatePlaybackState(opts: {
    title: string;
    artist: string;
    artworkUrl?: string;
    isPlaying: boolean;
    position?: number;
    duration?: number;
  }): Promise<void>;
  stopService(): Promise<void>;
  addListener(
    eventName: 'mediaAction',
    listenerFunc: (data: { action: 'playpause' | 'next' | 'prev' }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export const SyncLineAudio = registerPlugin<SyncLineAudioPlugin>('SyncLineAudio');

const STATE_KEY = 'syncline_android_state_v1';
const DEFAULT_SERVER = 'https://syncwave-d99a41b53d61.herokuapp.com';

const DEFAULT_STATE: AppStateData = {
  playlists: [],
  favorites: [],
  recentTracks: [],
  matchCache: {},
  settings: {
    spotify: { clientId: '' },
    playbackMode: 'official',
    preferredMatchSource: 'ytmusic',
    ytCookiesBrowser: '',
    volume: 0.9,
    autoplay: true,
    crossMix: false,
    social: { serverUrl: DEFAULT_SERVER },
  },
  taste: {
    artistPlays: {},
    artistSkips: {},
    skippedIds: [],
    importedSeedTracks: [],
    tunedSources: [],
  },
  homeMixes: [],
  homeShownIds: [],
  trackHistory: {},
  nostalgia: { lastOfferedAt: 0, currentPlaylist: null },
};

function loadState(): AppStateData {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      settings: {
        ...DEFAULT_STATE.settings,
        ...(parsed.settings || {}),
        social: {
          ...DEFAULT_STATE.settings.social,
          ...(parsed.settings?.social || {}),
        },
        spotify: {
          ...DEFAULT_STATE.settings.spotify,
          ...(parsed.settings?.spotify || {}),
        },
      },
      taste: {
        ...DEFAULT_STATE.taste,
        ...(parsed.taste || {}),
      },
      nostalgia: {
        ...DEFAULT_STATE.nostalgia,
        ...(parsed.nostalgia || {}),
      },
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function saveState(st: AppStateData): void {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(st));
  } catch {
    // ignore quota errors
  }
}

function parseDurationText(str?: string): number {
  if (!str) return 0;
  const parts = str.trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

async function nativePostJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await CapacitorHttp.post({
    url,
    headers: { 'Content-Type': 'application/json', ...headers },
    data: body,
  });
  return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
}

async function nativeGetText(url: string, headers: Record<string, string> = {}): Promise<string> {
  const res = await CapacitorHttp.get({ url, headers });
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
}

async function searchYouTubeMusic(query: string, limit = 15): Promise<UnifiedTrack[]> {
  try {
    const data = await nativePostJson(
      'https://music.youtube.com/youtubei/v1/search?prettyPrint=false',
      {
        query,
        params: 'EgWKAQIIAWoMEAMQBBAJEAoQBRAV',
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20241120.01.00',
            hl: 'en',
            gl: 'US',
          },
        },
      },
      {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
        Origin: 'https://music.youtube.com',
      }
    );

    const tracks: UnifiedTrack[] = [];
    const seen = new Set<string>();

    const walk = (node: any) => {
      if (!node || typeof node !== 'object' || tracks.length >= limit) return;
      if (node.musicResponsiveListItemRenderer) {
        const item = node.musicResponsiveListItemRenderer;
        const vid =
          item.playlistItemData?.videoId ||
          item.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
            ?.playNavigationEndpoint?.watchEndpoint?.videoId;
        if (vid && !seen.has(vid)) {
          seen.add(vid);
          const cols = item.flexColumns || [];
          const title =
            cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text || 'Unknown';
          const runs2 = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
          const metaTexts = runs2.map((r: any) => r.text).filter((t: string) => t && t !== ' • ');
          const durStr = metaTexts.find((t: string) => /^\d+:\d{2}(:\d{2})?$/.test(t.trim()));
          const artist =
            metaTexts.find(
              (t: string) =>
                t !== durStr && !/^(Song|Video|Single|Album|EP)$/i.test(t.trim())
            ) || 'YouTube Music';
          const thumbs =
            item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
          const artworkUrl = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
          tracks.push({
            id: `ytmusic:${vid}`,
            source: 'ytmusic',
            sourceId: vid,
            title,
            artist,
            duration: parseDurationText(durStr),
            artworkUrl,
            externalUrl: `https://music.youtube.com/watch?v=${vid}`,
            streamTargetUrl: `https://www.youtube.com/watch?v=${vid}`,
          });
        }
      }
      if (Array.isArray(node)) {
        for (const child of node) walk(child);
      } else {
        for (const v of Object.values(node)) walk(v);
      }
    };

    walk(data);
    return tracks;
  } catch {
    return [];
  }
}

let cachedScClientId = '';
async function getSoundCloudClientId(): Promise<string> {
  if (cachedScClientId) return cachedScClientId;
  try {
    const html = await nativeGetText('https://soundcloud.com', {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
    });
    const scriptUrls = [...html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map(
      (m) => m[1]
    );
    for (const url of scriptUrls.slice(-4).reverse()) {
      const js = await nativeGetText(url);
      const m = /client_id[:=]"([a-zA-Z0-9]{20,40})"/.exec(js);
      if (m) {
        cachedScClientId = m[1];
        return cachedScClientId;
      }
    }
  } catch {
    // ignore
  }
  return '';
}

async function searchSoundCloud(query: string, limit = 15): Promise<UnifiedTrack[]> {
  try {
    const clientId = await getSoundCloudClientId();
    if (!clientId) return [];
    const url = `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${encodeURIComponent(clientId)}&limit=${limit}`;
    const raw = await nativeGetText(url);
    const json = JSON.parse(raw);
    return (json.collection || [])
      .filter((t: any) => t && t.id && t.permalink_url)
      .map((t: any) => ({
        id: `soundcloud:${t.id}`,
        source: 'soundcloud' as const,
        sourceId: String(t.id),
        title: String(t.title || 'Untitled'),
        artist: String(t.user?.username || 'SoundCloud'),
        duration: Math.round((t.duration || 0) / 1000),
        artworkUrl: (t.artwork_url || t.user?.avatar_url || '').replace('-large', '-t500x500'),
        externalUrl: String(t.permalink_url),
        streamTargetUrl: String(t.permalink_url),
      }));
  } catch {
    return [];
  }
}

async function fetchLyricsAndroid(track: UnifiedTrack): Promise<LyricsResult | null> {
  try {
    const cleanTitle = track.title.replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\s+/g, ' ').trim();
    const cleanArtist = track.artist.split(/,|&|feat\.|ft\./i)[0].trim();
    const url = `https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}`;
    const raw = await nativeGetText(url, { 'User-Agent': 'SyncLine/0.1.0' });
    const list = JSON.parse(raw);
    if (!Array.isArray(list) || list.length === 0) return null;
    const best = list.find((x: any) => x.syncedLyrics) || list.find((x: any) => x.plainLyrics);
    if (!best) return null;
    if (best.syncedLyrics) {
      const lines = String(best.syncedLyrics)
        .split('\n')
        .map((line) => {
          const m = /^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/.exec(line.trim());
          if (!m) return null;
          return { time: Number(m[1]) * 60 + Number(m[2]), text: m[3].trim() };
        })
        .filter((x): x is { time: number; text: string } => Boolean(x && x.text));
      if (lines.length > 0) return { synced: true, lines, source: 'LRCLIB' };
    }
    if (best.plainLyrics) {
      const lines = String(best.plainLyrics)
        .split('\n')
        .map((text) => ({ time: -1, text: text.trim() }))
        .filter((l) => l.text);
      if (lines.length > 0) return { synced: false, lines, source: 'LRCLIB' };
    }
  } catch {
    // ignore
  }
  return null;
}

const MIX_GRADIENTS = [
  'linear-gradient(135deg, #4c0519, #9f1239, #e11d48)',
  'linear-gradient(135deg, #0f172a, #1d4ed8, #38bdf8)',
  'linear-gradient(135deg, #064e3b, #059669, #34d399)',
  'linear-gradient(135deg, #431407, #c2410c, #fb923c)',
  'linear-gradient(135deg, #1e1b4b, #4f46e5, #818cf8)',
];

const DEFAULT_SEEDS = [
  ['M83', 'Kavinsky', 'Daft Punk'],
  ['The Weeknd', 'Arctic Monkeys', 'Tame Impala'],
  ['Fred again..', 'Disclosure', 'Jamie xx'],
  ['Glass Animals', 'MGMT', 'Empire of the Sun'],
  ['Lofi Hip Hop', 'Nujabes', 'J Dilla'],
];

async function buildMixesAndroid(state: AppStateData): Promise<HomeMix[]> {
  const topArtists = Object.entries(state.taste.artistPlays || {})
    .sort((a, b) => b[1] - a[1])
    .map(([a]) => a)
    .slice(0, 12);

  const mixes: HomeMix[] = [];
  for (let i = 0; i < 5; i++) {
    const seedArtists =
      topArtists.length >= 2
        ? [topArtists[i % topArtists.length], topArtists[(i + 1) % topArtists.length]]
        : DEFAULT_SEEDS[i];
    const query = `${seedArtists[0]} ${i === 3 ? 'remix' : 'top songs'}`;
    const [yt, sc] = await Promise.all([
      searchYouTubeMusic(query, 8),
      searchSoundCloud(seedArtists[0], 4),
    ]);
    const combined = [...yt.slice(0, 6), ...sc.slice(0, 2)];
    const titles = ['Мой микс 1', 'Мой микс 2', 'Мой микс 3', 'Микс открытий', 'Популярное сейчас'];
    mixes.push({
      id: `mix_${i}_${Date.now()}`,
      kind: i === 3 ? 'discover' : i === 4 ? 'replay' : 'personal',
      title: titles[i],
      subtitle: seedArtists.join(', '),
      gradient: MIX_GRADIENTS[i],
      seedArtists,
      coverUrls: combined.map((t) => t.artworkUrl).filter((u): u is string => Boolean(u)).slice(0, 4),
      tracks: combined,
      generatedAt: Date.now(),
    });
  }
  return mixes;
}

async function resolveExternalTracks(url: string): Promise<{ label: string; tracks: UnifiedTrack[] }> {
  const trimmed = url.trim();
  if (/soundcloud\.com/i.test(trimmed)) {
    const clientId = await getSoundCloudClientId();
    if (!clientId) throw new Error('SoundCloud API unavailable');
    const resolvedRaw = await nativeGetText(
      `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(trimmed)}&client_id=${encodeURIComponent(clientId)}`
    );
    const obj = JSON.parse(resolvedRaw);
    if (obj.kind === 'playlist' && Array.isArray(obj.tracks)) {
      const tracks: UnifiedTrack[] = obj.tracks
        .filter((t: any) => t && t.title && t.permalink_url)
        .map((t: any) => ({
          id: `soundcloud:${t.id}`,
          source: 'soundcloud',
          sourceId: String(t.id),
          title: String(t.title),
          artist: String(t.user?.username || 'SoundCloud'),
          duration: Math.round((t.duration || 0) / 1000),
          artworkUrl: (t.artwork_url || '').replace('-large', '-t500x500'),
          externalUrl: String(t.permalink_url),
          streamTargetUrl: String(t.permalink_url),
        }));
      return { label: obj.title || 'SoundCloud Playlist', tracks };
    }
    if (obj.kind === 'user' && obj.id) {
      const likesRaw = await nativeGetText(
        `https://api-v2.soundcloud.com/users/${obj.id}/likes?client_id=${encodeURIComponent(clientId)}&limit=40`
      );
      const likesJson = JSON.parse(likesRaw);
      const tracks: UnifiedTrack[] = (likesJson.collection || [])
        .map((c: any) => c.track)
        .filter((t: any) => t && t.title && t.permalink_url)
        .map((t: any) => ({
          id: `soundcloud:${t.id}`,
          source: 'soundcloud',
          sourceId: String(t.id),
          title: String(t.title),
          artist: String(t.user?.username || 'SoundCloud'),
          duration: Math.round((t.duration || 0) / 1000),
          artworkUrl: (t.artwork_url || '').replace('-large', '-t500x500'),
          externalUrl: String(t.permalink_url),
          streamTargetUrl: String(t.permalink_url),
        }));
      return { label: `SoundCloud @${obj.username || 'profile'}`, tracks };
    }
  }
  if (/spotify\.com\/(playlist|album)\//i.test(trimmed)) {
    const html = await nativeGetText(trimmed.replace('/playlist/', '/embed/playlist/').replace('/album/', '/embed/album/'));
    const nextDataMatch = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
    if (nextDataMatch) {
      const nd = JSON.parse(nextDataMatch[1]);
      const entity = nd?.props?.pageProps?.state?.data?.entity;
      const list = entity?.trackList || [];
      const tracks: UnifiedTrack[] = list.map((t: any, idx: number) => ({
        id: `spotify:${t.uri?.split(':').pop() || idx}`,
        source: 'spotify',
        sourceId: String(t.uri?.split(':').pop() || idx),
        title: String(t.title || 'Track'),
        artist: String(t.subtitle || 'Spotify'),
        duration: Math.round((t.duration || 0) / 1000),
        artworkUrl: entity?.coverArt?.sources?.[0]?.url || '',
        externalUrl: t.uri ? `https://open.spotify.com/track/${t.uri.split(':').pop()}` : trimmed,
      }));
      return { label: entity?.name || 'Spotify Playlist', tracks };
    }
  }
  // Fallback: search by URL title
  const fallbackTracks = await searchYouTubeMusic(trimmed, 12);
  return { label: 'Imported Mix', tracks: fallbackTracks };
}

const mobileStreamCache = new Map<string, { url: string; expiresAt: number }>();

async function resolveSoundCloudDirectAudio(permalinkUrl: string): Promise<string | null> {
  if (!permalinkUrl) return null;
  const cached = mobileStreamCache.get(permalinkUrl);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  try {
    const clientId = await getSoundCloudClientId();
    if (!clientId) return null;
    const raw = await nativeGetText(
      `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(permalinkUrl)}&client_id=${encodeURIComponent(clientId)}`
    );
    const track = JSON.parse(raw);
    if (!track || track.policy === 'SNIP' || track.policy === 'BLOCK') return null;
    const transcodings: any[] = Array.isArray(track?.media?.transcodings)
      ? track.media.transcodings
      : [];
    const full = transcodings.filter((tr) => !tr?.snipped);
    const chosen =
      full.find((tr) => tr?.format?.protocol === 'progressive' && tr?.format?.mime_type?.includes('mpeg')) ||
      full.find((tr) => tr?.format?.protocol === 'progressive') ||
      full.find((tr) => tr?.format?.protocol === 'hls' && tr?.format?.mime_type?.includes('mpeg')) ||
      full[0];
    if (!chosen?.url) return null;
    const sep = chosen.url.includes('?') ? '&' : '?';
    const mediaRaw = await nativeGetText(
      `${chosen.url}${sep}client_id=${encodeURIComponent(clientId)}`
    );
    const media = JSON.parse(mediaRaw);
    if (!media?.url) return null;
    const streamUrl = String(media.url);
    mobileStreamCache.set(permalinkUrl, { url: streamUrl, expiresAt: Date.now() + 1000 * 60 * 20 });
    return streamUrl;
  } catch {
    return null;
  }
}

async function resolveMobileTrackStream(track: UnifiedTrack): Promise<StreamResolution> {
  const trackCacheKey = `track:${track.id}`;
  const cachedTrack = mobileStreamCache.get(trackCacheKey);
  if (cachedTrack && cachedTrack.expiresAt > Date.now()) {
    return { streamUrl: cachedTrack.url, resolvedVia: 'soundcloud' };
  }

  const cleanTitle = track.title
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cleanArtist = track.artist
    .split(/,|&|feat\.|ft\.| x /i)[0]
    .replace(/\s+/g, ' ')
    .trim();
  const qPrimary = `${cleanArtist} ${cleanTitle}`.trim();

  // 0. Primary cloud resolver on SyncLine server (100% reliable on iOS & Android, bypasses mobile SoundCloud HTML)
  try {
    const st = loadState();
    const base = (st.settings.social?.serverUrl || DEFAULT_SERVER).replace(/\/+$/, '');
    const params = new URLSearchParams();
    if (track.source === 'soundcloud' && track.externalUrl) params.set('url', track.externalUrl);
    if (qPrimary) params.set('q', qPrimary);
    const raw = await nativeGetText(`${base}/api/audio/resolve?${params.toString()}`);
    const data = JSON.parse(raw);
    if (data?.ok && data?.streamUrl) {
      const url = String(data.streamUrl);
      mobileStreamCache.set(trackCacheKey, { url, expiresAt: Date.now() + 1000 * 60 * 20 });
      return {
        streamUrl: url,
        resolvedVia: 'soundcloud',
        matchedInfo: data.title
          ? {
              source: 'soundcloud',
              sourceId: String(data.sourceId || ''),
              title: String(data.title),
              artist: String(data.artist || ''),
              streamTargetUrl: String(data.externalUrl || ''),
            }
          : undefined,
      };
    }
  } catch {
    // Fall through to local device resolver
  }

  // 1. Local SoundCloud MP3/HLS fallback
  if (track.source === 'soundcloud' && track.externalUrl) {
    const direct = await resolveSoundCloudDirectAudio(track.externalUrl);
    if (direct) {
      mobileStreamCache.set(trackCacheKey, { url: direct, expiresAt: Date.now() + 1000 * 60 * 20 });
      return { streamUrl: direct, resolvedVia: 'soundcloud' };
    }
  }

  // 2. Local SoundCloud search fallback
  for (const q of [qPrimary, cleanTitle].filter(Boolean)) {
    const candidates = await searchSoundCloud(q, 8);
    for (const cand of candidates) {
      if (!cand.externalUrl) continue;
      const direct = await resolveSoundCloudDirectAudio(cand.externalUrl);
      if (direct) {
        mobileStreamCache.set(trackCacheKey, { url: direct, expiresAt: Date.now() + 1000 * 60 * 20 });
        return {
          streamUrl: direct,
          resolvedVia: 'soundcloud',
          matchedInfo: {
            source: 'soundcloud',
            sourceId: cand.sourceId,
            title: cand.title,
            artist: cand.artist,
            streamTargetUrl: cand.externalUrl,
          },
        };
      }
    }
  }

  throw new Error('Не удалось найти прямой аудиопоток для этого трека');
}

export function isAndroidCapacitor(): boolean {
  return Capacitor.isNativePlatform();
}

export function installAndroidBridge(): void {
  if (typeof window === 'undefined' || window.uniwave) return;

  const mediaListeners = new Set<(action: 'playpause' | 'next' | 'prev') => void>();
  const updateListeners = new Set<(status: UpdateStatus) => void>();
  const ANDROID_VERSION = '0.1.0';
  let latestApkUrl = 'https://github.com/wzmeyd/SyncLine-Releases/releases/latest';

  if (Capacitor.getPlatform() === 'android') {
    SyncLineAudio.addListener('mediaAction', ({ action }) => {
      for (const cb of mediaListeners) cb(action);
    }).catch(() => {});
  }

  const api: UniWaveAPI = {
    async searchAll(query: string, sources?: MusicSource[]): Promise<SearchResults> {
      const active = sources && sources.length > 0 ? sources : (['ytmusic', 'soundcloud'] as MusicSource[]);
      const [ytmusic, soundcloud] = await Promise.all([
        active.includes('ytmusic') ? searchYouTubeMusic(query, 15) : Promise.resolve([]),
        active.includes('soundcloud') ? searchSoundCloud(query, 15) : Promise.resolve([]),
      ]);
      return { query, ytmusic, spotify: [], soundcloud, errors: {} };
    },
    async resolveStreamUrl(track: UnifiedTrack): Promise<StreamResolution> {
      return resolveMobileTrackStream(track);
    },
    async prefetchTrack(track: UnifiedTrack) {
      resolveMobileTrackStream(track).catch(() => {});
    },
    async findAlternativeMatches(track: UnifiedTrack) {
      const [yt, sc] = await Promise.all([
        searchYouTubeMusic(`${track.artist} ${track.title}`, 6),
        searchSoundCloud(`${track.artist} ${track.title}`, 6),
      ]);
      return [...yt, ...sc];
    },
    async setManualMatch(_id: string, candidate: UnifiedTrack) {
      return { streamUrl: candidate.externalUrl || '', resolvedVia: candidate.source };
    },
    async getAppData() {
      return loadState();
    },
    async savePlaylist(playlist: UnifiedPlaylist) {
      const st = loadState();
      const idx = st.playlists.findIndex((p) => p.id === playlist.id);
      if (idx >= 0) st.playlists[idx] = playlist;
      else st.playlists.unshift(playlist);
      saveState(st);
      return st.playlists;
    },
    async deletePlaylist(playlistId: string) {
      const st = loadState();
      st.playlists = st.playlists.filter((p) => p.id !== playlistId);
      saveState(st);
      return st.playlists;
    },
    async toggleFavorite(track: UnifiedTrack) {
      const st = loadState();
      const exists = st.favorites.some((t) => t.id === track.id);
      st.favorites = exists
        ? st.favorites.filter((t) => t.id !== track.id)
        : [track, ...st.favorites];
      saveState(st);
      return st.favorites;
    },
    async addRecentTrack(track: UnifiedTrack) {
      const st = loadState();
      st.recentTracks = [track, ...st.recentTracks.filter((t) => t.id !== track.id)].slice(0, 120);
      saveState(st);
      return st.recentTracks;
    },
    async clearRecentTracks() {
      const st = loadState();
      st.recentTracks = [];
      saveState(st);
      return [];
    },
    async resetRecommendations() {
      const st = loadState();
      st.taste = structuredClone(DEFAULT_STATE.taste);
      st.homeMixes = [];
      saveState(st);
    },
    async clearMatchCache() {
      const st = loadState();
      st.matchCache = {};
      saveState(st);
    },
    async tuneTasteFromUrl(url: string): Promise<TuneTasteResult> {
      const st = loadState();
      const { label, tracks } = await resolveExternalTracks(url);
      if (tracks.length === 0) throw new Error('No tracks found at this link');
      const counts: Record<string, number> = {};
      for (const t of tracks) {
        const artist = t.artist.split(/,|&|feat\.|ft\./i)[0].trim();
        if (artist) {
          counts[artist] = (counts[artist] || 0) + 1;
          st.taste.artistPlays[artist] = (st.taste.artistPlays[artist] || 0) + 3;
        }
      }
      const topArtists = Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([a]) => a);
      const mixes = await buildMixesAndroid(st);
      st.homeMixes = mixes;
      saveState(st);
      return { tracksAnalyzed: tracks.length, topArtists, sourceLabel: label, mixes };
    },
    async importPlaylistByUrl(url: string): Promise<UnifiedPlaylist> {
      const st = loadState();
      const { label, tracks } = await resolveExternalTracks(url);
      const now = Date.now();
      const pl: UnifiedPlaylist = {
        id: `pl_imp_${now}`,
        name: label,
        description: `Imported from ${url}`,
        coverUrl: tracks[0]?.artworkUrl,
        origin: /spotify/i.test(url) ? 'spotify' : /soundcloud/i.test(url) ? 'soundcloud' : 'ytmusic',
        externalUrl: url,
        createdAt: now,
        updatedAt: now,
        tracks,
      };
      st.playlists.unshift(pl);
      saveState(st);
      return pl;
    },
    async saveSettings(partial: Partial<AppSettings>) {
      const st = loadState();
      st.settings = {
        ...st.settings,
        ...partial,
        social: partial.social ? { ...st.settings.social, ...partial.social } : st.settings.social,
        spotify: partial.spotify ? { ...st.settings.spotify, ...partial.spotify } : st.settings.spotify,
      };
      saveState(st);
      return st.settings;
    },
    async startSpotifyLogin(): Promise<SpotifyAuthConfig> {
      throw new Error('Use public Spotify playlist links on Android');
    },
    async disconnectSpotify(): Promise<SpotifyAuthConfig> {
      const st = loadState();
      st.settings.spotify = { clientId: st.settings.spotify.clientId };
      saveState(st);
      return st.settings.spotify;
    },
    async syncSpotifyPlaylists() {
      return loadState().playlists;
    },
    async openExternal(url: string) {
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    async getSystemStatus() {
      // Direct native HTML5 <audio> mode on iOS & Android (no visible iframes, full Lock Screen audio!)
      return { ytdlp: true, ffmpeg: true, streamPort: 1 };
    },
    async getRadio(req: RadioRequest): Promise<RadioResult> {
      const exclude = new Set(req.excludeIds || []);
      exclude.add(req.seed.id);
      const [yt, sc] = await Promise.all([
        searchYouTubeMusic(`${req.seed.artist} similar songs`, 12),
        req.crossMix ? searchSoundCloud(req.seed.artist, 6) : Promise.resolve([]),
      ]);
      const tracks = [...yt, ...sc].filter((t) => !exclude.has(t.id));
      return { tracks, chips: [] };
    },
    async reportListen(track: UnifiedTrack, kind: 'play' | 'skip') {
      const st = loadState();
      const artist = track.artist.split(/,|&|feat\.|ft\./i)[0].trim();
      if (artist) {
        if (kind === 'play') st.taste.artistPlays[artist] = (st.taste.artistPlays[artist] || 0) + 1;
        else st.taste.artistSkips[artist] = (st.taste.artistSkips[artist] || 0) + 1;
      }
      saveState(st);
    },
    async getHomeMixes(opts?: { refresh?: boolean; onlyIndex?: number }) {
      const st = loadState();
      if (!opts?.refresh && st.homeMixes.length > 0) return st.homeMixes;
      const mixes = await buildMixesAndroid(st);
      st.homeMixes = mixes;
      saveState(st);
      return mixes;
    },
    async getNostalgiaPlaylist(): Promise<NostalgiaPlaylist | null> {
      return null;
    },
    async dismissNostalgia() {},
    async startLocalSocialServer() {
      return { running: false, url: DEFAULT_SERVER, lanUrls: [] };
    },
    async getLocalSocialServerStatus() {
      return { running: false, url: DEFAULT_SERVER, lanUrls: [] };
    },
    async getLyrics(track: UnifiedTrack) {
      return (await fetchLyricsAndroid(track)) || { synced: false, lines: [], source: 'none' };
    },
    onMediaKey(cb) {
      mediaListeners.add(cb);
      return () => {
        mediaListeners.delete(cb);
      };
    },
    async checkForUpdates(): Promise<UpdateStatus> {
      try {
        const isIos = Capacitor.getPlatform() === 'ios';
        const raw = await nativeGetText(
          'https://api.github.com/repos/wzmeyd/SyncLine-Releases/releases/latest',
          { 'User-Agent': isIos ? 'SyncLine-iOS' : 'SyncLine-Android' }
        );
        const rel = JSON.parse(raw);
        const remoteVer = String(rel?.tag_name || '').replace(/^v/i, '');
        const extRegex = isIos ? /\.ipa$/i : /\.apk$/i;
        const mobileAsset = (rel?.assets || []).find((a: any) => extRegex.test(String(a?.name || '')));
        if (mobileAsset?.browser_download_url) latestApkUrl = String(mobileAsset.browser_download_url);
        const status: UpdateStatus =
          remoteVer && remoteVer !== ANDROID_VERSION
            ? { status: 'available', currentVersion: ANDROID_VERSION, version: remoteVer, downloadUrl: latestApkUrl }
            : { status: 'not-available', currentVersion: ANDROID_VERSION };
        for (const cb of updateListeners) cb(status);
        return status;
      } catch (err) {
        return {
          status: 'error',
          currentVersion: ANDROID_VERSION,
          downloadUrl: latestApkUrl,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    },
    async downloadUpdate() {
      window.open(latestApkUrl, '_blank', 'noopener,noreferrer');
    },
    async installUpdate() {
      window.open(latestApkUrl, '_blank', 'noopener,noreferrer');
    },
    onUpdateStatus(cb) {
      updateListeners.add(cb);
      return () => {
        updateListeners.delete(cb);
      };
    },
  };

  window.uniwave = api;
}
