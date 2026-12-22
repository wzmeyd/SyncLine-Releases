export type MusicSource = 'ytmusic' | 'spotify' | 'soundcloud';

export interface UnifiedTrack {
  /** Globally unique ID, e.g. "ytmusic:dQw4w9WgXcQ", "spotify:4cOdK2wGLETKBW3PvgPWqT", "soundcloud:123456" */
  id: string;
  source: MusicSource;
  sourceId: string;
  title: string;
  artist: string;
  album?: string;
  /** Duration in seconds */
  duration: number;
  artworkUrl?: string;
  externalUrl?: string;
  /** Direct source URL used by yt-dlp or stream resolver */
  streamTargetUrl?: string;
  /** For Spotify tracks played via hybrid matching: stores matched audio source info */
  matchedStream?: {
    source: 'ytmusic' | 'soundcloud';
    sourceId: string;
    title: string;
    artist: string;
    streamTargetUrl: string;
  };
}

export interface UnifiedPlaylist {
  id: string;
  name: string;
  description?: string;
  coverUrl?: string;
  origin: 'local' | MusicSource;
  externalId?: string;
  externalUrl?: string;
  createdAt: number;
  updatedAt: number;
  tracks: UnifiedTrack[];
}

export interface SearchResults {
  query: string;
  ytmusic: UnifiedTrack[];
  spotify: UnifiedTrack[];
  soundcloud: UnifiedTrack[];
  errors: Partial<Record<MusicSource, string>>;
}

export interface SpotifyAuthConfig {
  clientId: string;
  clientSecret?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  userDisplayName?: string;
  userId?: string;
}

export interface LinkedServicesInfo {
  ytmusic: boolean;
  soundcloud: boolean;
  spotify: boolean;
  spotifyName?: string;
}

export interface NowPlayingPresence {
  track: UnifiedTrack | null;
  isPlaying: boolean;
  position: number;
  updatedAt: number;
  roomId?: string | null;
}

export interface SocialUser {
  id: string;
  username: string;
  displayName: string;
  email?: string;
  emailVerified?: boolean;
  avatarColor: string;
  avatarUrl?: string;
  bannerUrl?: string;
  bannerGradient?: string;
  country?: string;
  city?: string;
  bio?: string;
  linkedServices: LinkedServicesInfo;
  likedTracksCount?: number;
  friendsCount?: number;
  online: boolean;
  nowPlaying: NowPlayingPresence | null;
  roomId: string | null;
}

export interface SocialPost {
  id: string;
  kind: 'quote' | 'repost';
  author: SocialUser;
  text: string;
  track: UnifiedTrack | null;
  likesCount: number;
  likedByMe: boolean;
  repostCount: number;
  repostedFrom?: { username: string; displayName: string } | null;
  createdAt: number;
}

export interface RoomMessage {
  id: string;
  userId: string;
  username: string;
  avatarColor?: string;
  text: string;
  createdAt: number;
}

export interface DirectMessage {
  id: string;
  senderId: string;
  receiverId: string;
  text: string;
  track: UnifiedTrack | null;
  readAt: number | null;
  createdAt: number;
}

export interface RoomState {
  code: string;
  name: string;
  hostId: string;
  track: UnifiedTrack | null;
  isPlaying: boolean;
  position: number;
  updatedAt: number;
  queue: UnifiedTrack[];
  messages: RoomMessage[];
  members: SocialUser[];
}

export interface RoomInvite {
  from: SocialUser;
  code: string;
  roomName: string;
  track?: UnifiedTrack | null;
}

export interface LyricWord {
  start: number;
  end: number;
  text: string;
}

export interface LyricLine {
  /** Timestamp in seconds (-1 if plain unsynced lyrics) */
  time: number;
  end?: number;
  text: string;
  words?: LyricWord[];
}

export interface LyricsResult {
  synced: boolean;
  wordSynced?: boolean;
  lines: LyricLine[];
  source: string;
}

export interface SocialSettings {
  serverUrl: string;
  token?: string;
  username?: string;
  displayName?: string;
  hideActivity?: boolean;
}

export interface EqualizerSettings {
  enabled: boolean;
  showInPlayerBar: boolean;
  preset: string;
  /** 6 bands: 60Hz, 170Hz, 400Hz, 1kHz, 3kHz, 8kHz (-12..+12 dB) */
  gains: number[];
}

export type AppLanguage = 'ru' | 'uk' | 'en';

export interface AppSettings {
  language?: AppLanguage;
  spotify: SpotifyAuthConfig;
  playbackMode?: 'official' | 'direct';
  youtubeApiKey?: string;
  preferredMatchSource: 'ytmusic' | 'soundcloud';
  ytCookiesBrowser?: '' | 'firefox' | 'chromium' | 'chrome' | 'brave';
  volume: number;
  audioOutputDeviceId?: string;
  autoplay: boolean;
  crossMix: boolean;
  equalizer?: EqualizerSettings;
  social: SocialSettings;
}

export interface TasteProfile {
  /** normalized artist -> count of tracks listened past 30s */
  artistPlays: Record<string, number>;
  /** normalized artist -> count of early skips (< 30s) */
  artistSkips: Record<string, number>;
  /** track ids skipped early recently (never recommend again soon) */
  skippedIds: string[];
  /** representative tracks imported from external accounts/playlists to tune recommendations */
  importedSeedTracks?: UnifiedTrack[];
  /** history of external account/playlist links used to calibrate taste */
  tunedSources?: Array<{
    url: string;
    label: string;
    tracksCount: number;
    topArtists: string[];
    tunedAt: number;
  }>;
}

export interface TuneTasteResult {
  tracksAnalyzed: number;
  topArtists: string[];
  sourceLabel: string;
  mixes: HomeMix[];
}

export interface RadioChip {
  label: string;
  playlistId: string;
  params: string;
}

export interface RadioRequest {
  seed: UnifiedTrack;
  chip?: RadioChip;
  /** Track ids already in queue/history — will be excluded */
  excludeIds?: string[];
  /** Mix in SoundCloud related tracks */
  crossMix?: boolean;
}

export interface RadioResult {
  seedVideoId?: string;
  tracks: UnifiedTrack[];
  chips: RadioChip[];
}

export interface HomeMix {
  id: string;
  kind: 'personal' | 'discover' | 'replay';
  title: string;
  subtitle: string;
  gradient: string;
  seedArtists: string[];
  coverUrls: string[];
  tracks: UnifiedTrack[];
  generatedAt: number;
}

export interface TrackHistoryEntry {
  track: UnifiedTrack;
  firstPlayedAt: number;
  lastPlayedAt: number;
  playCount: number;
  lastNostalgiaAt?: number;
}

export interface NostalgiaPlaylist extends HomeMix {
  /** Whether this was automatically surfaced by the ~30-day monthly check */
  isMonthlyAuto: boolean;
  /** Average days since last listen across tracks in this throwback mix */
  avgDaysUnheard: number;
}

export interface NostalgiaState {
  lastOfferedAt: number;
  dismissedUntil?: number;
  currentPlaylist: NostalgiaPlaylist | null;
}

export interface AppStateData {
  playlists: UnifiedPlaylist[];
  favorites: UnifiedTrack[];
  recentTracks: UnifiedTrack[];
  matchCache: Record<string, UnifiedTrack['matchedStream']>;
  settings: AppSettings;
  taste: TasteProfile;
  homeMixes: HomeMix[];
  homeShownIds: string[];
  trackHistory: Record<string, TrackHistoryEntry>;
  nostalgia: NostalgiaState;
}

export interface StreamResolution {
  streamUrl: string;
  resolvedVia: MusicSource;
  matchedInfo?: UnifiedTrack['matchedStream'];
}

export interface UpdateStatus {
  status: 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'not-available' | 'error';
  currentVersion: string;
  version?: string;
  percent?: number;
  downloadUrl?: string;
  message?: string;
}

export interface UniWaveAPI {
  searchAll: (query: string, sources?: MusicSource[]) => Promise<SearchResults>;
  resolveStreamUrl: (track: UnifiedTrack, forceRematch?: boolean) => Promise<StreamResolution>;
  prefetchTrack: (track: UnifiedTrack) => Promise<void>;
  findAlternativeMatches: (track: UnifiedTrack) => Promise<UnifiedTrack[]>;
  setManualMatch: (spotifyTrackId: string, candidate: UnifiedTrack) => Promise<StreamResolution>;
  getAppData: () => Promise<AppStateData>;
  savePlaylist: (playlist: UnifiedPlaylist) => Promise<UnifiedPlaylist[]>;
  deletePlaylist: (playlistId: string) => Promise<UnifiedPlaylist[]>;
  toggleFavorite: (track: UnifiedTrack) => Promise<UnifiedTrack[]>;
  addRecentTrack: (track: UnifiedTrack) => Promise<UnifiedTrack[]>;
  clearRecentTracks: (clearHistoryStats?: boolean) => Promise<UnifiedTrack[]>;
  resetRecommendations: () => Promise<void>;
  clearMatchCache: () => Promise<void>;
  tuneTasteFromUrl: (url: string) => Promise<TuneTasteResult>;
  importPlaylistByUrl: (url: string) => Promise<UnifiedPlaylist>;
  saveSettings: (settings: Partial<AppSettings>) => Promise<AppSettings>;
  startSpotifyLogin: (clientId: string) => Promise<SpotifyAuthConfig>;
  disconnectSpotify: () => Promise<SpotifyAuthConfig>;
  syncSpotifyPlaylists: () => Promise<UnifiedPlaylist[]>;
  openExternal: (url: string) => Promise<void>;
  getSystemStatus: () => Promise<{ ytdlp: boolean; ffmpeg: boolean; streamPort: number }>;
  getRadio: (req: RadioRequest) => Promise<RadioResult>;
  reportListen: (track: UnifiedTrack, kind: 'play' | 'skip') => Promise<void>;
  getHomeMixes: (opts?: { refresh?: boolean; onlyIndex?: number }) => Promise<HomeMix[]>;
  getNostalgiaPlaylist: (opts?: { force?: boolean }) => Promise<NostalgiaPlaylist | null>;
  dismissNostalgia: () => Promise<void>;
  startLocalSocialServer: () => Promise<{ running: boolean; url: string; lanUrls: string[] }>;
  getLocalSocialServerStatus: () => Promise<{ running: boolean; url: string; lanUrls: string[] }>;
  getLyrics: (track: UnifiedTrack) => Promise<LyricsResult>;
  onMediaKey: (cb: (action: 'playpause' | 'next' | 'prev') => void) => () => void;
  checkForUpdates: () => Promise<UpdateStatus>;
  downloadUpdate: () => Promise<void>;
  installUpdate: () => Promise<void>;
  onUpdateStatus: (cb: (status: UpdateStatus) => void) => () => void;
}
