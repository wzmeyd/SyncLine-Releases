import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { MusicSource, UnifiedPlaylist, UnifiedTrack } from '../types';
import { ytdlpWorkerPool } from './ytdlpWorker';

const execFileAsync = promisify(execFile);
const MANAGED_BIN_DIR = path.join(os.homedir(), '.config', 'uniwave', 'bin');
let resolvedYtDlpBin: string | null = null;
let ensureInFlight: Promise<boolean> | null = null;

function getManagedYtDlpPath(): string {
  const filename = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  return path.join(MANAGED_BIN_DIR, filename);
}

export function getYtDlpBinaryPath(): string {
  if (resolvedYtDlpBin) return resolvedYtDlpBin;
  const managed = getManagedYtDlpPath();
  if (fs.existsSync(managed)) return managed;
  return 'yt-dlp';
}

export async function ensureYtDlpBinary(): Promise<boolean> {
  if (resolvedYtDlpBin) return true;
  if (ensureInFlight) return ensureInFlight;

  ensureInFlight = (async () => {
    // 1. Check system yt-dlp first
    try {
      await execFileAsync('yt-dlp', ['--version'], { timeout: 4000, windowsHide: true });
      resolvedYtDlpBin = 'yt-dlp';
      return true;
    } catch {
      // Not in system PATH
    }

    // 2. Check already-downloaded managed binary
    const managed = getManagedYtDlpPath();
    if (fs.existsSync(managed)) {
      try {
        await execFileAsync(managed, ['--version'], { timeout: 4000, windowsHide: true });
        resolvedYtDlpBin = managed;
        return true;
      } catch {
        // Corrupt or incomplete binary — re-download below
      }
    }

    // 3. Auto-download official standalone yt-dlp release binary (zero Python needed on Windows/macOS!)
    const assetName =
      process.platform === 'win32'
        ? 'yt-dlp.exe'
        : process.platform === 'darwin'
          ? 'yt-dlp_macos'
          : 'yt-dlp';
    const downloadUrl = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${assetName}`;
    const tmpPath = `${managed}.tmp`;

    try {
      fs.mkdirSync(MANAGED_BIN_DIR, { recursive: true });
      const res = await fetch(downloadUrl, {
        redirect: 'follow',
        headers: { 'User-Agent': 'SyncLine/0.1.0' },
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) return false;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1_000_000) return false;
      fs.writeFileSync(tmpPath, buf);
      if (process.platform !== 'win32') {
        fs.chmodSync(tmpPath, 0o755);
      }
      fs.renameSync(tmpPath, managed);
      await execFileAsync(managed, ['--version'], { timeout: 6000, windowsHide: true });
      resolvedYtDlpBin = managed;
      return true;
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      return false;
    }
  })().finally(() => {
    ensureInFlight = null;
  });

  return ensureInFlight;
}

export interface DirectStreamInfo {
  url: string;
  httpHeaders: Record<string, string>;
  protocol: string;
  ext: string;
  duration?: number;
}

export async function checkBinaryExists(bin: string): Promise<boolean> {
  if (bin === 'yt-dlp') {
    if (resolvedYtDlpBin) return true;
    if (ensureInFlight) {
      return Promise.race([
        ensureInFlight,
        new Promise<boolean>((r) => setTimeout(() => r(false), 1500)),
      ]);
    }
    const target = getYtDlpBinaryPath();
    try {
      await execFileAsync(target, ['--version'], { timeout: 4000, windowsHide: true });
      resolvedYtDlpBin = target;
      return true;
    } catch {
      return false;
    }
  }
  const flag = bin === 'ffmpeg' ? '-version' : '--version';
  try {
    await execFileAsync(bin, [flag], { timeout: 4000, windowsHide: true });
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
  const { stdout } = await execFileAsync(getYtDlpBinaryPath(), fullArgs, {
    timeout: timeoutMs,
    maxBuffer: 40 * 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
}

export async function extractDirectStream(
  targetUrl: string,
  cookiesBrowser?: string,
  priority: 'high' | 'low' = 'high'
): Promise<DirectStreamInfo> {
  // Fast path: warm persistent Python yt_dlp worker (~850ms vs ~2000ms cold CLI)
  if (!cookiesBrowser && ytdlpWorkerPool.isAvailable()) {
    try {
      return await ytdlpWorkerPool.extract(targetUrl, priority);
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
