import { UnifiedTrack } from '../types';
import { execYtDlp } from './ytdlp';

let cachedClientId: string | null = null;
let cachedAt = 0;

export async function getSoundCloudClientId(): Promise<string | null> {
  if (cachedClientId && Date.now() - cachedAt < 1000 * 60 * 60 * 6) {
    return cachedClientId;
  }

  try {
    const homeRes = await fetch('https://soundcloud.com', {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
    });
    if (!homeRes.ok) return null;
    const html = await homeRes.text();
    const scriptUrls = Array.from(
      html.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)
    ).map((m) => m[1]);

    // Usually client_id is in one of the last 3 bundle chunks
    for (let i = scriptUrls.length - 1; i >= Math.max(0, scriptUrls.length - 5); i--) {
      const jsRes = await fetch(scriptUrls[i]);
      if (!jsRes.ok) continue;
      const jsText = await jsRes.text();
      const match = jsText.match(/client_id\s*:\s*"([a-zA-Z0-9]{32})"/);
      if (match?.[1]) {
        cachedClientId = match[1];
        cachedAt = Date.now();
        return cachedClientId;
      }
    }
  } catch {
    // Ignore and fallback
  }
  return null;
}

function upgradeScArtwork(url?: string | null): string | undefined {
  if (!url) return undefined;
  return url.replace('-large.', '-t500x500.');
}

function mapScApiTrack(item: any): UnifiedTrack | null {
  if (!item || !item.id || !item.permalink_url) return null;
  return {
    id: `soundcloud:${item.id}`,
    source: 'soundcloud',
    sourceId: String(item.id),
    title: item.title || 'SoundCloud Track',
    artist: item.publisher_metadata?.artist || item.user?.username || 'SoundCloud Artist',
    album: item.publisher_metadata?.album_title || undefined,
    duration: typeof item.duration === 'number' ? Math.round(item.duration / 1000) : 0,
    artworkUrl: upgradeScArtwork(item.artwork_url || item.user?.avatar_url),
    externalUrl: item.permalink_url,
    streamTargetUrl: item.permalink_url,
  };
}

/** "Related tracks" — SoundCloud's own station algorithm for a given track */
export async function getSoundCloudRelated(trackId: string, limit = 20): Promise<UnifiedTrack[]> {
  const clientId = await getSoundCloudClientId();
  if (!clientId || !/^\d+$/.test(trackId)) return [];
  const url = new URL(`https://api-v2.soundcloud.com/tracks/${trackId}/related`);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('limit', String(limit));
  const res = await fetch(url.toString(), {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
  });
  if (!res.ok) return [];
  const data: any = await res.json();
  const collection: any[] = Array.isArray(data?.collection) ? data.collection : [];
  return collection
    .map(mapScApiTrack)
    .filter((t): t is UnifiedTrack => Boolean(t))
    // skip 30-second previews (Go+ only tracks)
    .filter((t) => t.duration === 0 || t.duration > 45);
}

export async function searchSoundCloud(query: string, limit = 15): Promise<UnifiedTrack[]> {
  const clientId = await getSoundCloudClientId();

  if (clientId) {
    try {
      const apiUrl = new URL('https://api-v2.soundcloud.com/search/tracks');
      apiUrl.searchParams.set('q', query);
      apiUrl.searchParams.set('client_id', clientId);
      apiUrl.searchParams.set('limit', String(limit));

      const res = await fetch(apiUrl.toString(), {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
      });

      if (res.ok) {
        const data: any = await res.json();
        const collection: any[] = Array.isArray(data?.collection) ? data.collection : [];
        if (collection.length > 0) {
          return collection
            .filter((item) => item && item.id && item.permalink_url)
            .map((item) => ({
              id: `soundcloud:${item.id}`,
              source: 'soundcloud' as const,
              sourceId: String(item.id),
              title: item.title || 'SoundCloud Track',
              artist:
                item.publisher_metadata?.artist ||
                item.user?.username ||
                'SoundCloud Artist',
              album: item.publisher_metadata?.album_title || undefined,
              duration: typeof item.duration === 'number' ? Math.round(item.duration / 1000) : 0,
              artworkUrl: upgradeScArtwork(item.artwork_url || item.user?.avatar_url),
              externalUrl: item.permalink_url,
              streamTargetUrl: item.permalink_url,
            }));
        }
      } else if (res.status === 401 || res.status === 403) {
        cachedClientId = null;
      }
    } catch {
      // Fallback below
    }
  }

  // Fallback to yt-dlp scsearch
  const stdout = await execYtDlp(['--flat-playlist', '-J', `scsearch${limit}:${query}`]);
  const data = JSON.parse(stdout);
  const entries: any[] = Array.isArray(data.entries) ? data.entries : [];

  return entries
    .filter((e) => e && (e.id || e.url))
    .map((e) => {
      const thumbs = Array.isArray(e.thumbnails) ? e.thumbnails : [];
      const rawThumb =
        e.thumbnail || (thumbs.length > 0 ? thumbs[thumbs.length - 1]?.url : undefined);
      const url = e.url || e.webpage_url;
      const sourceId = String(e.id || url);
      return {
        id: `soundcloud:${sourceId}`,
        source: 'soundcloud' as const,
        sourceId,
        title: e.title || 'SoundCloud Track',
        artist: e.uploader || 'SoundCloud Artist',
        duration: typeof e.duration === 'number' ? Math.round(e.duration) : 0,
        artworkUrl: upgradeScArtwork(rawThumb),
        externalUrl: url,
        streamTargetUrl: url,
      };
    });
}
