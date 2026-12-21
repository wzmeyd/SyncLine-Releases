import crypto from 'node:crypto';
import http from 'node:http';
import { shell } from 'electron';
import { SpotifyAuthConfig, UnifiedPlaylist, UnifiedTrack } from '../types';

export const SPOTIFY_REDIRECT_PORT = 43821;
export const SPOTIFY_REDIRECT_URI = `http://127.0.0.1:${SPOTIFY_REDIRECT_PORT}/callback`;

let clientCredsToken: string | null = null;
let clientCredsExpiresAt = 0;

function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function getValidSpotifyToken(
  auth: SpotifyAuthConfig,
  onRefresh?: (updated: SpotifyAuthConfig) => void
): Promise<string | null> {
  // 1. Check user OAuth token
  if (auth.accessToken && auth.expiresAt && Date.now() < auth.expiresAt - 30_000) {
    return auth.accessToken;
  }

  // 2. Refresh user OAuth token via PKCE refresh_token
  if (auth.refreshToken && auth.clientId) {
    try {
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: auth.refreshToken,
        client_id: auth.clientId,
      });

      const res = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });

      if (res.ok) {
        const json: any = await res.json();
        const updated: SpotifyAuthConfig = {
          ...auth,
          accessToken: json.access_token,
          refreshToken: json.refresh_token || auth.refreshToken,
          expiresAt: Date.now() + (json.expires_in || 3600) * 1000,
        };
        onRefresh?.(updated);
        return updated.accessToken!;
      }
    } catch {
      // Fallback to client credentials if available
    }
  }

  // 3. Optional Client Credentials flow (if clientId + clientSecret provided)
  if (auth.clientId && auth.clientSecret) {
    if (clientCredsToken && Date.now() < clientCredsExpiresAt - 30_000) {
      return clientCredsToken;
    }
    const basic = Buffer.from(`${auth.clientId}:${auth.clientSecret}`).toString('base64');
    const res = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    if (res.ok) {
      const json: any = await res.json();
      clientCredsToken = json.access_token;
      clientCredsExpiresAt = Date.now() + (json.expires_in || 3600) * 1000;
      return clientCredsToken;
    }
  }

  return null;
}

export async function startSpotifyPkceLogin(clientId: string): Promise<SpotifyAuthConfig> {
  const cleanClientId = clientId.trim();
  if (!cleanClientId) {
    throw new Error('Укажите Spotify Client ID');
  }

  const codeVerifier = base64UrlEncode(crypto.randomBytes(48));
  const codeChallenge = base64UrlEncode(
    crypto.createHash('sha256').update(codeVerifier).digest()
  );
  const state = base64UrlEncode(crypto.randomBytes(16));

  return new Promise<SpotifyAuthConfig>((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        if (!req.url?.startsWith('/callback')) {
          res.writeHead(404);
          res.end();
          return;
        }

        const fullUrl = new URL(req.url, `http://127.0.0.1:${SPOTIFY_REDIRECT_PORT}`);
        const code = fullUrl.searchParams.get('code');
        const returnedState = fullUrl.searchParams.get('state');
        const error = fullUrl.searchParams.get('error');

        if (error || !code || returnedState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h2>Ошибка авторизации Spotify. Можете закрыть вкладку.</h2>');
          server.close();
          reject(new Error(error || 'Некорректный ответ OAuth от Spotify'));
          return;
        }

        const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: cleanClientId,
            grant_type: 'authorization_code',
            code,
            redirect_uri: SPOTIFY_REDIRECT_URI,
            code_verifier: codeVerifier,
          }).toString(),
        });

        if (!tokenRes.ok) {
          const errText = await tokenRes.text();
          res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h2>Не удалось обменять код на токен Spotify.</h2>');
          server.close();
          reject(new Error(`Spotify token error: ${errText}`));
          return;
        }

        const tokenData: any = await tokenRes.json();

        // Fetch profile
        let userDisplayName = 'Spotify User';
        let userId = '';
        const meRes = await fetch('https://api.spotify.com/v1/me', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        if (meRes.ok) {
          const me: any = await meRes.json();
          userDisplayName = me.display_name || me.id || 'Spotify User';
          userId = me.id || '';
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`
          <html>
            <body style="background:#0b0f17;color:#f8fafc;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
              <div style="text-align:center;padding:32px;border-radius:16px;background:#151c2c;border:1px solid #1ed76044">
                <h2 style="color:#1ed760;margin-top:0">Spotify успешно подключён к UniWave!</h2>
                <p>Аккаунт: <strong>${userDisplayName}</strong>. Теперь можно вернуться в приложение и закрыть эту вкладку.</p>
              </div>
            </body>
          </html>
        `);

        server.close();
        resolve({
          clientId: cleanClientId,
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token,
          expiresAt: Date.now() + (tokenData.expires_in || 3600) * 1000,
          userDisplayName,
          userId,
        });
      } catch (err) {
        server.close();
        reject(err);
      }
    });

    const timeout = setTimeout(() => {
      server.close();
      reject(new Error('Время ожидания входа в Spotify истекло (2 минуты)'));
    }, 120_000);

    server.on('close', () => clearTimeout(timeout));

    server.listen(SPOTIFY_REDIRECT_PORT, '127.0.0.1', () => {
      const authUrl = new URL('https://accounts.spotify.com/authorize');
      authUrl.searchParams.set('client_id', cleanClientId);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('redirect_uri', SPOTIFY_REDIRECT_URI);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('state', state);
      authUrl.searchParams.set(
        'scope',
        'playlist-read-private playlist-read-collaborative user-library-read user-read-private'
      );
      shell.openExternal(authUrl.toString());
    });
  });
}

function mapSpotifyApiTrack(t: any): UnifiedTrack | null {
  if (!t || !t.id || !t.name) return null;
  const artists = Array.isArray(t.artists)
    ? t.artists.map((a: any) => a.name).filter(Boolean).join(', ')
    : 'Spotify Artist';
  const images = Array.isArray(t.album?.images) ? t.album.images : [];
  const artworkUrl = images[0]?.url;

  return {
    id: `spotify:${t.id}`,
    source: 'spotify',
    sourceId: String(t.id),
    title: t.name,
    artist: artists || 'Spotify Artist',
    album: t.album?.name,
    duration: typeof t.duration_ms === 'number' ? Math.round(t.duration_ms / 1000) : 0,
    artworkUrl,
    externalUrl: t.external_urls?.spotify || `https://open.spotify.com/track/${t.id}`,
  };
}

export async function searchSpotify(
  query: string,
  auth: SpotifyAuthConfig,
  onRefresh?: (updated: SpotifyAuthConfig) => void,
  limit = 15
): Promise<UnifiedTrack[]> {
  const token = await getValidSpotifyToken(auth, onRefresh);
  if (!token) {
    throw new Error(
      'SPOTIFY_NOT_CONFIGURED: Для поиска по каталогу Spotify укажите бесплатный Client ID в разделе «Настройки → Аккаунты»'
    );
  }

  const url = new URL('https://api.spotify.com/v1/search');
  url.searchParams.set('q', query);
  url.searchParams.set('type', 'track');
  url.searchParams.set('limit', String(limit));

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    throw new Error(`Ошибка Spotify API (${res.status})`);
  }

  const data: any = await res.json();
  const items: any[] = data?.tracks?.items || [];
  return items.map(mapSpotifyApiTrack).filter((t): t is UnifiedTrack => Boolean(t));
}

export async function syncUserSpotifyPlaylists(
  auth: SpotifyAuthConfig,
  onRefresh?: (updated: SpotifyAuthConfig) => void
): Promise<UnifiedPlaylist[]> {
  const token = await getValidSpotifyToken(auth, onRefresh);
  if (!token || !auth.refreshToken) {
    throw new Error('Сначала войдите в аккаунт Spotify через кнопку «Войти в Spotify»');
  }

  const playlists: UnifiedPlaylist[] = [];
  const now = Date.now();

  // 1. Liked Songs (Saved Tracks)
  const likedRes = await fetch('https://api.spotify.com/v1/me/tracks?limit=50', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (likedRes.ok) {
    const likedData: any = await likedRes.json();
    const likedTracks = (likedData.items || [])
      .map((item: any) => mapSpotifyApiTrack(item?.track))
      .filter((t: UnifiedTrack | null): t is UnifiedTrack => Boolean(t));

    if (likedTracks.length > 0) {
      playlists.push({
        id: 'pl_spotify_liked',
        name: 'Любимые треки Spotify',
        description: `Синхронизировано из аккаунта ${auth.userDisplayName || 'Spotify'}`,
        coverUrl: likedTracks[0]?.artworkUrl,
        origin: 'spotify',
        externalId: 'liked',
        externalUrl: 'https://open.spotify.com/collection/tracks',
        createdAt: now,
        updatedAt: now,
        tracks: likedTracks,
      });
    }
  }

  // 2. User Playlists
  const plRes = await fetch('https://api.spotify.com/v1/me/playlists?limit=25', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (plRes.ok) {
    const plData: any = await plRes.json();
    const items: any[] = plData.items || [];

    for (const pl of items) {
      if (!pl?.id) continue;
      const tracksRes = await fetch(
        `https://api.spotify.com/v1/playlists/${pl.id}/tracks?limit=100`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!tracksRes.ok) continue;
      const tracksData: any = await tracksRes.json();
      const tracks = (tracksData.items || [])
        .map((item: any) => mapSpotifyApiTrack(item?.track))
        .filter((t: UnifiedTrack | null): t is UnifiedTrack => Boolean(t));

      playlists.push({
        id: `pl_spotify_${pl.id}`,
        name: pl.name || 'Spotify Playlist',
        description: pl.description || 'Плейлист Spotify',
        coverUrl: pl.images?.[0]?.url || tracks[0]?.artworkUrl,
        origin: 'spotify',
        externalId: pl.id,
        externalUrl: pl.external_urls?.spotify || `https://open.spotify.com/playlist/${pl.id}`,
        createdAt: now,
        updatedAt: now,
        tracks,
      });
    }
  }

  return playlists;
}

export async function importSpotifyUrl(
  url: string,
  auth: SpotifyAuthConfig,
  onRefresh?: (updated: SpotifyAuthConfig) => void
): Promise<UnifiedPlaylist> {
  const match = url.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(playlist|album|track)\/([a-zA-Z0-9]+)/);
  if (!match) {
    throw new Error('Неверная ссылка Spotify. Поддерживаются ссылки на playlist, album или track.');
  }

  const [, kind, entityId] = match;
  const now = Date.now();
  const token = await getValidSpotifyToken(auth, onRefresh);

  // Use official Web API if token is configured
  if (token) {
    if (kind === 'playlist') {
      const res = await fetch(`https://api.spotify.com/v1/playlists/${entityId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data: any = await res.json();
        const tracks = (data.tracks?.items || [])
          .map((item: any) => mapSpotifyApiTrack(item?.track))
          .filter((t: UnifiedTrack | null): t is UnifiedTrack => Boolean(t));
        return {
          id: `pl_spotify_${entityId}`,
          name: data.name || 'Spotify Playlist',
          description: data.description || 'Импортировано из Spotify',
          coverUrl: data.images?.[0]?.url || tracks[0]?.artworkUrl,
          origin: 'spotify',
          externalId: entityId,
          externalUrl: url,
          createdAt: now,
          updatedAt: now,
          tracks,
        };
      }
    } else if (kind === 'album') {
      const res = await fetch(`https://api.spotify.com/v1/albums/${entityId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data: any = await res.json();
        const coverUrl = data.images?.[0]?.url;
        const tracks: UnifiedTrack[] = (data.tracks?.items || []).map((t: any) => ({
          id: `spotify:${t.id}`,
          source: 'spotify' as const,
          sourceId: String(t.id),
          title: t.name,
          artist: (t.artists || []).map((a: any) => a.name).join(', ') || 'Spotify Artist',
          album: data.name,
          duration: typeof t.duration_ms === 'number' ? Math.round(t.duration_ms / 1000) : 0,
          artworkUrl: coverUrl,
          externalUrl: `https://open.spotify.com/track/${t.id}`,
        }));
        return {
          id: `pl_spotify_album_${entityId}`,
          name: data.name || 'Spotify Album',
          description: 'Альбом Spotify',
          coverUrl,
          origin: 'spotify',
          externalId: entityId,
          externalUrl: url,
          createdAt: now,
          updatedAt: now,
          tracks,
        };
      }
    }
  }

  // Zero-key public Spotify Embed fallback for public playlists, albums, and tracks
  const embedUrl = `https://open.spotify.com/embed/${kind}/${entityId}`;
  const embedRes = await fetch(embedUrl, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
  });

  if (!embedRes.ok) {
    throw new Error('Не удалось загрузить публичный плейлист Spotify');
  }

  const html = await embedRes.text();
  const nextDataMatch = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/
  );
  if (!nextDataMatch?.[1]) {
    throw new Error(
      'Не удалось разобрать страницу Spotify. Подключите Client ID в Настройках для полного доступа.'
    );
  }

  const nextJson: any = JSON.parse(nextDataMatch[1]);
  const entity = nextJson?.props?.pageProps?.state?.data?.entity;
  if (!entity) {
    throw new Error('Плейлист Spotify приватный или недоступен');
  }

  const coverUrl =
    entity.coverArt?.sources?.[0]?.url || entity.visualIdentity?.image?.[0]?.url;

  if (kind === 'track') {
    const artist =
      (entity.artists || []).map((a: any) => a.name).join(', ') ||
      entity.subtitle ||
      'Spotify Artist';
    const singleTrack: UnifiedTrack = {
      id: `spotify:${entityId}`,
      source: 'spotify',
      sourceId: entityId,
      title: entity.title || entity.name || 'Spotify Track',
      artist,
      duration: typeof entity.duration === 'number' ? Math.round(entity.duration / 1000) : 0,
      artworkUrl: coverUrl,
      externalUrl: `https://open.spotify.com/track/${entityId}`,
    };
    return {
      id: `pl_spotify_track_${entityId}`,
      name: singleTrack.title,
      description: singleTrack.artist,
      coverUrl,
      origin: 'spotify',
      externalId: entityId,
      externalUrl: url,
      createdAt: now,
      updatedAt: now,
      tracks: [singleTrack],
    };
  }

  const rawList: any[] = entity.trackList || [];
  const tracks: UnifiedTrack[] = rawList.map((item, idx) => {
    const uriParts = String(item.uri || '').split(':');
    const trackId = uriParts[uriParts.length - 1] || `${entityId}_${idx}`;
    return {
      id: `spotify:${trackId}`,
      source: 'spotify',
      sourceId: trackId,
      title: item.title || `Трек ${idx + 1}`,
      artist: String(item.subtitle || 'Spotify Artist').replace(/\u00a0/g, ' '),
      album: kind === 'album' ? entity.name || entity.title : undefined,
      duration: typeof item.duration === 'number' ? Math.round(item.duration / 1000) : 0,
      artworkUrl: coverUrl,
      externalUrl: `https://open.spotify.com/track/${trackId}`,
    };
  });

  return {
    id: `pl_spotify_${entityId}`,
    name: entity.name || entity.title || 'Spotify Playlist',
    description: entity.subtitle || 'Импортировано по публичной ссылке Spotify',
    coverUrl,
    origin: 'spotify',
    externalId: entityId,
    externalUrl: url,
    createdAt: now,
    updatedAt: now,
    tracks,
  };
}
