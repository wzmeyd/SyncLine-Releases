import React, { useRef } from 'react';
import {
  Heart,
  ListPlus,
  Loader2,
  Music2,
  Pause,
  Play,
  Radio,
  Repeat2,
  Trash2,
} from 'lucide-react';
import type { UnifiedPlaylist, UnifiedTrack } from '../../electron/types';
import { AddToPlaylistButton } from './AddToPlaylistButton';
import { formatDuration, SourceBadge } from './SourceBadge';
import { useI18n } from '../i18n';

interface TrackRowProps {
  track: UnifiedTrack;
  index: number;
  isCurrent: boolean;
  isPlaying: boolean;
  isLoadingStream: boolean;
  isFavorite: boolean;
  playlists: UnifiedPlaylist[];
  onPlay: (track: UnifiedTrack) => void;
  onStartRadio?: (track: UnifiedTrack) => void;
  onRepostTrack?: (track: UnifiedTrack) => void;
  onAddToQueue: (track: UnifiedTrack) => void;
  onToggleFavorite: (track: UnifiedTrack) => void;
  onAddToPlaylist: (playlistId: string, track: UnifiedTrack) => void;
  onCreatePlaylist?: (name: string, track?: UnifiedTrack) => void | Promise<void>;
  onRemoveFromCurrentPlaylist?: (trackId: string) => void;
}

const hoverPrefetchedIds = new Set<string>();

export const TrackRow: React.FC<TrackRowProps> = React.memo(({
  track,
  index,
  isCurrent,
  isPlaying,
  isLoadingStream,
  isFavorite,
  playlists,
  onPlay,
  onStartRadio,
  onRepostTrack,
  onAddToQueue,
  onToggleFavorite,
  onAddToPlaylist,
  onCreatePlaylist,
  onRemoveFromCurrentPlaylist,
}) => {
  const { t } = useI18n();
  const hoverTimerRef = useRef<number | null>(null);

  const handleMouseEnter = () => {
    if (isCurrent || hoverPrefetchedIds.has(track.id)) return;
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      hoverPrefetchedIds.add(track.id);
      if (hoverPrefetchedIds.size > 120) {
        const first = hoverPrefetchedIds.values().next().value;
        if (first) hoverPrefetchedIds.delete(first);
      }
      window.uniwave?.prefetchTrack?.(track)?.catch?.(() => {});
    }, 180);
  };

  const handleMouseLeave = () => {
    if (hoverTimerRef.current) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  return (
    <div
      className={`track-row ${isCurrent ? 'track-row-active' : ''}`}
      onDoubleClick={() => onPlay(track)}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        className="track-index-btn"
        onClick={() => onPlay(track)}
        title={isCurrent && isPlaying ? t('Пауза') : t('Воспроизвести')}
      >
        {isCurrent && isLoadingStream ? (
          <Loader2 size={16} className="spin" />
        ) : isCurrent && isPlaying ? (
          <Pause size={16} />
        ) : (
          <>
            <span className="track-index-num">{index + 1}</span>
            <Play size={15} className="track-index-play" />
          </>
        )}
      </button>

      <div className="track-cover-wrap" onClick={() => onPlay(track)}>
        {track.artworkUrl ? (
          <img
            src={track.artworkUrl}
            alt={track.title}
            className="track-cover"
            loading="lazy"
          />
        ) : (
          <div className="track-cover track-cover-placeholder">
            <Music2 size={18} />
          </div>
        )}
      </div>

      <div className="track-main-meta" onClick={() => onPlay(track)}>
        <div className="track-title" title={track.title}>
          {track.title}
        </div>
        <div className="track-artist" title={track.artist}>
          {track.artist}
          {track.album ? ` • ${track.album}` : ''}
        </div>
      </div>

      <div className="track-source-col">
        <SourceBadge source={track.source} compact />
      </div>

      <div className="track-duration">{formatDuration(track.duration)}</div>

      <div className="track-actions">
        <button
          className={`icon-action-btn ${isFavorite ? 'fav-active' : ''}`}
          onClick={() => onToggleFavorite(track)}
          title={isFavorite ? t('Убрать из любимых') : t('В любимые')}
        >
          <Heart size={16} strokeWidth={1.5} fill={isFavorite ? 'currentColor' : 'none'} />
        </button>

        {onStartRadio && (
          <button
            className="icon-action-btn"
            onClick={() => onStartRadio(track)}
            title={t('Включить радио (похожие треки)')}
          >
            <Radio size={16} strokeWidth={1.5} />
          </button>
        )}

        {onRepostTrack && (
          <button
            className="icon-action-btn"
            onClick={() => onRepostTrack(track)}
            title={t('Репостнуть трек в свой профиль')}
          >
            <Repeat2 size={16} strokeWidth={1.5} />
          </button>
        )}

        <button
          className="icon-action-btn"
          onClick={() => onAddToQueue(track)}
          title={t('Добавить в очередь')}
        >
          <ListPlus size={16} strokeWidth={1.5} />
        </button>

        <AddToPlaylistButton
          track={track}
          playlists={playlists}
          onAddToPlaylist={onAddToPlaylist}
          onCreatePlaylist={onCreatePlaylist}
        />

        {onRemoveFromCurrentPlaylist && (
          <button
            className="icon-action-btn danger-hover"
            onClick={() => onRemoveFromCurrentPlaylist(track.id)}
            title={t('Удалить из плейлиста')}
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>
    </div>
  );
});
