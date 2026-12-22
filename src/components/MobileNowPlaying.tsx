import React, { useMemo } from 'react';
import {
  ChevronDown,
  Heart,
  ListMusic,
  Loader2,
  Mic2,
  Music2,
  Pause,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import type { RepeatMode, UnifiedTrack } from '../../electron/types';
import { formatDuration, SOURCE_META } from './SourceBadge';
import { useI18n } from '../i18n';

interface MobileNowPlayingProps {
  track: UnifiedTrack;
  isPlaying: boolean;
  isLoadingStream: boolean;
  isFavorite: boolean;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (sec: number) => void;
  onToggleFavorite: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onOpenLyrics: () => void;
  onOpenQueue: () => void;
  onStartRadio: () => void;
}

function buildTrackWaveform(seedStr: string, count = 48): number[] {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const raw = ((h >>> 0) % 1000) / 1000;
    // Organic SoundCloud-like envelope: slightly quieter at intro/outro, punchy in the middle
    const pos = i / (count - 1);
    const env = 0.45 + 0.55 * Math.sin(pos * Math.PI);
    bars.push(Math.max(0.16, Math.min(1, (0.28 + raw * 0.72) * env)));
  }
  return bars;
}

export const MobileNowPlaying: React.FC<MobileNowPlayingProps> = ({
  track,
  isPlaying,
  isLoadingStream,
  isFavorite,
  currentTime,
  duration,
  shuffle,
  repeatMode,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleFavorite,
  onToggleShuffle,
  onCycleRepeat,
  onOpenLyrics,
  onOpenQueue,
  onStartRadio,
}) => {
  const { t } = useI18n();
  const safeDuration = duration > 0 ? duration : track.duration || 1;
  const progress = Math.max(0, Math.min(1, currentTime / safeDuration));
  const bars = useMemo(() => buildTrackWaveform(track.id + track.title, 48), [track.id, track.title]);

  const handleWaveformClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * safeDuration);
  };

  return (
    <div className="sc-now-playing" role="dialog" aria-label={t('Сейчас играет')}>
      {/* Dynamic blurred artwork backdrop */}
      {track.artworkUrl && (
        <div
          className="sc-np-backdrop"
          style={{ backgroundImage: `url(${track.artworkUrl})` }}
        />
      )}
      <div className="sc-np-scrim" />

      <div className="sc-np-inner">
        {/* Top Header */}
        <header className="sc-np-header">
          <button type="button" className="sc-np-icon-btn" onClick={onClose} title={t('Свернуть')}>
            <ChevronDown size={24} />
          </button>
          <div className="sc-np-source-pill">
            <span className={`sc-np-dot source-${track.source}`} />
            <span>{t(SOURCE_META[track.source].label)}</span>
          </div>
          <button
            type="button"
            className="sc-np-icon-btn"
            onClick={() => {
              onClose();
              onOpenQueue();
            }}
            title={t('Очередь')}
          >
            <ListMusic size={21} />
          </button>
        </header>

        {/* Big Floating Artwork */}
        <div className="sc-np-art-wrap">
          <div className={`sc-np-art-card ${isPlaying ? 'playing' : ''}`}>
            {track.artworkUrl ? (
              <img src={track.artworkUrl} alt={track.title} className="sc-np-art-img" />
            ) : (
              <div className="sc-np-art-placeholder">
                <Music2 size={56} />
              </div>
            )}
          </div>
        </div>

        {/* Title + Artist + Like */}
        <div className="sc-np-meta-row">
          <div className="sc-np-meta-text">
            <div className="sc-np-title">{track.title}</div>
            <div className="sc-np-artist">{track.artist}</div>
          </div>
          <button
            type="button"
            className={`sc-np-like-btn ${isFavorite ? 'active' : ''}`}
            onClick={onToggleFavorite}
            title={isFavorite ? t('Убрать из любимых') : t('В любимые')}
          >
            <Heart size={24} fill={isFavorite ? 'currentColor' : 'none'} />
          </button>
        </div>

        {/* SoundCloud-style Interactive Waveform Scrubber */}
        <div className="sc-np-wave-section">
          <div
            className="sc-np-waveform"
            onClick={handleWaveformClick}
            role="slider"
            aria-valuemin={0}
            aria-valuemax={Math.round(safeDuration)}
            aria-valuenow={Math.round(currentTime)}
          >
            {bars.map((h, i) => {
              const barPos = (i + 0.5) / bars.length;
              const played = barPos <= progress;
              return (
                <div
                  key={i}
                  className={`sc-np-wave-bar ${played ? 'played' : ''}`}
                  style={{ height: `${Math.round(h * 100)}%` }}
                />
              );
            })}
          </div>
          <div className="sc-np-times">
            <span>{formatDuration(currentTime)}</span>
            <span>{formatDuration(safeDuration)}</span>
          </div>
        </div>

        {/* Primary Transport Controls */}
        <div className="sc-np-controls">
          <button
            type="button"
            className={`sc-np-ctrl ${shuffle ? 'active' : ''}`}
            onClick={onToggleShuffle}
            title={t('Перемешать')}
          >
            <Shuffle size={20} />
          </button>
          <button type="button" className="sc-np-ctrl" onClick={onPrev} title={t('Предыдущий')}>
            <SkipBack size={28} fill="currentColor" />
          </button>
          <button
            type="button"
            className="sc-np-play-btn"
            onClick={onTogglePlay}
            title={isPlaying ? t('Пауза') : t('Воспроизвести')}
          >
            {isLoadingStream ? (
              <Loader2 size={30} className="spin" />
            ) : isPlaying ? (
              <Pause size={30} fill="currentColor" />
            ) : (
              <Play size={30} fill="currentColor" style={{ marginLeft: 3 }} />
            )}
          </button>
          <button type="button" className="sc-np-ctrl" onClick={onNext} title={t('Следующий')}>
            <SkipForward size={28} fill="currentColor" />
          </button>
          <button
            type="button"
            className={`sc-np-ctrl ${repeatMode !== 'off' ? 'active' : ''}`}
            onClick={onCycleRepeat}
            title={t('Повтор')}
          >
            {repeatMode === 'one' ? <Repeat1 size={20} /> : <Repeat size={20} />}
          </button>
        </div>

        {/* Bottom Quick Actions */}
        <div className="sc-np-footer-actions">
          <button
            type="button"
            className="sc-np-pill-btn"
            onClick={() => {
              onClose();
              onOpenLyrics();
            }}
          >
            <Mic2 size={16} />
            <span>{t('Текст')}</span>
          </button>
          <button
            type="button"
            className="sc-np-pill-btn"
            onClick={() => {
              onStartRadio();
              onClose();
            }}
          >
            <Radio size={16} />
            <span>{t('Радио')}</span>
          </button>
          <button
            type="button"
            className="sc-np-pill-btn"
            onClick={() => {
              onClose();
              onOpenQueue();
            }}
          >
            <ListMusic size={16} />
            <span>{t('Очередь')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
