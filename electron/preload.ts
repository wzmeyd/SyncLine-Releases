import { contextBridge, ipcRenderer } from 'electron';
import { AppSettings, MusicSource, RadioRequest, UniWaveAPI, UnifiedPlaylist, UnifiedTrack } from './types';

const api: UniWaveAPI = {
  searchAll: (query: string, sources?: MusicSource[]) =>
    ipcRenderer.invoke('uniwave:searchAll', query, sources),
  resolveStreamUrl: (track: UnifiedTrack, forceRematch?: boolean) =>
    ipcRenderer.invoke('uniwave:resolveStreamUrl', track, forceRematch),
  prefetchTrack: (track: UnifiedTrack) =>
    ipcRenderer.invoke('uniwave:prefetchTrack', track),
  findAlternativeMatches: (track: UnifiedTrack) =>
    ipcRenderer.invoke('uniwave:findAlternativeMatches', track),
  setManualMatch: (spotifyTrackId: string, candidate: UnifiedTrack) =>
    ipcRenderer.invoke('uniwave:setManualMatch', spotifyTrackId, candidate),
  getAppData: () => ipcRenderer.invoke('uniwave:getAppData'),
  savePlaylist: (playlist: UnifiedPlaylist) =>
    ipcRenderer.invoke('uniwave:savePlaylist', playlist),
  deletePlaylist: (playlistId: string) =>
    ipcRenderer.invoke('uniwave:deletePlaylist', playlistId),
  toggleFavorite: (track: UnifiedTrack) =>
    ipcRenderer.invoke('uniwave:toggleFavorite', track),
  addRecentTrack: (track: UnifiedTrack) =>
    ipcRenderer.invoke('uniwave:addRecentTrack', track),
  clearRecentTracks: (clearHistoryStats?: boolean) =>
    ipcRenderer.invoke('uniwave:clearRecentTracks', clearHistoryStats),
  resetRecommendations: () => ipcRenderer.invoke('uniwave:resetRecommendations'),
  clearMatchCache: () => ipcRenderer.invoke('uniwave:clearMatchCache'),
  tuneTasteFromUrl: (url: string) => ipcRenderer.invoke('uniwave:tuneTasteFromUrl', url),
  importPlaylistByUrl: (url: string) =>
    ipcRenderer.invoke('uniwave:importPlaylistByUrl', url),
  saveSettings: (settings: Partial<AppSettings>) =>
    ipcRenderer.invoke('uniwave:saveSettings', settings),
  startSpotifyLogin: (clientId: string) =>
    ipcRenderer.invoke('uniwave:startSpotifyLogin', clientId),
  disconnectSpotify: () => ipcRenderer.invoke('uniwave:disconnectSpotify'),
  syncSpotifyPlaylists: () => ipcRenderer.invoke('uniwave:syncSpotifyPlaylists'),
  openExternal: (url: string) => ipcRenderer.invoke('uniwave:openExternal', url),
  getSystemStatus: () => ipcRenderer.invoke('uniwave:getSystemStatus'),
  getRadio: (req: RadioRequest) => ipcRenderer.invoke('uniwave:getRadio', req),
  reportListen: (track: UnifiedTrack, kind: 'play' | 'skip') =>
    ipcRenderer.invoke('uniwave:reportListen', track, kind),
  getHomeMixes: (opts?: { refresh?: boolean; onlyIndex?: number }) =>
    ipcRenderer.invoke('uniwave:getHomeMixes', opts),
  getNostalgiaPlaylist: (opts?: { force?: boolean }) =>
    ipcRenderer.invoke('uniwave:getNostalgiaPlaylist', opts),
  dismissNostalgia: () => ipcRenderer.invoke('uniwave:dismissNostalgia'),
  startLocalSocialServer: () => ipcRenderer.invoke('uniwave:startLocalSocialServer'),
  getLocalSocialServerStatus: () => ipcRenderer.invoke('uniwave:getLocalSocialServerStatus'),
  getLyrics: (track: UnifiedTrack) => ipcRenderer.invoke('uniwave:getLyrics', track),
  onMediaKey: (cb: (action: 'playpause' | 'next' | 'prev') => void) => {
    const listener = (_evt: Electron.IpcRendererEvent, action: 'playpause' | 'next' | 'prev') =>
      cb(action);
    ipcRenderer.on('uniwave:mediaKey', listener);
    return () => ipcRenderer.removeListener('uniwave:mediaKey', listener);
  },
};

contextBridge.exposeInMainWorld('uniwave', api);
