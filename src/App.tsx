import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Disc3,
  ExternalLink,
  Headphones,
  Heart,
  History,
  Home,
  Link2,
  ListMusic,
  Loader2,
  Mic2,
  Music2,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Repeat,
  Repeat1,
  Repeat2,
  Save,
  Search,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Speaker,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  AppSettings,
  DirectMessage,
  HomeMix,
  MusicSource,
  NostalgiaPlaylist,
  RadioChip,
  RoomInvite,
  RoomState,
  SearchResults,
  SocialPost,
  SocialUser,
  StreamResolution,
  UnifiedPlaylist,
  UnifiedTrack,
  UpdateStatus,
} from '../electron/types';
import { formatDuration, SOURCE_META, SourceBadge } from './components/SourceBadge';
import { AddToPlaylistButton } from './components/AddToPlaylistButton';
import { TrackRow } from './components/TrackRow';
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const SocialView = lazy(() =>
  import('./components/SocialView').then((m) => ({ default: m.SocialView }))
);
const LyricsOverlay = lazy(() =>
  import('./components/LyricsOverlay').then((m) => ({ default: m.LyricsOverlay }))
);
const MobileNowPlaying = lazy(() =>
  import('./components/MobileNowPlaying').then((m) => ({ default: m.MobileNowPlaying }))
);
import { OfficialSdkDock, OfficialSdkHandle } from './components/OfficialSdkDock';
import { OnboardingGate } from './components/OnboardingGate';
import { isAndroidCapacitor, SyncLineAudio } from './androidBridge';
import { useI18n } from './i18n';

type ActiveView =
  | { kind: 'home' }
  | { kind: 'mix'; mixIndex: number }
  | { kind: 'nostalgia' }
  | { kind: 'social' }
  | { kind: 'search' }
  | { kind: 'favorites' }
  | { kind: 'recent' }
  | { kind: 'settings' }
  | { kind: 'playlist'; playlistId: string };

type RepeatMode = 'off' | 'all' | 'one';

const DEFAULT_SETTINGS: AppSettings = {
  spotify: { clientId: '' },
  preferredMatchSource: 'ytmusic',
  ytCookiesBrowser: '',
  volume: 0.8,
  autoplay: true,
  crossMix: false,
  social: {
    serverUrl: 'https://syncwave-d99a41b53d61.herokuapp.com',
  },
};

function interleaveTracks(res: SearchResults): UnifiedTrack[] {
  const lists = [res.ytmusic, res.spotify, res.soundcloud].filter((arr) => arr.length > 0);
  const maxLen = Math.max(0, ...lists.map((l) => l.length));
  const combined: UnifiedTrack[] = [];
  for (let i = 0; i < maxLen; i++) {
    for (const list of lists) {
      if (list[i]) combined.push(list[i]);
    }
  }
  return combined;
}

export const App: React.FC = () => {
  const { t: tr, setLang } = useI18n();
  const [view, setView] = useState<ActiveView>({ kind: 'home' });
  const [socialInitialTab, setSocialInitialTab] = useState<'feed' | 'rooms' | 'discover'>('feed');
  const [playlists, setPlaylists] = useState<UnifiedPlaylist[]>([]);
  const [favorites, setFavorites] = useState<UnifiedTrack[]>([]);
  const [recentTracks, setRecentTracks] = useState<UnifiedTrack[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [appDataLoaded, setAppDataLoaded] = useState(false);
  const [homeMixes, setHomeMixes] = useState<HomeMix[]>([]);
  const [loadingHome, setLoadingHome] = useState(false);
  const [refreshingMixIdx, setRefreshingMixIdx] = useState<number | null>(null);
  const [nostalgiaMix, setNostalgiaMix] = useState<NostalgiaPlaylist | null>(null);
  const [loadingNostalgia, setLoadingNostalgia] = useState(false);

  // Social & Co-Listening state
  const wsRef = useRef<WebSocket | null>(null);
  const suppressRoomEchoRef = useRef(false);
  const pendingSeekRef = useRef<number | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [socialMe, setSocialMe] = useState<SocialUser | null>(null);
  const [friends, setFriends] = useState<SocialUser[]>([]);
  const [friendRequests, setFriendRequests] = useState<{
    incoming: SocialUser[];
    outgoing: SocialUser[];
  }>({ incoming: [], outgoing: [] });
  const [friendsHomeData, setFriendsHomeData] = useState<{
    listening: Array<{
      track: UnifiedTrack;
      isLive?: boolean;
      friend: {
        id: string;
        username: string;
        displayName: string;
        avatarUrl: string;
        avatarColor: string;
      };
    }>;
    likes: Array<{
      track: UnifiedTrack;
      friend: {
        id: string;
        username: string;
        displayName: string;
        avatarUrl: string;
        avatarColor: string;
      };
    }>;
  }>({ listening: [], likes: [] });
  const [homeTab, setHomeTab] = useState<'mixes' | 'friends_listening' | 'friends_likes'>('mixes');
  const [feedPosts, setFeedPosts] = useState<SocialPost[]>([]);
  const [activeRoom, setActiveRoom] = useState<RoomState | null>(null);
  const [incomingInvite, setIncomingInvite] = useState<RoomInvite | null>(null);
  const [incomingFriendReq, setIncomingFriendReq] = useState<SocialUser | null>(null);
  const [respondingFriendReq, setRespondingFriendReq] = useState(false);
  const [unreadDmCounts, setUnreadDmCounts] = useState<Record<string, number>>({});
  const [latestDmEvent, setLatestDmEvent] = useState<{
    message: DirectMessage;
    sender: SocialUser;
  } | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const activeRoomRef = useRef<RoomState | null>(null);
  useEffect(() => {
    activeRoomRef.current = activeRoom;
  }, [activeRoom]);

  // Search state
  const [searchInput, setSearchInput] = useState('');
  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('uniwave_search_history');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [historyFilter, setHistoryFilter] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [sourceFilter, setSourceFilter] = useState<'all' | MusicSource>('all');

  // Player & Queue state (Dual-Deck Instant Swap)
  const deckARef = useRef<HTMLAudioElement | null>(null);
  const deckBRef = useRef<HTMLAudioElement | null>(null);
  const iosBgKeepAliveRef = useRef<HTMLAudioElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const standbyAudioRef = useRef<HTMLAudioElement | null>(null);
  const standbyInfoRef = useRef<{ trackId: string; resolution: StreamResolution } | null>(null);
  const connectedDecksRef = useRef<WeakSet<HTMLAudioElement>>(new WeakSet());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const playReqCounter = useRef(0);
  const [queue, setQueue] = useState<UnifiedTrack[]>([]);
  const [queueIndex, setQueueIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingStream, setIsLoadingStream] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [streamPort, setStreamPort] = useState(0);
  const [hasDirectEngine, setHasDirectEngine] = useState(true);
  const officialSdkRef = useRef<OfficialSdkHandle | null>(null);
  const officialTriedIdsRef = useRef<Set<string>>(new Set());
  const officialFallbackCacheRef = useRef<Map<string, UnifiedTrack>>(new Map());
  const sdkClockRef = useRef({ time: 0, at: 0, playing: false });
  const [preservePitch, setPreservePitch] = useState(true);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [eqMenuOpen, setEqMenuOpen] = useState(false);
  const eqFiltersRef = useRef<BiquadFilterNode[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [resolvedVia, setResolvedVia] = useState<MusicSource | null>(null);
  const [activeMatchInfo, setActiveMatchInfo] = useState<UnifiedTrack['matchedStream']>();

  // Radio / Up Next (YouTube Music-style)
  const [radioChips, setRadioChips] = useState<RadioChip[]>([]);
  const [activeChip, setActiveChip] = useState('');
  const [radioSeed, setRadioSeed] = useState<UnifiedTrack | null>(null);
  const [loadingRadio, setLoadingRadio] = useState(false);
  const queueRef = useRef<UnifiedTrack[]>([]);
  const queueIndexRef = useRef(-1);
  const radioFetchSeedRef = useRef('');
  const listenReportedRef = useRef('');

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);
  useEffect(() => {
    queueIndexRef.current = queueIndex;
  }, [queueIndex]);

  // Modals
  const [createPlModalOpen, setCreatePlModalOpen] = useState(false);
  const [newPlName, setNewPlName] = useState('');
  const [newPlDesc, setNewPlDesc] = useState('');

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [importing, setImporting] = useState(false);

  const [altModalOpen, setAltModalOpen] = useState(false);
  const [altCandidates, setAltCandidates] = useState<UnifiedTrack[]>([]);
  const [loadingAlt, setLoadingAlt] = useState(false);

  // Toast
  const [toast, setToast] = useState<{ msg: string; type: 'info' | 'error' } | null>(null);
  const toastTimer = useRef<number | null>(null);

  const notify = useCallback((msg: string, type: 'info' | 'error' = 'info') => {
    setToast({ msg, type });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3800);
  }, []);

  // Initial load
  useEffect(() => {
    window.uniwave
      .getSystemStatus()
      .then((st) => {
        if (st?.streamPort) setStreamPort(st.streamPort);
        const ready = Boolean(st?.ytdlp && st?.streamPort);
        setHasDirectEngine(ready);
        // On a fresh Windows/macOS PC, yt-dlp auto-downloads in the background (~4s): re-check automatically
        if (!ready && st?.streamPort) {
          for (const delay of [5000, 12000, 22000]) {
            window.setTimeout(() => {
              window.uniwave
                .getSystemStatus()
                .then((st2) => {
                  if (st2?.ytdlp && st2?.streamPort) setHasDirectEngine(true);
                })
                .catch(() => {});
            }, delay);
          }
        }
      })
      .catch(() => {});
    window.uniwave
      .getAppData()
      .then((data) => {
        setPlaylists(data.playlists);
        setFavorites(data.favorites);
        setRecentTracks(data.recentTracks);
        setSettings(data.settings);
        if (data.settings.language) {
          setLang(data.settings.language);
        }
        setAppDataLoaded(true);
        if (data.homeMixes && data.homeMixes.length > 0) {
          setHomeMixes(data.homeMixes);
        } else {
          setLoadingHome(true);
          window.uniwave
            .getHomeMixes({ refresh: true })
            .then((mixes) => setHomeMixes(mixes))
            .catch(() => {})
            .finally(() => setLoadingHome(false));
        }
        // Monthly automatic check for old / long-unheard tracks
        window.uniwave
          .getNostalgiaPlaylist({ force: false })
          .then((pl) => {
            if (pl) setNostalgiaMix(pl);
          })
          .catch(() => {});
      })
      .catch((err) => {
        setAppDataLoaded(true);
        notify(tr('Ошибка загрузки данных: {err}', { err: String(err) }), 'error');
      });
  }, [notify, setLang]);

  const handleBuildNostalgia = async (openAfter = false) => {
    setLoadingNostalgia(true);
    try {
      const pl = await window.uniwave.getNostalgiaPlaylist({ force: true });
      if (!pl) {
        notify(tr('Пока нет сохранённых или прослушанных треков для ностальгии — послушайте пару треков!'));
      } else {
        setNostalgiaMix(pl);
        if (openAfter) setView({ kind: 'nostalgia' });
        notify(tr('Собран плейлист «{title}» ({n} тр.)', { title: pl.title, n: pl.tracks.length }));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setLoadingNostalgia(false);
    }
  };

  const handleDismissNostalgia = async () => {
    await window.uniwave.dismissNostalgia();
    setNostalgiaMix(null);
    notify(tr('Напоминание скрыто — вернёмся с ностальгией через месяц'));
  };

  const handleRefreshHomeMixes = async (onlyIndex?: number) => {
    if (onlyIndex !== undefined) {
      setRefreshingMixIdx(onlyIndex);
    } else {
      setLoadingHome(true);
    }
    try {
      const mixes = await window.uniwave.getHomeMixes({ refresh: true, onlyIndex });
      setHomeMixes(mixes);
      notify(
        onlyIndex !== undefined
          ? tr('Микс «{title}» обновлён новыми треками', { title: mixes[onlyIndex]?.title || '' })
          : tr('Все 5 персональных миксов обновлены!')
      );
    } catch (err) {
      notify(
        tr('Не удалось обновить миксы: {err}', {
          err: err instanceof Error ? err.message : String(err),
        }),
        'error'
      );
    } finally {
      setLoadingHome(false);
      setRefreshingMixIdx(null);
    }
  };

  const getSocialBaseUrl = useCallback(
    () =>
      (settings.social?.serverUrl || 'https://syncwave-d99a41b53d61.herokuapp.com').replace(
        /\/$/,
        ''
      ),
    [settings.social?.serverUrl]
  );

  const syncPlaylistToCloud = useCallback(
    (pl: UnifiedPlaylist) => {
      const token = settings.social?.token;
      if (!token) return;
      fetch(`${getSocialBaseUrl()}/api/playlists`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: pl.id,
          name: pl.name,
          coverUrl: pl.coverUrl || pl.tracks?.[0]?.artworkUrl || '',
          tracks: pl.tracks || [],
        }),
      }).catch(() => {});
    },
    [settings.social?.token, getSocialBaseUrl]
  );

  const deletePlaylistFromCloud = useCallback(
    (playlistId: string) => {
      const token = settings.social?.token;
      if (!token) return;
      fetch(`${getSocialBaseUrl()}/api/playlists/${encodeURIComponent(playlistId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    },
    [settings.social?.token, getSocialBaseUrl]
  );

  // Bidirectional cloud sync for playlists & favorites (Desktop <-> Heroku PostgreSQL <-> PWA/Telegram)
  const lastCloudSyncRef = useRef(0);
  const syncLibraryWithCloud = useCallback(
    async (force = false) => {
      const token = settings.social?.token;
      if (!token) return;
      const now = Date.now();
      if (!force && now - lastCloudSyncRef.current < 20000) return;
      lastCloudSyncRef.current = now;
      const base = getSocialBaseUrl();
      try {
        const res = await fetch(`${base}/api/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        const cloudPls: Array<{
          id: string;
          name: string;
          coverUrl?: string;
          tracks?: UnifiedTrack[];
          updatedAt?: number;
        }> = Array.isArray(data.playlists) ? data.playlists : [];
        const cloudLikes: UnifiedTrack[] = Array.isArray(data.likedTracks) ? data.likedTracks : [];

        const localData = await window.uniwave.getAppData();
        const localPls = localData.playlists || [];
        const localFavs = localData.favorites || [];

        const localPlMap = new Map(localPls.map((p) => [p.id, p]));
        const cloudPlMap = new Map(cloudPls.map((p) => [p.id, p]));

        // 1. Pull cloud playlists that are new or newer than local
        let localChanged = false;
        for (const cp of cloudPls) {
          if (!cp?.id) continue;
          const lp = localPlMap.get(cp.id);
          const cpTracks = Array.isArray(cp.tracks) ? cp.tracks : [];
          const cpUpdated = Number(cp.updatedAt || 0);
          if (!lp || cpUpdated > (lp.updatedAt || 0)) {
            await window.uniwave.savePlaylist({
              id: cp.id,
              name: cp.name || tr('Плейлист'),
              description:
                lp?.description || tr('Синхронизированный облачный плейлист SyncLine'),
              origin: lp?.origin || 'local',
              coverUrl: cp.coverUrl || cpTracks[0]?.artworkUrl || lp?.coverUrl,
              createdAt: lp?.createdAt || cpUpdated || Date.now(),
              updatedAt: cpUpdated || Date.now(),
              tracks: cpTracks,
            });
            localChanged = true;
          }
        }

        // 2. Push local playlists missing in cloud or newer locally
        for (const lp of localPls) {
          const cp = cloudPlMap.get(lp.id);
          if (!cp || (lp.updatedAt || 0) > Number(cp.updatedAt || 0) + 1500) {
            fetch(`${base}/api/playlists`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                id: lp.id,
                name: lp.name,
                coverUrl: lp.coverUrl || lp.tracks?.[0]?.artworkUrl || '',
                tracks: lp.tracks || [],
              }),
            }).catch(() => {});
          }
        }

        // 3. Merge Favorites (cloud -> local, local -> cloud)
        const localFavIds = new Set(localFavs.map((t) => t.id));
        const cloudFavIds = new Set(cloudLikes.map((t) => t.id));
        for (const ct of cloudLikes) {
          if (ct?.id && !localFavIds.has(ct.id)) {
            await window.uniwave.toggleFavorite(ct);
            localChanged = true;
          }
        }
        for (const lt of localFavs.slice(0, 60)) {
          if (lt?.id && !cloudFavIds.has(lt.id)) {
            fetch(`${base}/api/tracks/like`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ track: lt, liked: true }),
            }).catch(() => {});
          }
        }

        if (localChanged) {
          const refreshed = await window.uniwave.getAppData();
          setPlaylists(refreshed.playlists);
          setFavorites(refreshed.favorites);
        }
      } catch {
        // Offline — local playlists & favorites remain available
      }
    },
    [settings.social?.token, getSocialBaseUrl]
  );

  useEffect(() => {
    if (!settings.social?.token) return;
    syncLibraryWithCloud(true);
    const onFocus = () => {
      syncLibraryWithCloud(false);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [settings.social?.token, settings.social?.serverUrl, syncLibraryWithCloud]);

  const handleSaveMixAsPlaylist = async (mix: HomeMix) => {
    const now = Date.now();
    const pl: UnifiedPlaylist = {
      id: `pl_local_mix_${now}`,
      name: `${mix.title} (${new Date(now).toLocaleDateString('ru-RU')})`,
      description: mix.subtitle,
      coverUrl: mix.coverUrls[0],
      origin: 'local',
      createdAt: now,
      updatedAt: now,
      tracks: mix.tracks,
    };
    const all = await window.uniwave.savePlaylist(pl);
    setPlaylists(all);
    syncPlaylistToCloud(pl);
    notify(tr('Сохранено в плейлисты: «{name}»', { name: pl.name }));
  };

  const EQ_BANDS: Array<{ freq: number; label: string; type: BiquadFilterType }> = [
    { freq: 60, label: '60', type: 'lowshelf' },
    { freq: 170, label: '170', type: 'peaking' },
    { freq: 400, label: '400', type: 'peaking' },
    { freq: 1000, label: '1k', type: 'peaking' },
    { freq: 3000, label: '3k', type: 'peaking' },
    { freq: 8000, label: '8k', type: 'highshelf' },
  ];

  const EQ_PRESETS: Array<{ id: string; label: string; gains: number[] }> = [
    { id: 'flat', label: 'Ровный', gains: [0, 0, 0, 0, 0, 0] },
    { id: 'bass', label: 'Bass Boost', gains: [7, 5, 1, 0, 1, 2] },
    { id: 'rap', label: 'Рэп', gains: [6, 4.5, 0, 1.5, 3, 2.5] },
    { id: 'rock', label: 'Рок', gains: [4, 2, -1, 1.5, 4, 4.5] },
    { id: 'vocal', label: 'Вокал', gains: [-2, -1, 2, 4.5, 3.5, 1] },
    { id: 'electronic', label: 'Электро', gains: [5.5, 3.5, 0, 1, 3.5, 5] },
    { id: 'night', label: 'Ночной', gains: [2.5, 1.5, 0, -1, -2.5, -4] },
  ];

  const eqState = settings.equalizer || {
    enabled: false,
    showInPlayerBar: false,
    preset: 'flat',
    gains: [0, 0, 0, 0, 0, 0],
  };

  const updateEqualizer = useCallback(
    (patch: Partial<NonNullable<AppSettings['equalizer']>>) => {
      const nextEq = {
        enabled: false,
        showInPlayerBar: false,
        preset: 'flat',
        gains: [0, 0, 0, 0, 0, 0],
        ...(settings.equalizer || {}),
        ...patch,
      };
      setSettings((s) => ({ ...s, equalizer: nextEq }));
      window.uniwave.saveSettings({ equalizer: nextEq }).catch(() => {});
    },
    [settings.equalizer]
  );

  const ensureAudioAnalyser = useCallback((): AnalyserNode | null => {
    // On iOS/Android Capacitor, keep raw HTML5 <audio> (Web Audio API stops when iPhone screen locks)
    if (isAndroidCapacitor()) return null;
    const audio = audioRef.current;
    if (!audio) return null;
    try {
      if (!audioCtxRef.current) {
        const Ctx = window.AudioContext || (window as any).webkitAudioContext;
        const ctx: AudioContext = new Ctx();
        const savedSink = settings.audioOutputDeviceId;
        if (savedSink && typeof (ctx as any).setSinkId === 'function') {
          (ctx as any).setSinkId(savedSink).catch(() => {});
        }
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.35;

        // Build 6-band Web Audio Equalizer chain: input -> filters[0..5] -> analyser -> destination
        const filters = EQ_BANDS.map((band, idx) => {
          const f = ctx.createBiquadFilter();
          f.type = band.type;
          f.frequency.value = band.freq;
          if (band.type === 'peaking') f.Q.value = 1.0;
          const g = eqState.enabled ? eqState.gains[idx] ?? 0 : 0;
          f.gain.value = g;
          return f;
        });
        for (let i = 0; i < filters.length - 1; i++) {
          filters[i].connect(filters[i + 1]);
        }
        filters[filters.length - 1].connect(analyser);
        analyser.connect(ctx.destination);

        eqFiltersRef.current = filters;
        audioCtxRef.current = ctx;
        analyserRef.current = analyser;
      }
      const ctx = audioCtxRef.current;
      const entryNode: AudioNode = eqFiltersRef.current[0] || analyserRef.current!;
      for (const deck of [deckARef.current, deckBRef.current]) {
        if (deck && !connectedDecksRef.current.has(deck)) {
          const source = ctx.createMediaElementSource(deck);
          source.connect(entryNode);
          connectedDecksRef.current.add(deck);
        }
      }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return analyserRef.current;
    } catch {
      return null;
    }
  }, [settings.audioOutputDeviceId, eqState.enabled, eqState.gains]);

  // Apply live equalizer gains smoothly whenever EQ settings change
  useEffect(() => {
    if (eqState.enabled && !audioCtxRef.current && audioRef.current) {
      ensureAudioAnalyser();
    }
    const ctx = audioCtxRef.current;
    const filters = eqFiltersRef.current;
    if (!ctx || filters.length === 0) return;
    filters.forEach((f, idx) => {
      const targetGain = eqState.enabled ? eqState.gains[idx] ?? 0 : 0;
      f.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.02);
    });
  }, [eqState.enabled, eqState.gains, ensureAudioAnalyser]);

  // Initialize active & standby decks on mount
  useEffect(() => {
    if (!audioRef.current && deckARef.current) {
      audioRef.current = deckARef.current;
    }
    if (!standbyAudioRef.current && deckBRef.current) {
      standbyAudioRef.current = deckBRef.current;
    }
  }, []);

  // Fetch "Твои друзья слушают" & "Лайки твоих друзей" for Home screen whenever friends list updates
  useEffect(() => {
    const token = settings.social?.token;
    const serverUrl = (
      settings.social?.serverUrl || 'https://syncwave-d99a41b53d61.herokuapp.com'
    ).replace(/\/$/, '');
    if (!token || friends.length === 0) {
      setFriendsHomeData({ listening: [], likes: [] });
      return;
    }
    let cancelled = false;
    fetch(`${serverUrl}/api/friends/home`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.listening) && Array.isArray(data.likes)) {
          setFriendsHomeData({ listening: data.listening, likes: data.likes });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [friends, settings.social?.token, settings.social?.serverUrl, view.kind]);

  const currentTrack = queueIndex >= 0 && queueIndex < queue.length ? queue[queueIndex] : null;
  const isOfficialMode = !hasDirectEngine;

  // Keep iOS WKWebView audio session alive in background/Lock Screen while playing
  useEffect(() => {
    if (!isAndroidCapacitor()) return;
    const el = iosBgKeepAliveRef.current;
    if (!el) return;
    if (isPlaying) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [isPlaying]);

  // Stop inactive playback engine when toggling Official SDK vs Direct mode
  useEffect(() => {
    if (isOfficialMode) {
      deckARef.current?.pause();
      deckBRef.current?.pause();
    } else {
      officialSdkRef.current?.stop();
    }
  }, [isOfficialMode]);

  // Apply volume & playback speed (both decks + Official SDK)
  useEffect(() => {
    const vol = muted ? 0 : settings.volume;
    if (audioRef.current) {
      audioRef.current.volume = vol;
    }
    if (isOfficialMode) {
      officialSdkRef.current?.setVolume(vol);
    }
  }, [settings.volume, muted, isOfficialMode]);

  useEffect(() => {
    for (const deck of [deckARef.current, deckBRef.current]) {
      if (!deck) continue;
      deck.playbackRate = playbackRate;
      const anyDeck = deck as HTMLAudioElement & {
        preservesPitch?: boolean;
        webkitPreservesPitch?: boolean;
      };
      anyDeck.preservesPitch = preservePitch;
      anyDeck.webkitPreservesPitch = preservePitch;
    }
    if (isOfficialMode) {
      officialSdkRef.current?.setRate(playbackRate);
    }
  }, [playbackRate, preservePitch, isOfficialMode]);

  // Enumerate & switch audio output devices (speakers, headphones, Bluetooth, HDMI)
  const refreshAudioOutputs = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outputs = devices.filter((d) => d.kind === 'audiooutput');
      setAudioOutputs(outputs);
    } catch {
      // ignore
    }
  }, []);

  const applySinkToDecks = useCallback(async (deviceId: string) => {
    const targetId = deviceId || '';
    for (const deck of [deckARef.current, deckBRef.current]) {
      const anyDeck = deck as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
      if (anyDeck && typeof anyDeck.setSinkId === 'function') {
        await anyDeck.setSinkId(targetId).catch(() => {});
      }
    }
    const ctx = audioCtxRef.current as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (ctx && typeof ctx.setSinkId === 'function') {
      await ctx.setSinkId(targetId).catch(() => {});
    }
  }, []);

  const handleSelectAudioOutput = useCallback(
    async (deviceId: string, label: string) => {
      try {
        await applySinkToDecks(deviceId);
        setSettings((s) => ({ ...s, audioOutputDeviceId: deviceId }));
        await window.uniwave.saveSettings({ audioOutputDeviceId: deviceId });
        setDeviceMenuOpen(false);
        notify(tr('Устройство вывода: {label}', { label }));
      } catch (err) {
        notify(
          tr('Не удалось переключить устройство: {err}', {
            err: err instanceof Error ? err.message : String(err),
          }),
          'error'
        );
      }
    },
    [applySinkToDecks, notify]
  );

  useEffect(() => {
    refreshAudioOutputs();
    const md = navigator.mediaDevices;
    if (!md) return;
    const onChange = () => refreshAudioOutputs();
    md.addEventListener?.('devicechange', onChange);
    return () => {
      md.removeEventListener?.('devicechange', onChange);
    };
  }, [refreshAudioOutputs]);

  useEffect(() => {
    if (settings.audioOutputDeviceId) {
      applySinkToDecks(settings.audioOutputDeviceId);
    }
  }, [settings.audioOutputDeviceId, applySinkToDecks]);

  // Dual-Deck pre-decode of next1 + RAM prefetch of next 2..4 & prev 1
  useEffect(() => {
    if (queueIndex < 0 || queue.length === 0) return;
    let cancelled = false;
    const timers: number[] = [];

    const next1 = queue[queueIndex + 1];
    if (next1) {
      // Pre-decode next1 directly into the standby <audio> deck for ~5ms instant swap!
      timers.push(
        window.setTimeout(async () => {
          if (cancelled) return;
          if (standbyInfoRef.current?.trackId === next1.id) return;
          try {
            const res = await window.uniwave.resolveStreamUrl(next1);
            if (cancelled) return;
            const standby = standbyAudioRef.current;
            if (standby) {
              standby.pause();
              standby.preload = 'auto';
              standby.src = res.streamUrl;
              standby.load();
              standbyInfoRef.current = { trackId: next1.id, resolution: res };
            }
          } catch {
            // Best-effort pre-decode
          }
        }, 80)
      );
    }

    const bgTargets: Array<{ track: UnifiedTrack | undefined; delay: number }> = [
      { track: queue[queueIndex + 2], delay: 220 },
      { track: queue[queueIndex + 3], delay: 550 },
      { track: queue[queueIndex + 4], delay: 900 },
      { track: queue[queueIndex - 1], delay: 1200 },
    ];
    for (const item of bgTargets) {
      if (!item.track) continue;
      const t = item.track;
      timers.push(
        window.setTimeout(() => {
          if (!cancelled) window.uniwave.prefetchTrack(t).catch(() => {});
        }, item.delay)
      );
    }

    return () => {
      cancelled = true;
      for (const id of timers) window.clearTimeout(id);
    };
  }, [queue, queueIndex]);

  const startPlaybackForTrack = useCallback(
    async (track: UnifiedTrack, opts?: { fromRoomSync?: boolean; initialPosition?: number; autoPlay?: boolean }) => {
      const reqId = ++playReqCounter.current;
      // Stop previous audio immediately on track switch for snappy feel
      if (audioRef.current) {
        audioRef.current.pause();
        // Unlock iOS WKWebView audio element synchronously inside the user tap gesture before any await
        if (isAndroidCapacitor() && opts?.autoPlay !== false) {
          try {
            audioRef.current.load();
          } catch {}
        }
      }
      setCurrentTime(opts?.initialPosition || 0);
      setDuration(track.duration || 0);
      pendingSeekRef.current = opts?.initialPosition ?? null;

      // OFFICIAL LEGAL SDK MODE: YouTube IFrame API / SoundCloud Widget / Spotify Embed
      if (isOfficialMode) {
        const cachedAlt = officialFallbackCacheRef.current.get(track.id);
        const effectiveTrack = cachedAlt || track;
        officialTriedIdsRef.current = new Set([
          track.sourceId || track.id,
          effectiveTrack.sourceId || effectiveTrack.id,
        ]);
        setIsLoadingStream(false);
        setResolvedVia(effectiveTrack.source);
        setActiveMatchInfo(undefined);
        setIsPlaying(opts?.autoPlay !== false && effectiveTrack.source !== 'spotify');
        sdkClockRef.current = {
          time: opts?.initialPosition || 0,
          at: performance.now(),
          playing: opts?.autoPlay !== false && effectiveTrack.source !== 'spotify',
        };
        officialSdkRef.current?.loadTrack(effectiveTrack, {
          autoPlay: opts?.autoPlay !== false,
          initialPosition: opts?.initialPosition || 0,
          volume: muted ? 0 : settings.volume,
          rate: playbackRate,
        });
        window.uniwave.addRecentTrack(track).then(setRecentTracks).catch(() => {});
        if (!opts?.fromRoomSync && wsRef.current?.readyState === WebSocket.OPEN) {
          if (activeRoomRef.current) {
            wsRef.current.send(
              JSON.stringify({
                type: 'room_sync',
                track,
                isPlaying: opts?.autoPlay !== false,
                position: opts?.initialPosition || 0,
              })
            );
          } else if (!settings.social?.hideActivity) {
            wsRef.current.send(
              JSON.stringify({
                type: 'now_playing',
                track,
                isPlaying: opts?.autoPlay !== false,
                position: opts?.initialPosition || 0,
              })
            );
          }
        }
        return;
      }

      // ULTRA-FAST PATH: Instant Dual-Deck swap (~0-15ms) if standby deck already pre-decoded this track!
      const standbyMatch =
        standbyInfoRef.current &&
        standbyInfoRef.current.trackId === track.id &&
        standbyAudioRef.current
          ? standbyInfoRef.current
          : null;

      if (standbyMatch && standbyAudioRef.current) {
        try {
          const prevActive = audioRef.current;
          const nextActive = standbyAudioRef.current;
          audioRef.current = nextActive;
          standbyAudioRef.current = prevActive;
          standbyInfoRef.current = null;

          setIsLoadingStream(false);
          setResolvedVia(standbyMatch.resolution.resolvedVia);
          setActiveMatchInfo(standbyMatch.resolution.matchedInfo);
          nextActive.volume = muted ? 0 : settings.volume;
          nextActive.playbackRate = playbackRate;
          (nextActive as any).preservesPitch = preservePitch;
          (nextActive as any).webkitPreservesPitch = preservePitch;
          if (opts?.initialPosition && opts.initialPosition > 0) {
            nextActive.currentTime = opts.initialPosition;
            pendingSeekRef.current = null;
          } else {
            nextActive.currentTime = 0;
          }
          if (Number.isFinite(nextActive.duration) && nextActive.duration > 0) {
            setDuration(nextActive.duration);
          }

          if (opts?.autoPlay !== false) {
            await nextActive.play();
            setIsPlaying(true);
          } else {
            setIsPlaying(false);
          }

          // Fire recent & social sync non-blocking
          window.uniwave.addRecentTrack(track).then(setRecentTracks).catch(() => {});
          if (!opts?.fromRoomSync && wsRef.current?.readyState === WebSocket.OPEN) {
            if (activeRoomRef.current) {
              wsRef.current.send(
                JSON.stringify({
                  type: 'room_sync',
                  track,
                  isPlaying: true,
                  position: opts?.initialPosition || 0,
                })
              );
            } else if (!settings.social?.hideActivity) {
              wsRef.current.send(
                JSON.stringify({
                  type: 'now_playing',
                  track,
                  isPlaying: true,
                  position: opts?.initialPosition || 0,
                })
              );
            }
          }
          return;
        } catch {
          // If standby swap failed for any reason, fall through to normal path
        }
      }

      setIsLoadingStream(true);
      setIsPlaying(false);
      setResolvedVia(null);
      setActiveMatchInfo(undefined);

      try {
        const res = await window.uniwave.resolveStreamUrl(track);
        if (reqId !== playReqCounter.current) return;

        setResolvedVia(res.resolvedVia);
        setActiveMatchInfo(res.matchedInfo);

        const audio = audioRef.current;
        if (!audio) return;
        audio.src = res.streamUrl;
        audio.volume = muted ? 0 : settings.volume;
        audio.playbackRate = playbackRate;
        (audio as any).preservesPitch = preservePitch;
        (audio as any).webkitPreservesPitch = preservePitch;
        if (opts?.autoPlay !== false) {
          try {
            await audio.play();
            setIsPlaying(true);
          } catch (playErr) {
            // Auto-heal NotSupportedError ("no supported source was found") via ffmpeg MP3 fallback
            const msg = playErr instanceof Error ? playErr.message : String(playErr);
            if (
              reqId === playReqCounter.current &&
              (msg.includes('no supported source') || msg.includes('NotSupportedError'))
            ) {
              const sep = res.streamUrl.includes('?') ? '&' : '?';
              audio.src = `${res.streamUrl}${sep}transcode=1`;
              audio.load();
              await audio.play();
              setIsPlaying(true);
            } else {
              throw playErr;
            }
          }
        }

        window.uniwave.addRecentTrack(track).then(setRecentTracks).catch(() => {});

        // Broadcast to friends & co-listening room
        if (!opts?.fromRoomSync && wsRef.current?.readyState === WebSocket.OPEN) {
          if (activeRoomRef.current) {
            wsRef.current.send(
              JSON.stringify({
                type: 'room_sync',
                track,
                isPlaying: true,
                position: opts?.initialPosition || 0,
              })
            );
          } else if (!settings.social?.hideActivity) {
            wsRef.current.send(
              JSON.stringify({
                type: 'now_playing',
                track,
                isPlaying: true,
                position: opts?.initialPosition || 0,
              })
            );
          }
        }
      } catch (err) {
        if (reqId !== playReqCounter.current) return;
        notify(
          tr('Ошибка воспроизведения «{title}»: {err}', {
            title: track.title,
            err: err instanceof Error ? err.message : String(err),
          }),
          'error'
        );
      } finally {
        if (reqId === playReqCounter.current) {
          setIsLoadingStream(false);
        }
      }
    },
    [isOfficialMode, muted, notify, playbackRate, settings.social?.hideActivity, settings.volume]
  );

  const handlePlayTrackFromList = useCallback(
    (track: UnifiedTrack, contextList?: UnifiedTrack[]) => {
      if (currentTrack?.id === track.id && (isOfficialMode || audioRef.current?.src)) {
        if (isOfficialMode) {
          if (isPlaying) {
            officialSdkRef.current?.pause();
            setIsPlaying(false);
          } else {
            officialSdkRef.current?.play();
            setIsPlaying(true);
          }
          return;
        }
        if (isPlaying) {
          audioRef.current?.pause();
          setIsPlaying(false);
        } else {
          audioRef.current?.play().then(() => setIsPlaying(true)).catch(() => {});
        }
        return;
      }

      reportSkipIfEarly();
      if (contextList && contextList.length > 0) {
        const idx = contextList.findIndex((t) => t.id === track.id);
        setQueue(contextList);
        setQueueIndex(idx >= 0 ? idx : 0);
      } else {
        const existingIdx = queue.findIndex((t) => t.id === track.id);
        if (existingIdx >= 0) {
          setQueueIndex(existingIdx);
        } else {
          const nextQueue = [...queue, track];
          setQueue(nextQueue);
          setQueueIndex(nextQueue.length - 1);
        }
      }
      startPlaybackForTrack(track);
    },
    [currentTrack?.id, isPlaying, queue, startPlaybackForTrack]
  );

  const fetchRadio = useCallback(
    async (seed: UnifiedTrack, chip?: RadioChip, excludeIds?: string[]) => {
      const res = await window.uniwave.getRadio({
        seed,
        chip,
        excludeIds: excludeIds ?? queueRef.current.map((t) => t.id),
        crossMix: settings.crossMix,
      });
      if (res.chips.length) setRadioChips(res.chips);
      return res.tracks;
    },
    [settings.crossMix]
  );

  const appendUnique = (prev: UnifiedTrack[], extra: UnifiedTrack[]) => {
    const ids = new Set(prev.map((t) => t.id));
    return [...prev, ...extra.filter((t) => !ids.has(t.id))];
  };

  /** Early skip (< 30s) is a negative signal for the recommender, like in YT Music */
  const reportSkipIfEarly = useCallback(() => {
    const audio = audioRef.current;
    const t = currentTrack;
    if (
      t &&
      audio?.src &&
      listenReportedRef.current !== t.id &&
      audio.currentTime > 0 &&
      audio.currentTime < 30
    ) {
      window.uniwave.reportListen(t, 'skip').catch(() => {});
    }
  }, [currentTrack]);

  const handleNext = useCallback(() => {
    if (queue.length === 0) return;
    reportSkipIfEarly();
    if (shuffle && queue.length > 1) {
      let rand = Math.floor(Math.random() * queue.length);
      if (rand === queueIndex) rand = (rand + 1) % queue.length;
      setQueueIndex(rand);
      startPlaybackForTrack(queue[rand]);
      return;
    }

    const nextIdx = queueIndex + 1;
    if (nextIdx < queue.length) {
      setQueueIndex(nextIdx);
      startPlaybackForTrack(queue[nextIdx]);
    } else if (repeatMode === 'all') {
      setQueueIndex(0);
      startPlaybackForTrack(queue[0]);
    } else if (settings.autoplay && currentTrack) {
      // End of queue: generate "Up Next" on the fly
      setIsLoadingStream(true);
      fetchRadio(currentTrack)
        .then((tracks) => {
          const base = queueRef.current;
          const next = appendUnique(base, tracks);
          if (next.length === base.length) {
            setIsLoadingStream(false);
            setIsPlaying(false);
            return;
          }
          setQueue(next);
          setQueueIndex(base.length);
          startPlaybackForTrack(next[base.length]);
        })
        .catch(() => setIsLoadingStream(false));
    } else {
      setIsPlaying(false);
    }
  }, [
    queue,
    queueIndex,
    repeatMode,
    shuffle,
    startPlaybackForTrack,
    reportSkipIfEarly,
    settings.autoplay,
    currentTrack,
    fetchRadio,
  ]);

  /** "Радио по треку" — new queue seeded by a track (similar genre, language & vibe) */
  const startRadio = useCallback(
    async (track: UnifiedTrack, opts?: { openQueue?: boolean; silent?: boolean }) => {
      reportSkipIfEarly();
      radioFetchSeedRef.current = track.id;
      setRadioSeed(track);
      setActiveChip('');
      setRadioChips([]);
      queueRef.current = [track];
      setQueue([track]);
      setQueueIndex(0);
      if (opts?.openQueue !== false) {
        setQueueOpen(true);
      }
      startPlaybackForTrack(track);
      setLoadingRadio(true);
      try {
        const tracks = await fetchRadio(track, undefined, [track.id]);
        // Only append if user hasn't already switched to another seed
        if (radioFetchSeedRef.current === track.id) {
          setQueue((prev) => appendUnique(prev, tracks));
          if (!opts?.silent) {
            notify(
              tr('Далее: похожие на «{title}» ({n} тр.)', {
                title: track.title,
                n: tracks.length,
              })
            );
          }
        }
      } catch (err) {
        if (!opts?.silent) {
          notify(
            tr('Не удалось собрать радио: {err}', {
              err: err instanceof Error ? err.message : String(err),
            }),
            'error'
          );
        }
      } finally {
        setLoadingRadio(false);
      }
    },
    [fetchRadio, notify, reportSkipIfEarly, startPlaybackForTrack]
  );

  /** YT Music mood chips: «Популярное», «Редкие треки», «Вечеринка»... — replace upcoming tracks */
  const applyChip = async (chip: RadioChip) => {
    const seed = radioSeed || currentTrack;
    if (!seed) return;
    setActiveChip(chip.label);
    setLoadingRadio(true);
    try {
      const history = queueRef.current.slice(0, queueIndexRef.current + 1);
      const tracks = await fetchRadio(
        seed,
        chip,
        history.map((t) => t.id)
      );
      setQueue((prev) => appendUnique(prev.slice(0, queueIndexRef.current + 1), tracks));
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setLoadingRadio(false);
    }
  };

  // Autoplay: keep the queue topped up (infinite radio) when ≤3 tracks remain
  useEffect(() => {
    if (!settings.autoplay || !currentTrack || loadingRadio) return;
    if (queue.length - queueIndex > 3) return;
    if (radioFetchSeedRef.current === currentTrack.id) return;
    radioFetchSeedRef.current = currentTrack.id;
    if (!radioSeed) setRadioSeed(currentTrack);
    setLoadingRadio(true);
    fetchRadio(currentTrack)
      .then((tracks) => setQueue((prev) => appendUnique(prev, tracks.slice(0, 25))))
      .catch(() => {})
      .finally(() => setLoadingRadio(false));
  }, [settings.autoplay, currentTrack, queue.length, queueIndex, loadingRadio, radioSeed, fetchRadio]);

  const handlePrev = useCallback(() => {
    if (queue.length === 0) return;
    if (isOfficialMode) {
      if (currentTime > 3.5) {
        officialSdkRef.current?.seek(0);
        setCurrentTime(0);
        return;
      }
    } else if (audioRef.current && audioRef.current.currentTime > 3.5) {
      audioRef.current.currentTime = 0;
      return;
    }
    const prevIdx = queueIndex > 0 ? queueIndex - 1 : queue.length - 1;
    setQueueIndex(prevIdx);
    startPlaybackForTrack(queue[prevIdx]);
  }, [currentTime, isOfficialMode, queue, queueIndex, startPlaybackForTrack]);

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;

    // If no track is loaded yet (just launched the app), pick and play a random track!
    if (!currentTrack) {
      const seen = new Set<string>();
      const pool: UnifiedTrack[] = [];
      const addList = (list: UnifiedTrack[]) => {
        for (const t of list) {
          if (t && t.id && !seen.has(t.id)) {
            seen.add(t.id);
            pool.push(t);
          }
        }
      };
      for (const m of homeMixes) addList(m.tracks);
      addList(favorites);
      addList(recentTracks);
      for (const p of playlists) addList(p.tracks);

      if (pool.length === 0) return;

      const randomTrack = pool[Math.floor(Math.random() * pool.length)];
      startRadio(randomTrack, { openQueue: false });
      return;
    }

    if (isOfficialMode) {
      if (isPlaying) {
        officialSdkRef.current?.pause();
        setIsPlaying(false);
      } else {
        officialSdkRef.current?.play();
        setIsPlaying(true);
      }
      return;
    }

    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else if (audio.src) {
      audio.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      startPlaybackForTrack(currentTrack);
    }
  }, [
    currentTrack,
    isOfficialMode,
    isPlaying,
    startPlaybackForTrack,
    homeMixes,
    favorites,
    recentTracks,
    playlists,
    startRadio,
  ]);

  // Apply incoming room sync state to local audio player
  const applyRoomSync = useCallback(
    (room: RoomState) => {
      if (!room.track) return;
      const elapsed =
        room.isPlaying && room.updatedAt ? Math.max(0, (Date.now() - room.updatedAt) / 1000) : 0;
      const targetPos = Math.max(0, (room.position || 0) + elapsed);

      const cur = queueRef.current[queueIndexRef.current];
      const audio = audioRef.current;

      suppressRoomEchoRef.current = true;
      window.setTimeout(() => {
        suppressRoomEchoRef.current = false;
      }, 600);

      if (!cur || cur.id !== room.track.id) {
        const nextQueue = room.queue.length > 0 ? room.queue : [room.track];
        const idx = nextQueue.findIndex((t) => t.id === room.track!.id);
        const finalQueue = idx >= 0 ? nextQueue : [room.track, ...nextQueue];
        const finalIdx = idx >= 0 ? idx : 0;
        setQueue(finalQueue);
        setQueueIndex(finalIdx);
        startPlaybackForTrack(room.track, {
          fromRoomSync: true,
          initialPosition: targetPos,
          autoPlay: room.isPlaying,
        });
        return;
      }

      if (audio) {
        if (Math.abs(audio.currentTime - targetPos) > 2.5) {
          audio.currentTime = targetPos;
        }
        if (room.isPlaying && audio.paused) {
          audio.play().then(() => setIsPlaying(true)).catch(() => {});
        } else if (!room.isPlaying && !audio.paused) {
          audio.pause();
          setIsPlaying(false);
        }
      }
    },
    [startPlaybackForTrack]
  );

  // WebSocket realtime connection to UniWave Social Server
  useEffect(() => {
    const token = settings.social?.token;
    const baseUrl = settings.social?.serverUrl;
    if (!token || !baseUrl) {
      wsRef.current?.close();
      wsRef.current = null;
      setWsConnected(false);
      setSocialMe(null);
      setActiveRoom(null);
      return;
    }

    let closed = false;
    let reconnectTimer: number | null = null;

    const connect = async () => {
      if (closed) return;
      // Ensure local server is up if pointing to localhost
      if (baseUrl.includes('127.0.0.1:43850') || baseUrl.includes('localhost:43850')) {
        await window.uniwave.startLocalSocialServer().catch(() => {});
      }

      const wsUrl = `${baseUrl.replace(/^http/, 'ws').replace(/\/$/, '')}?token=${encodeURIComponent(token)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      let pingTimer: number | null = null;

      ws.onopen = () => {
        if (closed) return;
        setWsConnected(true);
        // Keep Heroku WebSocket alive (Heroku drops idle WS after 55s)
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
        // Sync linked service badges to server profile
        fetch(`${baseUrl.replace(/\/$/, '')}/api/profile/services`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            ytmusic: true,
            soundcloud: true,
            spotify: Boolean(settings.spotify.refreshToken || settings.spotify.clientId),
            spotifyName: settings.spotify.userDisplayName,
          }),
        }).catch(() => {});
      };

      ws.onmessage = (evt) => {
        let msg: any;
        try {
          msg = JSON.parse(String(evt.data));
        } catch {
          return;
        }

        if (msg.type === 'hello') {
          setSocialMe(msg.user);
          setFriends(msg.friends || []);
          if (msg.friendRequests) setFriendRequests(msg.friendRequests);
          if (msg.unreadDmCounts && typeof msg.unreadDmCounts === 'object') {
            setUnreadDmCounts(msg.unreadDmCounts);
          }
        } else if (msg.type === 'dm_message' && msg.message && msg.sender) {
          setLatestDmEvent({ message: msg.message, sender: msg.sender });
          if (msg.sender.id !== socialMe?.id && msg.message.senderId !== socialMe?.id) {
            setUnreadDmCounts((prev) => ({
              ...prev,
              [msg.message.senderId]: (prev[msg.message.senderId] || 0) + 1,
            }));
            const preview = msg.message.text
              ? tr('Сообщение от {name}: {text}', {
                  name: msg.sender.displayName,
                  text: String(msg.message.text).slice(0, 60),
                })
              : tr('{name} отправил(а) вам трек', { name: msg.sender.displayName });
            notify(preview);
          }
        } else if (msg.type === 'friends_list') {
          setFriends(msg.friends || []);
        } else if (msg.type === 'friend_requests') {
          setFriendRequests({
            incoming: msg.incoming || [],
            outgoing: msg.outgoing || [],
          });
        } else if (msg.type === 'friend_request_incoming' && msg.from) {
          setIncomingFriendReq(msg.from);
          setFriendRequests((prev) =>
            prev.incoming.some((u) => u.id === msg.from.id)
              ? prev
              : { ...prev, incoming: [msg.from, ...prev.incoming] }
          );
          notify(
            tr('Входящий запрос в друзья от {name} (@{username})', {
              name: msg.from.displayName,
              username: msg.from.username,
            })
          );
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            try {
              new Notification(tr('Запрос в друзья'), {
                body: `${msg.from.displayName} (@${msg.from.username}) ${tr('хочет добавить вас в друзья')}`,
              });
            } catch {
              // ignore
            }
          }
        } else if (msg.type === 'friend_request_accepted' && msg.user) {
          notify(tr('{name} принял(а) ваш запрос в друзья!', { name: msg.user.displayName }));
        } else if (msg.type === 'friend_update' && msg.user) {
          setFriends((prev) => {
            const exists = prev.some((f) => f.id === msg.user.id);
            if (!exists) return prev;
            return prev.map((f) => (f.id === msg.user.id ? msg.user : f));
          });
        } else if (msg.type === 'room_state' && msg.room) {
          setActiveRoom(msg.room);
          applyRoomSync(msg.room);
        } else if (msg.type === 'room_left') {
          setActiveRoom(null);
        } else if (msg.type === 'room_invite' && msg.from) {
          setIncomingInvite(msg);
        } else if (msg.type === 'feed_post' && msg.post) {
          setFeedPosts((prev) => [msg.post, ...prev.filter((p) => p.id !== msg.post.id)]);
        } else if (msg.type === 'error' && msg.message) {
          notify(msg.message, 'error');
        }
      };

      ws.onclose = () => {
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        setWsConnected(false);
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 4000);
        }
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [
    settings.social?.token,
    settings.social?.serverUrl,
    settings.spotify.refreshToken,
    settings.spotify.clientId,
    settings.spotify.userDisplayName,
    applyRoomSync,
    notify,
  ]);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const broadcastPlaybackState = useCallback(
    (playing: boolean, pos?: number) => {
      if (suppressRoomEchoRef.current || !currentTrack) return;
      const position = pos ?? audioRef.current?.currentTime ?? 0;
      if (activeRoomRef.current) {
        sendWs({ type: 'room_sync', track: currentTrack, isPlaying: playing, position });
      } else if (!settings.social?.hideActivity) {
        sendWs({ type: 'now_playing', track: currentTrack, isPlaying: playing, position });
      }
    },
    [currentTrack, sendWs, settings.social?.hideActivity]
  );

  // Global hardware media keys from Electron main process (keyboard / headphones)
  useEffect(() => {
    return window.uniwave.onMediaKey((action) => {
      if (action === 'next') handleNext();
      else if (action === 'prev') handlePrev();
      else if (action === 'playpause') togglePlayPause();
    });
  }, [handleNext, handlePrev, togglePlayPause]);

  // Window title + MediaSession metadata
  useEffect(() => {
    if (!currentTrack) {
      document.title = 'SyncLine — YouTube Music · Spotify · SoundCloud';
      return;
    }
    document.title = `${currentTrack.title} — ${currentTrack.artist} · SyncLine`;
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentTrack.title || 'SyncLine',
      artist: `${currentTrack.artist} • ${SOURCE_META[currentTrack.source].short}`,
      album: currentTrack.album || 'SyncLine',
      artwork: currentTrack.artworkUrl
        ? [{ src: currentTrack.artworkUrl, sizes: '512x512', type: 'image/jpeg' }]
        : [],
    });
    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    try {
      navigator.mediaSession.setActionHandler('seekbackward', null);
      navigator.mediaSession.setActionHandler('seekforward', null);
    } catch {}
    navigator.mediaSession.setActionHandler('play', () => togglePlayPause());
    navigator.mediaSession.setActionHandler('pause', () => togglePlayPause());
    navigator.mediaSession.setActionHandler('previoustrack', () => handlePrev());
    navigator.mediaSession.setActionHandler('nexttrack', () => handleNext());
  }, [currentTrack, isPlaying, handleNext, handlePrev, togglePlayPause]);

  // Search execution
  const runSearch = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setSearchHistory((prev) => {
      const next = [trimmed, ...prev.filter((x) => x.toLowerCase() !== trimmed.toLowerCase())].slice(0, 12);
      try {
        localStorage.setItem('uniwave_search_history', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    setView({ kind: 'search' });
    setSearching(true);
    try {
      const res = await window.uniwave.searchAll(trimmed);
      setSearchResults(res);
    } catch (err) {
      notify(tr('Ошибка поиска: {err}', { err: err instanceof Error ? err.message : String(err) }), 'error');
    } finally {
      setSearching(false);
    }
  };

  const displayedSearchTracks = useMemo(() => {
    if (!searchResults) return [];
    if (sourceFilter === 'all') return interleaveTracks(searchResults);
    return searchResults[sourceFilter] || [];
  }, [searchResults, sourceFilter]);

  const favoriteIds = useMemo(() => new Set(favorites.map((t) => t.id)), [favorites]);

  const handleToggleFavorite = async (track: UnifiedTrack) => {
    const updated = await window.uniwave.toggleFavorite(track);
    setFavorites(updated);
    const isNowLiked = updated.some((t) => t.id === track.id);

    // Sync track like to UniWave Social Profile if logged in
    if (settings.social?.token && settings.social?.serverUrl) {
      const base = settings.social.serverUrl.replace(/\/$/, '');
      fetch(`${base}/api/tracks/like`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.social.token}`,
        },
        body: JSON.stringify({ track, liked: isNowLiked }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (json?.user) setSocialMe(json.user);
        })
        .catch(() => {});
    }
  };

  const handleRepostTrack = async (track: UnifiedTrack) => {
    if (!settings.social?.token || !settings.social?.serverUrl) {
      setView({ kind: 'social' });
      notify(tr('Войдите в аккаунт SyncLine в разделе «Друзья и Комнаты», чтобы делать репосты'));
      return;
    }
    try {
      const base = settings.social.serverUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/api/posts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.social.token}`,
        },
        body: JSON.stringify({
          kind: 'repost',
          text: '',
          track,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Ошибка репоста'));
      setFeedPosts((prev) => [json.post, ...prev.filter((p) => p.id !== json.post.id)]);
      notify(tr('Репост «{title}» опубликован в профиле!', { title: track.title }));
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleAddToQueue = (track: UnifiedTrack) => {
    if (activeRoomRef.current) {
      sendWs({ type: 'room_queue_add', track });
      notify(tr('«{title}» добавлен в общую очередь комнаты', { title: track.title }));
      return;
    }
    setQueue((prev) => {
      const next = [...prev, track];
      if (prev.length === 0) {
        setQueueIndex(0);
        startPlaybackForTrack(track);
      }
      return next;
    });
    notify(tr('«{title}» добавлен в очередь', { title: track.title }));
  };

  const handleAddToPlaylist = async (playlistId: string, track: UnifiedTrack) => {
    const target = playlists.find((p) => p.id === playlistId);
    if (!target) return;
    if (target.tracks.some((t) => t.id === track.id)) {
      notify(tr('Трек уже есть в плейлисте «{name}»', { name: target.name }));
      return;
    }
    const updatedPl: UnifiedPlaylist = {
      ...target,
      coverUrl: target.coverUrl || track.artworkUrl,
      tracks: [...target.tracks, track],
      updatedAt: Date.now(),
    };
    const all = await window.uniwave.savePlaylist(updatedPl);
    setPlaylists(all);
    syncPlaylistToCloud(updatedPl);
    notify(tr('Добавлено в «{name}»', { name: target.name }));
  };

  const handleQuickCreatePlaylist = async (name: string, track?: UnifiedTrack) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const now = Date.now();
    const created: UnifiedPlaylist = {
      id: `pl_local_${now}`,
      name: trimmed,
      description: tr('Кросс-сервисный плейлист (YouTube Music + Spotify + SoundCloud)'),
      origin: 'local',
      coverUrl: track?.artworkUrl,
      createdAt: now,
      updatedAt: now,
      tracks: track ? [track] : [],
    };
    const all = await window.uniwave.savePlaylist(created);
    setPlaylists(all);
    syncPlaylistToCloud(created);
    notify(
      track
        ? tr('Создан «{name}» и добавлен трек', { name: trimmed })
        : tr('Плейлист «{name}» создан', { name: trimmed })
    );
  };

  const handleRemoveTrackFromPlaylist = async (playlist: UnifiedPlaylist, trackId: string) => {
    const updatedPl: UnifiedPlaylist = {
      ...playlist,
      tracks: playlist.tracks.filter((t) => t.id !== trackId),
      updatedAt: Date.now(),
    };
    const all = await window.uniwave.savePlaylist(updatedPl);
    setPlaylists(all);
    syncPlaylistToCloud(updatedPl);
  };

  const handleCreatePlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlName.trim()) return;
    const now = Date.now();
    const created: UnifiedPlaylist = {
      id: `pl_local_${now}`,
      name: newPlName.trim(),
      description:
        newPlDesc.trim() || tr('Кросс-сервисный плейлист (YouTube Music + Spotify + SoundCloud)'),
      origin: 'local',
      createdAt: now,
      updatedAt: now,
      tracks: [],
    };
    const all = await window.uniwave.savePlaylist(created);
    setPlaylists(all);
    syncPlaylistToCloud(created);
    setNewPlName('');
    setNewPlDesc('');
    setCreatePlModalOpen(false);
    setView({ kind: 'playlist', playlistId: created.id });
    notify(tr('Создан плейлист «{name}»', { name: created.name }));
  };

  const handleImportByUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importUrl.trim()) return;
    setImporting(true);
    try {
      const imported = await window.uniwave.importPlaylistByUrl(importUrl.trim());
      const data = await window.uniwave.getAppData();
      setPlaylists(data.playlists);
      if (imported) syncPlaylistToCloud(imported);
      setImportUrl('');
      setImportModalOpen(false);
      setView({ kind: 'playlist', playlistId: imported.id });
      notify(tr('Импортирован плейлист «{name}» ({n} треков)', { name: imported.name, n: imported.tracks.length }));
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setImporting(false);
    }
  };

  const openAlternativeMatchModal = async () => {
    if (!currentTrack) return;
    setAltModalOpen(true);
    setLoadingAlt(true);
    try {
      const candidates = await window.uniwave.findAlternativeMatches(currentTrack);
      setAltCandidates(candidates);
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setLoadingAlt(false);
    }
  };

  const handleSelectManualMatch = async (candidate: UnifiedTrack) => {
    if (!currentTrack) return;
    setAltModalOpen(false);
    setIsLoadingStream(true);
    try {
      const res = await window.uniwave.setManualMatch(currentTrack.id, candidate);
      setResolvedVia(res.resolvedVia);
      setActiveMatchInfo(res.matchedInfo);
      if (audioRef.current) {
        audioRef.current.src = res.streamUrl;
        await audioRef.current.play();
        setIsPlaying(true);
      }
      notify(tr('Источник аудио изменён на {source}', { source: SOURCE_META[candidate.source].label }));
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setIsLoadingStream(false);
    }
  };

  const activePlaylist =
    view.kind === 'playlist'
      ? playlists.find((p) => p.id === view.playlistId) || null
      : null;

  const renderTrackList = (
    tracks: UnifiedTrack[],
    emptyMessage: string,
    removablePlaylist?: UnifiedPlaylist,
    options?: { radioOnPlay?: boolean }
  ) => {
    if (tracks.length === 0) {
      return (
        <div className="empty-state">
          <Disc3 size={42} style={{ opacity: 0.4, marginBottom: 10 }} />
          <p>{emptyMessage}</p>
        </div>
      );
    }

    return (
      <div className="tracks-container">
        <div className="tracks-table-header">
          <span>#</span>
          <span />
          <span>{tr('Трек / Исполнитель')}</span>
          <span>{tr('Сервис')}</span>
          <span>{tr('Время')}</span>
          <span style={{ textAlign: 'right' }}>{tr('Действия')}</span>
        </div>
        {tracks.map((track, idx) => (
          <TrackRow
            key={`${track.id}_${idx}`}
            track={track}
            index={idx}
            isCurrent={currentTrack?.id === track.id}
            isPlaying={isPlaying}
            isLoadingStream={isLoadingStream}
            isFavorite={favoriteIds.has(track.id)}
            playlists={playlists}
            onPlay={(t) => {
              if (options?.radioOnPlay) {
                if (currentTrack?.id === t.id && audioRef.current?.src) {
                  togglePlayPause();
                } else {
                  startRadio(t, { openQueue: false });
                }
              } else {
                handlePlayTrackFromList(t, tracks);
              }
            }}
            onStartRadio={startRadio}
            onRepostTrack={handleRepostTrack}
            onAddToQueue={handleAddToQueue}
            onToggleFavorite={handleToggleFavorite}
            onAddToPlaylist={handleAddToPlaylist}
            onCreatePlaylist={handleQuickCreatePlaylist}
            onRemoveFromCurrentPlaylist={
              removablePlaylist
                ? (trackId) => handleRemoveTrackFromPlaylist(removablePlaylist, trackId)
                : undefined
            }
          />
        ))}
      </div>
    );
  };

  const spotifyNotConfigured =
    searchResults?.errors.spotify?.includes('SPOTIFY_NOT_CONFIGURED');

  const audioDeckEvents = {
    onTimeUpdate: (e: React.SyntheticEvent<HTMLAudioElement>) => {
      if (e.currentTarget !== audioRef.current) return;
      const audio = e.currentTarget;
      const t = audio.currentTime;
      setCurrentTime((prev) => {
        if (lyricsOpen) return Math.abs(t - prev) >= 0.2 ? t : prev;
        return Math.floor(t) !== Math.floor(prev) || t < prev ? t : prev;
      });
      // Listened ≥30s — positive taste signal
      if (
        currentTrack &&
        t >= 30 &&
        listenReportedRef.current !== currentTrack.id
      ) {
        listenReportedRef.current = currentTrack.id;
        window.uniwave.reportListen(currentTrack, 'play').catch(() => {});
      }
    },
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLAudioElement>) => {
      if (e.currentTarget !== audioRef.current) return;
      const audio = e.currentTarget;
      if (Number.isFinite(audio.duration)) {
        setDuration(audio.duration);
      }
      if (pendingSeekRef.current !== null && pendingSeekRef.current > 0) {
        audio.currentTime = Math.min(
          pendingSeekRef.current,
          audio.duration || pendingSeekRef.current
        );
        pendingSeekRef.current = null;
      }
    },
    onEnded: (e: React.SyntheticEvent<HTMLAudioElement>) => {
      if (e.currentTarget !== audioRef.current) return;
      if (repeatMode === 'one') {
        e.currentTarget.currentTime = 0;
        e.currentTarget.play().catch(() => {});
      } else {
        handleNext();
      }
    },
    onPause: (e: React.SyntheticEvent<HTMLAudioElement>) => {
      if (e.currentTarget !== audioRef.current) return;
      setIsPlaying(false);
      broadcastPlaybackState(false);
    },
    onPlay: (e: React.SyntheticEvent<HTMLAudioElement>) => {
      if (e.currentTarget !== audioRef.current) return;
      ensureAudioAnalyser();
      setIsPlaying(true);
      broadcastPlaybackState(true);
    },
  };

  useEffect(() => {
    if (!isAndroidCapacitor()) return;
    if (!currentTrack) {
      SyncLineAudio.stopService().catch(() => {});
      return;
    }
    SyncLineAudio.updatePlaybackState({
      title: currentTrack.title,
      artist: currentTrack.artist,
      artworkUrl: currentTrack.artworkUrl || '',
      isPlaying,
      position: Math.round(currentTime * 1000),
      duration: Math.round((duration || currentTrack.duration || 0) * 1000),
    }).catch(() => {});
  }, [currentTrack, isPlaying, duration]);

  useEffect(() => {
    if (!window.uniwave?.onUpdateStatus) return;
    const unsub = window.uniwave.onUpdateStatus((st) => {
      setUpdateStatus(st);
      if (st.status === 'available' || st.status === 'downloaded') {
        setUpdateDismissed(false);
      }
    });
    return unsub;
  }, []);

  const needsOnboarding = appDataLoaded && !settings.social?.token;
  const onboardingInitialStep: 'language' | 'auth' = useMemo(() => {
    try {
      if (settings.language || localStorage.getItem('syncline_onboarded') === '1') {
        return 'auth';
      }
    } catch {
      // ignore
    }
    return 'language';
  }, [settings.language]);

  return (
    <div className="app-shell">
      {!isAndroidCapacitor() && (
        <div className="window-titlebar">
          <span className="window-titlebar-label">SyncLine</span>
        </div>
      )}
      {needsOnboarding && (
        <OnboardingGate
          settings={settings}
          initialStep={onboardingInitialStep}
          onComplete={async ({ language, serverUrl, token, user, friends: fr }) => {
            const updated = await window.uniwave.saveSettings({
              language,
              social: {
                serverUrl,
                token,
                username: user.username,
                displayName: user.displayName,
              },
            });
            setSettings(updated);
            setSocialMe(user);
            setFriends(fr);
          }}
          onHomeMixesUpdated={setHomeMixes}
          onNotify={notify}
        />
      )}
      {isAndroidCapacitor() && (
        <audio
          ref={iosBgKeepAliveRef}
          loop
          playsInline
          preload="auto"
          src="data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA"
        />
      )}
      <audio
        ref={deckARef}
        crossOrigin={isAndroidCapacitor() ? undefined : 'anonymous'}
        playsInline
        preload="auto"
        {...audioDeckEvents}
      />
      <audio
        ref={deckBRef}
        crossOrigin={isAndroidCapacitor() ? undefined : 'anonymous'}
        playsInline
        preload="auto"
        {...audioDeckEvents}
      />

      <div className="app-body">
        {/* Left Sidebar */}
        <aside className="sidebar">
          <div className="brand-box">
            <div className="brand-logo" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                <rect x="2" y="6" width="2.2" height="4" rx="1.1" />
                <rect x="6.9" y="2.5" width="2.2" height="11" rx="1.1" />
                <rect x="11.8" y="4.5" width="2.2" height="7" rx="1.1" />
              </svg>
            </div>
            <div>
              <div className="brand-title">SyncLine</div>
              <div className="brand-services-dots">
                <span className="dot" style={{ background: SOURCE_META.ytmusic.color }} />
                <span>YT</span>
                <span className="dot" style={{ background: SOURCE_META.spotify.color }} />
                <span>Spotify</span>
                <span className="dot" style={{ background: SOURCE_META.soundcloud.color }} />
                <span>SC</span>
              </div>
            </div>
          </div>

          <nav className="nav-section">
            <button
              className={`nav-btn ${view.kind === 'home' || view.kind === 'mix' || view.kind === 'nostalgia' ? 'active' : ''}`}
              onClick={() => setView({ kind: 'home' })}
            >
              <Home size={16} strokeWidth={1.5} />
              <span>{tr('Главная')}</span>
            </button>

            <button
              className={`nav-btn ${view.kind === 'search' ? 'active' : ''}`}
              onClick={() => setView({ kind: 'search' })}
            >
              <Search size={16} strokeWidth={1.5} />
              <span>{tr('Общий поиск')}</span>
            </button>

            <button
              className={`nav-btn ${view.kind === 'social' && socialInitialTab === 'rooms' ? 'active' : ''}`}
              onClick={() => {
                setSocialInitialTab('rooms');
                setView({ kind: 'social' });
              }}
            >
              <Users size={16} strokeWidth={1.5} />
              <span>{tr('Друзья и Комнаты')}</span>
              {(() => {
                const totalUnread =
                  friendRequests.incoming.length +
                  Object.values(unreadDmCounts).reduce((a, b) => a + b, 0);
                if (totalUnread > 0) {
                  return (
                    <span
                      style={{
                        marginLeft: 'auto',
                        minWidth: 20,
                        height: 20,
                        padding: '0 6px',
                        borderRadius: 999,
                        background: '#dc2626',
                        color: '#fff',
                        fontSize: 11,
                        fontWeight: 800,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 0 12px rgba(220, 38, 38, 0.7)',
                      }}
                    >
                      {totalUnread}
                    </span>
                  );
                }
                if (activeRoom) {
                  return (
                    <span className="nav-count" style={{ color: '#4cc38a' }}>
                      Live
                    </span>
                  );
                }
                if (friends.filter((f) => f.online).length > 0) {
                  return <span className="nav-count">{friends.filter((f) => f.online).length}</span>;
                }
                return null;
              })()}
            </button>

            <button
              className={`nav-btn ${view.kind === 'favorites' ? 'active' : ''}`}
              onClick={() => setView({ kind: 'favorites' })}
            >
              <Heart size={16} strokeWidth={1.5} />
              <span>{tr('Любимые треки')}</span>
              {favorites.length > 0 && <span className="nav-count">{favorites.length}</span>}
            </button>

            <button
              className={`nav-btn ${view.kind === 'recent' ? 'active' : ''}`}
              onClick={() => setView({ kind: 'recent' })}
            >
              <Clock size={16} strokeWidth={1.5} />
              <span>{tr('История прослушиваний')}</span>
              {recentTracks.length > 0 && <span className="nav-count">{recentTracks.length}</span>}
            </button>

            <button className="nav-btn" onClick={() => setImportModalOpen(true)}>
              <Link2 size={16} strokeWidth={1.5} />
              <span>{tr('Импорт по ссылке')}</span>
            </button>

            <button
              className={`nav-btn ${view.kind === 'settings' ? 'active' : ''}`}
              onClick={() => setView({ kind: 'settings' })}
            >
              <Settings size={16} strokeWidth={1.5} />
              <span>{tr('Настройки и аккаунты')}</span>
            </button>
          </nav>

          <div className="playlists-header">
            <span>{tr('Единые плейлисты')}</span>
            <button
              className="mini-icon-btn"
              onClick={() => setCreatePlModalOpen(true)}
              title={tr('Создать новый микс-плейлист')}
            >
              <Plus size={15} />
            </button>
          </div>

          <div className="playlists-scroll">
            {playlists.map((pl) => (
              <button
                key={pl.id}
                className={`playlist-nav-item ${
                  view.kind === 'playlist' && view.playlistId === pl.id ? 'active' : ''
                }`}
                onClick={() => setView({ kind: 'playlist', playlistId: pl.id })}
              >
                {pl.coverUrl ? (
                  <img src={pl.coverUrl} alt={pl.name} className="pl-mini-cover" />
                ) : (
                  <div className="pl-mini-cover">
                    <ListMusic size={16} />
                  </div>
                )}
                <div className="pl-mini-meta">
                  <div className="pl-mini-name">{pl.name}</div>
                  <div className="pl-mini-sub">
                    {tr(SOURCE_META[pl.origin].short)} • {pl.tracks.length} {tr('тр.')}
                  </div>
                </div>
              </button>
            ))}
          </div>

          {/* Official SDK Player Slot (only mounted in fallback/Android mode — saves ~200MB RAM in Direct mode) */}
          {isOfficialMode && (
          <OfficialSdkDock
            ref={officialSdkRef}
            enabled={isOfficialMode}
            streamPort={streamPort}
            currentTrack={currentTrack}
            onTimeUpdate={(ct, dur) => {
              sdkClockRef.current = { time: ct, at: performance.now(), playing: sdkClockRef.current.playing };
              setCurrentTime(ct);
              if (dur > 0) setDuration(dur);
            }}
            onPlayStateChange={(playing) => {
              if (sdkClockRef.current.playing !== playing) {
                sdkClockRef.current = {
                  time: sdkClockRef.current.playing
                    ? sdkClockRef.current.time + ((performance.now() - sdkClockRef.current.at) / 1000) * playbackRate
                    : sdkClockRef.current.time,
                  at: performance.now(),
                  playing,
                };
              }
              setIsPlaying(playing);
            }}
            onEnded={() => handleNext()}
            onNext={() => handleNext()}
            onPrev={() => handlePrev()}
            onError={async (msg, code) => {
              // Smart silent auto-fallback on YouTube embed-restricted tracks (101 / 150)
              if (currentTrack && (code === 150 || code === 101)) {
                try {
                  const cleanTitle = currentTrack.title
                    .replace(/\(.*?\)|\[.*?\]/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim();
                  const cleanArtist = currentTrack.artist
                    .split(/,|&| и | feat\.| ft\./i)[0]
                    .trim();
                  const titleWords = cleanTitle
                    .toLowerCase()
                    .split(/[^\p{L}\p{N}]+/u)
                    .filter((w) => w.length >= 2);
                  const matchesTrack = (cand: UnifiedTrack) => {
                    const hay = `${cand.artist} ${cand.title}`.toLowerCase();
                    if (titleWords.length === 0) return true;
                    const hits = titleWords.filter((w) => hay.includes(w)).length;
                    return hits >= Math.max(1, Math.ceil(titleWords.length * 0.5));
                  };

                  const res = await window.uniwave.searchAll(
                    `${cleanArtist} ${cleanTitle}`.trim(),
                    ['soundcloud', 'ytmusic']
                  );

                  const scCandidate =
                    res.soundcloud.find(
                      (t) =>
                        t.externalUrl &&
                        !officialTriedIdsRef.current.has(t.sourceId || t.id) &&
                        matchesTrack(t)
                    ) ||
                    res.soundcloud.find(
                      (t) => t.externalUrl && !officialTriedIdsRef.current.has(t.sourceId || t.id)
                    );

                  const ytCandidate = res.ytmusic.find(
                    (t) =>
                      t.sourceId &&
                      t.sourceId !== currentTrack.sourceId &&
                      !officialTriedIdsRef.current.has(t.sourceId) &&
                      matchesTrack(t)
                  );

                  const fallback = scCandidate || ytCandidate;
                  if (fallback) {
                    officialTriedIdsRef.current.add(fallback.sourceId || fallback.id);
                    officialFallbackCacheRef.current.set(currentTrack.id, fallback);
                    setResolvedVia(fallback.source);
                    sdkClockRef.current = { time: 0, at: performance.now(), playing: true };
                    officialSdkRef.current?.loadTrack(fallback, {
                      autoPlay: true,
                      initialPosition: 0,
                      volume: muted ? 0 : settings.volume,
                      rate: playbackRate,
                    });
                    return;
                  }
                } catch {
                  // Fall through to error notice
                }
              }
              notify(msg, 'error');
            }}
          />
          )}

          {/* Bottom Sidebar Profile Card */}
          <button
            className="sidebar-profile-card"
            onClick={() => {
              setSocialInitialTab('feed');
              setView({ kind: 'social' });
            }}
            title={tr('Открыть свой профиль и ленту')}
          >
            {socialMe ? (
              <>
                {socialMe.avatarUrl ? (
                  <img src={socialMe.avatarUrl} alt="" className="sidebar-profile-avatar" />
                ) : (
                  <div
                    className="sidebar-profile-avatar"
                    style={{ background: socialMe.avatarColor }}
                  >
                    {socialMe.displayName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="pl-mini-meta">
                  <div className="pl-mini-name">{socialMe.displayName}</div>
                  <div className="pl-mini-sub">
                    @{socialMe.username} • {wsConnected ? tr('В сети') : tr('Офлайн')}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="sidebar-profile-avatar" style={{ background: 'var(--bg-elevated)' }}>
                  <Users size={16} />
                </div>
                <div className="pl-mini-meta">
                  <div className="pl-mini-name">{tr('Войти в аккаунт')}</div>
                  <div className="pl-mini-sub">{tr('Профиль, друзья, комнаты')}</div>
                </div>
              </>
            )}
          </button>
        </aside>

        {/* Main Content */}
        <main className="main-content">
          <Suspense fallback={null}>
          {view.kind === 'home' && (
            <>
              <div className="page-header">
                <div>
                  <h1 className="page-title">
                    {homeTab === 'friends_listening'
                      ? tr('Твои друзья слушают')
                      : homeTab === 'friends_likes'
                      ? tr('Лайки твоих друзей')
                      : tr('Для вас')}
                  </h1>
                  <p className="page-subtitle">
                    {homeTab === 'friends_listening'
                      ? tr('Треки, которые сейчас и недавно слушали друзья')
                      : homeTab === 'friends_likes'
                      ? tr('Песни из любимого ваших друзей')
                      : tr('Персональные подборки по вашим прослушиваниям и лайкам')}
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                  {homeTab === 'mixes' && (
                    <>
                      <button
                        className="secondary-btn"
                        onClick={() => handleBuildNostalgia(true)}
                        disabled={loadingNostalgia}
                        title={tr('Собрать плейлист из треков, которые вы давно не слушали (автоматически появляется раз в месяц)')}
                      >
                        <History size={16} className={loadingNostalgia ? 'spin' : ''} />
                        {tr('Ностальгия')}
                      </button>
                      <button
                        className="primary-btn"
                        onClick={() => handleRefreshHomeMixes()}
                        disabled={loadingHome || refreshingMixIdx !== null}
                      >
                        <RefreshCw size={16} className={loadingHome ? 'spin' : ''} />
                        {loadingHome ? tr('Подбираем...') : tr('Обновить')}
                      </button>
                    </>
                  )}
                  {homeTab === 'friends_listening' && friendsHomeData.listening.length > 0 && (
                    <button
                      className="primary-btn"
                      onClick={() => {
                        const list = friendsHomeData.listening.map((x) => x.track);
                        handlePlayTrackFromList(list[0], list);
                      }}
                    >
                      <Play size={14} fill="currentColor" /> {tr('Слушать плейлист')}
                    </button>
                  )}
                  {homeTab === 'friends_likes' && friendsHomeData.likes.length > 0 && (
                    <button
                      className="primary-btn"
                      onClick={() => {
                        const list = friendsHomeData.likes.map((x) => x.track);
                        handlePlayTrackFromList(list[0], list);
                      }}
                    >
                      <Play size={14} fill="currentColor" /> {tr('Слушать все')}
                    </button>
                  )}
                </div>
              </div>

              {/* Home tabs — Friends tabs appear automatically when you have friends */}
              {friends.length > 0 && (
                <div className="sc-friends-home-header" style={{ marginBottom: 18 }}>
                  <div className="sc-friends-tabs">
                    <button
                      className={`sc-friends-tab ${homeTab === 'mixes' ? 'active' : ''}`}
                      onClick={() => setHomeTab('mixes')}
                    >
                      <Sparkles size={15} />
                      <span>{tr('Персональные миксы')}</span>
                    </button>
                    <button
                      className={`sc-friends-tab ${homeTab === 'friends_listening' ? 'active' : ''}`}
                      onClick={() => setHomeTab('friends_listening')}
                    >
                      <Users size={15} />
                      <span>{tr('Твои друзья слушают')}</span>
                      {friendsHomeData.listening.length > 0 && (
                        <span className="sc-tab-badge">{friendsHomeData.listening.length}</span>
                      )}
                    </button>
                    <button
                      className={`sc-friends-tab ${homeTab === 'friends_likes' ? 'active' : ''}`}
                      onClick={() => setHomeTab('friends_likes')}
                    >
                      <Heart size={15} />
                      <span>{tr('Лайки твоих друзей')}</span>
                      {friendsHomeData.likes.length > 0 && (
                        <span className="sc-tab-badge">{friendsHomeData.likes.length}</span>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {homeTab === 'mixes' && nostalgiaMix && (
                <div
                  className="nostalgia-banner"
                  onClick={() => setView({ kind: 'nostalgia' })}
                >
                  <div className="nostalgia-cover" style={{ background: nostalgiaMix.gradient }}>
                    {nostalgiaMix.coverUrls.length >= 4 ? (
                      <div className="mix-mosaic">
                        {nostalgiaMix.coverUrls.slice(0, 4).map((url, cIdx) => (
                          <img key={cIdx} src={url} alt="" />
                        ))}
                      </div>
                    ) : nostalgiaMix.coverUrls[0] ? (
                      <img
                        src={nostalgiaMix.coverUrls[0]}
                        alt={nostalgiaMix.title}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <History size={34} color="white" />
                    )}
                  </div>

                  <div className="nostalgia-info">
                    <span
                      className="source-badge"
                      style={{
                        color: '#f9a8d4',
                        backgroundColor: 'rgba(236, 72, 153, 0.2)',
                        borderColor: 'rgba(236, 72, 153, 0.45)',
                      }}
                    >
                      <History size={11} />
                      {nostalgiaMix.isMonthlyAuto
                        ? tr('Ежемесячная подборка • Давно не слушали')
                        : tr('Ностальгия • Старые треки')}
                    </span>
                    <div className="nostalgia-title">{nostalgiaMix.title}</div>
                    <p className="nostalgia-sub">
                      {tr('{subtitle} • {n} треков', {
                        subtitle: nostalgiaMix.subtitle,
                        n: nostalgiaMix.tracks.length,
                      })}
                    </p>
                  </div>

                  <div className="nostalgia-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      className="primary-btn"
                      onClick={() =>
                        nostalgiaMix.tracks.length > 0 &&
                        handlePlayTrackFromList(nostalgiaMix.tracks[0], nostalgiaMix.tracks)
                      }
                    >
                      <Play size={15} /> {tr('Слушать')}
                    </button>
                    <button
                      className="icon-action-btn"
                      title={tr('Скрыть на месяц')}
                      onClick={handleDismissNostalgia}
                    >
                      <X size={17} />
                    </button>
                  </div>
                </div>
              )}

              {homeTab === 'mixes' &&
                (loadingHome && homeMixes.length === 0 ? (
                <div className="home-mixes-grid">
                  {[0, 1, 2, 3, 4].map((n) => (
                    <div key={n} className="mix-skeleton" />
                  ))}
                </div>
              ) : homeMixes.length === 0 ? (
                <div className="empty-state">
                  <Sparkles size={42} style={{ color: '#818cf8', marginBottom: 10 }} />
                  <h3>{tr('Миксы пока не загружены')}</h3>
                  <p>{tr('Нажмите «Обновить все 5», чтобы алгоритм собрал персональные подборки.')}</p>
                  <button className="primary-btn" onClick={() => handleRefreshHomeMixes()}>
                    <RefreshCw size={16} /> {tr('Сгенерировать 5 миксов')}
                  </button>
                </div>
              ) : (
                <div className="home-mixes-grid">
                  {homeMixes.map((mix, idx) => {
                    const isCardLoading = loadingHome || refreshingMixIdx === idx;
                    return (
                      <div
                        key={mix.id}
                        className="mix-card"
                        onClick={() => setView({ kind: 'mix', mixIndex: idx })}
                      >
                        <div className="mix-cover-box" style={{ background: mix.gradient }}>
                          {mix.coverUrls.length >= 4 ? (
                            <div className="mix-mosaic">
                              {mix.coverUrls.slice(0, 4).map((url, cIdx) => (
                                <img key={cIdx} src={url} alt="" loading="lazy" />
                              ))}
                            </div>
                          ) : mix.coverUrls[0] ? (
                            <img
                              src={mix.coverUrls[0]}
                              alt={mix.title}
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          ) : (
                            <Disc3 size={48} color="white" />
                          )}
                          <div className="mix-cover-tint" style={{ background: mix.gradient }} />

                          <button
                            className="mix-card-refresh"
                            title={tr('Обновить только этот микс')}
                            disabled={isCardLoading}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRefreshHomeMixes(idx);
                            }}
                          >
                            <RefreshCw size={14} className={isCardLoading ? 'spin' : ''} />
                          </button>

                          <button
                            className="mix-card-play"
                            title={tr('Воспроизвести микс')}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (mix.tracks.length > 0) {
                                handlePlayTrackFromList(mix.tracks[0], mix.tracks);
                              }
                            }}
                          >
                            <Play size={20} style={{ marginLeft: 2 }} />
                          </button>
                        </div>

                        <div className="mix-card-title">{mix.title}</div>
                        <div className="mix-card-sub">{mix.subtitle}</div>
                        <div className="mix-card-footer">
                          <span>{tr('{n} треков', { n: mix.tracks.length })}</span>
                          <span>
                            {mix.kind === 'discover'
                              ? tr('Открытия')
                              : mix.kind === 'replay'
                              ? tr('Хиты')
                              : tr('Алгоритм')}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}

              {/* Compact Listening History strip right on Home */}
              {homeTab === 'mixes' && recentTracks.length > 0 && (
                <section className="home-history-section">
                  <div className="home-section-head">
                    <div className="home-section-title">
                      <Clock size={17} />
                      <span>{tr('История прослушиваний')}</span>
                    </div>
                    <button
                      className="home-section-link"
                      onClick={() => setView({ kind: 'recent' })}
                    >
                      {tr('Вся история ({n}) →', { n: recentTracks.length })}
                    </button>
                  </div>
                  <div className="home-history-grid">
                    {recentTracks.slice(0, 8).map((t) => {
                      const isCur = currentTrack?.id === t.id;
                      return (
                        <div
                          key={`home_rec_${t.id}`}
                          role="button"
                          tabIndex={0}
                          className={`home-history-item ${isCur ? 'active' : ''}`}
                          onClick={() => startRadio(t, { openQueue: false })}
                        >
                          {t.artworkUrl ? (
                            <img src={t.artworkUrl} alt="" className="home-history-cover" />
                          ) : (
                            <div className="home-history-cover">
                              <Music2 size={16} />
                            </div>
                          )}
                          <div className="home-history-meta">
                            <div className="home-history-title">{t.title}</div>
                            <div className="home-history-artist">
                              <span
                                className="source-dot"
                                style={{ background: SOURCE_META[t.source].color }}
                              />
                              <span className="truncate">{t.artist}</span>
                            </div>
                          </div>
                          <AddToPlaylistButton
                            track={t}
                            playlists={playlists}
                            onAddToPlaylist={handleAddToPlaylist}
                            onCreatePlaylist={handleQuickCreatePlaylist}
                            size={15}
                          />
                          <span className="home-history-dur">{formatDuration(t.duration)}</span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Tab: Твои друзья слушают */}
              {homeTab === 'friends_listening' && friends.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {friendsHomeData.listening.length === 0 ? (
                    <div className="sc-friends-empty">
                      {tr(
                        'Пока никто из друзей ничего не включал (или у них скрыта активность). Как только кто-то из друзей включит трек — здесь автоматически соберётся плейлист!'
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="sc-friends-playlist-banner">
                        <div className="sc-friends-pl-cover">
                          {friendsHomeData.listening
                            .map((x) => x.track.artworkUrl)
                            .filter(Boolean)
                            .slice(0, 4).length >= 4 ? (
                            <div className="mix-mosaic">
                              {friendsHomeData.listening
                                .map((x) => x.track.artworkUrl)
                                .filter(Boolean)
                                .slice(0, 4)
                                .map((url, idx) => (
                                  <img key={idx} src={url!} alt="" />
                                ))}
                            </div>
                          ) : friendsHomeData.listening[0]?.track.artworkUrl ? (
                            <img
                              src={friendsHomeData.listening[0].track.artworkUrl}
                              alt=""
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          ) : (
                            <Users size={28} color="#fca5a5" />
                          )}
                        </div>
                        <div className="sc-friends-pl-meta">
                          <div className="sc-friends-pl-badge">{tr('Плейлист друзей')}</div>
                          <div className="sc-friends-pl-title">{tr('Твои друзья слушают')}</div>
                          <div className="sc-friends-pl-sub">
                            {friends.length === 1
                              ? tr('{n} треков от 1 друга • обновляется в реальном времени', {
                                  n: friendsHomeData.listening.length,
                                })
                              : tr('{n} треков от {friends} друзей • обновляется в реальном времени', {
                                  n: friendsHomeData.listening.length,
                                  friends: friends.length,
                                })}
                          </div>
                        </div>
                        <button
                          className="sc-play-circle"
                          style={{ width: 44, height: 44 }}
                          onClick={() => {
                            const list = friendsHomeData.listening.map((x) => x.track);
                            handlePlayTrackFromList(list[0], list);
                          }}
                          title={tr('Включить плейлист друзей')}
                        >
                          <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />
                        </button>
                      </div>

                      <div className="sc-tracks-feed">
                        {friendsHomeData.listening.map((item, idx) => {
                          const allTracks = friendsHomeData.listening.map((x) => x.track);
                          return (
                            <div key={`fl_${item.track.id}_${idx}`} className="sc-friend-track-wrap">
                              <div className="sc-friend-attribution">
                                {item.friend.avatarUrl ? (
                                  <img src={item.friend.avatarUrl} alt="" className="sc-attr-avatar" />
                                ) : (
                                  <span
                                    className="sc-attr-avatar"
                                    style={{ background: item.friend.avatarColor }}
                                  >
                                    {item.friend.displayName.slice(0, 1).toUpperCase()}
                                  </span>
                                )}
                                <span className="sc-attr-name">{item.friend.displayName}</span>
                                {item.isLive ? (
                                  <span className="sc-live-dot">{tr('СЕЙЧАС СЛУШАЕТ')}</span>
                                ) : (
                                  <span className="sc-attr-muted">{tr('слушал(а) недавно')}</span>
                                )}
                              </div>
                              <TrackRow
                                track={item.track}
                                index={idx}
                                isCurrent={currentTrack?.id === item.track.id}
                                isPlaying={isPlaying}
                                isLoadingStream={isLoadingStream}
                                isFavorite={favoriteIds.has(item.track.id)}
                                playlists={playlists}
                                onPlay={(t) => handlePlayTrackFromList(t, allTracks)}
                                onStartRadio={startRadio}
                                onRepostTrack={handleRepostTrack}
                                onAddToQueue={handleAddToQueue}
                                onToggleFavorite={handleToggleFavorite}
                                onAddToPlaylist={handleAddToPlaylist}
                                onCreatePlaylist={handleQuickCreatePlaylist}
                              />
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Tab: Лайки твоих друзей */}
              {homeTab === 'friends_likes' && friends.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {friendsHomeData.likes.length === 0 ? (
                    <div className="sc-friends-empty">
                      {tr(
                        'У твоих друзей пока нет лайкнутых треков. Как только друзья поставят ♥ на песнях — они сразу появятся здесь!'
                      )}
                    </div>
                  ) : (
                    <div className="sc-tracks-feed">
                      {friendsHomeData.likes.map((item, idx) => {
                        const allTracks = friendsHomeData.likes.map((x) => x.track);
                        return (
                          <div key={`flike_${item.track.id}_${idx}`} className="sc-friend-track-wrap">
                            <div className="sc-friend-attribution">
                              {item.friend.avatarUrl ? (
                                <img src={item.friend.avatarUrl} alt="" className="sc-attr-avatar" />
                              ) : (
                                <span
                                  className="sc-attr-avatar"
                                  style={{ background: item.friend.avatarColor }}
                                >
                                  {item.friend.displayName.slice(0, 1).toUpperCase()}
                                </span>
                              )}
                              <span className="sc-attr-name">{item.friend.displayName}</span>
                              <span className="sc-attr-muted">
                                {tr('в любимых • @{username}', { username: item.friend.username })}
                              </span>
                            </div>
                            <TrackRow
                              track={item.track}
                              index={idx}
                              isCurrent={currentTrack?.id === item.track.id}
                              isPlaying={isPlaying}
                              isLoadingStream={isLoadingStream}
                              isFavorite={favoriteIds.has(item.track.id)}
                              playlists={playlists}
                              onPlay={(t) => handlePlayTrackFromList(t, allTracks)}
                              onStartRadio={startRadio}
                              onRepostTrack={handleRepostTrack}
                              onAddToQueue={handleAddToQueue}
                              onToggleFavorite={handleToggleFavorite}
                              onAddToPlaylist={handleAddToPlaylist}
                              onCreatePlaylist={handleQuickCreatePlaylist}
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {view.kind === 'mix' && homeMixes[view.mixIndex] && (() => {
            const mix = homeMixes[view.mixIndex];
            const isRefreshing = refreshingMixIdx === view.mixIndex || loadingHome;
            return (
              <>
                <div className="playlist-banner">
                  <div className="mix-banner-mosaic" style={{ background: mix.gradient }}>
                    {mix.coverUrls.length >= 4 ? (
                      <div className="mix-mosaic">
                        {mix.coverUrls.slice(0, 4).map((url, cIdx) => (
                          <img key={cIdx} src={url} alt="" />
                        ))}
                      </div>
                    ) : mix.coverUrls[0] ? (
                      <img
                        src={mix.coverUrls[0]}
                        alt={mix.title}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <Disc3 size={44} color="white" />
                    )}
                    <div className="mix-cover-tint" style={{ background: mix.gradient }} />
                  </div>

                  <div className="playlist-banner-info">
                    <span className="source-badge" style={{ color: '#fecdd3', backgroundColor: 'rgba(190, 18, 60, 0.22)', borderColor: 'rgba(225, 29, 72, 0.42)' }}>
                      <Sparkles size={11} /> {tr('Персональный микс')}
                    </span>
                    <h1 className="playlist-banner-title">{mix.title}</h1>
                    <p className="playlist-banner-desc">{mix.subtitle}</p>

                    <div className="playlist-banner-actions">
                      <button
                        className="primary-btn"
                        onClick={() =>
                          mix.tracks.length > 0 && handlePlayTrackFromList(mix.tracks[0], mix.tracks)
                        }
                      >
                        <Play size={16} /> {tr('Воспроизвести ({n})', { n: mix.tracks.length })}
                      </button>
                      <button
                        className="secondary-btn"
                        onClick={() => {
                          if (mix.tracks.length > 0) {
                            const r = Math.floor(Math.random() * mix.tracks.length);
                            setShuffle(true);
                            handlePlayTrackFromList(mix.tracks[r], mix.tracks);
                          }
                        }}
                      >
                        <Shuffle size={15} /> {tr('Перемешать')}
                      </button>
                      <button
                        className="secondary-btn"
                        disabled={isRefreshing}
                        onClick={() => handleRefreshHomeMixes(view.mixIndex)}
                      >
                        <RefreshCw size={15} className={isRefreshing ? 'spin' : ''} />
                        {tr('Обновить треки')}
                      </button>
                      <button
                        className="secondary-btn"
                        onClick={() => handleSaveMixAsPlaylist(mix)}
                      >
                        <Save size={15} /> {tr('Сохранить как плейлист')}
                      </button>
                    </div>
                  </div>
                </div>

                {renderTrackList(mix.tracks, tr('В миксе пока нет треков — нажмите «Обновить треки»'))}
              </>
            );
          })()}

          {view.kind === 'nostalgia' && nostalgiaMix && (
            <>
              <div className="playlist-banner">
                <div className="mix-banner-mosaic" style={{ background: nostalgiaMix.gradient }}>
                  {nostalgiaMix.coverUrls.length >= 4 ? (
                    <div className="mix-mosaic">
                      {nostalgiaMix.coverUrls.slice(0, 4).map((url, cIdx) => (
                        <img key={cIdx} src={url} alt="" />
                      ))}
                    </div>
                  ) : nostalgiaMix.coverUrls[0] ? (
                    <img
                      src={nostalgiaMix.coverUrls[0]}
                      alt={nostalgiaMix.title}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <History size={44} color="white" />
                  )}
                  <div className="mix-cover-tint" style={{ background: nostalgiaMix.gradient }} />
                </div>

                <div className="playlist-banner-info">
                  <span
                    className="source-badge"
                    style={{
                      color: '#f9a8d4',
                      backgroundColor: 'rgba(236, 72, 153, 0.2)',
                      borderColor: 'rgba(236, 72, 153, 0.45)',
                    }}
                  >
                    <History size={11} /> {tr('Раз в месяц • Старые треки')}
                  </span>
                  <h1 className="playlist-banner-title">{nostalgiaMix.title}</h1>
                  <p className="playlist-banner-desc">{nostalgiaMix.subtitle}</p>

                  <div className="playlist-banner-actions">
                    <button
                      className="primary-btn"
                      onClick={() =>
                        nostalgiaMix.tracks.length > 0 &&
                        handlePlayTrackFromList(nostalgiaMix.tracks[0], nostalgiaMix.tracks)
                      }
                    >
                      <Play size={16} /> {tr('Воспроизвести ({n})', { n: nostalgiaMix.tracks.length })}
                    </button>
                    <button
                      className="secondary-btn"
                      onClick={() => {
                        if (nostalgiaMix.tracks.length > 0) {
                          const r = Math.floor(Math.random() * nostalgiaMix.tracks.length);
                          setShuffle(true);
                          handlePlayTrackFromList(nostalgiaMix.tracks[r], nostalgiaMix.tracks);
                        }
                      }}
                    >
                      <Shuffle size={15} /> {tr('Перемешать')}
                    </button>
                    <button
                      className="secondary-btn"
                      disabled={loadingNostalgia}
                      onClick={() => handleBuildNostalgia(false)}
                    >
                      <RefreshCw size={15} className={loadingNostalgia ? 'spin' : ''} />
                      {tr('Пересобрать')}
                    </button>
                    <button
                      className="secondary-btn"
                      onClick={() => handleSaveMixAsPlaylist(nostalgiaMix)}
                    >
                      <Save size={15} /> {tr('Сохранить как плейлист')}
                    </button>
                  </div>
                </div>
              </div>

              {renderTrackList(
                nostalgiaMix.tracks,
                tr('Пока нет старых треков — слушайте музыку, и через месяц здесь появится подборка!')
              )}
            </>
          )}

          {view.kind === 'social' && (
            <SocialView
              settings={settings}
              preferredSubTab={socialInitialTab}
              wsConnected={wsConnected}
              me={socialMe}
              friends={friends}
              friendRequests={friendRequests}
              onFriendRequestsChanged={setFriendRequests}
              unreadDmCounts={unreadDmCounts}
              onUnreadDmCountsChanged={setUnreadDmCounts}
              latestDmEvent={latestDmEvent}
              feedPosts={feedPosts}
              activeRoom={activeRoom}
              currentTrack={currentTrack}
              favorites={favorites}
              recentTracks={recentTracks}
              favoriteIds={favoriteIds}
              onAuthSuccess={async ({ serverUrl, token, user, friends: fr }) => {
                const updated = await window.uniwave.saveSettings({
                  social: {
                    serverUrl,
                    token,
                    username: user.username,
                    displayName: user.displayName,
                  },
                });
                setSettings(updated);
                setSocialMe(user);
                setFriends(fr);
              }}
              onProfileUpdated={async (updatedUser) => {
                setSocialMe(updatedUser);
                const updatedSettings = await window.uniwave.saveSettings({
                  social: {
                    ...settings.social,
                    username: updatedUser.username,
                    displayName: updatedUser.displayName,
                  },
                });
                setSettings(updatedSettings);
              }}
              onLogout={async () => {
                const updated = await window.uniwave.saveSettings({
                  social: {
                    serverUrl: settings.social.serverUrl,
                    token: undefined,
                    username: undefined,
                    displayName: undefined,
                  },
                });
                setSettings(updated);
                setSocialMe(null);
                setFriends([]);
                setFeedPosts([]);
                setActiveRoom(null);
                notify(tr('Вы вышли из аккаунта SyncLine'));
              }}
              onFriendsChanged={setFriends}
              onFeedChanged={setFeedPosts}
              onCreateRoom={(name) => {
                sendWs({
                  type: 'room_create',
                  name,
                  track: currentTrack,
                  isPlaying,
                  position: audioRef.current?.currentTime || 0,
                  queue: queue.slice(0, 30),
                });
              }}
              onJoinRoom={(code) => sendWs({ type: 'room_join', code })}
              onLeaveRoom={() => sendWs({ type: 'room_leave' })}
              onListenAlong={(targetUserId) => {
                sendWs({ type: 'listen_along', targetUserId });
                notify(tr('Подключаемся к прослушиванию друга...'));
              }}
              onInviteFriend={(targetUserId) => sendWs({ type: 'room_invite', targetUserId })}
              onRoomPlayTrack={(track) => {
                sendWs({ type: 'room_sync', track, isPlaying: true, position: 0 });
              }}
              onRoomSendChat={(text) => sendWs({ type: 'room_chat', text })}
              onPlayTrack={(track) => handlePlayTrackFromList(track)}
              onToggleFavorite={handleToggleFavorite}
              playlists={playlists}
              onAddToPlaylist={handleAddToPlaylist}
              onCreatePlaylist={handleQuickCreatePlaylist}
              onToggleHideActivity={async () => {
                const nextHide = !settings.social?.hideActivity;
                const updated = await window.uniwave.saveSettings({
                  social: { ...settings.social, hideActivity: nextHide },
                });
                setSettings(updated);
                if (nextHide) {
                  sendWs({ type: 'now_playing', track: null, isPlaying: false, position: 0 });
                  notify(tr('Ваша активность скрыта от друзей'));
                } else {
                  notify(tr('Друзья снова видят, что вы слушаете'));
                }
              }}
              onGoToSettings={() => setView({ kind: 'settings' })}
              onNotify={notify}
            />
          )}

          {view.kind === 'search' && (
            <>
              <div className="search-hero">
                <form
                  className="search-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    runSearch(searchInput);
                  }}
                >
                  <div className="search-input-wrap">
                    <Search size={18} className="search-icon" />
                    <input
                      type="text"
                      className="search-input"
                      placeholder={tr('Поиск треков и артистов')}
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                    />
                  </div>
                  <button type="submit" className="primary-btn" disabled={searching}>
                    {searching ? <Loader2 size={16} className="spin" /> : <Search size={16} />}
                    {tr('Найти везде')}
                  </button>
                </form>

                {searchResults && (
                  <div className="filter-pills">
                    <button
                      className={`filter-pill ${sourceFilter === 'all' ? 'active' : ''}`}
                      onClick={() => setSourceFilter('all')}
                    >
                      {tr('Все сервисы')}
                      <span className="pill-count">
                        {searchResults.ytmusic.length +
                          searchResults.spotify.length +
                          searchResults.soundcloud.length}
                      </span>
                    </button>

                    {(['ytmusic', 'spotify', 'soundcloud'] as MusicSource[]).map((src) => (
                      <button
                        key={src}
                        className={`filter-pill ${sourceFilter === src ? 'active' : ''}`}
                        onClick={() => setSourceFilter(src)}
                      >
                        <span
                          className="source-dot"
                          style={{ backgroundColor: SOURCE_META[src].color }}
                        />
                        {SOURCE_META[src].label}
                        <span className="pill-count">{searchResults[src].length}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {spotifyNotConfigured && (sourceFilter === 'all' || sourceFilter === 'spotify') && (
                <div className="spotify-notice-banner">
                  <div>
                    <strong>{tr('Spotify не подключён:')}</strong>{' '}
                    {tr(
                      'YouTube Music и SoundCloud уже работают. Чтобы подключить каталог и плейлисты Spotify, укажите Client ID'
                    )}
                  </div>
                  <button
                    className="secondary-btn"
                    onClick={() => setView({ kind: 'settings' })}
                  >
                    {tr('Подключить Spotify')}
                  </button>
                </div>
              )}

              {searching ? (
                <div className="empty-state">
                  <Loader2 size={36} className="spin" style={{ marginBottom: 12 }} />
                  <h3>{tr('Ищем одновременно в YouTube Music, Spotify и SoundCloud...')}</h3>
                </div>
              ) : searchResults ? (
                renderTrackList(
                  displayedSearchTracks,
                  tr('По вашему запросу в выбранном фильтре ничего не найдено'),
                  undefined,
                  { radioOnPlay: true }
                )
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
                  {/* Search Query History */}
                  {searchHistory.length > 0 && (
                    <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <div className="home-section-head">
                        <div className="home-section-title">
                          <Search size={16} />
                          <span>{tr('История поиска')}</span>
                        </div>
                        <button
                          className="home-section-link"
                          onClick={() => {
                            setSearchHistory([]);
                            try {
                              localStorage.removeItem('uniwave_search_history');
                            } catch {
                              // ignore
                            }
                          }}
                        >
                          {tr('Очистить')}
                        </button>
                      </div>
                      <div className="filter-pills">
                        {searchHistory.map((item) => (
                          <span
                            key={item}
                            className="filter-pill"
                            style={{ cursor: 'pointer', paddingRight: 8 }}
                            onClick={() => {
                              setSearchInput(item);
                              runSearch(item);
                            }}
                          >
                            <Clock size={12} style={{ opacity: 0.7 }} />
                            <span>{item}</span>
                            <button
                              type="button"
                              style={{
                                background: 'transparent',
                                border: 'none',
                                color: 'var(--text-muted)',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                padding: 2,
                                marginLeft: 2,
                              }}
                              title={tr('Убрать из истории поиска')}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSearchHistory((prev) => {
                                  const next = prev.filter((x) => x !== item);
                                  try {
                                    localStorage.setItem('uniwave_search_history', JSON.stringify(next));
                                  } catch {
                                    // ignore
                                  }
                                  return next;
                                });
                              }}
                            >
                              <X size={12} />
                            </button>
                          </span>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Listening History right inside Search */}
                  {recentTracks.length > 0 ? (
                    <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div className="home-section-head">
                        <div className="home-section-title">
                          <Clock size={17} />
                          <span>{tr('История прослушиваний')}</span>
                        </div>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <button
                            className="home-section-link"
                            onClick={() => setView({ kind: 'recent' })}
                          >
                            {tr('Вся история ({n}) →', { n: recentTracks.length })}
                          </button>
                          <button
                            className="home-section-link"
                            onClick={async () => {
                              const cleared = await window.uniwave.clearRecentTracks();
                              setRecentTracks(cleared);
                              notify(tr('История прослушиваний очищена'));
                            }}
                          >
                            {tr('Очистить')}
                          </button>
                        </div>
                      </div>
                      <div className="home-history-grid">
                        {recentTracks.slice(0, 20).map((t) => {
                          const isCur = currentTrack?.id === t.id;
                          return (
                            <div
                              key={`search_rec_${t.id}`}
                              role="button"
                              tabIndex={0}
                              className={`home-history-item ${isCur ? 'active' : ''}`}
                              onClick={() => startRadio(t, { openQueue: false })}
                            >
                              {t.artworkUrl ? (
                                <img src={t.artworkUrl} alt="" className="home-history-cover" />
                              ) : (
                                <div className="home-history-cover">
                                  <Music2 size={16} />
                                </div>
                              )}
                              <div className="home-history-meta">
                                <div className="home-history-title">{t.title}</div>
                                <div className="home-history-artist">
                                  <span
                                    className="source-dot"
                                    style={{ background: SOURCE_META[t.source].color }}
                                  />
                                  <span className="truncate">{t.artist}</span>
                                </div>
                              </div>
                              <AddToPlaylistButton
                                track={t}
                                playlists={playlists}
                                onAddToPlaylist={handleAddToPlaylist}
                                onCreatePlaylist={handleQuickCreatePlaylist}
                                size={15}
                              />
                              <span className="home-history-dur">{formatDuration(t.duration)}</span>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ) : (
                    <div className="empty-state">
                      <Sparkles size={44} style={{ color: '#dc2626', marginBottom: 8 }} />
                      <h3>{tr('Единый поиск по 3 музыкальным платформам')}</h3>
                      <p>
                        {tr(
                          'Находите официальные релизы, эксклюзивы YouTube Music и андеграунд-ремиксы SoundCloud и собирайте их в одну очередь или общий плейлист.'
                        )}
                      </p>
                      <div className="quick-chips">
                        {[
                          'Daft Punk - Veridis Quo',
                          'The Weeknd - Blinding Lights',
                          'Кино - Группа крови',
                          'Fred again..',
                          'Lofi Hip Hop Beats',
                        ].map((preset) => (
                          <button
                            key={preset}
                            className="filter-pill"
                            onClick={() => {
                              setSearchInput(preset);
                              runSearch(preset);
                            }}
                          >
                            <Search size={13} /> {preset}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {view.kind === 'favorites' && (
            <>
              <div className="page-header">
                <div>
                  <h1 className="page-title">{tr('Любимые треки')}</h1>
                  <p className="page-subtitle">
                    {tr('Единая коллекция избранного из YouTube Music, Spotify и SoundCloud ({n})', {
                      n: favorites.length,
                    })}
                  </p>
                </div>
                {favorites.length > 0 && (
                  <button
                    className="primary-btn"
                    onClick={() => handlePlayTrackFromList(favorites[0], favorites)}
                  >
                    <Play size={16} /> {tr('Слушать всё')}
                  </button>
                )}
              </div>
              {renderTrackList(
                favorites,
                tr('Нажмите на сердечко рядом с любым треком, чтобы сохранить его здесь'),
                undefined,
                { radioOnPlay: true }
              )}
            </>
          )}

          {view.kind === 'recent' && (() => {
            const q = historyFilter.trim().toLowerCase();
            const filteredRecent = q
              ? recentTracks.filter(
                  (t) =>
                    t.title.toLowerCase().includes(q) ||
                    t.artist.toLowerCase().includes(q) ||
                    (t.album || '').toLowerCase().includes(q)
                )
              : recentTracks;

            return (
              <>
                <div className="page-header">
                  <div>
                    <h1 className="page-title">{tr('История прослушиваний')}</h1>
                    <p className="page-subtitle">
                      {tr('Последние воспроизведённые треки из всех сервисов ({n})', {
                        n: recentTracks.length,
                      })}
                    </p>
                  </div>
                  {recentTracks.length > 0 && (
                    <div style={{ display: 'flex', gap: 10 }}>
                      <button
                        className="primary-btn"
                        onClick={() => handlePlayTrackFromList(filteredRecent[0] || recentTracks[0], filteredRecent.length ? filteredRecent : recentTracks)}
                      >
                        <Play size={15} /> {tr('Слушать всё')}
                      </button>
                      <button
                        className="danger-btn"
                        onClick={async () => {
                          const cleared = await window.uniwave.clearRecentTracks();
                          setRecentTracks(cleared);
                          setHistoryFilter('');
                          notify(tr('История прослушиваний очищена'));
                        }}
                      >
                        <Trash2 size={15} /> {tr('Очистить')}
                      </button>
                    </div>
                  )}
                </div>

                {recentTracks.length > 0 && (
                  <div className="search-input-wrap" style={{ marginBottom: 16, maxWidth: 420 }}>
                    <Search size={16} className="search-icon" />
                    <input
                      type="text"
                      className="search-input"
                      style={{ paddingTop: 9, paddingBottom: 9, fontSize: 13.5 }}
                      placeholder={tr('Поиск по истории')}
                      value={historyFilter}
                      onChange={(e) => setHistoryFilter(e.target.value)}
                    />
                  </div>
                )}

                {renderTrackList(
                  filteredRecent,
                  historyFilter.trim()
                    ? tr('В истории по этому запросу ничего не найдено')
                    : tr('История прослушиваний пока пуста — включите любой трек'),
                  undefined,
                  { radioOnPlay: true }
                )}
              </>
            );
          })()}

          {view.kind === 'playlist' && activePlaylist && (
            <>
              <div className="playlist-banner">
                {activePlaylist.coverUrl ? (
                  <img
                    src={activePlaylist.coverUrl}
                    alt={activePlaylist.name}
                    className="playlist-banner-cover"
                  />
                ) : (
                  <div className="playlist-banner-cover">
                    <ListMusic size={44} color="#818cf8" />
                  </div>
                )}

                <div className="playlist-banner-info">
                  <SourceBadge source={activePlaylist.origin} />
                  <h1 className="playlist-banner-title">{activePlaylist.name}</h1>
                  {activePlaylist.description && (
                    <p className="playlist-banner-desc">{activePlaylist.description}</p>
                  )}

                  <div className="playlist-banner-actions">
                    {activePlaylist.tracks.length > 0 && (
                      <>
                        <button
                          className="primary-btn"
                          onClick={() =>
                            handlePlayTrackFromList(
                              activePlaylist.tracks[0],
                              activePlaylist.tracks
                            )
                          }
                        >
                          <Play size={16} /> {tr('Воспроизвести ({n})', { n: activePlaylist.tracks.length })}
                        </button>
                        <button
                          className="secondary-btn"
                          onClick={() => {
                            const randIdx = Math.floor(
                              Math.random() * activePlaylist.tracks.length
                            );
                            setShuffle(true);
                            handlePlayTrackFromList(
                              activePlaylist.tracks[randIdx],
                              activePlaylist.tracks
                            );
                          }}
                        >
                          <Shuffle size={15} /> {tr('Перемешать')}
                        </button>
                      </>
                    )}

                    {activePlaylist.externalUrl && (
                      <button
                        className="secondary-btn"
                        onClick={() => window.uniwave.openExternal(activePlaylist.externalUrl!)}
                      >
                        <ExternalLink size={15} /> {tr('Открыть оригинал')}
                      </button>
                    )}

                    <button
                      className="danger-btn"
                      onClick={async () => {
                        const rest = await window.uniwave.deletePlaylist(activePlaylist.id);
                        setPlaylists(rest);
                        deletePlaylistFromCloud(activePlaylist.id);
                        setView({ kind: 'search' });
                        notify(tr('Плейлист «{name}» удалён', { name: activePlaylist.name }));
                      }}
                    >
                      <Trash2 size={15} /> {tr('Удалить')}
                    </button>
                  </div>
                </div>
              </div>

              {renderTrackList(
                activePlaylist.tracks,
                tr('В этом плейлисте пока нет треков. Найдите музыку через Общий поиск и нажмите «+»!'),
                activePlaylist
              )}
            </>
          )}

          {view.kind === 'settings' && (
            <SettingsView
              settings={settings}
              onSettingsUpdated={setSettings}
              onPlaylistsSynced={setPlaylists}
              onHomeMixesUpdated={setHomeMixes}
              onResetRecommendations={async () => {
                await window.uniwave.resetRecommendations();
                setHomeMixes([]);
                setNostalgiaMix(null);
                setRadioChips([]);
                notify(tr('Рекомендации и вкусы сброшены — обновляем миксы'));
                handleRefreshHomeMixes();
              }}
              onClearListeningHistory={async () => {
                const cleared = await window.uniwave.clearRecentTracks(true);
                setRecentTracks(cleared);
                setHistoryFilter('');
                notify(tr('История прослушиваний очищена'));
              }}
              onClearSearchHistory={() => {
                setSearchHistory([]);
                try {
                  localStorage.removeItem('uniwave_search_history');
                } catch {
                  // ignore
                }
                notify(tr('История поиска очищена'));
              }}
              onClearMatchCache={async () => {
                await window.uniwave.clearMatchCache();
                notify(tr('Кэш аудио-совпадений сброшен'));
              }}
              onNotify={notify}
            />
          )}
          </Suspense>
        </main>

        {/* Right Queue Drawer */}
        {queueOpen && (
          <aside className="queue-drawer">
            <div className="queue-header">
              <h3>{tr('Очередь ({n})', { n: queue.length })}</h3>
              <div style={{ display: 'flex', gap: 6 }}>
                {queue.length > 0 && (
                  <button
                    className="mini-btn"
                    onClick={() => {
                      setQueue(currentTrack ? [currentTrack] : []);
                      setQueueIndex(currentTrack ? 0 : -1);
                    }}
                  >
                    {tr('Очистить')}
                  </button>
                )}
                <button className="icon-action-btn" onClick={() => setQueueOpen(false)}>
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="autoplay-row">
              <div>
                <strong>{tr('Автоподбор (бесконечное радио)')}</strong>
                <div>{tr('Похожие треки добавляются автоматически')}</div>
              </div>
              <button
                className={`switch ${settings.autoplay ? 'on' : ''}`}
                onClick={async () => {
                  const updated = await window.uniwave.saveSettings({
                    autoplay: !settings.autoplay,
                  });
                  setSettings(updated);
                }}
              />
            </div>
            <div className="autoplay-row">
              <div>
                <strong>{tr('Кросс-микс с SoundCloud')}</strong>
                <div>{tr('Каждый 3-й трек — из «похожих» SoundCloud')}</div>
              </div>
              <button
                className={`switch ${settings.crossMix ? 'on' : ''}`}
                onClick={async () => {
                  const updated = await window.uniwave.saveSettings({
                    crossMix: !settings.crossMix,
                  });
                  setSettings(updated);
                  radioFetchSeedRef.current = '';
                }}
              />
            </div>

            {radioChips.length > 0 && (
              <div className="radio-chips">
                {radioChips.map((chip, i) => (
                  <button
                    key={chip.label}
                    className={`radio-chip ${
                      activeChip === chip.label || (!activeChip && i === 0) ? 'active' : ''
                    }`}
                    onClick={() => applyChip(chip)}
                    disabled={loadingRadio}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}

            <div className="queue-list">
              {radioSeed && (
                <div className="queue-section-label">
                  <Radio size={12} />{' '}
                  {tr('Радио: {artist} — {title}', {
                    artist: radioSeed.artist,
                    title: radioSeed.title,
                  })}
                </div>
              )}
              {queue.length === 0 ? (
                <div className="empty-state" style={{ padding: '32px 12px' }}>
                  {tr('Очередь пуста')}
                </div>
              ) : (
                queue.map((t, i) => (
                  <div
                    key={`${t.id}_q_${i}`}
                    className={`queue-item ${i === queueIndex ? 'active' : ''}`}
                    onClick={() => {
                      setQueueIndex(i);
                      startPlaybackForTrack(t);
                    }}
                  >
                    {t.artworkUrl ? (
                      <img src={t.artworkUrl} alt={t.title} className="queue-item-cover" />
                    ) : (
                      <div className="queue-item-cover" />
                    )}
                    <div className="queue-item-meta">
                      <div className="queue-item-title">{t.title}</div>
                      <div className="queue-item-sub">
                        <span
                          className="source-dot"
                          style={{ background: SOURCE_META[t.source].color }}
                        />
                        <span className="truncate">{t.artist}</span>
                      </div>
                    </div>
                    <AddToPlaylistButton
                      track={t}
                      playlists={playlists}
                      onAddToPlaylist={handleAddToPlaylist}
                      onCreatePlaylist={handleQuickCreatePlaylist}
                      size={14}
                    />
                    <button
                      className="icon-action-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setQueue((prev) => prev.filter((_, idx) => idx !== i));
                        if (i < queueIndex) setQueueIndex((q) => q - 1);
                      }}
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))
              )}
              {loadingRadio && (
                <div className="queue-section-label" style={{ justifyContent: 'center' }}>
                  <Loader2 size={13} className="spin" /> {tr('Подбираем следующие треки...')}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Unified Player Bar (Play in Center) */}
      <footer className="player-bar">
        {currentTrack && (
          <div className="mobile-mini-progress" aria-hidden="true">
            <div
              className="mobile-mini-progress-fill"
              style={{
                width: `${Math.min(100, Math.max(0, (currentTime / (duration || currentTrack.duration || 1)) * 100))}%`,
              }}
            />
          </div>
        )}
        <div
          className="player-now-playing"
          onClick={() => {
            if (currentTrack && window.innerWidth <= 768) setNowPlayingOpen(true);
          }}
        >
          {currentTrack ? (
            <>
              {currentTrack.artworkUrl ? (
                <img
                  src={currentTrack.artworkUrl}
                  alt={currentTrack.title}
                  className="player-cover"
                  style={{ cursor: 'pointer' }}
                  title={tr('Открыть полноэкранный плеер')}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (window.innerWidth <= 768) setNowPlayingOpen(true);
                    else setLyricsOpen(true);
                  }}
                />
              ) : (
                <div
                  className="player-cover"
                  style={{ cursor: 'pointer' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (window.innerWidth <= 768) setNowPlayingOpen(true);
                    else setLyricsOpen(true);
                  }}
                >
                  <Music2 size={22} />
                </div>
              )}

              <div className="player-track-meta">
                <div className="player-track-title" title={currentTrack.title}>
                  {currentTrack.title}
                </div>
                <div className="player-track-artist">{currentTrack.artist}</div>
                <div className="player-badges-row">
                  <SourceBadge source={currentTrack.source} compact />
                  {currentTrack.source === 'spotify' && resolvedVia && (
                    <button
                      className="hybrid-match-pill"
                      onClick={openAlternativeMatchModal}
                      title={tr('Нажмите, чтобы выбрать другой аудиопоток')}
                    >
                      <Zap size={11} />
                      {tr('аудио: {source}', { source: SOURCE_META[resolvedVia].short })}
                    </button>
                  )}
                </div>
              </div>

              <AddToPlaylistButton
                track={currentTrack}
                playlists={playlists}
                onAddToPlaylist={handleAddToPlaylist}
                onCreatePlaylist={handleQuickCreatePlaylist}
                size={17}
                title={tr('Добавить текущий трек в плейлист')}
              />

              <button
                className="icon-action-btn"
                onClick={() => handleRepostTrack(currentTrack)}
                title={tr('Репостнуть трек в профиль')}
              >
                <Repeat2 size={17} />
              </button>

              <button
                className={`icon-action-btn ${
                  favoriteIds.has(currentTrack.id) ? 'fav-active' : ''
                }`}
                onClick={() => handleToggleFavorite(currentTrack)}
              >
                <Heart
                  size={17}
                  fill={favoriteIds.has(currentTrack.id) ? 'currentColor' : 'none'}
                />
              </button>
            </>
          ) : (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              {tr('Выберите трек из любого сервиса для воспроизведения')}
            </div>
          )}
        </div>

        <div className="player-center">
          <div className="player-controls">
            <button
              className={`ctrl-btn ${shuffle ? 'active' : ''}`}
              onClick={() => setShuffle((s) => !s)}
              title={tr('Случайный порядок')}
            >
              <Shuffle size={17} />
            </button>

            <button className="ctrl-btn" onClick={handlePrev} title={tr('Предыдущий')}>
              <SkipBack size={20} />
            </button>

            <button className="play-main-btn" onClick={togglePlayPause}>
              {isLoadingStream ? (
                <Loader2 size={20} className="spin" />
              ) : isPlaying ? (
                <Pause size={20} />
              ) : (
                <Play size={20} style={{ marginLeft: 2 }} />
              )}
            </button>

            <button className="ctrl-btn" onClick={handleNext} title={tr('Следующий')}>
              <SkipForward size={20} />
            </button>

            <button
              className={`ctrl-btn ${repeatMode !== 'off' ? 'active' : ''}`}
              onClick={() =>
                setRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))
              }
              title={tr('Режим повтора')}
            >
              {repeatMode === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />}
            </button>

            {/* Playback Speed Control (to the right of Repeat) */}
            <div className="device-menu-anchor">
              <button
                type="button"
                className={`ctrl-btn speed-trigger-btn ${playbackRate !== 1 || speedMenuOpen ? 'active' : ''}`}
                onClick={() => setSpeedMenuOpen((o) => !o)}
                title={tr('Скорость воспроизведения')}
              >
                {Number(playbackRate.toFixed(2))}x
              </button>

              {speedMenuOpen && (
                <>
                  <div className="menu-backdrop" onClick={() => setSpeedMenuOpen(false)} />
                  <div className="speed-popover">
                    <div className="device-popover-header">
                      <span>{tr('Скорость трека')}</span>
                      <button
                        type="button"
                        className="home-section-link"
                        style={{ padding: '2px 6px', fontSize: 11.5 }}
                        onClick={() => {
                          setPlaybackRate(1);
                          setPreservePitch(true);
                        }}
                      >
                        {tr('Сброс 1x')}
                      </button>
                    </div>

                    <div className="speed-slider-row">
                      <input
                        type="range"
                        className="range-slider"
                        min={0.25}
                        max={2.5}
                        step={0.01}
                        value={Math.min(2.5, Math.max(0.25, playbackRate))}
                        onChange={(e) => setPlaybackRate(Number(e.target.value))}
                      />
                      <input
                        type="number"
                        className="speed-num-input"
                        min={0.25}
                        max={4}
                        step={0.05}
                        value={Number(playbackRate.toFixed(2))}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v) && v >= 0.25 && v <= 4) {
                            setPlaybackRate(v);
                          }
                        }}
                      />
                    </div>

                    <div className="speed-presets">
                      {[0.75, 0.85, 1, 1.15, 1.25, 1.5, 2].map((r) => (
                        <button
                          key={r}
                          type="button"
                          className={`speed-preset-btn ${Math.abs(playbackRate - r) < 0.005 ? 'active' : ''}`}
                          onClick={() => setPlaybackRate(r)}
                        >
                          {r}x
                        </button>
                      ))}
                    </div>

                    <label className="speed-pitch-row">
                      <input
                        type="checkbox"
                        checked={!preservePitch}
                        onChange={(e) => setPreservePitch(!e.target.checked)}
                      />
                      <span>{tr('Менять тональность (Slowed / Sped Up)')}</span>
                    </label>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="seek-row">
            <span className="time-label" style={{ textAlign: 'right' }}>
              {formatDuration(currentTime)}
            </span>
            <input
              type="range"
              className="range-slider"
              min={0}
              max={duration > 0 ? duration : 100}
              step={0.5}
              value={Math.min(currentTime, duration || 100)}
              onChange={(e) => {
                const nextTime = Number(e.target.value);
                setCurrentTime(nextTime);
                if (isOfficialMode) {
                  officialSdkRef.current?.seek(nextTime);
                } else if (audioRef.current) {
                  audioRef.current.currentTime = nextTime;
                }
                broadcastPlaybackState(isPlaying, nextTime);
              }}
            />
            <span className="time-label">{formatDuration(duration)}</span>
          </div>
        </div>

        <div className="player-right">
          {currentTrack && (
            <button
              className={`ctrl-btn ${lyricsOpen ? 'active' : ''}`}
              onClick={() => setLyricsOpen((v) => !v)}
              title={tr('Текст песни (полноэкранный режим)')}
            >
              <Mic2 size={18} />
            </button>
          )}

          {currentTrack && (
            <button
              className="ctrl-btn"
              onClick={() => startRadio(currentTrack)}
              title={tr('Радио по текущему треку')}
            >
              <Radio size={18} />
            </button>
          )}
          {currentTrack?.source === 'spotify' && (
            <button
              className="ctrl-btn"
              onClick={openAlternativeMatchModal}
              title={tr('Сменить подобранный аудиопоток')}
            >
              <Zap size={18} />
            </button>
          )}

          <button
            className={`ctrl-btn ${queueOpen ? 'active' : ''}`}
            onClick={() => setQueueOpen((o) => !o)}
            title={tr('Очередь воспроизведения')}
          >
            <ListMusic size={19} />
          </button>

          {/* Equalizer Button & Popover (active in Direct Dual-Deck audio mode) */}
          {!isOfficialMode && (
            <div className="device-menu-anchor">
              <button
                type="button"
                className={`ctrl-btn ${eqState.enabled || eqMenuOpen ? 'active' : ''}`}
                onClick={() => setEqMenuOpen((o) => !o)}
                title={tr('Эквалайзер')}
              >
                <SlidersHorizontal size={17} strokeWidth={1.6} />
              </button>

              {eqMenuOpen && (
                <>
                  <div className="menu-backdrop" onClick={() => setEqMenuOpen(false)} />
                  <div className="eq-popover">
                    <div className="device-popover-header">
                      <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>
                        {tr('Эквалайзер')}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <button
                          type="button"
                          className="home-section-link"
                          style={{ padding: '2px 6px', fontSize: 11.5 }}
                          onClick={() =>
                            updateEqualizer({ preset: 'flat', gains: [0, 0, 0, 0, 0, 0] })
                          }
                        >
                          {tr('Сброс')}
                        </button>
                        <button
                          type="button"
                          className={`switch ${eqState.enabled ? 'on' : ''}`}
                          onClick={() => updateEqualizer({ enabled: !eqState.enabled })}
                          title={eqState.enabled ? tr('Выключить эквалайзер') : tr('Включить эквалайзер')}
                        />
                      </div>
                    </div>

                    <div className="eq-presets">
                      {EQ_PRESETS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          className={`eq-preset-btn ${eqState.preset === p.id ? 'active' : ''}`}
                          onClick={() =>
                            updateEqualizer({ enabled: true, preset: p.id, gains: [...p.gains] })
                          }
                        >
                          {tr(p.label)}
                        </button>
                      ))}
                    </div>

                    <div className={`eq-bands ${!eqState.enabled ? 'disabled' : ''}`}>
                      {EQ_BANDS.map((band, idx) => {
                        const val = eqState.gains[idx] ?? 0;
                        return (
                          <div key={band.freq} className="eq-band-col">
                            <span className="eq-db-val">
                              {val > 0 ? `+${val}` : val}
                            </span>
                            <div className="eq-slider-wrap">
                              <input
                                type="range"
                                className="eq-vertical-slider"
                                min={-12}
                                max={12}
                                step={0.5}
                                value={val}
                                onChange={(e) => {
                                  const nextGains = [...eqState.gains];
                                  nextGains[idx] = Number(e.target.value);
                                  updateEqualizer({
                                    enabled: true,
                                    preset: 'custom',
                                    gains: nextGains,
                                  });
                                }}
                              />
                            </div>
                            <span className="eq-freq-label">{band.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Audio Output Device Selector */}
          <div className="device-menu-anchor">
            <button
              className={`ctrl-btn ${deviceMenuOpen || settings.audioOutputDeviceId ? 'active' : ''}`}
              onClick={() => {
                refreshAudioOutputs();
                setDeviceMenuOpen((o) => !o);
              }}
              title={tr('Устройство воспроизведения (наушники, колонки, Bluetooth)')}
            >
              <Speaker size={18} strokeWidth={1.6} />
            </button>

            {deviceMenuOpen && (
              <>
                <div className="menu-backdrop" onClick={() => setDeviceMenuOpen(false)} />
                <div className="device-popover">
                  <div className="device-popover-header">
                    <span>{tr('Устройство вывода')}</span>
                    <button
                      type="button"
                      className="mini-icon-btn"
                      onClick={() => refreshAudioOutputs()}
                      title={tr('Обновить список устройств')}
                    >
                      <RefreshCw size={12} />
                    </button>
                  </div>
                  <div className="device-popover-list">
                    <button
                      type="button"
                      className={`device-item ${!settings.audioOutputDeviceId ? 'active' : ''}`}
                      onClick={() => handleSelectAudioOutput('', tr('По умолчанию (система)'))}
                    >
                      <span className="device-item-dot" />
                      <span className="truncate">{tr('По умолчанию (система)')}</span>
                    </button>
                    {audioOutputs
                      .filter((d) => d.deviceId && d.deviceId !== 'default')
                      .map((d, idx) => {
                        const label = d.label || tr('Аудиоустройство {n}', { n: idx + 1 });
                        const isSelected = settings.audioOutputDeviceId === d.deviceId;
                        return (
                          <button
                            key={d.deviceId}
                            type="button"
                            className={`device-item ${isSelected ? 'active' : ''}`}
                            onClick={() => handleSelectAudioOutput(d.deviceId, label)}
                            title={label}
                          >
                            <span className="device-item-dot" />
                            <span className="truncate">{label}</span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              </>
            )}
          </div>

          <div
            className="volume-wrap"
            onWheel={(e) => {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.01 : -0.01;
              const nextVol = Math.max(
                0,
                Math.min(1, Math.round(((muted ? 0 : settings.volume) + delta) * 1000) / 1000)
              );
              setMuted(false);
              setSettings((s) => ({ ...s, volume: nextVol }));
              window.uniwave.saveSettings({ volume: nextVol }).catch(() => {});
            }}
          >
            <button className="ctrl-btn" onClick={() => setMuted((m) => !m)}>
              {muted || settings.volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
            <input
              type="range"
              className="range-slider"
              min={0}
              max={1}
              step={0.005}
              value={muted ? 0 : settings.volume}
              onChange={(e) => {
                const vol = Number(e.target.value);
                setMuted(false);
                setSettings((s) => ({ ...s, volume: vol }));
                window.uniwave.saveSettings({ volume: vol }).catch(() => {});
              }}
            />
            <span className="volume-pct">{Math.round((muted ? 0 : settings.volume) * 100)}%</span>
          </div>
        </div>
      </footer>

      {/* Create Unified Playlist Modal */}
      {createPlModalOpen && (
        <div className="modal-overlay" onClick={() => setCreatePlModalOpen(false)}>
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreatePlaylist}
          >
            <h3>{tr('Новый единый плейлист')}</h3>
            <div className="form-group">
              <label>{tr('Название плейлиста')}</label>
              <input
                type="text"
                className="text-input"
                placeholder={tr('Например: Вечерний микс (YT + Spotify + SC)')}
                value={newPlName}
                onChange={(e) => setNewPlName(e.target.value)}
                autoFocus
              />
            </div>
            <div className="form-group">
              <label>{tr('Описание (необязательно)')}</label>
              <input
                type="text"
                className="text-input"
                placeholder={tr('Любимые треки со всех платформ')}
                value={newPlDesc}
                onChange={(e) => setNewPlDesc(e.target.value)}
              />
            </div>
            <div className="card-actions-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setCreatePlModalOpen(false)}
              >
                {tr('Отмена')}
              </button>
              <button type="submit" className="primary-btn">
                {tr('Создать')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Import Playlist by URL Modal */}
      {importModalOpen && (
        <div className="modal-overlay" onClick={() => setImportModalOpen(false)}>
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleImportByUrl}
          >
            <h3>{tr('Импорт плейлиста или альбома по ссылке')}</h3>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
              {tr('Вставьте публичную ссылку на плейлист/альбом из')} <strong>Spotify</strong>,{' '}
              <strong>YouTube Music</strong> {tr('или')} <strong>SoundCloud</strong>.{' '}
              {tr('После импорта в него можно добавлять треки из любых других сервисов!')}
            </p>
            <div className="form-group">
              <label>{tr('URL плейлиста / сета / альбома')}</label>
              <input
                type="url"
                className="text-input"
                placeholder={tr('https://open.spotify.com/playlist/... или https://soundcloud.com/...')}
                value={importUrl}
                onChange={(e) => setImportUrl(e.target.value)}
                autoFocus
              />
            </div>
            <div className="card-actions-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setImportModalOpen(false)}
              >
                {tr('Отмена')}
              </button>
              <button type="submit" className="primary-btn" disabled={importing}>
                {importing ? <Loader2 size={16} className="spin" /> : <Link2 size={16} />}
                {tr('Импортировать')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Alternative Hybrid Stream Modal */}
      {altModalOpen && currentTrack && (
        <div className="modal-overlay" onClick={() => setAltModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>{tr('Выбор аудиопотока для «{title}»', { title: currentTrack.title })}</h3>
            {activeMatchInfo && (
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                {tr('Текущий поток:')} <strong>{activeMatchInfo.title}</strong> ({activeMatchInfo.artist}) —{' '}
                {SOURCE_META[activeMatchInfo.source].label}
              </div>
            )}

            {loadingAlt ? (
              <div className="empty-state" style={{ padding: 28 }}>
                <Loader2 size={28} className="spin" />
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {altCandidates.map((cand) => (
                  <div
                    key={cand.id}
                    className="queue-item"
                    onClick={() => handleSelectManualMatch(cand)}
                  >
                    {cand.artworkUrl ? (
                      <img src={cand.artworkUrl} alt={cand.title} className="queue-item-cover" />
                    ) : (
                      <div className="queue-item-cover" />
                    )}
                    <div className="queue-item-meta">
                      <div className="queue-item-title">{cand.title}</div>
                      <div className="queue-item-sub">
                        <SourceBadge source={cand.source} compact />
                        <span className="truncate">{cand.artist}</span>
                      </div>
                    </div>
                    <span className="time-label">{formatDuration(cand.duration)}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="card-actions-row" style={{ justifyContent: 'flex-end' }}>
              <button className="secondary-btn" onClick={() => setAltModalOpen(false)}>
                {tr('Закрыть')}
              </button>
            </div>
          </div>
        </div>
      )}

      {!updateDismissed &&
        updateStatus &&
        (updateStatus.status === 'available' ||
          updateStatus.status === 'downloading' ||
          updateStatus.status === 'downloaded') && (
          <div
            className="invite-toast"
            style={{
              bottom: incomingInvite || incomingFriendReq ? 240 : 104,
              borderColor: 'rgba(220, 38, 38, 0.45)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span
                className="online-pill"
                style={{
                  background: 'rgba(220, 38, 38, 0.2)',
                  borderColor: 'rgba(220, 38, 38, 0.45)',
                  color: '#fca5a5',
                }}
              >
                <Sparkles size={12} />{' '}
                {updateStatus.status === 'downloaded'
                  ? tr('Обновление готово!')
                  : tr('Доступно обновление')}
              </span>
              <button
                className="icon-action-btn"
                onClick={() => setUpdateDismissed(true)}
              >
                <X size={15} />
              </button>
            </div>

            <div style={{ fontSize: 13 }}>
              {updateStatus.status === 'downloading'
                ? tr('Загрузка обновления... {pct}%', { pct: updateStatus.percent ?? 0 })
                : tr('Вышла новая версия SyncLine {version}', {
                    version: updateStatus.version || '',
                  })}
            </div>

            {updateStatus.status === 'downloading' && (
              <div
                style={{
                  width: '100%',
                  height: 6,
                  borderRadius: 999,
                  background: 'rgba(255,255,255,0.1)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${Math.min(100, Math.max(4, updateStatus.percent ?? 0))}%`,
                    height: '100%',
                    background: 'var(--accent)',
                    transition: 'width 0.25s ease',
                  }}
                />
              </div>
            )}

            {updateStatus.status === 'available' && (
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className="primary-btn"
                  style={{ flex: 1, justifyContent: 'center' }}
                  onClick={() => window.uniwave.downloadUpdate()}
                >
                  {tr('Скачать обновление')}
                </button>
                <button
                  className="secondary-btn"
                  onClick={() => setUpdateDismissed(true)}
                >
                  {tr('Позже')}
                </button>
              </div>
            )}

            {updateStatus.status === 'downloaded' && (
              <button
                className="primary-btn"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => window.uniwave.installUpdate()}
              >
                {tr('Установить и перезапустить')}
              </button>
            )}
          </div>
        )}

      {incomingFriendReq && (
        <div
          className="invite-toast"
          style={incomingInvite ? { bottom: 230 } : undefined}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span
              className="online-pill"
              style={{
                background: 'rgba(220, 38, 38, 0.2)',
                borderColor: 'rgba(220, 38, 38, 0.45)',
                color: '#fca5a5',
              }}
            >
              <Users size={12} /> {tr('Запрос в друзья')}
            </span>
            <button
              className="icon-action-btn"
              onClick={() => setIncomingFriendReq(null)}
            >
              <X size={15} />
            </button>
          </div>
          <div
            style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
            onClick={() => {
              setSocialInitialTab('rooms');
              setView({ kind: 'social' });
            }}
          >
            {incomingFriendReq.avatarUrl ? (
              <img
                src={incomingFriendReq.avatarUrl}
                alt=""
                style={{ width: 36, height: 36, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
              />
            ) : (
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: '50%',
                  background: incomingFriendReq.avatarColor || '#dc2626',
                  color: '#fff',
                  fontWeight: 700,
                  fontSize: 13,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {incomingFriendReq.displayName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div style={{ fontSize: 13, lineHeight: 1.35 }}>
              <strong>{incomingFriendReq.displayName}</strong>{' '}
              <span style={{ color: 'var(--text-muted)' }}>@{incomingFriendReq.username}</span>{' '}
              {tr('хочет добавить вас в друзья')}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="primary-btn"
              style={{ flex: 1, justifyContent: 'center' }}
              disabled={respondingFriendReq}
              onClick={async () => {
                if (!settings.social?.token || !incomingFriendReq) return;
                setRespondingFriendReq(true);
                try {
                  const base = getSocialBaseUrl();
                  const res = await fetch(`${base}/api/friends/accept`, {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${settings.social.token}`,
                    },
                    body: JSON.stringify({ userId: incomingFriendReq.id }),
                  });
                  const json = await res.json();
                  if (res.ok) {
                    setFriends(json.friends || []);
                    if (json.friendRequests) setFriendRequests(json.friendRequests);
                    notify(tr('Запрос в друзья принят!'));
                    setIncomingFriendReq(null);
                  }
                } finally {
                  setRespondingFriendReq(false);
                }
              }}
            >
              {tr('Принять')}
            </button>
            <button
              className="secondary-btn"
              disabled={respondingFriendReq}
              onClick={async () => {
                if (!settings.social?.token || !incomingFriendReq) return;
                setRespondingFriendReq(true);
                try {
                  const base = getSocialBaseUrl();
                  const res = await fetch(`${base}/api/friends/decline`, {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${settings.social.token}`,
                    },
                    body: JSON.stringify({ userId: incomingFriendReq.id }),
                  });
                  const json = await res.json();
                  if (res.ok) {
                    if (json.friendRequests) setFriendRequests(json.friendRequests);
                    notify(tr('Запрос отклонён'));
                    setIncomingFriendReq(null);
                  }
                } finally {
                  setRespondingFriendReq(false);
                }
              }}
            >
              {tr('Отклонить')}
            </button>
          </div>
        </div>
      )}

      {incomingInvite && (
        <div className="invite-toast">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="online-pill online">
              <Headphones size={12} /> {tr('Приглашение послушать вместе')}
            </span>
            <button
              className="icon-action-btn"
              onClick={() => setIncomingInvite(null)}
            >
              <X size={15} />
            </button>
          </div>
          <div style={{ fontSize: 13.5 }}>
            <strong>{incomingInvite.from.displayName}</strong> (@{incomingInvite.from.username}){' '}
            {tr('приглашает в комнату')} <strong>{incomingInvite.roomName}</strong>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="primary-btn"
              style={{ flex: 1, justifyContent: 'center' }}
              onClick={() => {
                sendWs({ type: 'room_join', code: incomingInvite.code });
                setIncomingInvite(null);
                setView({ kind: 'social' });
              }}
            >
              {tr('Присоединиться')}
            </button>
            <button
              className="secondary-btn"
              onClick={() => setIncomingInvite(null)}
            >
              {tr('Позже')}
            </button>
          </div>
        </div>
      )}

      {nowPlayingOpen && currentTrack && (
        <Suspense fallback={null}>
          <MobileNowPlaying
            track={currentTrack}
            isPlaying={isPlaying}
            isLoadingStream={isLoadingStream}
            isFavorite={favoriteIds.has(currentTrack.id)}
            currentTime={currentTime}
            duration={duration}
            shuffle={shuffle}
            repeatMode={repeatMode}
            onClose={() => setNowPlayingOpen(false)}
            onTogglePlay={togglePlayPause}
            onPrev={handlePrev}
            onNext={handleNext}
            onSeek={(nextTime) => {
              setCurrentTime(nextTime);
              if (isOfficialMode) {
                sdkClockRef.current = { time: nextTime, at: performance.now(), playing: isPlaying };
                officialSdkRef.current?.seek(nextTime);
              } else if (audioRef.current) {
                audioRef.current.currentTime = nextTime;
              }
              broadcastPlaybackState(isPlaying, nextTime);
            }}
            onToggleFavorite={() => handleToggleFavorite(currentTrack)}
            onToggleShuffle={() => setShuffle((s) => !s)}
            onCycleRepeat={() =>
              setRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))
            }
            onOpenLyrics={() => setLyricsOpen(true)}
            onOpenQueue={() => setQueueOpen(true)}
            onStartRadio={() => handleStartRadio(currentTrack)}
          />
        </Suspense>
      )}

      {lyricsOpen && currentTrack && (
        <Suspense fallback={null}>
        <LyricsOverlay
          track={currentTrack}
          isPlaying={isPlaying}
          isLoadingStream={isLoadingStream}
          currentTime={currentTime}
          duration={duration}
          shuffle={shuffle}
          repeatMode={repeatMode}
          volume={settings.volume}
          muted={muted}
          getAnalyser={ensureAudioAnalyser}
          getExactAudioTime={() => {
            if (isOfficialMode) {
              const c = sdkClockRef.current;
              if (!c.playing) return Math.max(0, c.time);
              return Math.max(0, c.time + ((performance.now() - c.at) / 1000) * playbackRate);
            }
            const audio = audioRef.current;
            if (!audio) return 0;
            const ctx = audioCtxRef.current as (AudioContext & { outputLatency?: number }) | null;
            const latency = ctx?.outputLatency || ctx?.baseLatency || 0;
            return Math.max(0, audio.currentTime - latency);
          }}
          onClose={() => setLyricsOpen(false)}
          onTogglePlay={togglePlayPause}
          onPrev={handlePrev}
          onNext={handleNext}
          onToggleShuffle={() => setShuffle((s) => !s)}
          onCycleRepeat={() =>
            setRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))
          }
          onSeek={(nextTime) => {
            setCurrentTime(nextTime);
            sdkClockRef.current = { time: nextTime, at: performance.now(), playing: sdkClockRef.current.playing };
            if (isOfficialMode) {
              officialSdkRef.current?.seek(nextTime);
            } else if (audioRef.current) {
              audioRef.current.currentTime = nextTime;
            }
            broadcastPlaybackState(isPlaying, nextTime);
          }}
          onVolumeChange={(vol) => {
            setMuted(false);
            setSettings((s) => ({ ...s, volume: vol }));
            window.uniwave.saveSettings({ volume: vol }).catch(() => {});
          }}
          onToggleMute={() => setMuted((m) => !m)}
        />
        </Suspense>
      )}

      {toast && (
        <div className={`toast-banner ${toast.type === 'error' ? 'error' : ''}`}>{toast.msg}</div>
      )}
    </div>
  );
};
