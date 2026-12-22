import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DirectStreamInfo, extractDirectStream, getYtDlpBinaryPath } from './providers/ytdlp';
import { resolveSoundCloudDirectStream } from './providers/soundcloud';

interface StreamSession {
  targetUrl: string;
  cookiesBrowser?: string;
  info: DirectStreamInfo;
  diskCachePath?: string;
  diskContentType?: string;
  createdAt: number;
}

interface HeadBufferEntry {
  data: Buffer;
  totalLength: number;
  contentType: string;
  expiresAt: number;
}

const HEAD_PREFETCH_BYTES = 512 * 1024; // 512 KB (~30s of Opus audio)
const MAX_HEAD_CACHE_ENTRIES = 28;
const STREAM_CACHE_TTL_MS = 1000 * 60 * 45; // 45 minutes
const DISK_CACHE_MAX_BYTES = 1024 * 1024 * 1024; // 1 GB persistent audio cache
const DISK_CACHE_MAX_TRACK_BYTES = 35 * 1024 * 1024; // Max 35 MB per cached track
const DISK_CACHE_DIR = path.join(os.homedir(), '.config', 'uniwave', 'audio-cache');

export class LocalStreamServer {
  private server: http.Server;
  private port = 0;
  private sessions = new Map<string, StreamSession>();
  private urlCache = new Map<string, { info: DirectStreamInfo; expiresAt: number }>();
  private inFlightExtractions = new Map<string, Promise<DirectStreamInfo>>();
  private headBufferCache = new Map<string, HeadBufferEntry>();
  private inFlightHeadFetches = new Set<string>();
  private inFlightDiskCaches = new Set<string>();
  private httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 16, family: 4 } as any);
  private httpAgent = new http.Agent({ keepAlive: true, maxSockets: 16, family: 4 } as any);

  constructor() {
    try {
      fs.mkdirSync(DISK_CACHE_DIR, { recursive: true });
    } catch {
      // ignore
    }
    this.server = http.createServer((req, res) => {
      this.handleRequest(req, res).catch((err) => {
        console.error('[StreamServer] Error:', err);
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        }
        res.end('Stream proxy error');
      });
    });
  }

  async start(): Promise<number> {
    if (this.port > 0) return this.port;
    return new Promise<number>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
          resolve(this.port);
        } else {
          reject(new Error('Failed to bind LocalStreamServer'));
        }
      });
    });
  }

  getPort(): number {
    return this.port;
  }

  private async getOrExtractInfo(
    targetUrl: string,
    cookiesBrowser?: string,
    priority: 'high' | 'low' = 'high'
  ): Promise<DirectStreamInfo> {
    const now = Date.now();
    const cached = this.urlCache.get(targetUrl);
    if (cached && cached.expiresAt > now) {
      return cached.info;
    }

    const existingPromise = this.inFlightExtractions.get(targetUrl);
    if (existingPromise) {
      return existingPromise;
    }

    const extraction = (async () => {
      // Ultra-fast SoundCloud direct HTTPS resolver (~100ms vs ~2s via yt-dlp)
      if (/soundcloud\.com\//i.test(targetUrl)) {
        const directSc = await resolveSoundCloudDirectStream(targetUrl);
        if (directSc) return directSc;
      }
      return extractDirectStream(targetUrl, cookiesBrowser, priority);
    })()
      .then((info) => {
        this.urlCache.set(targetUrl, {
          info,
          expiresAt: Date.now() + STREAM_CACHE_TTL_MS,
        });
        return info;
      })
      .finally(() => {
        this.inFlightExtractions.delete(targetUrl);
      });

    this.inFlightExtractions.set(targetUrl, extraction);
    return extraction;
  }

  async prefetchStream(targetUrl: string, cookiesBrowser?: string): Promise<void> {
    try {
      if (this.lookupDiskCache(targetUrl)) return;
      const info = await this.getOrExtractInfo(targetUrl, cookiesBrowser, 'low');
      const isHlsOrDash =
        info.protocol.includes('m3u8') ||
        info.protocol.includes('dash') ||
        info.url.includes('.m3u8');
      if (!isHlsOrDash) {
        this.warmHeadBuffer(targetUrl, info).catch(() => {});
      }
    } catch {
      // Prefetch is best-effort; ignore failures silently
    }
  }

  private async warmHeadBuffer(targetUrl: string, info: DirectStreamInfo): Promise<void> {
    const now = Date.now();
    const existing = this.headBufferCache.get(targetUrl);
    if (existing && existing.expiresAt > now) return;
    if (this.inFlightHeadFetches.has(targetUrl)) return;

    this.inFlightHeadFetches.add(targetUrl);
    try {
      const result = await this.fetchHeadChunk(info.url, info.httpHeaders, info.ext, 0);
      if (result && result.data.length > 0 && result.totalLength > 0) {
        // LRU cap
        if (this.headBufferCache.size >= MAX_HEAD_CACHE_ENTRIES) {
          const oldestKey = this.headBufferCache.keys().next().value;
          if (oldestKey) this.headBufferCache.delete(oldestKey);
        }
        this.headBufferCache.set(targetUrl, {
          ...result,
          expiresAt: Date.now() + STREAM_CACHE_TTL_MS,
        });
      }
    } finally {
      this.inFlightHeadFetches.delete(targetUrl);
    }
  }

  private fetchHeadChunk(
    rawUrl: string,
    baseHeaders: Record<string, string>,
    ext: string,
    redirectDepth: number
  ): Promise<{ data: Buffer; totalLength: number; contentType: string } | null> {
    if (redirectDepth > 5) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const target = new URL(rawUrl);
        const isHttps = target.protocol === 'https:';
        const transport = isHttps ? https : http;
        const headers: Record<string, string> = {
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          ...baseHeaders,
          Range: `bytes=0-${HEAD_PREFETCH_BYTES - 1}`,
        };

        const req = transport.request(
          target,
          {
            method: 'GET',
            headers,
            agent: isHttps ? this.httpsAgent : this.httpAgent,
            timeout: 8000,
          },
          (res) => {
            const status = res.statusCode || 0;
            if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
              res.resume();
              const nextUrl = new URL(res.headers.location, target).toString();
              this.fetchHeadChunk(nextUrl, baseHeaders, ext, redirectDepth + 1).then(resolve);
              return;
            }
            if (status !== 206 && status !== 200) {
              res.resume();
              resolve(null);
              return;
            }

            let totalLength = 0;
            const cr = res.headers['content-range'];
            if (cr) {
              const match = /\/(\d+)$/.exec(cr);
              if (match) totalLength = parseInt(match[1], 10);
            } else if (res.headers['content-length']) {
              totalLength = parseInt(res.headers['content-length'], 10);
            }

            const fallbackCt =
              ext === 'webm'
                ? 'audio/webm'
                : ext === 'mp3'
                  ? 'audio/mpeg'
                  : ext === 'ogg' || ext === 'opus'
                    ? 'audio/ogg'
                    : 'audio/mp4';
            const contentType = res.headers['content-type'] || fallbackCt;

            const chunks: Buffer[] = [];
            let received = 0;
            res.on('data', (chunk: Buffer) => {
              chunks.push(chunk);
              received += chunk.length;
              if (received >= HEAD_PREFETCH_BYTES + 65536) {
                req.destroy();
              }
            });
            res.on('end', () => {
              const data = Buffer.concat(chunks);
              resolve({
                data,
                totalLength: totalLength || data.length,
                contentType,
              });
            });
            res.on('error', () => resolve(null));
          }
        );

        req.on('timeout', () => {
          req.destroy();
          resolve(null);
        });
        req.on('error', () => resolve(null));
        req.end();
      } catch {
        resolve(null);
      }
    });
  }

  private getDiskCachePaths(targetUrl: string): { audioPath: string; metaPath: string } {
    const hash = crypto.createHash('sha1').update(targetUrl).digest('hex');
    return {
      audioPath: path.join(DISK_CACHE_DIR, `${hash}.audio`),
      metaPath: path.join(DISK_CACHE_DIR, `${hash}.json`),
    };
  }

  private lookupDiskCache(targetUrl: string): { audioPath: string; contentType: string } | null {
    try {
      const { audioPath, metaPath } = this.getDiskCachePaths(targetUrl);
      if (!fs.existsSync(audioPath)) return null;
      const stat = fs.statSync(audioPath);
      if (stat.size < 16384) return null;
      let contentType = 'audio/webm';
      if (fs.existsSync(metaPath)) {
        try {
          const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
          if (meta?.contentType) contentType = meta.contentType;
        } catch {
          // ignore
        }
      }
      // Touch mtime for LRU
      const now = new Date();
      fs.utimes(audioPath, now, now, () => {});
      return { audioPath, contentType };
    } catch {
      return null;
    }
  }

  private pruneDiskCacheIfNeeded(): void {
    try {
      const files = fs
        .readdirSync(DISK_CACHE_DIR)
        .filter((f) => f.endsWith('.audio'))
        .map((f) => {
          const full = path.join(DISK_CACHE_DIR, f);
          const st = fs.statSync(full);
          return { full, meta: full.replace(/\.audio$/, '.json'), size: st.size, mtime: st.mtimeMs };
        });
      let total = files.reduce((s, f) => s + f.size, 0);
      if (total <= DISK_CACHE_MAX_BYTES) return;
      files.sort((a, b) => a.mtime - b.mtime);
      for (const f of files) {
        if (total <= DISK_CACHE_MAX_BYTES * 0.85) break;
        try {
          fs.unlinkSync(f.full);
          if (fs.existsSync(f.meta)) fs.unlinkSync(f.meta);
          total -= f.size;
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  private cacheTrackToDisk(targetUrl: string, info: DirectStreamInfo, redirectDepth = 0): void {
    if (redirectDepth > 5) return;
    if (this.inFlightDiskCaches.has(targetUrl)) return;
    if (this.lookupDiskCache(targetUrl)) return;
    this.inFlightDiskCaches.add(targetUrl);

    const { audioPath, metaPath } = this.getDiskCachePaths(targetUrl);
    const tmpPath = `${audioPath}.tmp`;

    const cleanup = () => {
      this.inFlightDiskCaches.delete(targetUrl);
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
    };

    try {
      const target = new URL(info.url);
      const isHttps = target.protocol === 'https:';
      const transport = isHttps ? https : http;
      const req = transport.request(
        target,
        {
          method: 'GET',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            ...info.httpHeaders,
          },
          agent: isHttps ? this.httpsAgent : this.httpAgent,
          timeout: 25000,
        },
        (res) => {
          const status = res.statusCode || 0;
          if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
            res.resume();
            this.inFlightDiskCaches.delete(targetUrl);
            const nextUrl = new URL(res.headers.location, target).toString();
            this.cacheTrackToDisk(targetUrl, { ...info, url: nextUrl }, redirectDepth + 1);
            return;
          }
          if (status !== 200) {
            res.resume();
            cleanup();
            return;
          }
          const cl = parseInt(String(res.headers['content-length'] || '0'), 10);
          if (cl > DISK_CACHE_MAX_TRACK_BYTES) {
            res.resume();
            cleanup();
            return;
          }
          const fallbackCt =
            info.ext === 'webm'
              ? 'audio/webm'
              : info.ext === 'mp3'
                ? 'audio/mpeg'
                : info.ext === 'ogg' || info.ext === 'opus'
                  ? 'audio/ogg'
                  : 'audio/mp4';
          const contentType = res.headers['content-type'] || fallbackCt;

          const ws = fs.createWriteStream(tmpPath);
          let written = 0;
          res.on('data', (chunk: Buffer) => {
            written += chunk.length;
            if (written > DISK_CACHE_MAX_TRACK_BYTES) {
              req.destroy();
              ws.destroy();
              cleanup();
            }
          });
          res.pipe(ws);
          ws.on('finish', () => {
            try {
              if (written >= 16384 && (!cl || written >= cl * 0.98)) {
                fs.renameSync(tmpPath, audioPath);
                fs.writeFileSync(metaPath, JSON.stringify({ contentType, size: written }), 'utf-8');
                this.pruneDiskCacheIfNeeded();
              } else {
                fs.unlinkSync(tmpPath);
              }
            } catch {
              // ignore
            } finally {
              this.inFlightDiskCaches.delete(targetUrl);
            }
          });
          ws.on('error', cleanup);
          res.on('error', cleanup);
        }
      );
      req.on('timeout', () => {
        req.destroy();
        cleanup();
      });
      req.on('error', cleanup);
      req.end();
    } catch {
      cleanup();
    }
  }

  private serveDiskCachedAudio(
    audioPath: string,
    contentType: string,
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): void {
    try {
      const stat = fs.statSync(audioPath);
      const total = stat.size;
      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
        if (match) {
          const start = parseInt(match[1], 10);
          const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
          if (start >= total || start > end) {
            res.writeHead(416, { 'Content-Range': `bytes */${total}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            'Access-Control-Allow-Origin': '*',
            'Accept-Ranges': 'bytes',
            'Content-Type': contentType,
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Content-Length': String(end - start + 1),
          });
          fs.createReadStream(audioPath, { start, end }).pipe(res);
          return;
        }
      }
      res.writeHead(200, {
        'Access-Control-Allow-Origin': '*',
        'Accept-Ranges': 'bytes',
        'Content-Type': contentType,
        'Content-Length': String(total),
      });
      fs.createReadStream(audioPath).pipe(res);
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  }

  async registerStream(targetUrl: string, cookiesBrowser?: string): Promise<string> {
    if (!this.port) await this.start();

    const now = Date.now();
    // Cleanup old sessions
    for (const [k, v] of this.sessions.entries()) {
      if (now - v.createdAt > 1000 * 60 * 60) {
        this.sessions.delete(k);
      }
    }

    // 0ms Instant Disk Cache Hit (skips yt-dlp & network completely!)
    const diskHit = this.lookupDiskCache(targetUrl);
    if (diskHit) {
      const token = crypto.randomBytes(12).toString('hex');
      this.sessions.set(token, {
        targetUrl,
        cookiesBrowser,
        info: { url: '', httpHeaders: {}, protocol: 'file', ext: 'audio' },
        diskCachePath: diskHit.audioPath,
        diskContentType: diskHit.contentType,
        createdAt: now,
      });
      return `http://127.0.0.1:${this.port}/stream?token=${token}`;
    }

    const info = await this.getOrExtractInfo(targetUrl, cookiesBrowser);

    const token = crypto.randomBytes(12).toString('hex');
    this.sessions.set(token, {
      targetUrl,
      cookiesBrowser,
      info,
      createdAt: now,
    });

    return `http://127.0.0.1:${this.port}/stream?token=${token}`;
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const parsed = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
    if (parsed.pathname === '/sdk/youtube.html') {
      this.serveYoutubeSdkPage(res);
      return;
    }
    if (parsed.pathname === '/sdk/soundcloud.html') {
      this.serveSoundcloudSdkPage(res);
      return;
    }
    if (parsed.pathname !== '/stream') {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const token = parsed.searchParams.get('token') || '';
    const forceTranscode = parsed.searchParams.get('transcode') === '1';
    const session = this.sessions.get(token);
    if (!session) {
      res.writeHead(404);
      res.end('Expired or unknown stream token');
      return;
    }

    // 0ms Instant Disk Cache serve (zero network, instant seeking!)
    if (session.diskCachePath && fs.existsSync(session.diskCachePath)) {
      this.serveDiskCachedAudio(
        session.diskCachePath,
        session.diskContentType || 'audio/webm',
        req,
        res
      );
      return;
    }

    const { info } = session;
    if (forceTranscode) {
      // Bulletproof fallback: stream directly via yt-dlp -> ffmpeg MP3 (immune to 403/IP/codec issues)
      this.pipeViaYtDlpFfmpeg(session, req, res);
      return;
    }

    const isHlsOrDash =
      info.protocol.includes('m3u8') ||
      info.protocol.includes('dash') ||
      info.url.includes('.m3u8');

    if (isHlsOrDash) {
      this.pipeViaFfmpeg(info, req, res);
      return;
    }

    // Background disk cache warm-up so next play is 0ms instant!
    this.cacheTrackToDisk(session.targetUrl, info);

    // Instant RAM head-buffer hit (<1ms startup!)
    const head = this.headBufferCache.get(session.targetUrl);
    if (head && head.expiresAt > Date.now()) {
      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
        if (match) {
          const start = parseInt(match[1], 10);
          const reqEnd = match[2] ? parseInt(match[2], 10) : head.totalLength - 1;
          if (start < head.data.length) {
            const end = Math.min(reqEnd, head.data.length - 1, head.totalLength - 1);
            const slice = head.data.subarray(start, end + 1);
            res.writeHead(206, {
              'Access-Control-Allow-Origin': '*',
              'Accept-Ranges': 'bytes',
              'Content-Type': head.contentType,
              'Content-Range': `bytes ${start}-${end}/${head.totalLength}`,
              'Content-Length': String(slice.length),
            });
            res.end(slice);
            return;
          }
        }
      }
    }

    this.proxyProgressiveHttp(session, info.url, info.httpHeaders, req, res, 0, false);
  }

  private pipeViaFfmpeg(
    info: DirectStreamInfo,
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): void {
    const headerLines = Object.entries(info.httpHeaders)
      .map(([k, v]) => `${k}: ${v}\r\n`)
      .join('');

    const ffArgs = [
      '-hide_banner',
      '-loglevel',
      'error',
      ...(headerLines ? ['-headers', headerLines] : []),
      '-i',
      info.url,
      '-vn',
      '-f',
      'mp3',
      '-ab',
      '192k',
      'pipe:1',
    ];

    const ff = spawn('ffmpeg', ffArgs, { stdio: ['ignore', 'pipe', 'pipe'] });

    res.writeHead(200, {
      'Content-Type': 'audio/mpeg',
      'Cache-Control': 'no-store',
      'Accept-Ranges': 'none',
    });

    ff.stdout.pipe(res);

    const cleanup = () => {
      if (!ff.killed) {
        ff.kill('SIGKILL');
      }
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
    ff.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  }

  private pipeViaYtDlpFfmpeg(
    session: StreamSession,
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): void {
    const ytArgs = [
      '-4',
      '--no-warnings',
      '--no-check-certificates',
      '--no-playlist',
      ...(session.cookiesBrowser ? ['--cookies-from-browser', session.cookiesBrowser] : []),
      '-f',
      'bestaudio/best',
      '-o',
      '-',
      session.targetUrl,
    ];
    const yt = spawn(getYtDlpBinaryPath(), ytArgs, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const ff = spawn(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vn', '-f', 'mp3', '-ab', '192k', 'pipe:1'],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    );

    yt.stdout.pipe(ff.stdin);
    ff.stdin.on('error', () => {});

    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'audio/mpeg',
      'Cache-Control': 'no-store',
      'Accept-Ranges': 'none',
    });

    ff.stdout.pipe(res);

    const cleanup = () => {
      if (!yt.killed) yt.kill('SIGKILL');
      if (!ff.killed) ff.kill('SIGKILL');
    };
    yt.on('close', () => {
      try {
        ff.stdin.end();
      } catch {
        // ignore
      }
    });
    ff.on('close', () => {
      if (!res.writableEnded) res.end();
    });
    req.on('close', cleanup);
    res.on('close', cleanup);
    yt.on('error', () => {
      cleanup();
      if (!res.writableEnded) res.end();
    });
    ff.on('error', () => {
      cleanup();
      if (!res.writableEnded) res.end();
    });
  }

  private proxyProgressiveHttp(
    session: StreamSession,
    rawUrl: string,
    baseHeaders: Record<string, string>,
    clientReq: http.IncomingMessage,
    clientRes: http.ServerResponse,
    redirectDepth: number,
    hasRetried: boolean
  ): void {
    if (redirectDepth > 5) {
      clientRes.writeHead(502);
      clientRes.end('Too many redirects');
      return;
    }

    const target = new URL(rawUrl);
    const isHttps = target.protocol === 'https:';
    const transport = isHttps ? https : http;

    const cleanBaseHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(baseHeaders)) {
      if (k.toLowerCase() !== 'accept-encoding') {
        cleanBaseHeaders[k] = v;
      }
    }

    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      ...cleanBaseHeaders,
      'Accept-Encoding': 'identity',
    };

    if (clientReq.headers.range) {
      headers['Range'] = clientReq.headers.range;
    }

    const upstreamReq = transport.request(
      target,
      {
        method: 'GET',
        headers,
        agent: isHttps ? this.httpsAgent : this.httpAgent,
      },
      (upstreamRes) => {
        const status = upstreamRes.statusCode || 200;
        if ([301, 302, 303, 307, 308].includes(status) && upstreamRes.headers.location) {
          upstreamRes.resume();
          const nextUrl = new URL(upstreamRes.headers.location, target).toString();
          this.proxyProgressiveHttp(
            session,
            nextUrl,
            baseHeaders,
            clientReq,
            clientRes,
            redirectDepth + 1,
            hasRetried
          );
          return;
        }

        // Auto-heal expired or 403/410 rejected upstream URLs (common on YouTube googlevideo)
        if (status >= 400) {
          upstreamRes.resume();
          this.urlCache.delete(session.targetUrl);
          this.headBufferCache.delete(session.targetUrl);
          if (!hasRetried) {
            this.getOrExtractInfo(session.targetUrl, session.cookiesBrowser)
              .then((freshInfo) => {
                session.info = freshInfo;
                const isHls =
                  freshInfo.protocol.includes('m3u8') ||
                  freshInfo.protocol.includes('dash') ||
                  freshInfo.url.includes('.m3u8');
                if (isHls) {
                  this.pipeViaFfmpeg(freshInfo, clientReq, clientRes);
                } else {
                  this.proxyProgressiveHttp(
                    session,
                    freshInfo.url,
                    freshInfo.httpHeaders,
                    clientReq,
                    clientRes,
                    0,
                    true
                  );
                }
              })
              .catch(() => {
                this.pipeViaYtDlpFfmpeg(session, clientReq, clientRes);
              });
          } else {
            // Second attempt also returned 403/4xx -> seamlessly stream via yt-dlp + ffmpeg MP3
            this.pipeViaYtDlpFfmpeg(session, clientReq, clientRes);
          }
          return;
        }

        const fallbackContentType =
          session.info.ext === 'webm'
            ? 'audio/webm'
            : session.info.ext === 'mp3'
              ? 'audio/mpeg'
              : session.info.ext === 'ogg' || session.info.ext === 'opus'
                ? 'audio/ogg'
                : 'audio/mp4';

        const outHeaders: http.OutgoingHttpHeaders = {
          'Access-Control-Allow-Origin': '*',
          'Accept-Ranges': upstreamRes.headers['accept-ranges'] || 'bytes',
          'Content-Type': upstreamRes.headers['content-type'] || fallbackContentType,
        };
        if (upstreamRes.headers['content-length']) {
          outHeaders['Content-Length'] = upstreamRes.headers['content-length'];
        }
        if (upstreamRes.headers['content-range']) {
          outHeaders['Content-Range'] = upstreamRes.headers['content-range'];
        }

        clientRes.writeHead(status, outHeaders);
        upstreamRes.pipe(clientRes);
      }
    );

    upstreamReq.on('error', () => {
      if (!clientRes.headersSent) clientRes.writeHead(502);
      clientRes.end();
    });

    clientReq.on('close', () => {
      upstreamReq.destroy();
    });

    upstreamReq.end();
  }

  private serveYoutubeSdkPage(res: http.ServerResponse): void {
    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body, #yt-player { margin: 0; padding: 0; width: 100%; height: 100%; background: #0f0f10; overflow: hidden; }
</style>
</head>
<body>
<div id="yt-player"></div>
<script src="https://www.youtube.com/iframe_api"></script>
<script>
  let player = null;
  let ready = false;
  let pendingLoad = null;
  let lastPlaying = false;

  function emit(payload) {
    window.parent.postMessage(Object.assign({ channel: 'syncline_sdk', provider: 'ytmusic' }, payload), '*');
  }

  function applyLoad(cmd) {
    if (!player || !ready) {
      pendingLoad = cmd;
      return;
    }
    try {
      if (typeof cmd.volume === 'number') player.setVolume(cmd.volume);
      if (cmd.autoPlay) {
        player.loadVideoById({ videoId: cmd.videoId, startSeconds: cmd.startSec || 0 });
      } else {
        player.cueVideoById({ videoId: cmd.videoId, startSeconds: cmd.startSec || 0 });
      }
      if (typeof cmd.rate === 'number') {
        setTimeout(() => { try { player.setPlaybackRate(cmd.rate); } catch {} }, 350);
      }
    } catch (err) {
      emit({ event: 'error', message: String(err) });
    }
  }

  window.onYouTubeIframeAPIReady = function() {
    player = new YT.Player('yt-player', {
      width: '100%',
      height: '100%',
      playerVars: {
        autoplay: 1,
        controls: 1,
        rel: 0,
        modestbranding: 1,
        playsinline: 1
      },
      events: {
        onReady: function() {
          ready = true;
          emit({ event: 'ready' });
          if (pendingLoad) {
            const p = pendingLoad;
            pendingLoad = null;
            applyLoad(p);
          }
        },
        onStateChange: function(ev) {
          if (ev.data === YT.PlayerState.ENDED) {
            lastPlaying = false;
            emit({ event: 'state', isPlaying: false, currentTime: player.getDuration() || 0, duration: player.getDuration() || 0 });
            emit({ event: 'ended' });
          } else if (ev.data === YT.PlayerState.PLAYING) {
            lastPlaying = true;
            emit({ event: 'state', isPlaying: true, currentTime: player.getCurrentTime() || 0, duration: player.getDuration() || 0 });
          } else if (ev.data === YT.PlayerState.PAUSED) {
            lastPlaying = false;
            emit({ event: 'state', isPlaying: false, currentTime: player.getCurrentTime() || 0, duration: player.getDuration() || 0 });
          }
        },
        onError: function(ev) {
          const code = ev.data;
          const msg = code === 101 || code === 150
            ? 'Владелец видео запретил встраивание в сторонние плееры (YouTube код ' + code + ')'
            : 'Ошибка YouTube IFrame Player (код ' + code + ')';
          emit({ event: 'error', code: code, message: msg });
        }
      }
    });
  };

  setInterval(function() {
    if (!ready || !player) return;
    try {
      const state = player.getPlayerState();
      const playing = state === YT.PlayerState.PLAYING;
      const ct = Number(player.getCurrentTime() || 0);
      const dur = Number(player.getDuration() || 0);
      if (playing || playing !== lastPlaying) {
        lastPlaying = playing;
        emit({ event: 'state', isPlaying: playing, currentTime: ct, duration: dur });
      }
    } catch {}
  }, 220);

  window.addEventListener('message', function(e) {
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.cmd === 'load') applyLoad(d);
    else if (d.cmd === 'play' && ready && player) player.playVideo();
    else if (d.cmd === 'pause' && ready && player) player.pauseVideo();
    else if (d.cmd === 'seek' && ready && player) player.seekTo(Number(d.sec || 0), true);
    else if (d.cmd === 'volume' && ready && player) player.setVolume(Number(d.volume || 0));
    else if (d.cmd === 'rate' && ready && player) {
      try { player.setPlaybackRate(Number(d.rate || 1)); } catch {}
    }
  });
</script>
</body>
</html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  }

  private serveSoundcloudSdkPage(res: http.ServerResponse): void {
    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body, #sc-frame { margin: 0; padding: 0; width: 100%; height: 100%; border: 0; background: #0f0f10; overflow: hidden; }
</style>
</head>
<body>
<iframe id="sc-frame" allow="autoplay" src="https://w.soundcloud.com/player/?url=https%3A//soundcloud.com&auto_play=false&visual=true"></iframe>
<script src="https://w.soundcloud.com/player/api.js"></script>
<script>
  const frame = document.getElementById('sc-frame');
  let widget = null;
  let durationSec = 0;

  function emit(payload) {
    window.parent.postMessage(Object.assign({ channel: 'syncline_sdk', provider: 'soundcloud' }, payload), '*');
  }

  function ensureWidget() {
    if (widget || !window.SC) return widget;
    widget = window.SC.Widget(frame);
    widget.bind(window.SC.Widget.Events.PLAY, function() {
      widget.getDuration(function(ms) {
        durationSec = (ms || 0) / 1000;
        emit({ event: 'state', isPlaying: true, currentTime: 0, duration: durationSec });
      });
    });
    widget.bind(window.SC.Widget.Events.PAUSE, function() {
      widget.getPosition(function(ms) {
        emit({ event: 'state', isPlaying: false, currentTime: (ms || 0) / 1000, duration: durationSec });
      });
    });
    widget.bind(window.SC.Widget.Events.PLAY_PROGRESS, function(ev) {
      const ct = (ev && ev.currentPosition ? ev.currentPosition : 0) / 1000;
      emit({ event: 'state', isPlaying: true, currentTime: ct, duration: durationSec });
    });
    widget.bind(window.SC.Widget.Events.FINISH, function() {
      emit({ event: 'state', isPlaying: false, currentTime: durationSec, duration: durationSec });
      emit({ event: 'ended' });
    });
    widget.bind(window.SC.Widget.Events.ERROR, function() {
      emit({ event: 'error', message: 'SoundCloud Widget не смог загрузить трек' });
    });
    return widget;
  }

  window.addEventListener('message', function(e) {
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    const w = ensureWidget();
    if (!w) return;
    if (d.cmd === 'load' && d.url) {
      w.load(d.url, {
        auto_play: Boolean(d.autoPlay),
        visual: true,
        show_comments: false,
        show_user: true,
        callback: function() {
          if (typeof d.volume === 'number') w.setVolume(d.volume);
          if (d.startSec && d.startSec > 0) w.seekTo(d.startSec * 1000);
          w.getDuration(function(ms) { durationSec = (ms || 0) / 1000; });
        }
      });
    } else if (d.cmd === 'play') w.play();
    else if (d.cmd === 'pause') w.pause();
    else if (d.cmd === 'seek') w.seekTo(Number(d.sec || 0) * 1000);
    else if (d.cmd === 'volume') w.setVolume(Number(d.volume || 0));
  });
</script>
</body>
</html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  }

  stop(): void {
    this.httpsAgent.destroy();
    this.httpAgent.destroy();
    this.server.close();
  }
}
