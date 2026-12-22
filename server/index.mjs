import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createDatabase } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 43850);
const HOST = process.env.HOST || '0.0.0.0';
const LEGACY_JSON_PATH = process.env.SOCIAL_DB_PATH || path.join(__dirname, 'data', 'social-db.json');
const DATA_DIR = path.dirname(LEGACY_JSON_PATH);
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const DEVICE_CODE_TTL_MS = 1000 * 60 * 5; // 5 minutes one-time login code
const deviceCodes = new Map(); // 6-digit code -> { userId, expiresAt }
const emailResetCodes = new Map(); // email -> { userId, code, expiresAt }
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function sendEmailIfConfigured(to, subject, text) {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const from = (process.env.MAIL_FROM || 'SyncLine <onboarding@resend.dev>').trim();
  if (!apiKey) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to, subject, text }),
      signal: AbortSignal.timeout(8000),
    });
    return r.ok;
  } catch {
    return false;
  }
}

const db = await createDatabase({
  dataDir: DATA_DIR,
  legacyJsonPath: LEGACY_JSON_PATH,
});

// Periodically purge expired sessions
setInterval(() => {
  db.purgeExpiredSessions().catch(() => {});
}, 60 * 60 * 1000).unref?.();

// In-memory sliding-window rate limiter (per IP + bucket)
const rateBuckets = new Map();
function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function isRateLimited(ip, bucket, maxHits, windowMs) {
  const now = Date.now();
  const key = `${bucket}:${ip}`;
  let hits = rateBuckets.get(key) || [];
  hits = hits.filter((ts) => now - ts < windowMs);
  if (hits.length >= maxHits) {
    rateBuckets.set(key, hits);
    return true;
  }
  hits.push(now);
  rateBuckets.set(key, hits);
  return false;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, hits] of rateBuckets.entries()) {
    const fresh = hits.filter((ts) => now - ts < 15 * 60 * 1000);
    if (fresh.length === 0) rateBuckets.delete(k);
    else rateBuckets.set(k, fresh);
  }
}, 5 * 60 * 1000).unref?.();

const AVATAR_COLORS = [
  '#dc2626',
  '#ef4444',
  '#f59e0b',
  '#10b981',
  '#06b6d4',
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
];

// Runtime live state (in memory)
/** Map<userId, Set<WebSocket>> */
const userSockets = new Map();
/** Map<userId, { track, isPlaying, position, updatedAt, roomId? }> */
const livePresence = new Map();
/** Map<roomCode, RoomState> */
const rooms = new Map();

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, origHash] = String(stored || '').split(':');
  if (!salt || !origHash) return false;
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(origHash, 'hex'));
}

function sanitizeUser(u, opts = {}) {
  const presence = livePresence.get(u.id);
  const sockets = userSockets.get(u.id);
  const online = Boolean(sockets && sockets.size > 0);
  const out = {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    avatarColor: u.avatarColor,
    avatarUrl: u.avatarUrl || '',
    bannerUrl: u.bannerUrl || '',
    bannerGradient: u.bannerGradient || '#1e1e22',
    country: u.country || '',
    city: u.city || '',
    bio: u.bio || '',
    linkedServices: u.linkedServices || {
      ytmusic: true,
      soundcloud: true,
      spotify: false,
    },
    likedTracksCount: Array.isArray(u.likedTracks) ? u.likedTracks.length : 0,
    friendsCount: Array.isArray(u.friends) ? u.friends.length : 0,
    online,
    nowPlaying: online && presence?.track ? presence : null,
    roomId: online ? presence?.roomId || null : null,
  };
  if (opts.includePrivate) {
    out.email = u.email || '';
    out.emailVerified = Boolean(u.emailVerified);
  }
  return out;
}

function serializePostWithAuthors(p, authorMap, viewerId) {
  const author = authorMap.get(p.authorId);
  if (!author) return null;
  const likes = Array.isArray(p.likes) ? p.likes : [];
  return {
    id: p.id,
    kind: p.kind,
    author: sanitizeUser(author),
    text: p.text || '',
    track: p.track || null,
    likesCount: likes.length,
    likedByMe: Boolean(viewerId && likes.includes(viewerId)),
    repostCount: p.repostCount || 0,
    repostedFrom: p.repostedFrom || null,
    createdAt: p.createdAt,
  };
}

async function serializePosts(posts, viewerId) {
  if (!posts.length) return [];
  const authorIds = posts.map((p) => p.authorId);
  const authors = await db.getUsersByIds(authorIds);
  const authorMap = new Map(authors.map((a) => [a.id, a]));
  return posts.map((p) => serializePostWithAuthors(p, authorMap, viewerId)).filter(Boolean);
}

async function serializeSinglePost(post, viewerId) {
  const author = await db.getUserById(post.authorId);
  if (!author) return null;
  return serializePostWithAuthors(post, new Map([[author.id, author]]), viewerId);
}

async function broadcastNewPost(post) {
  const author = await db.getUserById(post.authorId);
  if (!author) return;
  const authorMap = new Map([[author.id, author]]);
  const recipients = new Set([author.id, ...(author.friends || [])]);
  for (const rid of recipients) {
    const serialized = serializePostWithAuthors(post, authorMap, rid);
    if (serialized) {
      sendToUser(rid, { type: 'feed_post', post: serialized });
    }
  }
}

async function getFriendsForUser(userId) {
  const friendIds = await db.getFriendIds(userId);
  if (!friendIds.length) return [];
  const friends = await db.getUsersByIds(friendIds);
  return friends.map(sanitizeUser);
}

async function getFriendRequestsForUser(userId) {
  const { incomingIds, outgoingIds } = await db.getFriendRequestIds(userId);
  const [incomingUsers, outgoingUsers] = await Promise.all([
    incomingIds.length ? db.getUsersByIds(incomingIds) : Promise.resolve([]),
    outgoingIds.length ? db.getUsersByIds(outgoingIds) : Promise.resolve([]),
  ]);
  const incMap = new Map(incomingUsers.map((u) => [u.id, sanitizeUser(u)]));
  const outMap = new Map(outgoingUsers.map((u) => [u.id, sanitizeUser(u)]));
  return {
    incoming: incomingIds.map((id) => incMap.get(id)).filter(Boolean),
    outgoing: outgoingIds.map((id) => outMap.get(id)).filter(Boolean),
  };
}

function sendToUser(userId, payload) {
  const sockets = userSockets.get(userId);
  if (!sockets) return;
  const raw = JSON.stringify(payload);
  for (const ws of sockets) {
    if (ws.readyState === 1) ws.send(raw);
  }
}

async function broadcastPresenceToFriends(userId) {
  const u = await db.getUserById(userId);
  if (!u) return;
  const publicUser = sanitizeUser(u);
  const friendIds = Array.isArray(u.friends) ? u.friends : [];
  for (const fid of friendIds) {
    sendToUser(fid, { type: 'friend_update', user: publicUser });
  }
}

async function serializeRoom(room) {
  const memberUsers = await db.getUsersByIds(Array.from(room.memberIds));
  return {
    code: room.code,
    name: room.name,
    hostId: room.hostId,
    track: room.track,
    isPlaying: room.isPlaying,
    position: room.position,
    updatedAt: room.updatedAt,
    queue: room.queue,
    messages: room.messages.slice(-50),
    members: memberUsers.map(sanitizeUser),
  };
}

async function broadcastRoom(room) {
  const serialized = await serializeRoom(room);
  const payload = { type: 'room_state', room: serialized };
  for (const mid of room.memberIds) {
    sendToUser(mid, payload);
  }
}

async function leaveCurrentRoom(userId) {
  const pres = livePresence.get(userId);
  const oldCode = pres?.roomId;
  if (!oldCode) return;

  const room = rooms.get(oldCode);
  if (pres) pres.roomId = null;

  if (room) {
    room.memberIds.delete(userId);
    if (room.memberIds.size === 0) {
      rooms.delete(oldCode);
    } else {
      if (room.hostId === userId) {
        room.hostId = Array.from(room.memberIds)[0];
      }
      await broadcastRoom(room);
    }
  }
  await broadcastPresenceToFriends(userId);
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `SYNC-${suffix}`;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 4_000_000) reject(new Error('Payload too large'));
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function jsonRes(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(JSON.stringify(obj));
}

async function issueToken(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  await db.createSession(token, userId, Date.now() + TOKEN_TTL_MS);
  return token;
}

async function getAuthUser(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const userId = await db.resolveSession(token);
  if (!userId) return null;
  return db.getUserById(userId);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    });
    res.end();
    return;
  }

  const parsed = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const pathname = parsed.pathname;
  const clientIp = getClientIp(req);

  try {
    // 6-digit cross-device login code (Desktop PC <-> PC)
    if (pathname === '/api/auth/device-code' && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const now = Date.now();
      for (const [k, v] of deviceCodes.entries()) {
        if (v.expiresAt <= now) deviceCodes.delete(k);
      }
      let sixDigit = '';
      for (let i = 0; i < 8; i++) {
        const candidate = String(crypto.randomInt(100000, 1000000));
        if (!deviceCodes.has(candidate)) { sixDigit = candidate; break; }
      }
      const expiresAt = now + DEVICE_CODE_TTL_MS;
      deviceCodes.set(sixDigit, { userId: user.id, expiresAt });
      return jsonRes(res, 200, {
        code: `${sixDigit.slice(0, 3)}-${sixDigit.slice(3)}`,
        rawCode: sixDigit,
        expiresInSec: Math.floor(DEVICE_CODE_TTL_MS / 1000),
      });
    }

    if (pathname === '/api/auth/device-code/login' && req.method === 'POST') {
      if (isRateLimited(clientIp, 'auth', 12, 15 * 60 * 1000)) {
        return jsonRes(res, 429, { error: 'Слишком много попыток. Попробуйте через 15 минут.' });
      }
      const body = await readJsonBody(req);
      const digits = String(body.code || '').replace(/\D/g, '');
      const entry = deviceCodes.get(digits);
      deviceCodes.delete(digits); // single-use
      if (!entry || entry.expiresAt <= Date.now()) {
        return jsonRes(res, 401, { error: 'Код неверный или истёк (действует 5 минут)' });
      }
      const user = await db.getUserById(entry.userId);
      if (!user) return jsonRes(res, 404, { error: 'Аккаунт не найден' });
      const token = await issueToken(user.id);
      const friends = await getFriendsForUser(user.id);
      return jsonRes(res, 200, {
        token,
        user: sanitizeUser(user, { includePrivate: true }),
        friends,
      });
    }

    // Change password for authenticated user (works even if old password was forgotten on an already signed-in device)
    if (pathname === '/api/auth/change-password' && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const body = await readJsonBody(req);
      const newPassword = String(body.newPassword || '');
      if (newPassword.length < 4 || newPassword.length > 128) {
        return jsonRes(res, 400, { error: 'Пароль должен быть от 4 до 128 символов' });
      }
      if (typeof body.currentPassword === 'string' && body.currentPassword.length > 0) {
        if (!verifyPassword(body.currentPassword, user.passwordHash)) {
          return jsonRes(res, 400, { error: 'Текущий пароль указан неверно' });
        }
      }
      await db.updateUser(user.id, { passwordHash: hashPassword(newPassword) });
      return jsonRes(res, 200, { ok: true, message: 'Пароль успешно обновлён' });
    }

    // Bind / update email for authenticated user
    if (pathname === '/api/auth/email' && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (email && !EMAIL_RE.test(email)) {
        return jsonRes(res, 400, { error: 'Некорректный формат email' });
      }
      if (email) {
        const clash = await db.getUserByEmail(email);
        if (clash && clash.id !== user.id) {
          return jsonRes(res, 409, { error: 'Эта почта уже привязана к другому аккаунту' });
        }
      }
      const updated = await db.updateUser(user.id, { email, emailVerified: false });
      let mailSent = false;
      if (email) {
        mailSent = await sendEmailIfConfigured(
          email,
          'SyncLine — почта привязана',
          `Привет, ${updated.displayName} (@${updated.username})!\nПочта ${email} успешно привязана к твоему аккаунту SyncLine.`
        );
      }
      return jsonRes(res, 200, {
        ok: true,
        user: sanitizeUser(updated, { includePrivate: true }),
        mailSent,
      });
    }

    // Password reset via bound email (requires RESEND_API_KEY env var on server to email codes)
    if (pathname === '/api/auth/forgot-password' && req.method === 'POST') {
      if (isRateLimited(clientIp, 'auth', 8, 15 * 60 * 1000)) {
        return jsonRes(res, 429, { error: 'Слишком много запросов. Попробуйте позже.' });
      }
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!EMAIL_RE.test(email)) return jsonRes(res, 400, { error: 'Укажите корректный email' });
      const user = await db.getUserByEmail(email);
      if (!user) {
        return jsonRes(res, 404, { error: 'Аккаунт с такой почтой не найден' });
      }
      if (!process.env.RESEND_API_KEY) {
        return jsonRes(res, 503, {
          error: 'Отправка писем на сервере ещё не подключена (добавьте RESEND_API_KEY в Heroku Config Vars). Если вы уже вошли на другом устройстве — смените пароль в настройках или войдите по 6-значному коду.',
        });
      }
      const code = String(crypto.randomInt(100000, 1000000));
      emailResetCodes.set(email, { userId: user.id, code, expiresAt: Date.now() + 10 * 60 * 1000 });
      const sent = await sendEmailIfConfigured(
        email,
        'SyncLine — код сброса пароля',
        `Ваш код для сброса пароля SyncLine (@${user.username}): ${code}\nКод действует 10 минут.`
      );
      if (!sent) return jsonRes(res, 502, { error: 'Не удалось отправить письмо. Попробуйте позже.' });
      return jsonRes(res, 200, { ok: true, message: `Код сброса отправлен на ${email}` });
    }

    if (pathname === '/api/auth/reset-password' && req.method === 'POST') {
      if (isRateLimited(clientIp, 'auth', 10, 15 * 60 * 1000)) {
        return jsonRes(res, 429, { error: 'Слишком много попыток.' });
      }
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const code = String(body.code || '').replace(/\D/g, '');
      const newPassword = String(body.newPassword || '');
      const entry = emailResetCodes.get(email);
      if (!entry || entry.expiresAt <= Date.now() || entry.code !== code) {
        return jsonRes(res, 401, { error: 'Неверный или истёкший код сброса' });
      }
      if (newPassword.length < 4 || newPassword.length > 128) {
        return jsonRes(res, 400, { error: 'Новый пароль должен быть не короче 4 символов' });
      }
      emailResetCodes.delete(email);
      await db.updateUser(entry.userId, { passwordHash: hashPassword(newPassword), emailVerified: true });
      return jsonRes(res, 200, { ok: true, message: 'Пароль сброшен! Теперь можно войти.' });
    }

    // Cloud Playlists CRUD (PostgreSQL / SQLite)
    if (pathname === '/api/playlists' && req.method === 'GET') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const playlists = await db.getUserPlaylists(user.id);
      return jsonRes(res, 200, { playlists });
    }

    if (pathname === '/api/playlists' && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const body = await readJsonBody(req);
      if (!body?.id || !body?.name) return jsonRes(res, 400, { error: 'Некорректный плейлист' });
      const playlists = await db.saveUserPlaylist(user.id, body);
      return jsonRes(res, 200, { playlists });
    }

    if (pathname.startsWith('/api/playlists/') && req.method === 'DELETE') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const plId = decodeURIComponent(pathname.slice('/api/playlists/'.length));
      const playlists = await db.deleteUserPlaylist(user.id, plId);
      return jsonRes(res, 200, { playlists });
    }

    if ((pathname === '/download' || pathname === '/download/') && req.method === 'GET') {
      const winUrl = 'https://github.com/maksimsavcenko710-arch/SyncLine-Releases/releases/download/v0.1.0/SyncLine-Setup-0.1.0-x64.exe';
      const linUrl = 'https://github.com/maksimsavcenko710-arch/SyncLine-Releases/releases/download/v0.1.0/SyncLine-0.1.0-x86_64.AppImage';
      const relUrl = 'https://github.com/maksimsavcenko710-arch/SyncLine-Releases/releases/tag/v0.1.0';
      const html = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Скачать SyncLine — Windows & Linux</title>
<style>
  :root{--bg:#0f0f10;--card:#161618;--border:rgba(255,255,255,.09);--text:#f4f4f5;--muted:#a1a1aa;--accent:#dc2626;}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;background:radial-gradient(circle at 50% -10%,rgba(220,38,38,.18),transparent 52%),var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;display:grid;place-items:center;padding:24px}
  .wrap{width:100%;max-width:560px;background:var(--card);border:1px solid var(--border);border-radius:20px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,.55)}
  .brand{display:flex;align-items:center;gap:12px;margin-bottom:14px}
  .logo{width:42px;height:42px;border-radius:11px;background:var(--accent);display:grid;place-items:center;color:#fff}
  h1{margin:0;font-size:24px;letter-spacing:-.02em}
  .sub{color:var(--muted);font-size:14px;line-height:1.5;margin:0 0 22px}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
  @media(max-width:520px){.grid{grid-template-columns:1fr}}
  .dl{display:flex;flex-direction:column;gap:6px;padding:16px;border-radius:14px;text-decoration:none;color:#fff;background:#1d1d20;border:1px solid var(--border);transition:.15s}
  .dl.primary{background:var(--accent);border-color:rgba(255,255,255,.15)}
  .dl:hover{transform:translateY(-2px);filter:brightness(1.06)}
  .dl strong{font-size:15px}
  .dl span{font-size:12px;opacity:.8}
  .meta{margin-top:18px;padding-top:16px;border-top:1px solid var(--border);font-size:12.5px;color:var(--muted);display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px}
  .meta a{color:#fca5a5;text-decoration:none}
</style>
</head>
<body>
  <main class="wrap">
    <div class="brand">
      <div class="logo"><svg width="22" height="22" viewBox="0 0 16 16" fill="currentColor"><rect x="2" y="6" width="2.2" height="4" rx="1.1"/><rect x="6.9" y="2.5" width="2.2" height="11" rx="1.1"/><rect x="11.8" y="4.5" width="2.2" height="7" rx="1.1"/></svg></div>
      <div><h1>SyncLine v0.1.0</h1><div style="font-size:12px;color:var(--muted)">Десктопный музыкальный плеер</div></div>
    </div>
    <p class="sub">Единый поиск (YouTube Music, SoundCloud, Spotify), синхронизированные тексты песен, облачные плейлисты, профиль, друзья и совместные комнаты.</p>
    <div class="grid">
      <a class="dl primary" href="${winUrl}"><strong>Скачать для Windows</strong><span>Setup .exe (x64 • 86 МБ)</span></a>
      <a class="dl" href="${linUrl}"><strong>Скачать для Linux</strong><span>Универсальный .AppImage (x64 • 106 МБ)</span></a>
    </div>
    <div class="meta">
      <span>Облачный сервер и база PostgreSQL подключены автоматически</span>
      <a href="${relUrl}" target="_blank" rel="noreferrer">GitHub Releases ↗</a>
    </div>
  </main>
</body>
</html>`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(html);
      return;
    }

    if ((pathname === '/' || pathname === '/api/health') && req.method === 'GET') {
      const stats = await db.getStats();
      return jsonRes(res, 200, {
        ok: true,
        service: 'syncline-social',
        mode: 'desktop-backend',
        db: stats.dbDriver,
        users: stats.users,
        posts: stats.posts,
        activeRooms: rooms.size,
      });
    }

    if (pathname === '/api/logout' && req.method === 'POST') {
      const auth = req.headers.authorization || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (token) {
        await db.deleteSession(token);
      }
      return jsonRes(res, 200, { ok: true });
    }

    if (pathname === '/api/login' || pathname === '/api/register') {
      if (isRateLimited(clientIp, 'auth', 30, 15 * 60 * 1000)) {
        return jsonRes(res, 429, {
          error: 'Слишком много попыток входа. Попробуйте через 15 минут.',
        });
      }
    } else if (req.method === 'POST' || req.method === 'DELETE') {
      if (isRateLimited(clientIp, 'write', 60, 60 * 1000)) {
        return jsonRes(res, 429, { error: 'Слишком много запросов. Подождите немного.' });
      }
    }

    if (pathname === '/api/register' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const username = String(body.username || '')
        .trim()
        .toLowerCase()
        .replace(/^@/, '');
      const password = String(body.password || '');
      const displayName = String(body.displayName || username).trim();
      const email = String(body.email || '').trim().toLowerCase();

      if (!/^[a-z0-9_.-]{3,24}$/.test(username)) {
        return jsonRes(res, 400, {
          error: 'Логин должен содержать 3–24 символа (латиница, цифры, _ . -)',
        });
      }
      if (password.length < 4) {
        return jsonRes(res, 400, { error: 'Пароль должен быть не короче 4 символов' });
      }
      if (email && !EMAIL_RE.test(email)) {
        return jsonRes(res, 400, { error: 'Некорректный формат email' });
      }
      const existing = await db.getUserByUsername(username);
      if (existing) {
        return jsonRes(res, 409, { error: `Аккаунт @${username} уже занят` });
      }
      if (email) {
        const emailClash = await db.getUserByEmail(email);
        if (emailClash) {
          return jsonRes(res, 409, { error: 'Эта почта уже привязана к другому аккаунту' });
        }
      }

      const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
      const user = await db.createUser({
        id,
        username,
        displayName: displayName || username,
        email,
        emailVerified: false,
        passwordHash: hashPassword(password),
        avatarColor: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
        avatarUrl: '',
        bannerUrl: '',
        bannerGradient: '#1e1e22',
        country: '',
        city: '',
        bio: '',
        hideActivity: false,
        linkedServices: body.linkedServices || {
          ytmusic: true,
          soundcloud: true,
          spotify: false,
        },
        likedTracks: [],
        recentTracks: [],
        createdAt: Date.now(),
      });
      const issuedToken = await issueToken(id);

      return jsonRes(res, 201, {
        token: issuedToken,
        user: sanitizeUser(user, { includePrivate: true }),
        friends: [],
      });
    }

    if (pathname === '/api/login' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const rawLogin = String(body.username || body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      const user = rawLogin.includes('@') && EMAIL_RE.test(rawLogin)
        ? await db.getUserByEmail(rawLogin)
        : await db.getUserByUsername(rawLogin.replace(/^@/, ''));
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return jsonRes(res, 401, { error: 'Неверный логин/email или пароль' });
      }

      const token = await issueToken(user.id);
      const friends = await getFriendsForUser(user.id);

      return jsonRes(res, 200, {
        token,
        user: sanitizeUser(user, { includePrivate: true }),
        friends,
      });
    }

    if (pathname === '/api/me' && req.method === 'GET') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const [friends, friendRequests, serializedRooms, playlists] = await Promise.all([
        getFriendsForUser(user.id),
        getFriendRequestsForUser(user.id),
        Promise.all(Array.from(rooms.values()).map(serializeRoom)),
        db.getUserPlaylists(user.id),
      ]);
      return jsonRes(res, 200, {
        user: sanitizeUser(user, { includePrivate: true }),
        friends,
        friendRequests,
        rooms: serializedRooms,
        playlists,
        likedTracks: Array.isArray(user.likedTracks) ? user.likedTracks : [],
        recentTracks: Array.isArray(user.recentTracks) ? user.recentTracks : [],
      });
    }

    if (pathname === '/api/profile/services' && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const body = await readJsonBody(req);
      const patch = {
        linkedServices: {
          ytmusic: Boolean(body.ytmusic ?? true),
          soundcloud: Boolean(body.soundcloud ?? true),
          spotify: Boolean(body.spotify ?? false),
          spotifyName: body.spotifyName || undefined,
        },
      };
      if (typeof body.displayName === 'string' && body.displayName.trim()) {
        patch.displayName = body.displayName.trim().slice(0, 40);
      }
      if (typeof body.bio === 'string') {
        patch.bio = body.bio.trim().slice(0, 120);
      }
      const updated = await db.updateUser(user.id, patch);
      await broadcastPresenceToFriends(user.id);
      return jsonRes(res, 200, { user: sanitizeUser(updated) });
    }

    if (pathname === '/api/profile/update' && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const body = await readJsonBody(req);
      const patch = {};

      if (typeof body.username === 'string') {
        const nextUsername = body.username.trim().toLowerCase().replace(/^@/, '');
        if (!/^[a-z0-9_.-]{3,24}$/.test(nextUsername)) {
          return jsonRes(res, 400, {
            error: 'Юзернейм: 3–24 символа (латиница, цифры, _ . -)',
          });
        }
        const clash = await db.getUserByUsername(nextUsername);
        if (clash && clash.id !== user.id) {
          return jsonRes(res, 409, { error: `Юзернейм @${nextUsername} уже занят` });
        }
        patch.username = nextUsername;
      }

      if (typeof body.displayName === 'string' && body.displayName.trim()) {
        patch.displayName = body.displayName.trim().slice(0, 40);
      }
      if (typeof body.bio === 'string') {
        patch.bio = body.bio.trim().slice(0, 180);
      }
      if (typeof body.country === 'string') {
        patch.country = body.country.trim().slice(0, 60);
      }
      if (typeof body.city === 'string') {
        patch.city = body.city.trim().slice(0, 60);
      }
      if (typeof body.avatarUrl === 'string') {
        patch.avatarUrl = body.avatarUrl.trim().slice(0, 600_000);
      }
      if (typeof body.bannerUrl === 'string') {
        patch.bannerUrl = body.bannerUrl.trim().slice(0, 900_000);
      }
      if (typeof body.bannerGradient === 'string' && body.bannerGradient.trim()) {
        patch.bannerGradient = body.bannerGradient.trim().slice(0, 140);
      }
      if (typeof body.avatarColor === 'string' && body.avatarColor.trim()) {
        patch.avatarColor = body.avatarColor.trim().slice(0, 30);
      }
      if (typeof body.hideActivity === 'boolean') {
        patch.hideActivity = body.hideActivity;
      }

      const updated = await db.updateUser(user.id, patch);
      await broadcastPresenceToFriends(user.id);
      return jsonRes(res, 200, { user: sanitizeUser(updated) });
    }

    if (pathname.startsWith('/api/users/profile/') && req.method === 'GET') {
      const viewer = getAuthUser ? await getAuthUser(req) : null;
      if (!viewer) return jsonRes(res, 401, { error: 'Не авторизован' });
      const targetUsername = decodeURIComponent(pathname.replace('/api/users/profile/', ''))
        .trim()
        .toLowerCase();
      const target = await db.getUserByUsername(targetUsername);
      if (!target) return jsonRes(res, 404, { error: 'Пользователь не найден' });

      const [rawPosts, sentReq, receivedReq] = await Promise.all([
        db.getUserPosts(target.id, 50),
        db.hasFriendRequest(viewer.id, target.id),
        db.hasFriendRequest(target.id, viewer.id),
      ]);
      const userPosts = await serializePosts(rawPosts, viewer.id);

      return jsonRes(res, 200, {
        user: sanitizeUser(target),
        posts: userPosts,
        likedTracks: Array.isArray(target.likedTracks) ? target.likedTracks.slice(0, 50) : [],
        isFriend: (viewer.friends || []).includes(target.id),
        requestSent: sentReq,
        requestReceived: receivedReq,
      });
    }

    if (pathname === '/api/tracks/like' && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const body = await readJsonBody(req);
      const track = body.track;
      if (!track?.id) return jsonRes(res, 400, { error: 'Некорректный трек' });

      let likedTracks = Array.isArray(user.likedTracks) ? [...user.likedTracks] : [];
      const exists = likedTracks.some((t) => t.id === track.id);
      const forceLiked = typeof body.liked === 'boolean' ? body.liked : !exists;

      if (forceLiked && !exists) {
        likedTracks.unshift(track);
        likedTracks = likedTracks.slice(0, 100);
      } else if (!forceLiked && exists) {
        likedTracks = likedTracks.filter((t) => t.id !== track.id);
      }
      const updated = await db.updateUser(user.id, { likedTracks });
      return jsonRes(res, 200, {
        liked: forceLiked,
        likedTracks: updated.likedTracks,
        user: sanitizeUser(updated),
      });
    }

    if (pathname === '/api/feed' && req.method === 'GET') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const visibleAuthors = [user.id, ...(user.friends || [])];
      const rawPosts = await db.getFeedPosts(visibleAuthors, 60);
      const feed = await serializePosts(rawPosts, user.id);
      return jsonRes(res, 200, { posts: feed });
    }

    if (pathname === '/api/posts' && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const body = await readJsonBody(req);
      const kind = body.kind === 'repost' ? 'repost' : 'quote';
      const text = String(body.text || '').trim().slice(0, 400);
      const track = body.track || null;

      if (kind === 'quote' && !text) {
        return jsonRes(res, 400, { error: 'Введите текст цитаты' });
      }
      if (kind === 'repost' && !track && !text) {
        return jsonRes(res, 400, { error: 'Укажите трек для репоста' });
      }

      let repostedFrom = null;
      if (body.originalPostId) {
        const orig = await db.getPostById(body.originalPostId);
        if (orig) {
          await db.incrementRepostCount(orig.id);
          const origAuthor = await db.getUserById(orig.authorId);
          if (origAuthor) {
            repostedFrom = { username: origAuthor.username, displayName: origAuthor.displayName };
          }
        }
      }

      const post = await db.createPost({
        id: `post_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        kind,
        authorId: user.id,
        text,
        track,
        repostCount: 0,
        repostedFrom,
        createdAt: Date.now(),
      });

      await broadcastNewPost(post);
      const serialized = await serializeSinglePost(post, user.id);
      return jsonRes(res, 201, { post: serialized });
    }

    if (pathname.startsWith('/api/posts/') && pathname.endsWith('/like') && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const postId = pathname.slice('/api/posts/'.length, -'/like'.length);
      const existing = await db.getPostById(postId);
      if (!existing) return jsonRes(res, 404, { error: 'Пост не найден' });

      const updated = await db.togglePostLike(postId, user.id);
      const serialized = await serializeSinglePost(updated, user.id);
      return jsonRes(res, 200, { post: serialized });
    }

    if (pathname.startsWith('/api/posts/') && req.method === 'DELETE') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const postId = pathname.slice('/api/posts/'.length);
      const deleted = await db.deletePost(postId, user.id);
      if (!deleted) return jsonRes(res, 404, { error: 'Пост не найден' });
      return jsonRes(res, 200, { ok: true });
    }

    if (pathname === '/api/users/search' && req.method === 'GET') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const q = (parsed.searchParams.get('q') || '').trim().toLowerCase().replace(/^@/, '');
      const matches = await db.searchUsers(user.id, q, 30);
      return jsonRes(res, 200, { users: matches.map(sanitizeUser) });
    }

    if (pathname === '/api/friends/requests' && req.method === 'GET') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const friendRequests = await getFriendRequestsForUser(user.id);
      return jsonRes(res, 200, friendRequests);
    }

    if (pathname === '/api/friends/add' && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const body = await readJsonBody(req);
      const targetName = String(body.username || '')
        .trim()
        .toLowerCase()
        .replace(/^@/, '');
      const target = await db.getUserByUsername(targetName);
      if (!target) return jsonRes(res, 404, { error: `Пользователь @${targetName} не найден` });
      if (target.id === user.id) {
        return jsonRes(res, 400, { error: 'Нельзя добавить самого себя' });
      }

      if ((user.friends || []).includes(target.id)) {
        const [myFriends, myReqs] = await Promise.all([
          getFriendsForUser(user.id),
          getFriendRequestsForUser(user.id),
        ]);
        return jsonRes(res, 200, {
          status: 'already_friends',
          friends: myFriends,
          friendRequests: myReqs,
        });
      }

      // If target already sent us a request -> auto-accept mutually!
      const incomingFromTarget = await db.hasFriendRequest(target.id, user.id);
      if (incomingFromTarget) {
        await db.deleteFriendRequest(target.id, user.id);
        await db.deleteFriendRequest(user.id, target.id);
        await db.addFriendship(user.id, target.id);

        const [myFriends, targetFriends, myReqs, targetReqs] = await Promise.all([
          getFriendsForUser(user.id),
          getFriendsForUser(target.id),
          getFriendRequestsForUser(user.id),
          getFriendRequestsForUser(target.id),
        ]);
        sendToUser(target.id, { type: 'friends_list', friends: targetFriends });
        sendToUser(target.id, { type: 'friend_requests', ...targetReqs });
        sendToUser(target.id, { type: 'friend_request_accepted', user: sanitizeUser(user) });
        return jsonRes(res, 200, {
          status: 'accepted',
          friends: myFriends,
          friendRequests: myReqs,
        });
      }

      await db.createFriendRequest(user.id, target.id);
      const [myFriends, myReqs, targetReqs] = await Promise.all([
        getFriendsForUser(user.id),
        getFriendRequestsForUser(user.id),
        getFriendRequestsForUser(target.id),
      ]);
      sendToUser(target.id, { type: 'friend_requests', ...targetReqs });
      sendToUser(target.id, { type: 'friend_request_incoming', from: sanitizeUser(user) });
      return jsonRes(res, 200, {
        status: 'requested',
        friends: myFriends,
        friendRequests: myReqs,
      });
    }

    if (pathname === '/api/friends/accept' && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const body = await readJsonBody(req);
      const fromId = String(body.userId || '');
      const hasReq = await db.hasFriendRequest(fromId, user.id);
      if (!hasReq) {
        return jsonRes(res, 404, { error: 'Запрос в друзья не найден' });
      }

      await db.deleteFriendRequest(fromId, user.id);
      await db.deleteFriendRequest(user.id, fromId);
      await db.addFriendship(user.id, fromId);

      const [myFriends, fromFriends, myReqs, fromReqs] = await Promise.all([
        getFriendsForUser(user.id),
        getFriendsForUser(fromId),
        getFriendRequestsForUser(user.id),
        getFriendRequestsForUser(fromId),
      ]);
      sendToUser(fromId, { type: 'friends_list', friends: fromFriends });
      sendToUser(fromId, { type: 'friend_requests', ...fromReqs });
      sendToUser(fromId, { type: 'friend_request_accepted', user: sanitizeUser(user) });
      return jsonRes(res, 200, { friends: myFriends, friendRequests: myReqs });
    }

    if (pathname === '/api/friends/decline' && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const body = await readJsonBody(req);
      const otherId = String(body.userId || '');
      await db.deleteFriendRequest(otherId, user.id);
      await db.deleteFriendRequest(user.id, otherId);

      const [myFriends, myReqs, otherReqs] = await Promise.all([
        getFriendsForUser(user.id),
        getFriendRequestsForUser(user.id),
        getFriendRequestsForUser(otherId),
      ]);
      sendToUser(otherId, { type: 'friend_requests', ...otherReqs });
      return jsonRes(res, 200, { friends: myFriends, friendRequests: myReqs });
    }

    if (pathname === '/api/dm/unread' && req.method === 'GET') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const unread = await db.getUnreadDmCounts(user.id);
      return jsonRes(res, 200, { unread });
    }

    if (pathname.startsWith('/api/dm/') && req.method === 'GET') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const friendId = decodeURIComponent(pathname.slice('/api/dm/'.length));
      if (!friendId) return jsonRes(res, 400, { error: 'Не указан пользователь' });
      await db.markDirectMessagesRead(user.id, friendId);
      const messages = await db.getDirectMessages(user.id, friendId, 100);
      const unread = await db.getUnreadDmCounts(user.id);
      return jsonRes(res, 200, { messages, unread });
    }

    if (pathname.startsWith('/api/dm/') && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const friendId = decodeURIComponent(pathname.slice('/api/dm/'.length));
      if (!friendId) return jsonRes(res, 400, { error: 'Не указан пользователь' });
      const body = await readJsonBody(req);
      const text = String(body.text || '').trim().slice(0, 1000);
      const track = body.track && typeof body.track === 'object' ? body.track : null;
      if (!text && !track) return jsonRes(res, 400, { error: 'Пустое сообщение' });
      const message = await db.addDirectMessage({
        id: `dm_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        senderId: user.id,
        receiverId: friendId,
        text,
        track,
        createdAt: Date.now(),
      });
      const payload = {
        type: 'dm_message',
        message,
        sender: sanitizeUser(user),
      };
      sendToUser(friendId, payload);
      sendToUser(user.id, payload);
      return jsonRes(res, 200, { message });
    }

    if (pathname === '/api/friends/remove' && req.method === 'POST') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });
      const body = await readJsonBody(req);
      const targetId = String(body.userId || '');
      await db.removeFriendship(user.id, targetId);

      const [myFriends, targetFriends] = await Promise.all([
        getFriendsForUser(user.id),
        getFriendsForUser(targetId),
      ]);
      sendToUser(targetId, { type: 'friends_list', friends: targetFriends });
      return jsonRes(res, 200, { friends: myFriends });
    }

    if (pathname === '/api/friends/home' && req.method === 'GET') {
      const user = await getAuthUser(req);
      if (!user) return jsonRes(res, 401, { error: 'Не авторизован' });

      const listening = [];
      const listeningSeen = new Set();
      const likes = [];
      const likesSeen = new Set();

      const friendUsers = await db.getUsersByIds(user.friends || []);

      // 1. Live nowPlaying tracks first
      for (const f of friendUsers) {
        if (f.hideActivity) continue;
        const pres = livePresence.get(f.id);
        const online = (userSockets.get(f.id)?.size || 0) > 0;
        if (online && pres?.track && !listeningSeen.has(pres.track.id)) {
          listeningSeen.add(pres.track.id);
          listening.push({
            track: pres.track,
            isLive: true,
            friend: {
              id: f.id,
              username: f.username,
              displayName: f.displayName,
              avatarUrl: f.avatarUrl || '',
              avatarColor: f.avatarColor,
            },
          });
        }
      }

      // 2. Friends' recent tracks (interleaved round-robin)
      for (let depth = 0; depth < 20; depth++) {
        for (const f of friendUsers) {
          if (f.hideActivity) continue;
          const rec = Array.isArray(f.recentTracks) ? f.recentTracks : [];
          const t = rec[depth];
          if (t && t.id && !listeningSeen.has(t.id)) {
            listeningSeen.add(t.id);
            listening.push({
              track: t,
              isLive: false,
              friend: {
                id: f.id,
                username: f.username,
                displayName: f.displayName,
                avatarUrl: f.avatarUrl || '',
                avatarColor: f.avatarColor,
              },
            });
          }
        }
        if (listening.length >= 40) break;
      }

      // 3. Friends' liked tracks (interleaved round-robin)
      for (let depth = 0; depth < 25; depth++) {
        for (const f of friendUsers) {
          const liked = Array.isArray(f.likedTracks) ? f.likedTracks : [];
          const t = liked[depth];
          if (t && t.id && !likesSeen.has(t.id)) {
            likesSeen.add(t.id);
            likes.push({
              track: t,
              friend: {
                id: f.id,
                username: f.username,
                displayName: f.displayName,
                avatarUrl: f.avatarUrl || '',
                avatarColor: f.avatarColor,
              },
            });
          }
        }
        if (likes.length >= 40) break;
      }

      return jsonRes(res, 200, { listening, likes });
    }

    jsonRes(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('[SyncLine Server] Request error:', err);
    jsonRes(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

// WebSocket realtime layer (capped payload 64KB to prevent memory DoS)
const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });

wss.on('connection', async (ws, req) => {
  const parsed = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const token = parsed.searchParams.get('token') || '';
  const userId = await db.resolveSession(token);
  const initialUser = userId ? await db.getUserById(userId) : null;

  if (!userId || !initialUser) {
    ws.close(4001, 'Unauthorized');
    return;
  }

  if (!userSockets.has(userId)) userSockets.set(userId, new Set());
  userSockets.get(userId).add(ws);

  const [friends, friendRequests, unreadDmCounts] = await Promise.all([
    getFriendsForUser(userId),
    getFriendRequestsForUser(userId),
    db.getUnreadDmCounts(userId),
  ]);
  if (ws.readyState === 1) {
    ws.send(
      JSON.stringify({
        type: 'hello',
        user: sanitizeUser(initialUser),
        friends,
        friendRequests,
        unreadDmCounts,
      })
    );
  }
  await broadcastPresenceToFriends(userId);

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }

    const user = await db.getUserById(userId);
    if (!user) return;

    switch (msg.type) {
      case 'now_playing': {
        const prev = livePresence.get(userId) || {};
        livePresence.set(userId, {
          ...prev,
          track: msg.track || null,
          isPlaying: Boolean(msg.isPlaying),
          position: Number(msg.position || 0),
          updatedAt: Date.now(),
        });
        if (msg.track && msg.track.id && !user.hideActivity) {
          const existing = Array.isArray(user.recentTracks) ? user.recentTracks : [];
          const nextRecent = [
            msg.track,
            ...existing.filter((t) => t.id !== msg.track.id),
          ].slice(0, 20);
          await db.updateUser(userId, { recentTracks: nextRecent });
        }
        await broadcastPresenceToFriends(userId);
        break;
      }

      case 'room_create': {
        await leaveCurrentRoom(userId);
        const code = generateRoomCode();
        const pres = livePresence.get(userId);
        const room = {
          code,
          name: String(msg.name || `Комната ${user.displayName}`).slice(0, 48),
          hostId: userId,
          track: msg.track || pres?.track || null,
          isPlaying: Boolean(msg.isPlaying ?? pres?.isPlaying ?? false),
          position: Number(msg.position ?? pres?.position ?? 0),
          updatedAt: Date.now(),
          queue: Array.isArray(msg.queue) ? msg.queue.slice(0, 50) : [],
          messages: [
            {
              id: `m_${Date.now()}`,
              userId: 'system',
              username: 'SyncLine',
              text: `${user.displayName} создал(а) совместную комнату ${code}`,
              createdAt: Date.now(),
            },
          ],
          memberIds: new Set([userId]),
        };
        rooms.set(code, room);
        livePresence.set(userId, { ...(pres || {}), roomId: code, updatedAt: Date.now() });
        await broadcastRoom(room);
        await broadcastPresenceToFriends(userId);
        break;
      }

      case 'room_join': {
        const code = String(msg.code || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          ws.send(JSON.stringify({ type: 'error', message: `Комната ${code} не найдена` }));
          return;
        }
        await leaveCurrentRoom(userId);
        room.memberIds.add(userId);
        const pres = livePresence.get(userId) || {};
        livePresence.set(userId, { ...pres, roomId: code, updatedAt: Date.now() });
        room.messages.push({
          id: `m_${Date.now()}`,
          userId: 'system',
          username: 'SyncLine',
          text: `${user.displayName} присоединился(ась) к комнате`,
          createdAt: Date.now(),
        });
        await broadcastRoom(room);
        await broadcastPresenceToFriends(userId);
        break;
      }

      case 'listen_along': {
        const targetId = String(msg.targetUserId || '');
        const targetUser = await db.getUserById(targetId);
        const targetPres = livePresence.get(targetId);
        if (!targetUser || !targetPres) {
          ws.send(JSON.stringify({ type: 'error', message: 'Друг сейчас не в сети' }));
          return;
        }

        let room = targetPres.roomId ? rooms.get(targetPres.roomId) : null;
        if (!room) {
          const code = generateRoomCode();
          const elapsed =
            targetPres.isPlaying && targetPres.updatedAt
              ? (Date.now() - targetPres.updatedAt) / 1000
              : 0;
          room = {
            code,
            name: `Вместе с ${targetUser.displayName}`,
            hostId: targetId,
            track: targetPres.track || null,
            isPlaying: Boolean(targetPres.isPlaying),
            position: Math.max(0, Number(targetPres.position || 0) + elapsed),
            updatedAt: Date.now(),
            queue: targetPres.track ? [targetPres.track] : [],
            messages: [
              {
                id: `m_${Date.now()}`,
                userId: 'system',
                username: 'SyncLine',
                text: `${user.displayName} подключился(ась) послушать вместе с ${targetUser.displayName}`,
                createdAt: Date.now(),
              },
            ],
            memberIds: new Set([targetId]),
          };
          rooms.set(code, room);
          livePresence.set(targetId, { ...targetPres, roomId: code });
        }

        await leaveCurrentRoom(userId);
        room.memberIds.add(userId);
        const myPres = livePresence.get(userId) || {};
        livePresence.set(userId, { ...myPres, roomId: room.code, updatedAt: Date.now() });
        await broadcastRoom(room);
        await broadcastPresenceToFriends(userId);
        await broadcastPresenceToFriends(targetId);
        break;
      }

      case 'room_leave': {
        await leaveCurrentRoom(userId);
        ws.send(JSON.stringify({ type: 'room_left' }));
        break;
      }

      case 'room_sync': {
        const code = livePresence.get(userId)?.roomId;
        const room = code ? rooms.get(code) : null;
        if (!room) return;
        if (msg.track !== undefined) room.track = msg.track;
        if (msg.isPlaying !== undefined) room.isPlaying = Boolean(msg.isPlaying);
        if (msg.position !== undefined) room.position = Number(msg.position || 0);
        room.updatedAt = Date.now();
        for (const mid of room.memberIds) {
          const p = livePresence.get(mid) || {};
          livePresence.set(mid, {
            ...p,
            track: room.track,
            isPlaying: room.isPlaying,
            position: room.position,
            updatedAt: room.updatedAt,
            roomId: room.code,
          });
        }
        await broadcastRoom(room);
        break;
      }

      case 'room_queue_add': {
        const code = livePresence.get(userId)?.roomId;
        const room = code ? rooms.get(code) : null;
        if (!room || !msg.track) return;
        if (!room.queue.some((t) => t.id === msg.track.id)) {
          room.queue.push(msg.track);
        }
        room.messages.push({
          id: `m_${Date.now()}`,
          userId: 'system',
          username: 'SyncLine',
          text: `${user.displayName} добавил(а) в очередь: ${msg.track.artist} — ${msg.track.title}`,
          createdAt: Date.now(),
        });
        await broadcastRoom(room);
        break;
      }

      case 'room_chat': {
        const code = livePresence.get(userId)?.roomId;
        const room = code ? rooms.get(code) : null;
        const text = String(msg.text || '').trim().slice(0, 300);
        if (!room || !text) return;
        room.messages.push({
          id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          userId: user.id,
          username: user.displayName,
          avatarColor: user.avatarColor,
          text,
          createdAt: Date.now(),
        });
        await broadcastRoom(room);
        break;
      }

      case 'room_invite': {
        const code = livePresence.get(userId)?.roomId;
        const room = code ? rooms.get(code) : null;
        const targetId = String(msg.targetUserId || '');
        if (!room || !targetId) return;
        sendToUser(targetId, {
          type: 'room_invite',
          from: sanitizeUser(user),
          code: room.code,
          roomName: room.name,
          track: room.track,
        });
        break;
      }
    }
  });

  ws.on('close', async () => {
    const set = userSockets.get(userId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) {
        userSockets.delete(userId);
        await leaveCurrentRoom(userId);
        livePresence.delete(userId);
        await broadcastPresenceToFriends(userId);
      }
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[SyncLine Desktop Backend] Listening on http://${HOST}:${PORT} (db=${db.driver})`);
});

async function shutdown() {
  console.log('[SyncLine Social Server] Shutting down...');
  wss.close();
  server.close();
  await db.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
