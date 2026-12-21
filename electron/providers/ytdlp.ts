import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { MusicSource, UnifiedPlaylist, UnifiedTrack } from '../types';
import { ytdlpWorkerPool } from './ytdlpWorker';

const execFileAsync = promisify(execFile);

export interface DirectStreamInfo {
  url: string;
  httpHeaders: Record<string, string>;
  protocol: string;
  ext: string;
  duration?: number;
}

export async function checkBinaryExists(bin: string): Promise<boolean> {
  const flag = bin === 'ffmpeg' ? '-version' : '--version';
  try {
    await execFileAsync(bin, [flag], { timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

export async function execYtDlp(
  args: string[],
  cookiesBrowser?: string,
  timeoutMs = 25000
): Promise<string> {
  const fullArgs = [
    '-4',
    '--no-warnings',
    '--no-check-certificates',
    ...(cookiesBrowser ? ['--cookies-from-browser', cookiesBrowser] : []),
    ...args,
  ];
  const { stdout } = await execFileAsync('yt-dlp', fullArgs, {
    timeout: timeoutMs,
    maxBuffer: 40 * 1024 * 1024,
  });
  return stdout;
}

export async function extractDirectStream(
  targetUrl: string,
  cookiesBrowser?: string
): Promise<DirectStreamInfo> {
  // Fast path: warm persistent Python yt_dlp worker (~850ms vs ~2000ms cold CLI)
  if (!cookiesBrowser && ytdlpWorkerPool.isAvailable()) {
    try {
      return await ytdlpWorkerPool.extract(targetUrl);
    } catch {
      // Fall back cleanly to CLI yt-dlp
    }
  }

  const stdout = await execYtDlp(
    [
      '--no-playlist',
      '--extractor-args',
      'youtube:skip=hls,dash,translated_subs',
      '-f',
      'http_mp3_1_0/bestaudio[protocol^=http][protocol!=http_dash_segments][ext=webm]/bestaudio[protocol^=http][protocol!=http_dash_segments][ext=m4a]/bestaudio[protocol^=http][protocol!=http_dash_segments]/bestaudio',
      '-j',
      targetUrl,
    ],
    cookiesBrowser
  );

  const line = stdout.trim().split('\n')[0];
  const info = JSON.parse(line);

  if (!info.url) {
    throw new Error('Не удалось извлечь аудиопоток через yt-dlp');
  }

  return {
    url: info.url,
    httpHeaders: info.http_headers || {},
    protocol: info.protocol || 'https',
    ext: info.ext || 'm4a',
    duration: typeof info.duration === 'number' ? info.duration : undefined,
  };
}

export async function importPlaylistViaYtDlp(
  url: string,
  source: MusicSource,
  cookiesBrowser?: string,
  maxItems = 300
): Promise<UnifiedPlaylist> {
  const stdout = await execYtDlp(
    ['--flat-playlist', '--playlist-end', String(maxItems), '-J', url],
    cookiesBrowser,
    50000
  );
  const data = JSON.parse(stdout);

  const entries: any[] = Array.isArray(data.entries) ? data.entries : [data];
  const tracks: UnifiedTrack[] = entries
    .filter((entry) => entry && (entry.id || entry.url))
    .map((entry, idx) => {
      const sourceId = String(entry.id || `${Date.now()}_${idx}`);
      const thumbs = Array.isArray(entry.thumbnails) ? entry.thumbnails : [];
      const bestThumb =
        entry.thumbnail || (thumbs.length > 0 ? thumbs[thumbs.length - 1]?.url : undefined);

      let streamTargetUrl = entry.url || entry.webpage_url || '';
      if (source === 'ytmusic' && !streamTargetUrl.startsWith('http')) {
        streamTargetUrl = `https://www.youtube.com/watch?v=${sourceId}`;
      }

      return {
        id: `${source}:${sourceId}`,
        source,
        sourceId,
        title: entry.title || `Трек ${idx + 1}`,
        artist: entry.uploader || entry.channel || entry.artist || data.uploader || 'Неизвестный исполнитель',
        album: data.title,
        duration: typeof entry.duration === 'number' ? Math.round(entry.duration) : 0,
        artworkUrl: bestThumb,
        externalUrl: streamTargetUrl,
        streamTargetUrl,
      };
    });

  const plThumbs = Array.isArray(data.thumbnails) ? data.thumbnails : [];
  const coverUrl =
    data.thumbnail ||
    (plThumbs.length > 0 ? plThumbs[plThumbs.length - 1]?.url : tracks[0]?.artworkUrl);

  const now = Date.now();
  return {
    id: `pl_${source}_${data.id || now}`,
    name: data.title || 'Импортированный плейлист',
    description: data.description ? String(data.description).slice(0, 200) : `Импортировано из ${source}`,
    coverUrl,
    origin: source,
    externalId: data.id ? String(data.id) : undefined,
    externalUrl: url,
    createdAt: now,
    updatedAt: now,
    tracks,
  };
}
