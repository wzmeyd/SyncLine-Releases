import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ChildProcess, spawn } from 'node:child_process';
import { app, BrowserWindow, globalShortcut, ipcMain, nativeTheme, session, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { AppStore } from './store';
import { LocalStreamServer } from './streamServer';
import { importYouTubePlaylistUrl, searchYouTubeMusic } from './providers/ytmusic';
import { importSoundCloudUrl, searchSoundCloud } from './providers/soundcloud';
import {
  importSpotifyUrl,
  searchSpotify,
  startSpotifyPkceLogin,
  syncUserSpotifyPlaylists,
} from './providers/spotify';
import { checkBinaryExists, ensureYtDlpBinary, importPlaylistViaYtDlp } from './providers/ytdlp';
import { ytdlpWorkerPool } from './providers/ytdlpWorker';
import { findCandidatesForTrack, matchBestAudioSource } from './matcher';
import { buildRadio, primaryArtistKey } from './radio';
import { generateHomeMixes } from './home';
import { buildNostalgiaPlaylist } from './nostalgia';
import { fetchLyricsForTrack } from './providers/lyrics';
import {
  AppSettings,
  MusicSource,
  RadioRequest,
  RadioResult,
  SearchResults,
  SpotifyAuthConfig,
  StreamResolution,
  UnifiedPlaylist,
  UnifiedTrack,
  UpdateStatus,
} from './types';

// Enable Linux MPRIS / Windows SMTC media controls + native Wayland/X11 auto-detection
app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService');
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
}
if (process.platform === 'win32') {
  app.setAppUserModelId('dev.syncline.player');
}

let mainWindow: BrowserWindow | null = null;
let store: AppStore;
let localSocialProc: ChildProcess | null = null;
const streamServer = new LocalStreamServer();

function getLanServerUrls(port = 43850): string[] {
  const urls: string[] = [];
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const net of entries || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

async function isSocialServerReachable(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureLocalSocialServer(): Promise<{
  running: boolean;
  url: string;
  lanUrls: string[];
}> {
  const url = 'http://127.0.0.1:43850';
  const lanUrls = getLanServerUrls(43850);
  if (await isSocialServerReachable(url)) {
    return { running: true, url, lanUrls };
  }

  const packagedScript = path.join(process.resourcesPath, 'server', 'index.mjs');
  const devScript = path.join(__dirname, '../server/index.mjs');
  const serverScript = app.isPackaged && fs.existsSync(packagedScript) ? packagedScript : devScript;
  const appNodeModules = path.join(__dirname, '../node_modules');
  if (!localSocialProc || localSocialProc.killed) {
    localSocialProc = spawn(process.execPath, [serverScript], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        PORT: '43850',
        SOCIAL_DB_PATH: path.join(app.getPath('userData'), 'uniwave-social-db.json'),
        NODE_PATH: appNodeModules,
      },
      stdio: 'ignore',
    });
    localSocialProc.on('exit', () => {
      localSocialProc = null;
    });
  }

  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 150));
    if (await isSocialServerReachable(url)) {
      return { running: true, url, lanUrls };
    }
  }
  return { running: false, url, lanUrls };
}

function createWindow(): void {
  // Allow media device enumeration & setSinkId for audio output device switching
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
    if (permission === 'media') return true;
    return false;
  });
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    if (permission === 'media') {
      callback(true);
      return;
    }
    callback(false);
  });

  const iconPath = path.join(
    __dirname,
    process.platform === 'win32' ? '../assets/syncline-icon.ico' : '../assets/syncline-icon-512.png'
  );
  // Ensure YouTube official IFrame Player API receives a clean HTTPS Referer (avoids 127.0.0.1 Error 150/153)
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://www.youtube.com/*', 'https://www.youtube-nocookie.com/*'] },
    (details, callback) => {
      const headers = { ...details.requestHeaders };
      const ref = String(headers.Referer || headers.referer || '');
      if (!ref || ref.includes('127.0.0.1') || ref.includes('localhost') || ref.startsWith('file://')) {
        delete headers.referer;
        headers.Referer = 'https://syncline.app/';
      }
      callback({ requestHeaders: headers });
    }
  );

  nativeTheme.themeSource = 'dark';

  mainWindow = new BrowserWindow({
    width: 1340,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0e0e11',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    title: 'SyncLine',
    autoHideMenuBar: true,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform !== 'darwin'
      ? {
          titleBarOverlay: {
            color: '#0e0e11',
            symbolColor: '#d4d4d8',
            height: 34,
          },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  const persistRefreshedSpotify = (updated: SpotifyAuthConfig) => {
    store.updateSettings({ spotify: updated });
  };

  ipcMain.handle('uniwave:getAppData', () => {
    return store.getAll();
  });

  ipcMain.handle('uniwave:getSystemStatus', async () => {
    const [ytdlp, ffmpeg] = await Promise.all([
      checkBinaryExists('yt-dlp'),
      checkBinaryExists('ffmpeg'),
    ]);
    return {
      ytdlp,
      ffmpeg,
      streamPort: streamServer.getPort(),
    };
  });

  const searchCache = new Map<string, { results: SearchResults; expiresAt: number }>();

  ipcMain.handle(
    'uniwave:searchAll',
    async (_evt, query: string, sources?: MusicSource[]): Promise<SearchResults> => {
      const cleanQuery = query.trim();
      const activeSources: MusicSource[] =
        sources && sources.length > 0 ? sources : ['ytmusic', 'spotify', 'soundcloud'];
      const cacheKey = `${cleanQuery.toLowerCase()}::${[...activeSources].sort().join(',')}`;
      const cachedSearch = searchCache.get(cacheKey);
      if (cleanQuery && cachedSearch && cachedSearch.expiresAt > Date.now()) {
        return cachedSearch.results;
      }

      const settings = store.getAll().settings;
      const cookies = settings.ytCookiesBrowser || undefined;

      const results: SearchResults = {
        query: cleanQuery,
        ytmusic: [],
        spotify: [],
        soundcloud: [],
        errors: {},
      };

      if (!cleanQuery) return results;

      const tasks: Promise<void>[] = [];

      if (activeSources.includes('ytmusic')) {
        tasks.push(
          searchYouTubeMusic(cleanQuery, 15, cookies, settings.youtubeApiKey)
            .then((tracks) => {
              results.ytmusic = tracks;
            })
            .catch((err) => {
              results.errors.ytmusic = err instanceof Error ? err.message : String(err);
            })
        );
      }

      if (activeSources.includes('soundcloud')) {
        tasks.push(
          searchSoundCloud(cleanQuery, 15)
            .then((tracks) => {
              results.soundcloud = tracks;
            })
            .catch((err) => {
              results.errors.soundcloud = err instanceof Error ? err.message : String(err);
            })
        );
      }

      if (activeSources.includes('spotify')) {
        tasks.push(
          searchSpotify(cleanQuery, settings.spotify, persistRefreshedSpotify, 15)
            .then((tracks) => {
              results.spotify = tracks;
            })
            .catch((err) => {
              results.errors.spotify = err instanceof Error ? err.message : String(err);
            })
        );
      }

      await Promise.all(tasks);
      if (results.ytmusic.length + results.soundcloud.length + results.spotify.length > 0) {
        if (searchCache.size >= 60) {
          const oldestKey = searchCache.keys().next().value;
          if (oldestKey) searchCache.delete(oldestKey);
        }
        searchCache.set(cacheKey, { results, expiresAt: Date.now() + 1000 * 60 * 10 });
      }
      return results;
    }
  );

  async function resolveTrackWithFallbacks(
    track: UnifiedTrack,
    forceRematch = false
  ): Promise<StreamResolution> {
    const settings = store.getAll().settings;
    const cookies = settings.ytCookiesBrowser || undefined;
    const triedUrls = new Set<string>();
    let primaryErrMsg = '';

    // 1. Try cached working cross-service match first (instant for Spotify / previously healed 18+ & DRM tracks)
    if (!forceRematch) {
      const cached = track.matchedStream || store.getCachedMatch(track.id);
      if (cached?.streamTargetUrl) {
        triedUrls.add(cached.streamTargetUrl);
        try {
          const streamUrl = await streamServer.registerStream(cached.streamTargetUrl, cookies);
          return {
            streamUrl,
            resolvedVia: cached.source,
            matchedInfo: cached,
          };
        } catch (err) {
          primaryErrMsg = err instanceof Error ? err.message : String(err);
        }
      }
    }

    // 2. Try track's own native stream (YouTube Music / SoundCloud)
    if (track.source === 'ytmusic' || track.source === 'soundcloud') {
      const targetUrl =
        track.streamTargetUrl ||
        (track.source === 'ytmusic'
          ? `https://www.youtube.com/watch?v=${track.sourceId}`
          : track.externalUrl);

      if (targetUrl && !triedUrls.has(targetUrl)) {
        triedUrls.add(targetUrl);
        try {
          const streamUrl = await streamServer.registerStream(targetUrl, cookies);
          return {
            streamUrl,
            resolvedVia: track.source,
          };
        } catch (err) {
          primaryErrMsg = err instanceof Error ? err.message : String(err);
        }
      }
    }

    // 3. Universal multi-platform fallback chain:
    //    YT Music -> SoundCloud -> alt YT Music upload
    //    SoundCloud -> YT Music -> alt SoundCloud upload
    //    Spotify -> preferred source -> other source -> alt uploads
    const preferredFallback: 'ytmusic' | 'soundcloud' =
      track.source === 'ytmusic'
        ? 'soundcloud'
        : track.source === 'soundcloud'
          ? 'ytmusic'
          : settings.preferredMatchSource;

    const candidates = await findCandidatesForTrack(track, preferredFallback, cookies).catch(
      () => [] as UnifiedTrack[]
    );

    let triedFallbackCount = 0;
    for (const cand of candidates) {
      if (triedFallbackCount >= 5) break;
      if (!cand.streamTargetUrl || triedUrls.has(cand.streamTargetUrl)) continue;
      if (cand.id === track.id) continue;
      triedUrls.add(cand.streamTargetUrl);
      triedFallbackCount++;

      try {
        const streamUrl = await streamServer.registerStream(cand.streamTargetUrl, cookies);
        const matched: NonNullable<UnifiedTrack['matchedStream']> = {
          source: cand.source as 'ytmusic' | 'soundcloud',
          sourceId: cand.sourceId,
          title: cand.title,
          artist: cand.artist,
          streamTargetUrl: cand.streamTargetUrl,
        };
        store.setCachedMatch(track.id, matched);
        return {
          streamUrl,
          resolvedVia: matched.source,
          matchedInfo: matched,
        };
      } catch {
        // Candidate also blocked/DRM/18+ — continue to next candidate
      }
    }

    const isDrm = /drm\s*protected|go\+/i.test(primaryErrMsg);
    const isAge = /sign in to confirm your age|age.?restricted|inappropriate/i.test(primaryErrMsg);
    if (isDrm) {
      throw new Error('Трек защищён DRM (SoundCloud Go+) и рабочая копия не найдена');
    }
    if (isAge) {
      throw new Error(
        'YouTube ограничил трек (18+) и альтернативная копия не найдена. Выберите браузер в «Настройки → Куки браузера для YouTube».'
      );
    }
    throw new Error(
      `Не удалось воспроизвести «${track.artist} — ${track.title}» ни через YouTube Music, ни через SoundCloud`
    );
  }

  ipcMain.handle(
    'uniwave:resolveStreamUrl',
    async (_evt, track: UnifiedTrack, forceRematch = false): Promise<StreamResolution> => {
      return resolveTrackWithFallbacks(track, forceRematch);
    }
  );

  ipcMain.handle('uniwave:prefetchTrack', async (_evt, track: UnifiedTrack): Promise<void> => {
    try {
      const settings = store.getAll().settings;
      const cookies = settings.ytCookiesBrowser || undefined;

      if (track.source === 'ytmusic' || track.source === 'soundcloud') {
        const targetUrl =
          track.streamTargetUrl ||
          (track.source === 'ytmusic'
            ? `https://www.youtube.com/watch?v=${track.sourceId}`
            : track.externalUrl);
        if (targetUrl) {
          await streamServer.prefetchStream(targetUrl, cookies);
        }
        return;
      }

      let matched = track.matchedStream || store.getCachedMatch(track.id);
      if (!matched) {
        matched = await matchBestAudioSource(track, settings.preferredMatchSource, cookies);
        store.setCachedMatch(track.id, matched);
      }
      if (matched?.streamTargetUrl) {
        await streamServer.prefetchStream(matched.streamTargetUrl, cookies);
      }
    } catch {
      // Background prefetch is best-effort
    }
  });

  ipcMain.handle(
    'uniwave:findAlternativeMatches',
    async (_evt, track: UnifiedTrack): Promise<UnifiedTrack[]> => {
      const settings = store.getAll().settings;
      return findCandidatesForTrack(
        track,
        settings.preferredMatchSource,
        settings.ytCookiesBrowser || undefined
      );
    }
  );

  ipcMain.handle(
    'uniwave:setManualMatch',
    async (
      _evt,
      spotifyTrackId: string,
      candidate: UnifiedTrack
    ): Promise<StreamResolution> => {
      if (!candidate.streamTargetUrl) {
        throw new Error('Выбранный трек не содержит аудиопотока');
      }
      const settings = store.getAll().settings;
      const matched: NonNullable<UnifiedTrack['matchedStream']> = {
        source: candidate.source as 'ytmusic' | 'soundcloud',
        sourceId: candidate.sourceId,
        title: candidate.title,
        artist: candidate.artist,
        streamTargetUrl: candidate.streamTargetUrl,
      };
      store.setCachedMatch(spotifyTrackId, matched);
      const streamUrl = await streamServer.registerStream(
        matched.streamTargetUrl,
        settings.ytCookiesBrowser || undefined
      );
      return {
        streamUrl,
        resolvedVia: matched.source,
        matchedInfo: matched,
      };
    }
  );

  ipcMain.handle('uniwave:savePlaylist', (_evt, playlist: UnifiedPlaylist) => {
    return store.savePlaylist(playlist);
  });

  ipcMain.handle('uniwave:deletePlaylist', (_evt, playlistId: string) => {
    return store.deletePlaylist(playlistId);
  });

  ipcMain.handle('uniwave:toggleFavorite', (_evt, track: UnifiedTrack) => {
    return store.toggleFavorite(track);
  });

  ipcMain.handle('uniwave:addRecentTrack', (_evt, track: UnifiedTrack) => {
    return store.addRecentTrack(track);
  });

  ipcMain.handle('uniwave:clearRecentTracks', (_evt, clearHistoryStats = false) => {
    return store.clearRecentTracks(clearHistoryStats);
  });

  ipcMain.handle('uniwave:resetRecommendations', () => {
    store.resetRecommendations();
  });

  ipcMain.handle('uniwave:clearMatchCache', () => {
    store.clearMatchCache();
  });

  ipcMain.handle('uniwave:tuneTasteFromUrl', async (_evt, rawUrl: string) => {
    const url = rawUrl.trim();
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      throw new Error('Вставьте полную ссылку (https://...) из SoundCloud, YouTube Music или Spotify');
    }

    const settings = store.getAll().settings;
    const cookies = settings.ytCookiesBrowser || undefined;

    let tracks: UnifiedTrack[] = [];
    let sourceLabel = 'Внешний источник';

    if (url.includes('spotify.com')) {
      const pl = await importSpotifyUrl(url, settings.spotify, persistRefreshedSpotify);
      tracks = pl.tracks.slice(0, 300);
      sourceLabel = `Spotify: ${pl.name}`;
    } else if (url.includes('soundcloud.com')) {
      // 1. Primary: pure HTTPS SoundCloud API v2 (works on Windows, macOS & Linux without yt-dlp)
      try {
        const scRes = await importSoundCloudUrl(url, 300);
        if (scRes.tracks.length > 0) {
          tracks = scRes.tracks.slice(0, 300);
          sourceLabel = `SoundCloud: ${scRes.name}`;
        }
      } catch {
        // Fallback to yt-dlp if installed locally
      }
      if (tracks.length === 0) {
        const parsed = new URL(url);
        const parts = parsed.pathname.split('/').filter(Boolean);
        const candidates =
          parts.length === 1
            ? [`https://soundcloud.com/${parts[0]}/likes`, `https://soundcloud.com/${parts[0]}/tracks`, url]
            : [url];
        for (const target of candidates) {
          try {
            const pl = await importPlaylistViaYtDlp(target, 'soundcloud', undefined, 300);
            if (pl.tracks.length > 0) {
              tracks = pl.tracks.slice(0, 300);
              sourceLabel = `SoundCloud: ${pl.name || parts[0] || 'профиль'}`;
              break;
            }
          } catch {
            // Try next candidate
          }
        }
      }
    } else if (url.includes('youtube.com') || url.includes('youtu.be')) {
      try {
        const ytRes = await importYouTubePlaylistUrl(url, 300);
        if (ytRes.tracks.length > 0) {
          tracks = ytRes.tracks.slice(0, 300);
          sourceLabel = `YouTube: ${ytRes.name}`;
        }
      } catch {
        // Fallback to yt-dlp if installed locally
      }
      if (tracks.length === 0) {
        const pl = await importPlaylistViaYtDlp(url, 'ytmusic', cookies, 300);
        tracks = pl.tracks.slice(0, 300);
        sourceLabel = `YouTube: ${pl.name}`;
      }
    } else {
      throw new Error('Поддерживаются ссылки SoundCloud (профиль/лайки/плейлист), YouTube Music и Spotify');
    }

    if (tracks.length === 0) {
      throw new Error('По этой ссылке не удалось найти треки — проверьте, что профиль или плейлист публичный');
    }

    const { topArtists } = store.applyTunedTaste(tracks, url, sourceLabel, primaryArtistKey);

    // Immediately regenerate 5 Home mixes using the newly tuned taste profile
    const state = store.getAll();
    const mixes = await generateHomeMixes({
      taste: state.taste,
      favorites: state.favorites,
      recent: state.recentTracks,
      playlists: state.playlists,
      shownIds: [],
      trackHistory: state.trackHistory,
      getCachedMatch: (id) => store.getCachedMatch(id),
    });
    store.saveHomeMixes(mixes);

    return {
      tracksAnalyzed: tracks.length,
      topArtists,
      sourceLabel,
      mixes,
    };
  });

  ipcMain.handle(
    'uniwave:importPlaylistByUrl',
    async (_evt, rawUrl: string): Promise<UnifiedPlaylist> => {
      const url = rawUrl.trim();
      const settings = store.getAll().settings;
      const cookies = settings.ytCookiesBrowser || undefined;

      let imported: UnifiedPlaylist;
      if (url.includes('spotify.com')) {
        imported = await importSpotifyUrl(url, settings.spotify, persistRefreshedSpotify);
      } else if (url.includes('soundcloud.com')) {
        const scRes = await importSoundCloudUrl(url, 300);
        if (scRes.tracks.length > 0) {
          const now = Date.now();
          imported = {
            id: `pl_sc_${now}`,
            name: scRes.name,
            description: `Импортировано из SoundCloud (${url})`,
            coverUrl: scRes.coverUrl,
            origin: 'soundcloud',
            externalUrl: url,
            createdAt: now,
            updatedAt: now,
            tracks: scRes.tracks,
          };
        } else {
          imported = await importPlaylistViaYtDlp(url, 'soundcloud');
        }
      } else if (url.includes('youtube.com') || url.includes('youtu.be')) {
        try {
          const ytRes = await importYouTubePlaylistUrl(url, 300);
          if (ytRes.tracks.length > 0) {
            const now = Date.now();
            imported = {
              id: `pl_yt_${now}`,
              name: ytRes.name,
              description: `Импортировано из YouTube Music (${url})`,
              coverUrl: ytRes.coverUrl,
              origin: 'ytmusic',
              externalUrl: url,
              createdAt: now,
              updatedAt: now,
              tracks: ytRes.tracks,
            };
          } else {
            imported = await importPlaylistViaYtDlp(url, 'ytmusic', cookies);
          }
        } catch {
          imported = await importPlaylistViaYtDlp(url, 'ytmusic', cookies);
        }
      } else {
        throw new Error(
          'Поддерживаются ссылки YouTube Music, YouTube, Spotify и SoundCloud'
        );
      }

      store.savePlaylist(imported);
      return imported;
    }
  );

  ipcMain.handle('uniwave:saveSettings', (_evt, partial: Partial<AppSettings>) => {
    return store.updateSettings(partial);
  });

  ipcMain.handle('uniwave:startSpotifyLogin', async (_evt, clientId: string) => {
    const authConfig = await startSpotifyPkceLogin(clientId);
    const current = store.getAll().settings.spotify;
    const merged: SpotifyAuthConfig = {
      ...current,
      ...authConfig,
    };
    store.updateSettings({ spotify: merged });
    return merged;
  });

  ipcMain.handle('uniwave:disconnectSpotify', () => {
    const current = store.getAll().settings.spotify;
    const cleared: SpotifyAuthConfig = {
      clientId: current.clientId,
      clientSecret: current.clientSecret,
    };
    store.updateSettings({ spotify: cleared });
    return cleared;
  });

  ipcMain.handle('uniwave:syncSpotifyPlaylists', async () => {
    const settings = store.getAll().settings;
    const synced = await syncUserSpotifyPlaylists(settings.spotify, persistRefreshedSpotify);
    return store.mergePlaylists(synced);
  });

  ipcMain.handle('uniwave:getRadio', async (_evt, req: RadioRequest): Promise<RadioResult> => {
    const data = store.getAll();
    return buildRadio(
      { ...req, crossMix: req.crossMix ?? data.settings.crossMix },
      {
        taste: data.taste,
        favorites: data.favorites,
        recent: data.recentTracks,
        cachedMatch: store.getCachedMatch(req.seed.id),
      }
    );
  });

  ipcMain.handle(
    'uniwave:reportListen',
    (_evt, track: UnifiedTrack, kind: 'play' | 'skip') => {
      store.recordListen(primaryArtistKey(track.artist), track.id, kind);
    }
  );

  ipcMain.handle(
    'uniwave:getHomeMixes',
    async (_evt, opts?: { refresh?: boolean; onlyIndex?: number }) => {
      const data = store.getAll();
      if (!opts?.refresh && opts?.onlyIndex === undefined && data.homeMixes.length === 5) {
        return data.homeMixes;
      }
      const mixes = await generateHomeMixes(
        {
          taste: data.taste,
          favorites: data.favorites,
          recent: data.recentTracks,
          playlists: data.playlists,
          shownIds: data.homeShownIds || [],
          trackHistory: data.trackHistory || {},
          getCachedMatch: (id) => store.getCachedMatch(id),
        },
        data.homeMixes,
        opts?.onlyIndex
      );
      return store.saveHomeMixes(mixes);
    }
  );

  ipcMain.handle('uniwave:getNostalgiaPlaylist', (_evt, opts?: { force?: boolean }) => {
    const data = store.getAll();
    const { playlist, isNewMonthlyOffer } = buildNostalgiaPlaylist(data, opts);
    if (!playlist) return null;
    return store.saveNostalgiaPlaylist(playlist, isNewMonthlyOffer);
  });

  ipcMain.handle('uniwave:dismissNostalgia', () => {
    store.dismissNostalgia(30);
  });

  ipcMain.handle('uniwave:startLocalSocialServer', () => {
    return ensureLocalSocialServer();
  });

  ipcMain.handle('uniwave:getLocalSocialServerStatus', async () => {
    const url = 'http://127.0.0.1:43850';
    return {
      running: await isSocialServerReachable(url),
      url,
      lanUrls: getLanServerUrls(43850),
    };
  });

  ipcMain.handle('uniwave:getLyrics', (_evt, track: UnifiedTrack) => {
    return fetchLyricsForTrack(track, { officialOnly: false });
  });

  ipcMain.handle('uniwave:openExternal', async (_evt, url: string) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      await shell.openExternal(url);
    }
  });

  // --- Auto-Updater (GitHub Releases via electron-updater) ---
  const currentVersion = app.getVersion();
  const LATEST_RELEASE_URL = 'https://github.com/wzmeyd/SyncLine-Releases/releases/latest';
  let lastUpdateStatus: UpdateStatus = { status: 'idle', currentVersion };

  const emitUpdateStatus = (next: UpdateStatus) => {
    lastUpdateStatus = next;
    mainWindow?.webContents.send('uniwave:updateStatus', next);
  };

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    emitUpdateStatus({ status: 'checking', currentVersion });
  });
  autoUpdater.on('update-available', (info) => {
    emitUpdateStatus({
      status: 'available',
      currentVersion,
      version: info.version,
      downloadUrl: LATEST_RELEASE_URL,
    });
  });
  autoUpdater.on('update-not-available', () => {
    emitUpdateStatus({ status: 'not-available', currentVersion });
  });
  autoUpdater.on('download-progress', (prog) => {
    emitUpdateStatus({
      status: 'downloading',
      currentVersion,
      version: lastUpdateStatus.version,
      percent: Math.round(prog.percent || 0),
    });
  });
  autoUpdater.on('update-downloaded', (info) => {
    emitUpdateStatus({
      status: 'downloaded',
      currentVersion,
      version: info.version,
    });
  });
  autoUpdater.on('error', (err) => {
    emitUpdateStatus({
      status: 'error',
      currentVersion,
      downloadUrl: LATEST_RELEASE_URL,
      message: err instanceof Error ? err.message : String(err),
    });
  });

  ipcMain.handle('uniwave:checkForUpdates', async (): Promise<UpdateStatus> => {
    if (!app.isPackaged) {
      return { status: 'not-available', currentVersion };
    }
    try {
      await autoUpdater.checkForUpdates();
      return lastUpdateStatus;
    } catch (err) {
      const next: UpdateStatus = {
        status: 'error',
        currentVersion,
        downloadUrl: LATEST_RELEASE_URL,
        message: err instanceof Error ? err.message : String(err),
      };
      emitUpdateStatus(next);
      return next;
    }
  });

  ipcMain.handle('uniwave:downloadUpdate', async () => {
    if (!app.isPackaged) return;
    try {
      await autoUpdater.downloadUpdate();
    } catch {
      // On unsigned macOS builds, open the release page directly
      await shell.openExternal(LATEST_RELEASE_URL);
    }
  });

  ipcMain.handle('uniwave:installUpdate', async () => {
    if (!app.isPackaged) return;
    autoUpdater.quitAndInstall(false, true);
  });
}

app.whenReady().then(async () => {
  store = new AppStore();
  await streamServer.start();
  ytdlpWorkerPool.warmUp();
  ensureYtDlpBinary().catch(() => {});
  registerIpcHandlers();
  createWindow();

  // Check for updates quietly 5 seconds after launch in packaged builds
  if (app.isPackaged) {
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(() => {});
    }, 5000);
  }

  // Global hardware media keys (keyboard & Bluetooth headphones)
  try {
    globalShortcut.register('MediaNextTrack', () => {
      mainWindow?.webContents.send('uniwave:mediaKey', 'next');
    });
    globalShortcut.register('MediaPreviousTrack', () => {
      mainWindow?.webContents.send('uniwave:mediaKey', 'prev');
    });
    globalShortcut.register('MediaPlayPause', () => {
      mainWindow?.webContents.send('uniwave:mediaKey', 'playpause');
    });
  } catch {
    // Non-fatal if OS/compositor blocks globalShortcut
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  globalShortcut.unregisterAll();
  if (process.platform !== 'darwin') {
    streamServer.stop();
    ytdlpWorkerPool.shutdown();
    if (localSocialProc && !localSocialProc.killed) {
      localSocialProc.kill();
    }
    app.quit();
  }
});
