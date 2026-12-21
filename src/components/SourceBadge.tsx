import React from 'react';
import type { MusicSource } from '../../electron/types';
import { useI18n } from '../i18n';

export const SOURCE_META: Record<
  MusicSource | 'local',
  { label: string; short: string; color: string; bg: string }
> = {
  ytmusic: {
    label: 'YouTube Music',
    short: 'YT Music',
    color: '#ff4d6d',
    bg: 'rgba(255, 0, 51, 0.16)',
  },
  spotify: {
    label: 'Spotify',
    short: 'Spotify',
    color: '#1ed760',
    bg: 'rgba(30, 215, 96, 0.16)',
  },
  soundcloud: {
    label: 'SoundCloud',
    short: 'SoundCloud',
    color: '#ff6b1a',
    bg: 'rgba(255, 85, 0, 0.17)',
  },
  local: {
    label: 'Микс-плейлист',
    short: 'Микс',
    color: '#60a5fa',
    bg: 'rgba(96, 165, 250, 0.16)',
  },
};

export function formatDuration(seconds?: number): string {
  if (!seconds || seconds <= 0 || !Number.isFinite(seconds)) return '—:—';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export const SourceBadge: React.FC<{
  source: MusicSource | 'local';
  compact?: boolean;
}> = ({ source, compact }) => {
  const { t } = useI18n();
  const meta = SOURCE_META[source];
  return (
    <span
      className="source-badge"
      style={{
        color: meta.color,
        backgroundColor: meta.bg,
        borderColor: `${meta.color}40`,
      }}
    >
      <span className="source-dot" style={{ backgroundColor: meta.color }} />
      {t(compact ? meta.short : meta.label)}
    </span>
  );
};
