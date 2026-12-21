import { UnifiedTrack } from '../types';
import { execYtDlp } from './ytdlp';

function parseDurationText(text?: string): number {
  if (!text) return 0;
  const parts = text.trim().split(':').map((n) => parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function upgradeYtThumb(url?: string): string | undefined {
  if (!url) return undefined;
  return url.replace(/=w\d+-h\d+[^&?]*/, '=w544-h544-l90-rj');
}

function parseIsoDuration(iso?: string): number {
  if (!iso) return 0;
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso);
  if (!m) return 0;
  return (parseInt(m[1] || '0', 10) * 3600) + (parseInt(m[2] || '0', 10) * 60) + parseInt(m[3] || '0', 10);
}

/** 100% Official YouTube Data API v3 search (only embeddable music videos!) */
export async function searchYouTubeOfficialApi(
  query: string,
  apiKey: string,
  limit = 15
): Promise<UnifiedTrack[]> {
  const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
  searchUrl.searchParams.set('part', 'snippet');
  searchUrl.searchParams.set('type', 'video');
  searchUrl.searchParams.set('videoCategoryId', '10'); // Music
  searchUrl.searchParams.set('videoEmbeddable', 'true');
  searchUrl.searchParams.set('maxResults', String(Math.min(25, Math.max(1, limit))));
  searchUrl.searchParams.set('q', query);
  searchUrl.searchParams.set('key', apiKey);

  const res = await fetch(searchUrl.toString(), { signal: AbortSignal.timeout(8000) });
  if (!res.ok) {
    throw new Error(`YouTube Data API v3 HTTP ${res.status}`);
  }
  const data: any = await res.json();
  const items: any[] = Array.isArray(data?.items) ? data.items : [];
  const videoIds = items.map((i) => i?.id?.videoId).filter(Boolean);
  if (!videoIds.length) return [];

  // Batch-fetch durations via official /videos endpoint (1 quota unit)
  const durationMap = new Map<string, number>();
  try {
    const vidUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
    vidUrl.searchParams.set('part', 'contentDetails');
    vidUrl.searchParams.set('id', videoIds.join(','));
    vidUrl.searchParams.set('key', apiKey);
    const vRes = await fetch(vidUrl.toString(), { signal: AbortSignal.timeout(6000) });
    if (vRes.ok) {
      const vData: any = await vRes.json();
      for (const v of vData?.items || []) {
        if (v?.id) durationMap.set(v.id, parseIsoDuration(v?.contentDetails?.duration));
      }
    }
  } catch {
    // Non-critical
  }

  return items
    .map((item): UnifiedTrack | null => {
      const videoId = item?.id?.videoId;
      const sn = item?.snippet;
      if (!videoId || !sn?.title) return null;
      const rawTitle = String(sn.title)
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
      const channel = String(sn.channelTitle || 'YouTube').replace(/\s*-\s*Topic$/i, '');
      const thumb =
        sn?.thumbnails?.high?.url ||
        sn?.thumbnails?.medium?.url ||
        sn?.thumbnails?.default?.url;
      return {
        id: `ytmusic:${videoId}`,
        source: 'ytmusic',
        sourceId: videoId,
        title: rawTitle,
        artist: channel,
        duration: durationMap.get(videoId) || 0,
        artworkUrl: thumb,
        externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
      };
    })
    .filter((t): t is UnifiedTrack => Boolean(t));
}

export async function searchYouTubeMusic(
  query: string,
  limit = 15,
  cookiesBrowser?: string,
  youtubeApiKey?: string
): Promise<UnifiedTrack[]> {
  if (youtubeApiKey && youtubeApiKey.trim()) {
    try {
      const official = await searchYouTubeOfficialApi(query, youtubeApiKey.trim(), limit);
      if (official.length > 0) return official;
    } catch (err) {
      console.warn('[YouTube Data API v3] Fallback:', err);
    }
  }
  try {
    const res = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Origin: 'https://music.youtube.com',
        Referer: 'https://music.youtube.com/',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20241118.01.00',
            hl: 'ru',
            gl: 'US',
          },
        },
        query,
        // Filter: Songs on YouTube Music
        params: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D',
      }),
    });

    if (res.ok) {
      const json: any = await res.json();
      const tabs =
        json?.contents?.tabbedSearchResultsRenderer?.tabs || [];
      const sectionContents =
        tabs[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];

      const tracks: UnifiedTrack[] = [];
      for (const section of sectionContents) {
        const items = section?.musicShelfRenderer?.contents || [];
        for (const item of items) {
          const renderer = item?.musicResponsiveListItemRenderer;
          if (!renderer) continue;

          const videoId =
            renderer?.playlistItemData?.videoId ||
            renderer?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
              ?.playNavigationEndpoint?.watchEndpoint?.videoId;
          if (!videoId) continue;

          const flexCols = renderer?.flexColumns || [];
          const titleRuns =
            flexCols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
          const metaRuns =
            flexCols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];

          const title = titleRuns.map((r: any) => r.text).join('').trim();
          if (!title) continue;

          // Meta runs usually look like: [Artist, " • ", Album, " • ", "3:42"]
          const cleanParts = metaRuns
            .map((r: any) => String(r.text || '').trim())
            .filter((t: string) => t && t !== '•' && t !== '&' && t !== ',');

          let duration = 0;
          const lastPart = cleanParts[cleanParts.length - 1];
          if (lastPart && /^\d+:\d{2}(:\d{2})?$/.test(lastPart)) {
            duration = parseDurationText(lastPart);
            cleanParts.pop();
          }

          const artist = cleanParts[0] || 'YouTube Music';
          const album = cleanParts.length > 1 ? cleanParts[1] : undefined;

          const thumbs =
            renderer?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
          const rawThumb = thumbs.length > 0 ? thumbs[thumbs.length - 1]?.url : undefined;
          const artworkUrl =
            upgradeYtThumb(rawThumb) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

          tracks.push({
            id: `ytmusic:${videoId}`,
            source: 'ytmusic',
            sourceId: videoId,
            title,
            artist,
            album,
            duration,
            artworkUrl,
            externalUrl: `https://music.youtube.com/watch?v=${videoId}`,
            streamTargetUrl: `https://www.youtube.com/watch?v=${videoId}`,
          });

          if (tracks.length >= limit) break;
        }
        if (tracks.length >= limit) break;
      }

      if (tracks.length > 0) {
        return tracks;
      }
    }
  } catch {
    // Fallback to yt-dlp below
  }

  // Fallback via yt-dlp search
  const stdout = await execYtDlp(
    ['--flat-playlist', '-J', `ytsearch${limit}:${query}`],
    cookiesBrowser
  );
  const data = JSON.parse(stdout);
  const entries: any[] = Array.isArray(data.entries) ? data.entries : [];

  return entries
    .filter((e) => e && e.id)
    .map((e) => {
      const thumbs = Array.isArray(e.thumbnails) ? e.thumbnails : [];
      const thumb =
        e.thumbnail ||
        (thumbs.length > 0 ? thumbs[thumbs.length - 1]?.url : undefined) ||
        `https://i.ytimg.com/vi/${e.id}/hqdefault.jpg`;
      return {
        id: `ytmusic:${e.id}`,
        source: 'ytmusic' as const,
        sourceId: String(e.id),
        title: e.title || 'Без названия',
        artist: e.uploader || e.channel || 'YouTube',
        duration: typeof e.duration === 'number' ? Math.round(e.duration) : 0,
        artworkUrl: thumb,
        externalUrl: `https://music.youtube.com/watch?v=${e.id}`,
        streamTargetUrl: `https://www.youtube.com/watch?v=${e.id}`,
      };
    });
}


/**
 * Import tracks from any public YouTube / YouTube Music playlist URL purely via youtubei/v1/browse
 * — works on Windows, macOS, and Linux with zero yt-dlp dependency.
 */
export async function importYouTubePlaylistUrl(
  rawUrl: string,
  maxTracks = 200
): Promise<{ name: string; coverUrl?: string; tracks: UnifiedTrack[] }> {
  const parsed = new URL(rawUrl.trim());
  const listId = parsed.searchParams.get('list');
  if (!listId) {
    throw new Error('Укажите ссылку на плейлист YouTube / YouTube Music (с параметром list=...)');
  }

  const res = await fetch('https://music.youtube.com/youtubei/v1/browse?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent':
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Origin: 'https://music.youtube.com',
    },
    body: JSON.stringify({
      browseId: listId.startsWith('VL') ? listId : `VL${listId}`,
      context: {
        client: {
          clientName: 'WEB_REMIX',
          clientVersion: '1.20241120.01.00',
          hl: 'en',
          gl: 'US',
        },
      },
    }),
  });

  if (!res.ok) {
    throw new Error('Не удалось загрузить плейлист YouTube Music');
  }

  const data: any = await res.json();
  const tracks: UnifiedTrack[] = [];
  const seen = new Set<string>();
  let playlistName = 'YouTube Music Playlist';

  const headerTitle =
    data?.header?.musicDetailHeaderRenderer?.title?.runs?.[0]?.text ||
    data?.header?.musicEditablePlaylistDetailHeaderRenderer?.header?.musicDetailHeaderRenderer?.title?.runs?.[0]?.text ||
    data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer
      ?.contents?.[0]?.musicResponsiveHeaderRenderer?.title?.runs?.[0]?.text;
  if (headerTitle) playlistName = String(headerTitle);

  const parseDur = (s?: string): number => {
    if (!s) return 0;
    const p = s.trim().split(':').map(Number);
    if (p.some((n) => !Number.isFinite(n))) return 0;
    if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
    if (p.length === 2) return p[0] * 60 + p[1];
    return p[0] || 0;
  };

  const walk = (node: any) => {
    if (!node || typeof node !== 'object' || tracks.length >= maxTracks) return;
    if (node.musicResponsiveListItemRenderer) {
      const item = node.musicResponsiveListItemRenderer;
      const vid =
        item.playlistItemData?.videoId ||
        item.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
          ?.playNavigationEndpoint?.watchEndpoint?.videoId;
      if (vid && !seen.has(vid)) {
        seen.add(vid);
        const cols = item.flexColumns || [];
        const title =
          cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text || 'Track';
        const runs2 = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
        const texts = runs2.map((r: any) => r.text).filter((t: string) => t && t !== ' • ');
        const fixedDur =
          item.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs?.[0]?.text;
        const durStr = fixedDur || texts.find((t: string) => /^\d+:\d{2}(:\d{2})?$/.test(t.trim()));
        const artist =
          texts.find((t: string) => t !== durStr && !/^(Song|Video|Single|Album|EP)$/i.test(t.trim())) ||
          'YouTube Music';
        const thumbs = item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
        const artworkUrl =
          thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
        tracks.push({
          id: `ytmusic:${vid}`,
          source: 'ytmusic',
          sourceId: vid,
          title,
          artist,
          duration: parseDur(durStr),
          artworkUrl,
          externalUrl: `https://music.youtube.com/watch?v=${vid}`,
          streamTargetUrl: `https://www.youtube.com/watch?v=${vid}`,
        });
      }
    }
    if (Array.isArray(node)) {
      for (const c of node) walk(c);
    } else {
      for (const v of Object.values(node)) walk(v);
    }
  };

  walk(data);
  return { name: playlistName, coverUrl: tracks[0]?.artworkUrl, tracks };
}
