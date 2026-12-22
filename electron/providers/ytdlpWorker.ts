import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import readline from 'node:readline';
import type { DirectStreamInfo } from './ytdlp';

const WORKER_SCRIPT = `
import sys, json
try:
    import yt_dlp
except Exception as e:
    sys.stdout.write(json.dumps({"fatal": str(e)}) + "\\n")
    sys.stdout.flush()
    sys.exit(1)

opts = {
    'quiet': True,
    'no_warnings': True,
    'nocheckcertificate': True,
    'noplaylist': True,
    'source_address': '0.0.0.0',
    'format': 'http_mp3_1_0/bestaudio[protocol^=http][protocol!=http_dash_segments][ext=webm]/bestaudio[protocol^=http][protocol!=http_dash_segments][ext=m4a]/bestaudio[protocol^=http][protocol!=http_dash_segments]/bestaudio',
    'extractor_args': {'youtube': {'skip': ['hls', 'dash', 'translated_subs']}},
}
ydl = yt_dlp.YoutubeDL(opts)
sys.stdout.write(json.dumps({"ready": True}) + "\\n")
sys.stdout.flush()

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    req_id = None
    try:
        req = json.loads(line)
        req_id = req.get("id")
        url = req.get("url")
        info = ydl.extract_info(url, download=False)
        if not info or not info.get("url"):
            raise RuntimeError("No stream URL extracted")
        res = {
            "id": req_id,
            "ok": True,
            "data": {
                "url": info.get("url"),
                "httpHeaders": info.get("http_headers") or {},
                "protocol": info.get("protocol") or "https",
                "ext": info.get("ext") or "webm",
                "duration": info.get("duration") if isinstance(info.get("duration"), (int, float)) else None,
            }
        }
    except Exception as e:
        res = {"id": req_id, "ok": False, "error": str(e)}
    sys.stdout.write(json.dumps(res) + "\\n")
    sys.stdout.flush()
`;

interface PendingJob {
  id: number;
  url: string;
  priority: 'high' | 'low';
  resolve: (info: DirectStreamInfo) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const IDLE_SLEEP_MS = 300_000; // Keep warm worker alive 5 min between tracks to avoid cold restarts

class SingleWorker {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready = false;
  private busy = false;
  private failedPermanently = false;
  private currentJob: PendingJob | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private onIdle: () => void;

  constructor(onIdle: () => void) {
    this.onIdle = onIdle;
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleSleep(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      if (!this.busy && this.proc) {
        this.kill();
      }
    }, IDLE_SLEEP_MS);
  }

  isAvailable(): boolean {
    return !this.failedPermanently && !this.busy;
  }

  isFailed(): boolean {
    return this.failedPermanently;
  }

  start(): void {
    if (this.proc || this.failedPermanently) return;
    try {
      const proc = spawn('python3', ['-u', '-c', WORKER_SCRIPT], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.proc = proc;
      this.ready = false;

      const rl = readline.createInterface({ input: proc.stdout });
      rl.on('line', (line) => {
        try {
          const msg = JSON.parse(line);
          if (msg.fatal) {
            this.failedPermanently = true;
            this.failCurrentJob(new Error(msg.fatal));
            this.kill();
            return;
          }
          if (msg.ready) {
            this.ready = true;
            if (this.currentJob && this.proc) {
              this.proc.stdin.write(
                JSON.stringify({ id: this.currentJob.id, url: this.currentJob.url }) + '\n'
              );
            } else {
              this.onIdle();
            }
            return;
          }
          if (this.currentJob && msg.id === this.currentJob.id) {
            const job = this.currentJob;
            this.currentJob = null;
            this.busy = false;
            clearTimeout(job.timer);
            if (msg.ok && msg.data?.url) {
              job.resolve({
                url: msg.data.url,
                httpHeaders: msg.data.httpHeaders || {},
                protocol: msg.data.protocol || 'https',
                ext: msg.data.ext || 'webm',
                duration: typeof msg.data.duration === 'number' ? msg.data.duration : undefined,
              });
            } else {
              job.reject(new Error(msg.error || 'yt_dlp worker extraction failed'));
            }
            this.scheduleIdleSleep();
            this.onIdle();
          }
        } catch {
          // Ignore non-JSON lines
        }
      });

      proc.on('exit', () => {
        this.proc = null;
        this.ready = false;
        this.failCurrentJob(new Error('yt_dlp worker exited unexpectedly'));
        this.busy = false;
      });

      proc.on('error', () => {
        this.failedPermanently = true;
        this.proc = null;
        this.failCurrentJob(new Error('python3 unavailable'));
        this.busy = false;
      });
    } catch {
      this.failedPermanently = true;
    }
  }

  run(job: PendingJob): void {
    this.clearIdleTimer();
    this.busy = true;
    this.currentJob = job;
    if (!this.proc) {
      this.start();
    }
    if (this.ready && this.proc) {
      this.proc.stdin.write(JSON.stringify({ id: job.id, url: job.url }) + '\n');
    }
  }

  private failCurrentJob(err: Error): void {
    if (this.currentJob) {
      const job = this.currentJob;
      this.currentJob = null;
      clearTimeout(job.timer);
      job.reject(err);
    }
  }

  kill(): void {
    this.clearIdleTimer();
    if (this.proc) {
      try {
        this.proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      this.proc = null;
    }
    this.ready = false;
    this.busy = false;
    this.failCurrentJob(new Error('Worker shut down'));
  }
}

class YtDlpWorkerPool {
  private workers: SingleWorker[] = [];
  private queue: PendingJob[] = [];
  private nextId = 1;
  private initialized = false;

  private ensureInit(): void {
    if (this.initialized) return;
    this.initialized = true;
    // Worker 0 is reserved exclusively for high-priority user clicks; workers 1-2 serve both clicks & background prefetch
    for (let i = 0; i < 3; i++) {
      const w = new SingleWorker(() => this.drain());
      this.workers.push(w);
    }
    // Pre-warm primary click worker immediately
    this.workers[0].start();
  }

  warmUp(): void {
    this.ensureInit();
    // Only pre-warm 1 worker to save RAM; 2nd spawns on demand & auto-sleeps after 90s idle
    if (this.workers[0]) {
      this.workers[0].start();
    }
  }

  isAvailable(): boolean {
    this.ensureInit();
    return this.workers.some((w) => !w.isFailed());
  }

  extract(url: string, priority: 'high' | 'low' = 'high'): Promise<DirectStreamInfo> {
    this.ensureInit();
    if (!this.isAvailable()) {
      return Promise.reject(new Error('No warm python yt_dlp workers available'));
    }

    return new Promise<DirectStreamInfo>((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        const idx = this.queue.findIndex((j) => j.id === id);
        if (idx >= 0) this.queue.splice(idx, 1);
        reject(new Error('Warm yt_dlp worker timeout'));
      }, 18000);

      const job: PendingJob = { id, url, priority, resolve, reject, timer };
      if (priority === 'high') {
        this.queue.unshift(job);
      } else {
        this.queue.push(job);
      }
      this.drain();
    });
  }

  private drain(): void {
    let progressed = true;
    while (progressed && this.queue.length > 0) {
      progressed = false;
      for (let i = 0; i < this.queue.length; i++) {
        const job = this.queue[i];
        // Worker 0 is strictly reserved for high-priority clicked tracks so prefetch NEVER blocks playback!
        const candidateWorkers =
          job.priority === 'high' ? this.workers : this.workers.slice(1);
        const worker = candidateWorkers.find((w) => w.isAvailable());
        if (worker) {
          this.queue.splice(i, 1);
          worker.run(job);
          progressed = true;
          break;
        }
      }
    }
  }

  shutdown(): void {
    for (const job of this.queue) {
      clearTimeout(job.timer);
      job.reject(new Error('Worker pool shut down'));
    }
    this.queue = [];
    for (const w of this.workers) {
      w.kill();
    }
    this.workers = [];
    this.initialized = false;
  }
}

export const ytdlpWorkerPool = new YtDlpWorkerPool();
