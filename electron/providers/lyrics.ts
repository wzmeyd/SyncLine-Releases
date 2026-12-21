import { LyricLine, LyricsResult, LyricWord, UnifiedTrack } from '../types';

const lyricsCache = new Map<string, LyricsResult>();

function cleanTitle(raw: string): string {
  return raw
    .replace(/\((official|lyric|audio|music|hd|4k|hq|visualizer|explicit|remastered|radio edit|live)[^)]*\)/gi, '')
    .replace(/\[(official|lyric|audio|music|hd|4k|hq|visualizer|explicit|remastered|video)[^\]]*\]/gi, '')
    .replace(/\(feat\.[^)]*\)/gi, '')
    .replace(/\(ft\.[^)]*\)/gi, '')
    .replace(/\s+-\s+(official|lyric|audio|video).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanArtist(raw: string): string {
  return raw
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*VEVO$/i, '')
    .split(/,|&| и | feat\.| ft\.| x /i)[0]
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;|&#x27;/g, "'");
}

function parseTtmlTime(raw: string): number {
  const s = raw.trim();
  if (!s) return 0;
  if (s.endsWith('ms')) return parseFloat(s) / 1000;
  if (s.endsWith('s')) return parseFloat(s);
  const parts = s.split(':').map((p) => parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0];
}

/** Parse Apple Music TTML word-by-word / syllable-by-syllable lyrics */
export function parseTtml(ttml: string): { lines: LyricLine[]; wordSynced: boolean } {
  const lines: LyricLine[] = [];
  let hasWords = false;

  const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  let pMatch: RegExpExecArray | null;

  while ((pMatch = pRegex.exec(ttml)) !== null) {
    const pAttrs = pMatch[1];
    const pInner = pMatch[2];
    const beginAttr = /\bbegin="([^"]+)"/.exec(pAttrs)?.[1];
    const endAttr = /\bend="([^"]+)"/.exec(pAttrs)?.[1];
    if (!beginAttr) continue;

    const lineStart = parseTtmlTime(beginAttr);
    const lineEnd = endAttr ? parseTtmlTime(endAttr) : undefined;

    // Strip nested background-vocal wrapper tags while keeping text/spans
    const cleanInner = pInner.replace(/<span\b[^>]*ttm:role="x-bg"[^>]*>[\s\S]*?<\/span>/gi, '');

    const words: LyricWord[] = [];
    const spanRegex = /<span\b([^>]*)>([\s\S]*?)<\/span>(\s*)/gi;
    let sMatch: RegExpExecArray | null;

    while ((sMatch = spanRegex.exec(cleanInner)) !== null) {
      const sAttrs = sMatch[1];
      const sBegin = /\bbegin="([^"]+)"/.exec(sAttrs)?.[1];
      const sEnd = /\bend="([^"]+)"/.exec(sAttrs)?.[1];
      const rawText = decodeXmlEntities(sMatch[2].replace(/<[^>]+>/g, ''));
      const trailingSpace = sMatch[3] ? ' ' : '';
      if (!sBegin || !rawText) continue;

      const start = parseTtmlTime(sBegin);
      const end = sEnd ? parseTtmlTime(sEnd) : start + 0.25;
      words.push({
        start,
        end: Math.max(start + 0.04, end),
        text: rawText + trailingSpace,
      });
    }

    if (words.length > 0) {
      hasWords = true;
      // Trim trailing space on final word
      words[words.length - 1].text = words[words.length - 1].text.replace(/\s+$/, '');
      const fullText = words.map((w) => w.text).join('').replace(/\s+/g, ' ').trim();
      if (!fullText) continue;
      lines.push({
        time: words[0].start,
        end: lineEnd ?? words[words.length - 1].end,
        text: fullText,
        words,
      });
    } else {
      const plain = decodeXmlEntities(cleanInner.replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim();
      if (!plain) continue;
      lines.push({
        time: lineStart,
        end: lineEnd,
        text: plain,
      });
    }
  }

  lines.sort((a, b) => a.time - b.time);
  return { lines, wordSynced: hasWords };
}

/** Parse standard LRC and Enhanced LRC (<mm:ss.xx> word-level timestamps) */
export function parseLrc(lrc: string): { lines: LyricLine[]; wordSynced: boolean } {
  const lines: LyricLine[] = [];
  const rawLines = lrc.split(/\r?\n/);
  let hasEnhancedWords = false;

  // Support standard LRC [offset:+/-ms] tag
  let offsetSec = 0;
  for (const row of rawLines) {
    const offMatch = /^\[offset:\s*([+-]?\d+)\s*\]/i.exec(row.trim());
    if (offMatch) {
      offsetSec = parseInt(offMatch[1], 10) / 1000;
      break;
    }
  }

  for (const row of rawLines) {
    const matches = Array.from(row.matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g));
    if (matches.length === 0) continue;
    const body = row.replace(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g, '').trim();
    if (!body) continue;

    // Check for Enhanced LRC inline word timestamps: <00:12.34>word
    const wordMatches = Array.from(
      body.matchAll(/<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>([^<]*)/g)
    );

    const plainText = body
      .replace(/<\d{1,2}:\d{2}(?:\.\d{1,3})?>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!plainText) continue;

    for (const m of matches) {
      const mins = parseInt(m[1], 10);
      const secs = parseInt(m[2], 10);
      const fracStr = m[3] || '0';
      const frac = parseInt(fracStr.padEnd(3, '0'), 10) / 1000;
      const lineTime = Math.max(0, mins * 60 + secs + frac + offsetSec);

      let words: LyricWord[] | undefined;
      if (wordMatches.length >= 2) {
        hasEnhancedWords = true;
        words = [];
        for (let i = 0; i < wordMatches.length; i++) {
          const wm = wordMatches[i];
          const wText = wm[4];
          if (!wText) continue;
          const wStart = Math.max(
            0,
            parseInt(wm[1], 10) * 60 +
              parseInt(wm[2], 10) +
              parseInt((wm[3] || '0').padEnd(3, '0'), 10) / 1000 +
              offsetSec
          );
          let wEnd = wStart + 0.35;
          if (i + 1 < wordMatches.length) {
            const nxt = wordMatches[i + 1];
            wEnd = Math.max(
              wStart + 0.05,
              parseInt(nxt[1], 10) * 60 +
                parseInt(nxt[2], 10) +
                parseInt((nxt[3] || '0').padEnd(3, '0'), 10) / 1000 +
                offsetSec
            );
          }
          words.push({ start: wStart, end: wEnd, text: wText });
        }
      }

      lines.push({
        time: lineTime,
        text: plainText,
        words: words && words.length > 0 ? words : undefined,
      });
    }
  }

  return { lines: lines.sort((a, b) => a.time - b.time), wordSynced: hasEnhancedWords };
}

async function fetchJson(url: string, timeoutMs = 8000): Promise<any | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'UniWave/0.1.0 (https://github.com/uniwave-player)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function fetchLyricsForTrack(
  track: UnifiedTrack,
  opts?: { officialOnly?: boolean }
): Promise<LyricsResult> {
  const cacheKey = `${opts?.officialOnly ? 'official:' : ''}${track.id}`;
  const cached = lyricsCache.get(cacheKey);
  if (cached) return cached;

  let artist = cleanArtist(track.artist);
  let title = cleanTitle(track.title);

  // If YouTube/SoundCloud title has "Artist - Song", split it
  if (title.includes(' - ')) {
    const [left, ...rest] = title.split(' - ');
    if (left.length > 1 && rest.join(' - ').length > 1) {
      artist = cleanArtist(left);
      title = cleanTitle(rest.join(' - '));
    }
  }

  // 1. Try true word-by-word Apple Music TTML lyrics (direct mode only)
  if (!opts?.officialOnly) {
    const ttmlUrl = new URL('https://lyrics-api.boidu.dev/getLyrics');
    ttmlUrl.searchParams.set('s', title);
    ttmlUrl.searchParams.set('a', artist);
    if (track.duration > 0) {
      ttmlUrl.searchParams.set('d', String(Math.round(track.duration)));
    }
    const ttmlData = await fetchJson(ttmlUrl.toString(), 4500);
    if (ttmlData?.ttml && typeof ttmlData.ttml === 'string') {
      const parsedTtml = parseTtml(ttmlData.ttml);
      if (parsedTtml.lines.length > 0) {
        const result: LyricsResult = {
          synced: true,
          wordSynced: parsedTtml.wordSynced,
          lines: parsedTtml.lines,
          source: parsedTtml.wordSynced ? 'Apple TTML (по словам)' : 'Apple TTML',
        };
        lyricsCache.set(cacheKey, result);
        return result;
      }
    }
  }

  // 2. Exact LRCLIB lookup
  const exactUrl = new URL('https://lrclib.net/api/get');
  exactUrl.searchParams.set('artist_name', artist);
  exactUrl.searchParams.set('track_name', title);
  if (track.duration > 0) {
    exactUrl.searchParams.set('duration', String(Math.round(track.duration)));
  }

  let best: any = await fetchJson(exactUrl.toString());

  // 3. Fallback to LRCLIB search whenever exact match is missing OR lacks syncedLyrics!
  if (!best || !best.syncedLyrics) {
    const searchUrl = new URL('https://lrclib.net/api/search');
    searchUrl.searchParams.set('q', `${artist} ${title}`.trim());
    const list: any[] = (await fetchJson(searchUrl.toString())) || [];

    if (Array.isArray(list) && list.length > 0) {
      const scored = list
        .filter((item) => item && (item.syncedLyrics || item.plainLyrics))
        .map((item) => {
          let score = item.syncedLyrics ? 100 : 10;
          if (track.duration > 0 && typeof item.duration === 'number') {
            const diff = Math.abs(track.duration - item.duration);
            if (diff <= 1.5) score += 60;
            else if (diff <= 3.5) score += 40;
            else if (diff <= 8) score += 15;
            else if (diff > 20) score -= 40;
          }
          return { item, score };
        })
        .sort((a, b) => b.score - a.score);

      const candidate = scored[0]?.item || null;
      if (candidate && (candidate.syncedLyrics || !best?.plainLyrics)) {
        best = candidate;
      }
    }
  }

  let result: LyricsResult;
  if (best?.syncedLyrics) {
    const parsed = parseLrc(best.syncedLyrics);
    result = {
      synced: true,
      wordSynced: parsed.wordSynced,
      lines: parsed.lines,
      source: parsed.wordSynced ? 'LRCLIB (по словам)' : 'LRCLIB',
    };
  } else if (best?.plainLyrics) {
    const plainLines: LyricLine[] = String(best.plainLyrics)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((text) => ({ time: -1, text }));
    result = {
      synced: false,
      wordSynced: false,
      lines: plainLines,
      source: 'LRCLIB',
    };
  } else {
    result = {
      synced: false,
      wordSynced: false,
      lines: [],
      source: 'LRCLIB',
    };
  }

  lyricsCache.set(cacheKey, result);
  return result;
}
