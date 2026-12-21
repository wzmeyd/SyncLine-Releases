import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Loader2,
  Mic2,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { LyricsResult, UnifiedTrack } from '../../electron/types';
import { formatDuration, SourceBadge } from './SourceBadge';
import { useI18n } from '../i18n';

interface LyricsOverlayProps {
  track: UnifiedTrack;
  isPlaying: boolean;
  isLoadingStream: boolean;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  volume: number;
  muted: boolean;
  getAnalyser: () => AnalyserNode | null;
  getExactAudioTime: () => number;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onSeek: (time: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
}

export const LyricsOverlay: React.FC<LyricsOverlayProps> = ({
  track,
  isPlaying,
  isLoadingStream,
  currentTime,
  duration,
  shuffle,
  repeatMode,
  volume,
  muted,
  getAnalyser,
  getExactAudioTime,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onToggleShuffle,
  onCycleRepeat,
  onSeek,
  onVolumeChange,
  onToggleMute,
}) => {
  const { t } = useI18n();
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [smoothTime, setSmoothTime] = useState(currentTime);
  const [offsetMs, setOffsetMs] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(`uniwave_lyrics_offset_${track.id}`);
      return saved ? parseInt(saved, 10) || 0 : 0;
    } catch {
      return 0;
    }
  });
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const artworkRef = useRef<HTMLDivElement | null>(null);
  const bgRef = useRef<HTMLDivElement | null>(null);
  const userScrollingUntilRef = useRef(0);
  const getExactTimeRef = useRef(getExactAudioTime);
  const getAnalyserRef = useRef(getAnalyser);
  const propClockRef = useRef({ time: currentTime, at: performance.now() });
  getExactTimeRef.current = getExactAudioTime;
  getAnalyserRef.current = getAnalyser;

  useEffect(() => {
    propClockRef.current = { time: currentTime, at: performance.now() };
    if (!isPlaying) {
      const exact = getExactTimeRef.current();
      setSmoothTime(exact > 0.05 ? exact : currentTime);
    }
  }, [currentTime, isPlaying]);

  // Load saved per-track millisecond sync offset when track changes
  useEffect(() => {
    try {
      const saved = localStorage.getItem(`uniwave_lyrics_offset_${track.id}`);
      setOffsetMs(saved ? parseInt(saved, 10) || 0 : 0);
    } catch {
      setOffsetMs(0);
    }
  }, [track.id]);

  const adjustOffset = (deltaMs: number) => {
    setOffsetMs((prev) => {
      const next = deltaMs === 0 ? 0 : Math.max(-15000, Math.min(15000, prev + deltaMs));
      try {
        if (next === 0) localStorage.removeItem(`uniwave_lyrics_offset_${track.id}`);
        else localStorage.setItem(`uniwave_lyrics_offset_${track.id}`, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    if (!isPlaying) {
      if (stageRef.current) stageRef.current.style.transform = '';
      if (artworkRef.current) artworkRef.current.style.transform = '';
      return;
    }

    let rafId = 0;
    const analyser = getAnalyserRef.current();
    const freqData = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    let slowBaseline = 135;
    let fastBassBaseline = 100;
    let prevBass = 0;
    let shakeIntensity = 0;
    let lastDropAt = 0;
    let beatTarget = 0;
    let beatSmooth = 0;
    let lastBeatAt = 0;
    let floatPhase = 0;
    let smoothEnergy = 0.2;
    let lastFrameAt = performance.now();

    const tick = () => {
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameAt) / 1000));
      lastFrameAt = now;

      // Direct hardware / interpolated SDK clock with guaranteed propClock fallback
      const exact = getExactTimeRef.current();
      const propInterp = propClockRef.current.time + (now - propClockRef.current.at) / 1000;
      setSmoothTime(exact > 0.05 ? exact : propInterp);

      if (analyser && freqData) {
        analyser.getByteFrequencyData(freqData);
        let bassSum = 0;
        const bassBins = 6;
        for (let i = 0; i < bassBins; i++) bassSum += freqData[i];
        const bassAvg = bassSum / bassBins;

        let midSum = 0;
        const midEnd = Math.min(28, freqData.length);
        for (let i = 6; i < midEnd; i++) midSum += freqData[i];
        const midAvg = midSum / Math.max(1, midEnd - 6);

        const rawEnergy = Math.min(1, (bassAvg * 0.6 + midAvg * 0.4) / 220);
        smoothEnergy = smoothEnergy * 0.96 + rawEnergy * 0.04;

        const bassJump = bassAvg - prevBass;
        prevBass = bassAvg;

        // Soft musical beat detector (smooth breathing pulse, never jarring)
        const isBeat =
          bassAvg > 110 &&
          (bassAvg > fastBassBaseline * 1.1 || bassJump > 12) &&
          now - lastBeatAt > 200;

        if (isBeat) {
          beatTarget = Math.min(1, Math.max(0.4, (bassAvg - 100) / 120));
          lastBeatAt = now;
        }

        // Huge Drop ONLY detector for subtle whole-screen micro-jolt
        const isHugeDrop =
          bassAvg > 210 &&
          bassAvg > slowBaseline * 1.45 &&
          bassJump > 30 &&
          now - lastDropAt > 3000;

        if (isHugeDrop) {
          shakeIntensity = 4.2;
          lastDropAt = now;
        }

        fastBassBaseline = fastBassBaseline * 0.9 + bassAvg * 0.1;
        slowBaseline = slowBaseline * 0.985 + bassAvg * 0.015;
      }

      // Velvet spring easing: smooth attack and silky release (easy on the eyes)
      beatSmooth += (beatTarget - beatSmooth) * 0.18;
      beatTarget *= 0.86;
      if (beatTarget < 0.005) beatTarget = 0;

      // Calm, liquid-smooth floating synced to track vibe + gentle beat breath
      floatPhase += dt * (0.55 + smoothEnergy * 0.75);
      const floatX = Math.cos(floatPhase * 0.65) * (1.8 + smoothEnergy * 1.6);
      const floatY = Math.sin(floatPhase) * (3.2 + smoothEnergy * 2.2) - beatSmooth * 2.4;
      const tiltDeg = Math.sin(floatPhase * 0.48) * (0.45 + smoothEnergy * 0.55);
      const coverScale = 1 + beatSmooth * 0.024 + shakeIntensity * 0.003;

      if (artworkRef.current) {
        artworkRef.current.style.transform = `translate3d(${floatX.toFixed(2)}px, ${floatY.toFixed(2)}px, 0) rotate(${tiltDeg.toFixed(2)}deg) scale(${coverScale.toFixed(4)})`;
      }

      if (shakeIntensity > 0.1) {
        const dx = (Math.random() * 2 - 1) * shakeIntensity;
        const dy = (Math.random() * 2 - 1) * shakeIntensity;
        if (stageRef.current) {
          stageRef.current.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`;
        }
        shakeIntensity *= 0.82;
      } else if (shakeIntensity > 0) {
        shakeIntensity = 0;
        if (stageRef.current) stageRef.current.style.transform = '';
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      if (stageRef.current) stageRef.current.style.transform = '';
      if (artworkRef.current) artworkRef.current.style.transform = '';
      if (bgRef.current) bgRef.current.style.filter = '';
    };
  }, [isPlaying]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLyrics(null);
    setSmoothTime(0);
    propClockRef.current = { time: 0, at: performance.now() };
    userScrollingUntilRef.current = 0;
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
    window.uniwave
      .getLyrics(track)
      .then((res) => {
        if (!cancelled) {
          setLyrics(res);
          requestAnimationFrame(() => {
            if (scrollRef.current) scrollRef.current.scrollTop = 0;
          });
        }
      })
      .catch(() => {
        if (!cancelled) setLyrics({ synced: false, lines: [], source: 'LRCLIB' });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [track.id]);

  // ESC closes overlay; [ / ] fine-tunes sync by ±50ms
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === '[') adjustOffset(-50);
      else if (e.key === ']') adjustOffset(50);
      else if (e.key === '\\') adjustOffset(0);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, track.id]);

  const effectiveTime = Math.max(0, smoothTime + offsetMs / 1000);

  const activeIndex = useMemo(() => {
    if (!lyrics?.synced || lyrics.lines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (effectiveTime >= lyrics.lines[i].time) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [lyrics, effectiveTime]);

  useEffect(() => {
    if (performance.now() < userScrollingUntilRef.current) return;
    const container = scrollRef.current;
    if (!container) return;
    const lineEl = activeLineRef.current;
    if (activeIndex >= 0 && lineEl) {
      const targetTop =
        lineEl.offsetTop - container.clientHeight / 2 + lineEl.clientHeight / 2;
      container.scrollTo({
        top: Math.max(0, targetTop),
        behavior: 'smooth',
      });
    } else if (activeIndex < 0) {
      container.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [activeIndex, lyrics]);

  // Compute letter-by-letter karaoke sweep progress [0..1] with natural vocal pacing
  const activeLineProgress = useMemo(() => {
    if (!lyrics?.synced || activeIndex < 0) return 1;
    const line = lyrics.lines[activeIndex];
    const start = line.time;
    const nextStart =
      activeIndex + 1 < lyrics.lines.length
        ? lyrics.lines[activeIndex + 1].time
        : Math.max(duration, start + 3.5);
    const rawGap = Math.max(0.45, nextStart - start);
    const charCount = line.text.replace(/\s+/g, '').length;
    // Cap singing duration so letters finish naturally instead of crawling through instrumental pauses
    const naturalVocalSpan = Math.max(0.9, charCount * 0.082);
    const span = Math.min(rawGap * 0.92, Math.max(rawGap * 0.55, naturalVocalSpan));
    return Math.max(0, Math.min(1, (effectiveTime - start) / Math.max(0.35, span)));
  }, [lyrics, activeIndex, effectiveTime, duration]);

  return (
    <div className="lyrics-overlay">
      {/* Blurred Ambient Album Art Background */}
      <div
        ref={bgRef}
        className="lyrics-ambient-bg"
        style={
          track.artworkUrl
            ? { backgroundImage: `url(${track.artworkUrl})` }
            : { background: 'linear-gradient(135deg, #1e1b4b, #312e81, #0f172a)' }
        }
      />
      <div className="lyrics-ambient-scrim" />

      {/* Top Close Button Only */}
      <div className="lyrics-topbar">
        <button className="lyrics-close-btn" onClick={onClose} title={t('Свернуть текст (Esc)')}>
          <ChevronDown size={20} />
        </button>
      </div>

      {/* Main Split Stage */}
      <div ref={stageRef} className="lyrics-stage">
        {/* Left: Artwork & Mini Player */}
        <div className="lyrics-left-col">
          <div ref={artworkRef} className="lyrics-artwork-frame">
            {track.artworkUrl ? (
              <img src={track.artworkUrl} alt={track.title} className="lyrics-artwork-img" />
            ) : (
              <div className="lyrics-artwork-placeholder">
                <Music2 size={64} />
              </div>
            )}
          </div>

          <div className="lyrics-track-header">
            <h2 className="lyrics-track-title">{track.title}</h2>
            <p className="lyrics-track-artist">{track.artist}</p>
            <div style={{ marginTop: 8 }}>
              <SourceBadge source={track.source} compact />
            </div>
          </div>

          <div className="lyrics-seek-wrap">
            <span className="lyrics-time">{formatDuration(currentTime)}</span>
            <input
              type="range"
              className="lyrics-slider"
              min={0}
              max={duration > 0 ? duration : 100}
              step={0.25}
              value={Math.min(currentTime, duration || 100)}
              onChange={(e) => onSeek(Number(e.target.value))}
            />
            <span className="lyrics-time">{formatDuration(duration)}</span>
          </div>

          <div className="lyrics-controls-row">
            <button
              className={`lyrics-ctrl-btn ${shuffle ? 'active' : ''}`}
              onClick={onToggleShuffle}
            >
              <Shuffle size={18} />
            </button>
            <button className="lyrics-ctrl-btn" onClick={onPrev}>
              <SkipBack size={24} />
            </button>
            <button className="lyrics-play-btn" onClick={onTogglePlay}>
              {isLoadingStream ? (
                <Loader2 size={24} className="spin" />
              ) : isPlaying ? (
                <Pause size={24} />
              ) : (
                <Play size={24} style={{ marginLeft: 3 }} />
              )}
            </button>
            <button className="lyrics-ctrl-btn" onClick={onNext}>
              <SkipForward size={24} />
            </button>
            <button
              className={`lyrics-ctrl-btn ${repeatMode !== 'off' ? 'active' : ''}`}
              onClick={onCycleRepeat}
            >
              {repeatMode === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />}
            </button>
          </div>

          <div className="lyrics-volume-row">
            <button className="lyrics-ctrl-btn" onClick={onToggleMute}>
              {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
            </button>
            <input
              type="range"
              className="lyrics-slider"
              min={0}
              max={1}
              step={0.005}
              value={muted ? 0 : volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
            />
          </div>
        </div>

        {/* Right: Synchronized Karaoke Lyrics */}
        <div className="lyrics-right-col">
          {loading ? (
            <div className="lyrics-empty">
              <Loader2 size={36} className="spin" />
              <p>{t('Ищем синхронизированный текст...')}</p>
            </div>
          ) : !lyrics || lyrics.lines.length === 0 ? (
            <div className="lyrics-empty">
              <Mic2 size={46} style={{ opacity: 0.4 }} />
              <h3>{t('Текст для этого трека не найден')}</h3>
              <p>{t('Возможно, это инструментальная композиция, редкий ремикс или сет.')}</p>
            </div>
          ) : (
            <div
              ref={scrollRef}
              className="lyrics-scroll"
              onWheel={() => {
                userScrollingUntilRef.current = performance.now() + 5000;
              }}
              onPointerDown={() => {
                userScrollingUntilRef.current = performance.now() + 5000;
              }}
            >
              <div style={{ height: '20vh', flexShrink: 0 }} />
              {lyrics.lines.map((line, idx) => {
                const isActive = lyrics.synced && idx === activeIndex;
                const isPast = lyrics.synced && activeIndex >= 0 && idx < activeIndex;

                // Phoneme/punctuation weighted character timing for line-level LRC fallback
                let weightedCharPos = 0;
                const chars = isActive && !line.words ? Array.from(line.text) : [];
                if (isActive && !line.words && chars.length > 0) {
                  const weights = chars.map((ch) => {
                    if (/[,;—–…!?]/.test(ch)) return 3.2;
                    if (/\s/.test(ch)) return 0.9;
                    if (/[аеёиоуыэюяієїaeiouy]/i.test(ch)) return 1.35;
                    return 0.75;
                  });
                  const totalW = weights.reduce((a, b) => a + b, 0) || 1;
                  const targetW = activeLineProgress * totalW;
                  let acc = 0;
                  for (let i = 0; i < weights.length; i++) {
                    if (targetW >= acc + weights[i]) {
                      acc += weights[i];
                      weightedCharPos = i + 1;
                    } else {
                      weightedCharPos = i + Math.max(0, (targetW - acc) / weights[i]);
                      break;
                    }
                  }
                }

                return (
                  <button
                    key={`${idx}_${line.time}`}
                    ref={isActive ? activeLineRef : undefined}
                    className={`lyric-line ${isActive ? 'active' : ''} ${isPast ? 'past' : ''} ${
                      !lyrics.synced ? 'plain' : ''
                    }`}
                    onClick={() => {
                      userScrollingUntilRef.current = 0;
                      if (lyrics.synced && line.time >= 0) {
                        onSeek(Math.max(0, line.time));
                      }
                    }}
                  >
                    {isActive && line.words && line.words.length > 0
                      ? line.words.map((w, wIdx) => {
                          const wSpan = Math.max(0.04, w.end - w.start);
                          const wProg = Math.max(
                            0,
                            Math.min(1, (effectiveTime - w.start) / wSpan)
                          );
                          const wChars = Array.from(w.text);
                          const exactWChar = wChars.length * wProg;
                          return (
                            <span key={wIdx}>
                              {wChars.map((ch, cIdx) => {
                                const litAmount = Math.max(0, Math.min(1, exactWChar - cIdx));
                                const alpha = 0.34 + litAmount * 0.66;
                                return (
                                  <span
                                    key={cIdx}
                                    className="lyric-char"
                                    style={{
                                      color: `rgba(255, 255, 255, ${alpha.toFixed(3)})`,
                                      textShadow:
                                        litAmount > 0.5
                                          ? `0 0 ${Math.round(litAmount * 14)}px rgba(255, 255, 255, ${(litAmount * 0.42).toFixed(2)})`
                                          : 'none',
                                    }}
                                  >
                                    {ch}
                                  </span>
                                );
                              })}
                            </span>
                          );
                        })
                      : isActive
                        ? chars.map((ch, cIdx) => {
                            const litAmount = Math.max(0, Math.min(1, weightedCharPos - cIdx));
                            const alpha = 0.34 + litAmount * 0.66;
                            return (
                              <span
                                key={cIdx}
                                className="lyric-char"
                                style={{
                                  color: `rgba(255, 255, 255, ${alpha.toFixed(3)})`,
                                  textShadow:
                                    litAmount > 0.5
                                      ? `0 0 ${Math.round(litAmount * 14)}px rgba(255, 255, 255, ${(litAmount * 0.42).toFixed(2)})`
                                      : 'none',
                                }}
                              >
                                {ch}
                              </span>
                            );
                          })
                        : line.text}
                  </button>
                );
              })}
              <div style={{ height: '28vh', flexShrink: 0 }} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
