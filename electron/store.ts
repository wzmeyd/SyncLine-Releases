import fs from 'node:fs';
import path from 'node:path';
import { app, safeStorage } from 'electron';

const ENC_PREFIX = 'enc:v1:';

function encryptSecret(val?: string): string | undefined {
  if (!val) return val;
  if (val.startsWith(ENC_PREFIX)) return val;
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return ENC_PREFIX + safeStorage.encryptString(val).toString('base64');
    }
  } catch {
    // Fallback if OS keyring unavailable
  }
  return val;
}

function decryptSecret(val?: string): string | undefined {
  if (!val || !val.startsWith(ENC_PREFIX)) return val;
  try {
    if (safeStorage.isEncryptionAvailable()) {
      const buf = Buffer.from(val.slice(ENC_PREFIX.length), 'base64');
      return safeStorage.decryptString(buf);
    }
  } catch {
    return '';
  }
  return '';
}
import {
  AppSettings,
  AppStateData,
  HomeMix,
  NostalgiaPlaylist,
  UnifiedPlaylist,
  UnifiedTrack,
} from './types';

const DEFAULT_STATE: AppStateData = {
  playlists: [
    {
      id: 'pl_local_mix',
      name: 'Мой кросс-сервисный микс',
      description: 'Единый плейлист: добавляйте сюда треки из YouTube Music, Spotify и SoundCloud',
      origin: 'local',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      tracks: [],
    },
  ],
  favorites: [],
  recentTracks: [],
  matchCache: {},
  settings: {
    spotify: {
      clientId: '',
    },
    playbackMode: 'official',
    preferredMatchSource: 'ytmusic',
    ytCookiesBrowser: '',
    volume: 0.8,
    autoplay: true,
    crossMix: false,
    equalizer: {
      enabled: false,
      showInPlayerBar: false,
      preset: 'flat',
      gains: [0, 0, 0, 0, 0, 0],
    },
    social: {
      serverUrl: 'https://syncwave-d99a41b53d61.herokuapp.com',
    },
  },
  taste: {
    artistPlays: {},
    artistSkips: {},
    skippedIds: [],
  },
  homeMixes: [],
  homeShownIds: [],
  trackHistory: {},
  nostalgia: {
    lastOfferedAt: 0,
    currentPlaylist: null,
  },
};

export class AppStore {
  private filePath: string;
  private data: AppStateData;

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'uniwave-state.json');
    this.data = this.load();
  }

  private load(): AppStateData {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        return {
          ...DEFAULT_STATE,
          ...parsed,
          taste: { ...DEFAULT_STATE.taste, ...(parsed.taste || {}) },
          trackHistory: parsed.trackHistory || {},
          nostalgia: { ...DEFAULT_STATE.nostalgia, ...(parsed.nostalgia || {}) },
          settings: {
            ...DEFAULT_STATE.settings,
            ...(parsed.settings || {}),
            spotify: {
              ...DEFAULT_STATE.settings.spotify,
              ...(parsed.settings?.spotify || {}),
              accessToken: decryptSecret(parsed.settings?.spotify?.accessToken),
              refreshToken: decryptSecret(parsed.settings?.spotify?.refreshToken),
              clientSecret: decryptSecret(parsed.settings?.spotify?.clientSecret),
            },
            social: {
              ...DEFAULT_STATE.settings.social,
              ...(parsed.settings?.social || {}),
              token: decryptSecret(parsed.settings?.social?.token),
            },
            equalizer: {
              ...DEFAULT_STATE.settings.equalizer!,
              ...(parsed.settings?.equalizer || {}),
            },
          },
        };
      }
    } catch (err) {
      console.error('[AppStore] Failed to load state:', err);
    }
    return structuredClone(DEFAULT_STATE);
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const toWrite: AppStateData = {
        ...this.data,
        settings: {
          ...this.data.settings,
          spotify: {
            ...this.data.settings.spotify,
            accessToken: encryptSecret(this.data.settings.spotify.accessToken),
            refreshToken: encryptSecret(this.data.settings.spotify.refreshToken),
            clientSecret: encryptSecret(this.data.settings.spotify.clientSecret),
          },
          social: {
            ...this.data.settings.social,
            token: encryptSecret(this.data.settings.social.token),
          },
        },
      };
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(toWrite, null, 2), 'utf-8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.error('[AppStore] Failed to save state:', err);
    }
  }

  getAll(): AppStateData {
    return this.data;
  }

  savePlaylist(playlist: UnifiedPlaylist): UnifiedPlaylist[] {
    const idx = this.data.playlists.findIndex((p) => p.id === playlist.id);
    const updated = { ...playlist, updatedAt: Date.now() };
    if (idx >= 0) {
      this.data.playlists[idx] = updated;
    } else {
      this.data.playlists.unshift(updated);
    }
    this.persist();
    return this.data.playlists;
  }

  mergePlaylists(incoming: UnifiedPlaylist[]): UnifiedPlaylist[] {
    for (const pl of incoming) {
      const idx = this.data.playlists.findIndex((p) => p.id === pl.id);
      if (idx >= 0) {
        this.data.playlists[idx] = { ...pl, createdAt: this.data.playlists[idx].createdAt };
      } else {
        this.data.playlists.push(pl);
      }
    }
    this.persist();
    return this.data.playlists;
  }

  deletePlaylist(playlistId: string): UnifiedPlaylist[] {
    this.data.playlists = this.data.playlists.filter((p) => p.id !== playlistId);
    this.persist();
    return this.data.playlists;
  }

  toggleFavorite(track: UnifiedTrack): UnifiedTrack[] {
    const exists = this.data.favorites.some((t) => t.id === track.id);
    if (exists) {
      this.data.favorites = this.data.favorites.filter((t) => t.id !== track.id);
    } else {
      this.data.favorites.unshift(track);
    }
    this.persist();
    return this.data.favorites;
  }

  addRecentTrack(track: UnifiedTrack): UnifiedTrack[] {
    this.data.recentTracks = [
      track,
      ...this.data.recentTracks.filter((t) => t.id !== track.id),
    ].slice(0, 200);

    const now = Date.now();
    const prev = this.data.trackHistory[track.id];
    this.data.trackHistory[track.id] = {
      track,
      firstPlayedAt: prev?.firstPlayedAt ?? now,
      lastPlayedAt: now,
      playCount: (prev?.playCount ?? 0) + 1,
      lastNostalgiaAt: prev?.lastNostalgiaAt,
    };

    this.persist();
    return this.data.recentTracks;
  }

  clearRecentTracks(clearHistoryStats = false): UnifiedTrack[] {
    this.data.recentTracks = [];
    if (clearHistoryStats) {
      this.data.trackHistory = {};
    }
    this.persist();
    return [];
  }

  resetRecommendations(): void {
    this.data.taste = {
      artistPlays: {},
      artistSkips: {},
      skippedIds: [],
      importedSeedTracks: [],
      tunedSources: [],
    };
    this.data.homeMixes = [];
    this.data.homeShownIds = [];
    this.data.nostalgia = { lastOfferedAt: 0, currentPlaylist: null };
    this.persist();
  }

  applyTunedTaste(
    tracks: UnifiedTrack[],
    url: string,
    sourceLabel: string,
    primaryArtistFn: (artist: string) => string
  ): { topArtists: string[] } {
    const t = this.data.taste;
    const counts = new Map<string, { display: string; count: number }>();

    for (const tr of tracks) {
      const key = primaryArtistFn(tr.artist);
      if (!key) continue;
      const cur = counts.get(key) || { display: tr.artist, count: 0 };
      cur.count += 1;
      counts.set(key, cur);
    }

    const sorted = Array.from(counts.entries()).sort((a, b) => b[1].count - a[1].count);
    for (const [key, info] of sorted) {
      const boost = Math.min(info.count * 2 + 2, 20);
      t.artistPlays[key] = (t.artistPlays[key] || 0) + boost;
      delete t.artistSkips[key];
    }

    const existing = Array.isArray(t.importedSeedTracks) ? t.importedSeedTracks : [];
    const seen = new Set<string>();
    const merged: UnifiedTrack[] = [];
    for (const tr of [...tracks, ...existing]) {
      if (tr?.id && !seen.has(tr.id)) {
        seen.add(tr.id);
        merged.push(tr);
      }
      if (merged.length >= 300) break;
    }
    t.importedSeedTracks = merged;

    const topArtists = sorted.slice(0, 6).map(([, info]) => info.display);
    const prevSources = Array.isArray(t.tunedSources) ? t.tunedSources : [];
    t.tunedSources = [
      { url, label: sourceLabel, tracksCount: tracks.length, topArtists, tunedAt: Date.now() },
      ...prevSources.filter((s) => s.url !== url),
    ].slice(0, 10);

    this.persist();
    return { topArtists };
  }

  clearMatchCache(): void {
    this.data.matchCache = {};
    this.persist();
  }

  getCachedMatch(trackId: string): UnifiedTrack['matchedStream'] | undefined {
    return this.data.matchCache[trackId];
  }

  setCachedMatch(trackId: string, match: NonNullable<UnifiedTrack['matchedStream']>): void {
    this.data.matchCache[trackId] = match;
    this.persist();
  }

  recordListen(artistKey: string, trackId: string, kind: 'play' | 'skip'): void {
    const t = this.data.taste;
    if (kind === 'play') {
      t.artistPlays[artistKey] = (t.artistPlays[artistKey] || 0) + 1;
      t.skippedIds = t.skippedIds.filter((id) => id !== trackId);
    } else {
      t.artistSkips[artistKey] = (t.artistSkips[artistKey] || 0) + 1;
      t.skippedIds = [trackId, ...t.skippedIds.filter((id) => id !== trackId)].slice(0, 300);
    }
    this.persist();
  }

  saveHomeMixes(mixes: HomeMix[]): HomeMix[] {
    this.data.homeMixes = mixes;
    const newIds = mixes.flatMap((m) => m.tracks.map((t) => t.id));
    const merged = [...newIds, ...(this.data.homeShownIds || [])];
    const deduped = Array.from(new Set(merged)).slice(0, 400);
    this.data.homeShownIds = deduped;
    this.persist();
    return this.data.homeMixes;
  }

  saveNostalgiaPlaylist(playlist: NostalgiaPlaylist, markMonthlyOffer: boolean): NostalgiaPlaylist {
    const now = Date.now();
    this.data.nostalgia.currentPlaylist = playlist;
    if (markMonthlyOffer) {
      this.data.nostalgia.lastOfferedAt = now;
      this.data.nostalgia.dismissedUntil = undefined;
    }
    for (const t of playlist.tracks) {
      const entry = this.data.trackHistory[t.id];
      if (entry) {
        entry.lastNostalgiaAt = now;
      }
    }
    this.persist();
    return playlist;
  }

  dismissNostalgia(days = 30): void {
    this.data.nostalgia.dismissedUntil = Date.now() + days * 24 * 60 * 60 * 1000;
    this.persist();
  }

  updateSettings(partial: Partial<AppSettings>): AppSettings {
    this.data.settings = {
      ...this.data.settings,
      ...partial,
      spotify: {
        ...this.data.settings.spotify,
        ...(partial.spotify || {}),
      },
      social: {
        ...this.data.settings.social,
        ...(partial.social || {}),
      },
      equalizer: {
        enabled: false,
        showInPlayerBar: false,
        preset: 'flat',
        gains: [0, 0, 0, 0, 0, 0],
        ...(this.data.settings.equalizer || {}),
        ...(partial.equalizer || {}),
      },
    };
    this.persist();
    return this.data.settings;
  }
}
