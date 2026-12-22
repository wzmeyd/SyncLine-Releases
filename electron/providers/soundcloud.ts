import { UnifiedTrack } from '../types';
import { DirectStreamInfo, execYtDlp } from './ytdlp';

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


const SC_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Import tracks from any public SoundCloud URL (profile, /likes, /tracks, playlist/set, or track)
 * purely via SoundCloud public API v2 — works on Windows, macOS, and Linux with zero yt-dlp.
 */
export async function importSoundCloudUrl(
  rawUrl: string,
  maxTracks = 200
): Promise<{ name: string; coverUrl?: string; tracks: UnifiedTrack[] }> {
  const clientId = await getSoundCloudClientId();
  if (!clientId) {
    throw new Error('SoundCloud API временно недоступен');
  }

  // Normalize /likes or /tracks profile subpaths to the user profile URL for /resolve
  const parsed = new URL(rawUrl.trim());
  const parts = parsed.pathname.split('/').filter(Boolean);
  const wantsLikes = parts.length >= 2 && parts[1].toLowerCase() === 'likes';
  const wantsUserTracks = parts.length >= 2 && parts[1].toLowerCase() === 'tracks';
  const resolveTarget =
    wantsLikes || wantsUserTracks ? `https://soundcloud.com/${parts[0]}` : rawUrl.trim();

  const resolveUrl = new URL('https://api-v2.soundcloud.com/resolve');
  resolveUrl.searchParams.set('url', resolveTarget);
  resolveUrl.searchParams.set('client_id', clientId);

  const res = await fetch(resolveUrl.toString(), { headers: { 'User-Agent': SC_UA } });
  if (!res.ok) {
    throw new Error('Не удалось открыть ссылку SoundCloud — проверьте, что профиль или плейлист публичный');
  }
  const obj: any = await res.json();

  // Case 1: User profile -> fetch likes first (or uploaded tracks if none)
  if (obj?.kind === 'user' && obj.id) {
    const userName = String(obj.username || parts[0] || 'SoundCloud');
    const coverUrl = upgradeScArtwork(obj.avatar_url);
    const tracks: UnifiedTrack[] = [];
    const seen = new Set<string>();

    const fetchCollection = async (endpoint: string, extractTrack: (item: any) => any) => {
      let nextUrl: string | null = `${endpoint}?limit=50&client_id=${encodeURIComponent(clientId)}`;
      let pages = 0;
      while (nextUrl && tracks.length < maxTracks && pages < 5) {
        pages++;
        const r = await fetch(nextUrl, { headers: { 'User-Agent': SC_UA } });
        if (!r.ok) break;
        const d: any = await r.json();
        const col: any[] = Array.isArray(d?.collection) ? d.collection : [];
        for (const item of col) {
          const mapped = mapScApiTrack(extractTrack(item));
          if (mapped && !seen.has(mapped.id)) {
            seen.add(mapped.id);
            tracks.push(mapped);
            if (tracks.length >= maxTracks) break;
          }
        }
        if (d?.next_href && tracks.length < maxTracks) {
          const nh = new URL(d.next_href);
          if (!nh.searchParams.has('client_id')) nh.searchParams.set('client_id', clientId);
          nextUrl = nh.toString();
        } else {
          nextUrl = null;
        }
      }
    };

    if (wantsUserTracks) {
      await fetchCollection(`https://api-v2.soundcloud.com/users/${obj.id}/tracks`, (it) => it);
      if (tracks.length === 0) {
        await fetchCollection(`https://api-v2.soundcloud.com/users/${obj.id}/likes`, (it) => it?.track);
      }
    } else {
      await fetchCollection(`https://api-v2.soundcloud.com/users/${obj.id}/likes`, (it) => it?.track);
      if (tracks.length === 0) {
        await fetchCollection(`https://api-v2.soundcloud.com/users/${obj.id}/tracks`, (it) => it);
      }
    }

    return { name: userName, coverUrl, tracks };
  }

  // Case 2: Playlist / Set (hydrate stub track IDs if SoundCloud omits metadata after track #5)
  if (obj?.kind === 'playlist' && Array.isArray(obj.tracks)) {
    const fullItems: any[] = [];
    const missingIds: number[] = [];
    for (const t of obj.tracks.slice(0, maxTracks)) {
      if (t && t.title && t.permalink_url) fullItems.push(t);
      else if (t && typeof t.id === 'number') missingIds.push(t.id);
    }

    for (let i = 0; i < missingIds.length; i += 40) {
      const batch = missingIds.slice(i, i + 40);
      const tUrl = `https://api-v2.soundcloud.com/tracks?ids=${batch.join(',')}&client_id=${encodeURIComponent(clientId)}`;
      try {
        const tr = await fetch(tUrl, { headers: { 'User-Agent': SC_UA } });
        if (tr.ok) {
          const arr: any = await tr.json();
          if (Array.isArray(arr)) fullItems.push(...arr);
        }
      } catch {
        // ignore batch failure
      }
    }

    const tracks = fullItems.map(mapScApiTrack).filter((t): t is UnifiedTrack => Boolean(t));
    return {
      name: String(obj.title || 'SoundCloud Playlist'),
      coverUrl: upgradeScArtwork(obj.artwork_url) || tracks[0]?.artworkUrl,
      tracks,
    };
  }

  // Case 3: Single track
  if (obj?.kind === 'track') {
    const mapped = mapScApiTrack(obj);
    return {
      name: mapped?.title || 'SoundCloud Track',
      coverUrl: mapped?.artworkUrl,
      tracks: mapped ? [mapped] : [],
    };
  }

  return { name: 'SoundCloud', tracks: [] };
}

/**
 * Fast pure-HTTPS SoundCloud audio stream resolver (~100ms vs ~2s via yt-dlp).
 * Prefers progressive MP3 (instant HTTP Range seeking), falls back to HLS.
 */
export async function resolveSoundCloudDirectStream(
  permalinkUrl: string
): Promise<DirectStreamInfo | null> {
  try {
    const clientId = await getSoundCloudClientId();
    if (!clientId) return null;

    const resolveUrl = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(
      permalinkUrl
    )}&client_id=${encodeURIComponent(clientId)}`;
    const res = await fetch(resolveUrl, {
      headers: { 'User-Agent': SC_UA },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const track: any = await res.json();
    // Skip 30-second Go+ preview snips so fallback chain automatically resolves the full track
    if (track?.policy === 'SNIP' || track?.policy === 'BLOCK') {
      throw new Error('SC_SNIP_PREVIEW');
    }
    const transcodings: any[] = Array.isArray(track?.media?.transcodings)
      ? track.media.transcodings
      : [];
    if (transcodings.length === 0) return null;

    // Prefer non-snipped unencrypted MP3/Opus (skip FairPlay/Widevine DRM cbcs aac_160k streams!)
    const fullTranscodings = transcodings.filter(
      (tr) =>
        !tr?.snipped &&
        (tr?.format?.protocol === 'progressive' ||
          String(tr?.preset || '').startsWith('mp3') ||
          String(tr?.preset || '').startsWith('opus'))
    );
    if (fullTranscodings.length === 0) {
      return null;
    }
    const chosen =
      fullTranscodings.find(
        (tr) => tr?.format?.protocol === 'progressive' && tr?.format?.mime_type?.includes('mpeg')
      ) ||
      fullTranscodings.find((tr) => tr?.format?.protocol === 'progressive') ||
      fullTranscodings.find(
        (tr) => tr?.format?.protocol === 'hls' && tr?.format?.mime_type?.includes('mpeg')
      ) ||
      fullTranscodings[0];

    if (!chosen?.url) return null;

    const sep = chosen.url.includes('?') ? '&' : '?';
    const mediaRes = await fetch(
      `${chosen.url}${sep}client_id=${encodeURIComponent(clientId)}`,
      {
        headers: { 'User-Agent': SC_UA },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!mediaRes.ok) return null;
    const mediaJson: any = await mediaRes.json();
    if (!mediaJson?.url) return null;

    const isProgressive = chosen?.format?.protocol === 'progressive';
    const isOgg = String(chosen?.format?.mime_type || '').includes('ogg');
    return {
      url: String(mediaJson.url),
      httpHeaders: { 'User-Agent': SC_UA },
      protocol: isProgressive ? 'https' : 'm3u8_native',
      ext: isOgg ? 'ogg' : 'mp3',
      duration: typeof track?.duration === 'number' ? Math.round(track.duration / 1000) : undefined,
    };
  } catch (err) {
    if (err instanceof Error && err.message === 'SC_SNIP_PREVIEW') throw err;
    return null;
  }
}
