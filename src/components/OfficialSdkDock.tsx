import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';
import type { UnifiedTrack } from '../../electron/types';
import { useI18n } from '../i18n';

export interface OfficialSdkHandle {
  loadTrack: (
    track: UnifiedTrack,
    opts?: { autoPlay?: boolean; initialPosition?: number; volume?: number; rate?: number }
  ) => void;
  play: () => void;
  pause: () => void;
  seek: (sec: number) => void;
  setVolume: (vol01: number) => void;
  setRate: (rate: number) => void;
  stop: () => void;
}

interface OfficialSdkDockProps {
  enabled: boolean;
  streamPort: number;
  currentTrack: UnifiedTrack | null;
  onTimeUpdate: (currentTime: number, duration: number) => void;
  onPlayStateChange: (isPlaying: boolean) => void;
  onEnded: () => void;
  onNext?: () => void;
  onPrev?: () => void;
  onError: (msg: string, code?: number) => void;
}

function extractYoutubeVideoId(track: UnifiedTrack): string | null {
  if (track.source === 'ytmusic') {
    if (track.sourceId && /^[a-zA-Z0-9_-]{11}$/.test(track.sourceId)) return track.sourceId;
    const m = /(?:v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/.exec(track.externalUrl || '');
    if (m) return m[1];
  }
  return null;
}

function extractSpotifyTrackId(track: UnifiedTrack): string | null {
  if (track.source !== 'spotify') return null;
  if (track.sourceId) return track.sourceId;
  const m = /track\/([a-zA-Z0-9]+)/.exec(track.externalUrl || '');
  return m ? m[1] : null;
}

export const OfficialSdkDock = forwardRef<OfficialSdkHandle, OfficialSdkDockProps>(
  ({ enabled, streamPort, currentTrack, onTimeUpdate, onPlayStateChange, onEnded, onNext, onPrev, onError }, ref) => {
    const { t } = useI18n();
    const ytFrameRef = useRef<HTMLIFrameElement | null>(null);
    const scFrameRef = useRef<HTMLIFrameElement | null>(null);
    const activeProviderRef = useRef<'ytmusic' | 'soundcloud' | 'spotify' | null>(null);
    const [activeProvider, setActiveProvider] = useState<'ytmusic' | 'soundcloud' | 'spotify' | null>(null);
    const [spotifyEmbedId, setSpotifyEmbedId] = useState<string | null>(null);
    const [minimized, setMinimized] = useState(false);
    const callbacksRef = useRef({ onTimeUpdate, onPlayStateChange, onEnded, onNext, onPrev, onError });
    callbacksRef.current = { onTimeUpdate, onPlayStateChange, onEnded, onNext, onPrev, onError };

    const postToYt = (payload: Record<string, unknown>) => {
      ytFrameRef.current?.contentWindow?.postMessage(payload, '*');
    };

    const postToSc = (payload: Record<string, unknown>) => {
      scFrameRef.current?.contentWindow?.postMessage(payload, '*');
    };

    useEffect(() => {
      if (!enabled) {
        postToYt({ cmd: 'pause' });
        postToSc({ cmd: 'pause' });
        activeProviderRef.current = null;
        setActiveProvider(null);
        setSpotifyEmbedId(null);
        return;
      }

      const onMessage = (e: MessageEvent) => {
        const d = e.data;
        if (!d || typeof d !== 'object' || d.channel !== 'syncline_sdk') return;
        if (d.provider !== activeProviderRef.current) return;

        if (d.event === 'state') {
          if (typeof d.isPlaying === 'boolean') {
            callbacksRef.current.onPlayStateChange(d.isPlaying);
          }
          if (typeof d.currentTime === 'number' && typeof d.duration === 'number') {
            callbacksRef.current.onTimeUpdate(d.currentTime, d.duration);
          }
        } else if (d.event === 'ended') {
          callbacksRef.current.onEnded();
        } else if (d.event === 'next') {
          callbacksRef.current.onNext?.();
        } else if (d.event === 'prev') {
          callbacksRef.current.onPrev?.();
        } else if (d.event === 'error') {
          callbacksRef.current.onError(
            String(d.message || t('Ошибка официального плеера')),
            typeof d.code === 'number' ? d.code : undefined
          );
        }
      };

      window.addEventListener('message', onMessage);
      return () => window.removeEventListener('message', onMessage);
    }, [enabled]);

    useImperativeHandle(ref, () => ({
      loadTrack(track, opts) {
        const vol = Math.round(Math.max(0, Math.min(1, opts?.volume ?? 0.8)) * 100);
        const autoPlay = opts?.autoPlay !== false;
        const startSec = opts?.initialPosition || 0;
        const rate = opts?.rate || 1;

        if (track.source === 'ytmusic') {
          const videoId = extractYoutubeVideoId(track);
          if (!videoId) {
            onError(t('Не удалось определить ID видео YouTube'));
            return;
          }
          postToSc({ cmd: 'pause' });
          setSpotifyEmbedId(null);
          activeProviderRef.current = 'ytmusic';
          setActiveProvider('ytmusic');
          postToYt({
            cmd: 'load',
            videoId,
            autoPlay,
            startSec,
            volume: vol,
            rate,
            title: track.title,
            artist: track.artist,
            artwork: track.artworkUrl || '',
          });
        } else if (track.source === 'soundcloud') {
          postToYt({ cmd: 'pause' });
          setSpotifyEmbedId(null);
          activeProviderRef.current = 'soundcloud';
          setActiveProvider('soundcloud');
          postToSc({
            cmd: 'load',
            url: track.externalUrl,
            autoPlay,
            startSec,
            volume: vol,
            title: track.title,
            artist: track.artist,
            artwork: track.artworkUrl || '',
          });
        } else if (track.source === 'spotify') {
          postToYt({ cmd: 'pause' });
          postToSc({ cmd: 'pause' });
          const spId = extractSpotifyTrackId(track);
          activeProviderRef.current = 'spotify';
          setActiveProvider('spotify');
          setSpotifyEmbedId(spId);
          onPlayStateChange(false);
        }
      },
      play() {
        if (activeProviderRef.current === 'ytmusic') postToYt({ cmd: 'play' });
        else if (activeProviderRef.current === 'soundcloud') postToSc({ cmd: 'play' });
      },
      pause() {
        if (activeProviderRef.current === 'ytmusic') postToYt({ cmd: 'pause' });
        else if (activeProviderRef.current === 'soundcloud') postToSc({ cmd: 'pause' });
      },
      seek(sec: number) {
        if (activeProviderRef.current === 'ytmusic') postToYt({ cmd: 'seek', sec });
        else if (activeProviderRef.current === 'soundcloud') postToSc({ cmd: 'seek', sec });
      },
      setVolume(vol01: number) {
        const vol = Math.round(Math.max(0, Math.min(1, vol01)) * 100);
        postToYt({ cmd: 'volume', volume: vol });
        postToSc({ cmd: 'volume', volume: vol });
      },
      setRate(rate: number) {
        postToYt({ cmd: 'rate', rate });
      },
      stop() {
        postToYt({ cmd: 'pause' });
        postToSc({ cmd: 'pause' });
        activeProviderRef.current = null;
        setActiveProvider(null);
        setSpotifyEmbedId(null);
      },
    }));

    if (!enabled || !streamPort) return null;

    const base =
      streamPort < 0
        ? 'https://syncwave-d99a41b53d61.herokuapp.com'
        : `http://127.0.0.1:${streamPort}`;
    // YouTube API ToS requires the YouTube player to remain visible (>= 200x200px) while playing
    const visible = Boolean(activeProvider && currentTrack);
    const isYt = activeProvider === 'ytmusic';

    return (
      <div
        className={`official-sdk-dock ${visible ? 'visible' : ''} ${!isYt && minimized ? 'minimized' : ''}`}
        aria-label={t('Официальный плеер')}
      >
        <div className="official-sdk-header">
          <span className="official-sdk-badge">
            <ShieldCheck size={13} />
            {activeProvider === 'ytmusic'
              ? 'YouTube Official Player'
              : activeProvider === 'soundcloud'
              ? 'SoundCloud Widget'
              : 'Spotify Embed'}
          </span>
          {!isYt && (
            <button
              type="button"
              className="official-sdk-min-btn"
              onClick={() => setMinimized((m) => !m)}
              title={minimized ? t('Развернуть плеер') : t('Свернуть')}
            >
              {minimized ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          )}
        </div>

        <div className={`official-sdk-body ${isYt ? 'yt-tos-size' : ''}`}>
          <iframe
            ref={ytFrameRef}
            src={`${base}/sdk/youtube.html`}
            title="YouTube Official Player"
            allow="autoplay; encrypted-media; picture-in-picture"
            className="official-sdk-frame"
            style={{
              display: activeProvider === 'ytmusic' ? 'block' : 'none',
            }}
          />

          <iframe
            ref={scFrameRef}
            src={`${base}/sdk/soundcloud.html`}
            title="SoundCloud Official Widget"
            allow="autoplay; encrypted-media"
            className="official-sdk-frame"
            style={{
              display: activeProvider === 'soundcloud' ? 'block' : 'none',
            }}
          />

          {activeProvider === 'spotify' && spotifyEmbedId && (
            <iframe
              src={`https://open.spotify.com/embed/track/${encodeURIComponent(spotifyEmbedId)}?utm_source=generator&theme=0`}
              title="Spotify Official Embed"
              allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
              className="official-sdk-frame"
            />
          )}
        </div>
      </div>
    );
  }
);
