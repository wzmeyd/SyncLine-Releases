import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_SERVICES = { ytmusic: true, soundcloud: true, spotify: false };
const DEFAULT_BANNER = '#1e1e22';

function safeJsonParse(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(String(val));
  } catch {
    return fallback;
  }
}

function rowToUser(row, friends = []) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    email: row.email || '',
    emailVerified: Boolean(row.email_verified),
    passwordHash: row.password_hash,
    avatarColor: row.avatar_color || '#ef4444',
    avatarUrl: row.avatar_url || '',
    bannerUrl: row.banner_url || '',
    bannerGradient: row.banner_gradient || DEFAULT_BANNER,
    country: row.country || '',
    city: row.city || '',
    bio: row.bio || '',
    hideActivity: Boolean(row.hide_activity),
    linkedServices: safeJsonParse(row.linked_services, DEFAULT_SERVICES),
    likedTracks: safeJsonParse(row.liked_tracks, []),
    recentTracks: safeJsonParse(row.recent_tracks, []),
    friends,
    createdAt: Number(row.created_at || 0),
  };
}

function rowToPost(row, likes = []) {
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    authorId: row.author_id,
    text: row.text || '',
    track: safeJsonParse(row.track, null),
    likes,
    repostCount: Number(row.repost_count || 0),
    repostedFrom: safeJsonParse(row.reposted_from, null),
    createdAt: Number(row.created_at || 0),
  };
}

// ============================================================================
// 1. PostgreSQL Adapter (Production: Neon, Supabase, Render, Railway, VPS)
// ============================================================================
class PostgresAdapter {
  constructor(databaseUrl) {
    this.driver = 'postgres';
    this.databaseUrl = databaseUrl;
    this.pool = null;
  }

  async init() {
    const pgMod = await import('pg');
    const Pool = pgMod.Pool || pgMod.default?.Pool;
    const isLocal =
      this.databaseUrl.includes('localhost') ||
      this.databaseUrl.includes('127.0.0.1') ||
      this.databaseUrl.includes('@postgres:') ||
      process.env.PGSSLMODE === 'disable';

    this.pool = new Pool({
      connectionString: this.databaseUrl,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: Number(process.env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 30_000,
    });

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        avatar_color TEXT NOT NULL DEFAULT '#ef4444',
        avatar_url TEXT NOT NULL DEFAULT '',
        banner_url TEXT NOT NULL DEFAULT '',
        banner_gradient TEXT NOT NULL DEFAULT '#1e1e22',
        country TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        hide_activity BOOLEAN NOT NULL DEFAULT FALSE,
        linked_services JSONB NOT NULL DEFAULT '{"ytmusic":true,"soundcloud":true,"spotify":false}'::jsonb,
        liked_tracks JSONB NOT NULL DEFAULT '[]'::jsonb,
        recent_tracks JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at BIGINT NOT NULL,
        created_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS friendships (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        friend_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at BIGINT NOT NULL,
        PRIMARY KEY (user_id, friend_id)
      );

      CREATE TABLE IF NOT EXISTS posts (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        text TEXT NOT NULL DEFAULT '',
        track JSONB,
        repost_count INTEGER NOT NULL DEFAULT 0,
        reposted_from JSONB,
        created_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS post_likes (
        post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at BIGINT NOT NULL,
        PRIMARY KEY (post_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS user_playlists (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        cover_url TEXT NOT NULL DEFAULT '',
        tracks JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS friend_requests (
        from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at BIGINT NOT NULL,
        PRIMARY KEY (from_user_id, to_user_id)
      );

      CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
      CREATE INDEX IF NOT EXISTS idx_friendships_user ON friendships(user_id);
      CREATE INDEX IF NOT EXISTS idx_posts_author_created ON posts(author_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_playlists_user ON user_playlists(user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_freq_to ON friend_requests(to_user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_freq_from ON friend_requests(from_user_id, created_at DESC);

      ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

      CREATE TABLE IF NOT EXISTS user_uploads (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        artist TEXT NOT NULL DEFAULT '',
        mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
        size_bytes INTEGER NOT NULL DEFAULT 0,
        duration INTEGER NOT NULL DEFAULT 0,
        audio_data BYTEA NOT NULL,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_uploads_user ON user_uploads(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS direct_messages (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        text TEXT NOT NULL DEFAULT '',
        track_json TEXT,
        read_at BIGINT,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_dm_pair ON direct_messages(sender_id, receiver_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_dm_receiver_unread ON direct_messages(receiver_id, read_at);
    `);
  }

  async close() {
    if (this.pool) await this.pool.end();
  }

  async getStats() {
    const [u, p] = await Promise.all([
      this.pool.query('SELECT COUNT(*)::int AS c FROM users'),
      this.pool.query('SELECT COUNT(*)::int AS c FROM posts'),
    ]);
    return { users: u.rows[0].c, posts: p.rows[0].c, dbDriver: this.driver };
  }

  async getFriendIds(userId) {
    const res = await this.pool.query(
      'SELECT friend_id FROM friendships WHERE user_id = $1 ORDER BY created_at ASC',
      [userId]
    );
    return res.rows.map((r) => r.friend_id);
  }

  async _attachFriendsToRows(rows) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const fRes = await this.pool.query(
      'SELECT user_id, friend_id FROM friendships WHERE user_id = ANY($1::text[])',
      [ids]
    );
    const map = new Map();
    for (const r of fRes.rows) {
      if (!map.has(r.user_id)) map.set(r.user_id, []);
      map.get(r.user_id).push(r.friend_id);
    }
    return rows.map((r) => rowToUser(r, map.get(r.id) || []));
  }

  async getUserById(id) {
    if (!id) return null;
    const res = await this.pool.query('SELECT * FROM users WHERE id = $1', [id]);
    if (!res.rows[0]) return null;
    const friends = await this.getFriendIds(id);
    return rowToUser(res.rows[0], friends);
  }

  async getUserByUsername(username) {
    if (!username) return null;
    const res = await this.pool.query('SELECT * FROM users WHERE LOWER(username) = $1', [
      username.trim().toLowerCase(),
    ]);
    if (!res.rows[0]) return null;
    const friends = await this.getFriendIds(res.rows[0].id);
    return rowToUser(res.rows[0], friends);
  }

  async getUserByEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return null;
    const res = await this.pool.query('SELECT * FROM users WHERE LOWER(email) = $1', [clean]);
    if (!res.rows[0]) return null;
    const friends = await this.getFriendIds(res.rows[0].id);
    return rowToUser(res.rows[0], friends);
  }

  async getUsersByIds(ids) {
    const unique = Array.from(new Set(ids.filter(Boolean)));
    if (!unique.length) return [];
    const res = await this.pool.query('SELECT * FROM users WHERE id = ANY($1::text[])', [unique]);
    return this._attachFriendsToRows(res.rows);
  }

  async createUser(u) {
    await this.pool.query(
      `INSERT INTO users (
        id, username, display_name, email, email_verified, password_hash,
        avatar_color, avatar_url, banner_url, banner_gradient,
        country, city, bio, hide_activity,
        linked_services, liked_tracks, recent_tracks, created_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10,
        $11, $12, $13, $14,
        $15::jsonb, $16::jsonb, $17::jsonb, $18
      )`,
      [
        u.id,
        u.username,
        u.displayName,
        String(u.email || '').trim().toLowerCase(),
        Boolean(u.emailVerified),
        u.passwordHash,
        u.avatarColor,
        u.avatarUrl || '',
        u.bannerUrl || '',
        u.bannerGradient || DEFAULT_BANNER,
        u.country || '',
        u.city || '',
        u.bio || '',
        Boolean(u.hideActivity),
        JSON.stringify(u.linkedServices || DEFAULT_SERVICES),
        JSON.stringify(u.likedTracks || []),
        JSON.stringify(u.recentTracks || []),
        u.createdAt || Date.now(),
      ]
    );
    return this.getUserById(u.id);
  }

  async updateUser(id, patch) {
    const cols = [];
    const vals = [];
    let idx = 1;
    const map = {
      username: 'username',
      displayName: 'display_name',
      email: 'email',
      emailVerified: 'email_verified',
      passwordHash: 'password_hash',
      avatarColor: 'avatar_color',
      avatarUrl: 'avatar_url',
      bannerUrl: 'banner_url',
      bannerGradient: 'banner_gradient',
      country: 'country',
      city: 'city',
      bio: 'bio',
      hideActivity: 'hide_activity',
    };
    for (const [k, col] of Object.entries(map)) {
      if (patch[k] !== undefined) {
        cols.push(`${col} = $${idx++}`);
        vals.push(patch[k]);
      }
    }
    const jsonMap = {
      linkedServices: 'linked_services',
      likedTracks: 'liked_tracks',
      recentTracks: 'recent_tracks',
    };
    for (const [k, col] of Object.entries(jsonMap)) {
      if (patch[k] !== undefined) {
        cols.push(`${col} = $${idx++}::jsonb`);
        vals.push(JSON.stringify(patch[k]));
      }
    }
    if (!cols.length) return this.getUserById(id);
    vals.push(id);
    await this.pool.query(`UPDATE users SET ${cols.join(', ')} WHERE id = $${idx}`, vals);
    return this.getUserById(id);
  }

  async searchUsers(excludeUserId, q, limit = 30) {
    const like = `%${q.toLowerCase()}%`;
    const res = q
      ? await this.pool.query(
          `SELECT * FROM users
           WHERE id <> $1
             AND (
               LOWER(username) LIKE $2 OR
               LOWER(display_name) LIKE $2 OR
               LOWER(city) LIKE $2 OR
               LOWER(country) LIKE $2
             )
           ORDER BY created_at DESC
           LIMIT $3`,
          [excludeUserId, like, limit]
        )
      : await this.pool.query(
          `SELECT * FROM users WHERE id <> $1 ORDER BY created_at DESC LIMIT $2`,
          [excludeUserId, limit]
        );
    return this._attachFriendsToRows(res.rows);
  }

  async createSession(token, userId, expiresAt) {
    await this.pool.query(
      'INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES ($1, $2, $3, $4)',
      [token, userId, expiresAt, Date.now()]
    );
  }

  async resolveSession(token) {
    if (!token) return null;
    const res = await this.pool.query(
      'SELECT user_id, expires_at FROM sessions WHERE token = $1',
      [token]
    );
    const row = res.rows[0];
    if (!row) return null;
    if (Number(row.expires_at) > 0 && Date.now() > Number(row.expires_at)) {
      await this.deleteSession(token);
      return null;
    }
    return row.user_id;
  }

  async deleteSession(token) {
    if (!token) return;
    await this.pool.query('DELETE FROM sessions WHERE token = $1', [token]);
  }

  async purgeExpiredSessions() {
    await this.pool.query('DELETE FROM sessions WHERE expires_at > 0 AND expires_at < $1', [
      Date.now(),
    ]);
  }

  async addFriendship(userId, friendId) {
    const now = Date.now();
    await this.pool.query(
      `INSERT INTO friendships (user_id, friend_id, created_at)
       VALUES ($1, $2, $3), ($2, $1, $3)
       ON CONFLICT (user_id, friend_id) DO NOTHING`,
      [userId, friendId, now]
    );
  }

  async removeFriendship(userId, friendId) {
    await this.pool.query(
      'DELETE FROM friendships WHERE (user_id = $1 AND friend_id = $2) OR (user_id = $2 AND friend_id = $1)',
      [userId, friendId]
    );
  }

  async _attachLikesToPosts(rows) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const lRes = await this.pool.query(
      'SELECT post_id, user_id FROM post_likes WHERE post_id = ANY($1::text[])',
      [ids]
    );
    const map = new Map();
    for (const r of lRes.rows) {
      if (!map.has(r.post_id)) map.set(r.post_id, []);
      map.get(r.post_id).push(r.user_id);
    }
    return rows.map((r) => rowToPost(r, map.get(r.id) || []));
  }

  async createPost(p) {
    await this.pool.query(
      `INSERT INTO posts (id, kind, author_id, text, track, repost_count, reposted_from, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, $8)`,
      [
        p.id,
        p.kind,
        p.authorId,
        p.text || '',
        p.track ? JSON.stringify(p.track) : null,
        p.repostCount || 0,
        p.repostedFrom ? JSON.stringify(p.repostedFrom) : null,
        p.createdAt || Date.now(),
      ]
    );
    return this.getPostById(p.id);
  }

  async getPostById(id) {
    const res = await this.pool.query('SELECT * FROM posts WHERE id = $1', [id]);
    if (!res.rows[0]) return null;
    const list = await this._attachLikesToPosts(res.rows);
    return list[0] || null;
  }

  async incrementRepostCount(postId) {
    await this.pool.query('UPDATE posts SET repost_count = repost_count + 1 WHERE id = $1', [
      postId,
    ]);
  }

  async togglePostLike(postId, userId) {
    const exists = await this.pool.query(
      'SELECT 1 FROM post_likes WHERE post_id = $1 AND user_id = $2',
      [postId, userId]
    );
    if (exists.rows.length > 0) {
      await this.pool.query('DELETE FROM post_likes WHERE post_id = $1 AND user_id = $2', [
        postId,
        userId,
      ]);
    } else {
      await this.pool.query(
        'INSERT INTO post_likes (post_id, user_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [postId, userId, Date.now()]
      );
    }
    return this.getPostById(postId);
  }

  async deletePost(postId, authorId) {
    const res = await this.pool.query('DELETE FROM posts WHERE id = $1 AND author_id = $2', [
      postId,
      authorId,
    ]);
    return res.rowCount > 0;
  }

  async getUserPosts(authorId, limit = 50) {
    const res = await this.pool.query(
      'SELECT * FROM posts WHERE author_id = $1 ORDER BY created_at DESC LIMIT $2',
      [authorId, limit]
    );
    return this._attachLikesToPosts(res.rows);
  }

  async getFeedPosts(authorIds, limit = 60) {
    const unique = Array.from(new Set(authorIds.filter(Boolean)));
    if (!unique.length) return [];
    const res = await this.pool.query(
      'SELECT * FROM posts WHERE author_id = ANY($1::text[]) ORDER BY created_at DESC LIMIT $2',
      [unique, limit]
    );
    return this._attachLikesToPosts(res.rows);
  }

  async getUserPlaylists(userId) {
    const res = await this.pool.query(
      'SELECT * FROM user_playlists WHERE user_id = $1 ORDER BY updated_at DESC',
      [userId]
    );
    return res.rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description || '',
      coverUrl: r.cover_url || '',
      tracks: safeJsonParse(r.tracks, []),
      updatedAt: Number(r.updated_at || 0),
    }));
  }

  async saveUserPlaylist(userId, pl) {
    const now = Date.now();
    await this.pool.query(
      `INSERT INTO user_playlists (id, user_id, name, description, cover_url, tracks, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         cover_url = EXCLUDED.cover_url,
         tracks = EXCLUDED.tracks,
         updated_at = EXCLUDED.updated_at
       WHERE user_playlists.user_id = $2`,
      [
        pl.id,
        userId,
        String(pl.name || 'Плейлист').slice(0, 80),
        String(pl.description || '').slice(0, 200),
        String(pl.coverUrl || '').slice(0, 500),
        JSON.stringify(Array.isArray(pl.tracks) ? pl.tracks.slice(0, 300) : []),
        now,
      ]
    );
    return this.getUserPlaylists(userId);
  }

  async deleteUserPlaylist(userId, playlistId) {
    await this.pool.query('DELETE FROM user_playlists WHERE id = $1 AND user_id = $2', [
      playlistId,
      userId,
    ]);
    return this.getUserPlaylists(userId);
  }

  async createFriendRequest(fromId, toId) {
    await this.pool.query(
      'INSERT INTO friend_requests (from_user_id, to_user_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [fromId, toId, Date.now()]
    );
  }

  async deleteFriendRequest(fromId, toId) {
    await this.pool.query(
      'DELETE FROM friend_requests WHERE from_user_id = $1 AND to_user_id = $2',
      [fromId, toId]
    );
  }

  async hasFriendRequest(fromId, toId) {
    const r = await this.pool.query(
      'SELECT 1 FROM friend_requests WHERE from_user_id = $1 AND to_user_id = $2',
      [fromId, toId]
    );
    return r.rows.length > 0;
  }

  async getFriendRequestIds(userId) {
    const [inc, out] = await Promise.all([
      this.pool.query(
        'SELECT from_user_id FROM friend_requests WHERE to_user_id = $1 ORDER BY created_at DESC',
        [userId]
      ),
      this.pool.query(
        'SELECT to_user_id FROM friend_requests WHERE from_user_id = $1 ORDER BY created_at DESC',
        [userId]
      ),
    ]);
    return {
      incomingIds: inc.rows.map((r) => r.from_user_id),
      outgoingIds: out.rows.map((r) => r.to_user_id),
    };
  }

  async addDirectMessage({ id, senderId, receiverId, text, track, createdAt }) {
    const ts = createdAt || Date.now();
    await this.pool.query(
      'INSERT INTO direct_messages (id, sender_id, receiver_id, text, track_json, read_at, created_at) VALUES ($1, $2, $3, $4, $5, NULL, $6)',
      [id, senderId, receiverId, String(text || '').slice(0, 1000), track ? JSON.stringify(track) : null, ts]
    );
    return {
      id,
      senderId,
      receiverId,
      text: String(text || '').slice(0, 1000),
      track: track || null,
      readAt: null,
      createdAt: ts,
    };
  }

  async getDirectMessages(userA, userB, limit = 80) {
    const res = await this.pool.query(
      `SELECT id, sender_id, receiver_id, text, track_json, read_at, created_at
       FROM direct_messages
       WHERE (sender_id = $1 AND receiver_id = $2) OR (sender_id = $2 AND receiver_id = $1)
       ORDER BY created_at DESC
       LIMIT $3`,
      [userA, userB, limit]
    );
    return res.rows.reverse().map((r) => ({
      id: r.id,
      senderId: r.sender_id,
      receiverId: r.receiver_id,
      text: r.text || '',
      track: r.track_json ? JSON.parse(r.track_json) : null,
      readAt: r.read_at ? Number(r.read_at) : null,
      createdAt: Number(r.created_at),
    }));
  }

  async markDirectMessagesRead(receiverId, senderId) {
    await this.pool.query(
      'UPDATE direct_messages SET read_at = $1 WHERE receiver_id = $2 AND sender_id = $3 AND read_at IS NULL',
      [Date.now(), receiverId, senderId]
    );
  }

  async getUnreadDmCounts(userId) {
    const res = await this.pool.query(
      'SELECT sender_id, COUNT(*)::int AS cnt FROM direct_messages WHERE receiver_id = $1 AND read_at IS NULL GROUP BY sender_id',
      [userId]
    );
    const out = {};
    for (const r of res.rows) out[r.sender_id] = Number(r.cnt || 0);
    return out;
  }

  async listUserUploads(userId) {
    const res = await this.pool.query(
      'SELECT id, user_id, title, artist, mime_type, size_bytes, duration, created_at FROM user_uploads WHERE user_id = $1 ORDER BY created_at DESC',
      [userId]
    );
    return res.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      title: r.title,
      artist: r.artist || '',
      mimeType: r.mime_type || 'audio/mpeg',
      sizeBytes: Number(r.size_bytes || 0),
      duration: Number(r.duration || 0),
      createdAt: Number(r.created_at || 0),
    }));
  }

  async saveUserUpload(userId, rec) {
    await this.pool.query(
      `INSERT INTO user_uploads (id, user_id, title, artist, mime_type, size_bytes, duration, audio_data, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        rec.id,
        userId,
        String(rec.title || 'Аудиофайл').slice(0, 120),
        String(rec.artist || 'Моя медиатека').slice(0, 80),
        String(rec.mimeType || 'audio/mpeg').slice(0, 64),
        rec.audioData.length,
        Math.max(0, Math.round(Number(rec.duration || 0))),
        rec.audioData,
        Date.now(),
      ]
    );
    return this.listUserUploads(userId);
  }

  async getUserUploadById(id) {
    const res = await this.pool.query('SELECT * FROM user_uploads WHERE id = $1', [id]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: r.id,
      userId: r.user_id,
      title: r.title,
      artist: r.artist || '',
      mimeType: r.mime_type || 'audio/mpeg',
      sizeBytes: Number(r.size_bytes || 0),
      duration: Number(r.duration || 0),
      audioData: Buffer.isBuffer(r.audio_data) ? r.audio_data : Buffer.from(r.audio_data),
      createdAt: Number(r.created_at || 0),
    };
  }

  async deleteUserUpload(userId, id) {
    await this.pool.query('DELETE FROM user_uploads WHERE id = $1 AND user_id = $2', [id, userId]);
    return this.listUserUploads(userId);
  }
}

// ============================================================================
// 2. SQLite Adapter (Node 22+ built-in node:sqlite — zero config local SQL DB)
// ============================================================================
class SqliteAdapter {
  constructor(sqlitePath, legacyJsonPath) {
    this.driver = 'sqlite';
    this.sqlitePath = sqlitePath;
    this.legacyJsonPath = legacyJsonPath;
    this.db = null;
  }

  async init() {
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(path.dirname(this.sqlitePath), { recursive: true });
    this.db = new DatabaseSync(this.sqlitePath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        avatar_color TEXT NOT NULL DEFAULT '#ef4444',
        avatar_url TEXT NOT NULL DEFAULT '',
        banner_url TEXT NOT NULL DEFAULT '',
        banner_gradient TEXT NOT NULL DEFAULT '#1e1e22',
        country TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        hide_activity INTEGER NOT NULL DEFAULT 0,
        linked_services TEXT NOT NULL DEFAULT '{"ytmusic":true,"soundcloud":true,"spotify":false}',
        liked_tracks TEXT NOT NULL DEFAULT '[]',
        recent_tracks TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS friendships (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        friend_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, friend_id)
      );

      CREATE TABLE IF NOT EXISTS posts (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        text TEXT NOT NULL DEFAULT '',
        track TEXT,
        repost_count INTEGER NOT NULL DEFAULT 0,
        reposted_from TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS post_likes (
        post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (post_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS user_playlists (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        cover_url TEXT NOT NULL DEFAULT '',
        tracks TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS friend_requests (
        from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (from_user_id, to_user_id)
      );

      CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
      CREATE INDEX IF NOT EXISTS idx_friendships_user ON friendships(user_id);
      CREATE INDEX IF NOT EXISTS idx_posts_author_created ON posts(author_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_playlists_user ON user_playlists(user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_freq_to ON friend_requests(to_user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_freq_from ON friend_requests(from_user_id, created_at DESC);
    `);

    const userCols = this.db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    if (!userCols.includes('email')) {
      this.db.exec("ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''");
    }
    if (!userCols.includes('email_verified')) {
      this.db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0');
    }
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_uploads (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        artist TEXT NOT NULL DEFAULT '',
        mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
        size_bytes INTEGER NOT NULL DEFAULT 0,
        duration INTEGER NOT NULL DEFAULT 0,
        audio_data BLOB NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_uploads_user ON user_uploads(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS direct_messages (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        text TEXT NOT NULL DEFAULT '',
        track_json TEXT,
        read_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_dm_pair ON direct_messages(sender_id, receiver_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_dm_receiver_unread ON direct_messages(receiver_id, read_at);
    `);

    await this._migrateFromLegacyJsonIfEmpty();
  }

  async _migrateFromLegacyJsonIfEmpty() {
    if (!this.legacyJsonPath || !fs.existsSync(this.legacyJsonPath)) return;
    const countRow = this.db.prepare('SELECT COUNT(*) AS c FROM users').get();
    if (Number(countRow?.c || 0) > 0) return;

    try {
      const legacy = JSON.parse(fs.readFileSync(this.legacyJsonPath, 'utf-8'));
      const users = Object.values(legacy.users || {});
      for (const u of users) {
        await this.createUser(u);
      }
      for (const u of users) {
        for (const fid of u.friends || []) {
          if (legacy.users?.[fid]) {
            await this.addFriendship(u.id, fid);
          }
        }
      }
      for (const [token, entry] of Object.entries(legacy.tokens || {})) {
        const userId = typeof entry === 'string' ? entry : entry?.userId;
        const expiresAt = typeof entry === 'string' ? Date.now() + 30 * 86400_000 : entry?.expiresAt || 0;
        if (userId && legacy.users?.[userId]) {
          await this.createSession(token, userId, expiresAt);
        }
      }
      for (const p of legacy.posts || []) {
        if (!legacy.users?.[p.authorId]) continue;
        await this.createPost(p);
        for (const likerId of p.likes || []) {
          if (legacy.users?.[likerId]) {
            this.db
              .prepare(
                'INSERT OR IGNORE INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)'
              )
              .run(p.id, likerId, Date.now());
          }
        }
      }
      console.log(
        `[SyncLine DB] Migrated ${users.length} users from ${path.basename(this.legacyJsonPath)} into SQLite`
      );
    } catch (err) {
      console.error('[SyncLine DB] Legacy JSON migration skipped:', err.message);
    }
  }

  async close() {
    if (this.db) this.db.close();
  }

  async getStats() {
    const u = this.db.prepare('SELECT COUNT(*) AS c FROM users').get();
    const p = this.db.prepare('SELECT COUNT(*) AS c FROM posts').get();
    return { users: Number(u.c), posts: Number(p.c), dbDriver: this.driver };
  }

  async getFriendIds(userId) {
    const rows = this.db
      .prepare('SELECT friend_id FROM friendships WHERE user_id = ? ORDER BY created_at ASC')
      .all(userId);
    return rows.map((r) => r.friend_id);
  }

  _hydrateUsers(rows) {
    return rows.map((r) => {
      const fRows = this.db
        .prepare('SELECT friend_id FROM friendships WHERE user_id = ? ORDER BY created_at ASC')
        .all(r.id);
      return rowToUser(
        r,
        fRows.map((f) => f.friend_id)
      );
    });
  }

  async getUserById(id) {
    if (!id) return null;
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!row) return null;
    return this._hydrateUsers([row])[0];
  }

  async getUserByUsername(username) {
    if (!username) return null;
    const row = this.db
      .prepare('SELECT * FROM users WHERE LOWER(username) = ?')
      .get(username.trim().toLowerCase());
    if (!row) return null;
    return this._hydrateUsers([row])[0];
  }

  async getUserByEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return null;
    const row = this.db
      .prepare('SELECT * FROM users WHERE LOWER(email) = ?')
      .get(clean);
    if (!row) return null;
    return this._hydrateUsers([row])[0];
  }

  async getUsersByIds(ids) {
    const unique = Array.from(new Set(ids.filter(Boolean)));
    if (!unique.length) return [];
    const ph = unique.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT * FROM users WHERE id IN (${ph})`).all(...unique);
    return this._hydrateUsers(rows);
  }

  async createUser(u) {
    this.db
      .prepare(
        `INSERT INTO users (
          id, username, display_name, email, email_verified, password_hash,
          avatar_color, avatar_url, banner_url, banner_gradient,
          country, city, bio, hide_activity,
          linked_services, liked_tracks, recent_tracks, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        u.id,
        u.username,
        u.displayName,
        String(u.email || '').trim().toLowerCase(),
        u.emailVerified ? 1 : 0,
        u.passwordHash,
        u.avatarColor || '#ef4444',
        u.avatarUrl || '',
        u.bannerUrl || '',
        u.bannerGradient || DEFAULT_BANNER,
        u.country || '',
        u.city || '',
        u.bio || '',
        u.hideActivity ? 1 : 0,
        JSON.stringify(u.linkedServices || DEFAULT_SERVICES),
        JSON.stringify(u.likedTracks || []),
        JSON.stringify(u.recentTracks || []),
        u.createdAt || Date.now()
      );
    return this.getUserById(u.id);
  }

  async updateUser(id, patch) {
    const cols = [];
    const vals = [];
    const map = {
      username: 'username',
      displayName: 'display_name',
      email: 'email',
      passwordHash: 'password_hash',
      avatarColor: 'avatar_color',
      avatarUrl: 'avatar_url',
      bannerUrl: 'banner_url',
      bannerGradient: 'banner_gradient',
      country: 'country',
      city: 'city',
      bio: 'bio',
    };
    for (const [k, col] of Object.entries(map)) {
      if (patch[k] !== undefined) {
        cols.push(`${col} = ?`);
        vals.push(patch[k]);
      }
    }
    if (patch.emailVerified !== undefined) {
      cols.push('email_verified = ?');
      vals.push(patch.emailVerified ? 1 : 0);
    }
    if (patch.hideActivity !== undefined) {
      cols.push('hide_activity = ?');
      vals.push(patch.hideActivity ? 1 : 0);
    }
    const jsonMap = {
      linkedServices: 'linked_services',
      likedTracks: 'liked_tracks',
      recentTracks: 'recent_tracks',
    };
    for (const [k, col] of Object.entries(jsonMap)) {
      if (patch[k] !== undefined) {
        cols.push(`${col} = ?`);
        vals.push(JSON.stringify(patch[k]));
      }
    }
    if (!cols.length) return this.getUserById(id);
    vals.push(id);
    this.db.prepare(`UPDATE users SET ${cols.join(', ')} WHERE id = ?`).run(...vals);
    return this.getUserById(id);
  }

  async searchUsers(excludeUserId, q, limit = 30) {
    const rows = q
      ? this.db
          .prepare(
            `SELECT * FROM users
             WHERE id <> ?
               AND (
                 LOWER(username) LIKE ? OR
                 LOWER(display_name) LIKE ? OR
                 LOWER(city) LIKE ? OR
                 LOWER(country) LIKE ?
               )
             ORDER BY created_at DESC
             LIMIT ?`
          )
          .all(
            excludeUserId,
            `%${q.toLowerCase()}%`,
            `%${q.toLowerCase()}%`,
            `%${q.toLowerCase()}%`,
            `%${q.toLowerCase()}%`,
            limit
          )
      : this.db
          .prepare('SELECT * FROM users WHERE id <> ? ORDER BY created_at DESC LIMIT ?')
          .all(excludeUserId, limit);
    return this._hydrateUsers(rows);
  }

  async createSession(token, userId, expiresAt) {
    this.db
      .prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(token, userId, expiresAt, Date.now());
  }

  async resolveSession(token) {
    if (!token) return null;
    const row = this.db
      .prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?')
      .get(token);
    if (!row) return null;
    if (Number(row.expires_at) > 0 && Date.now() > Number(row.expires_at)) {
      await this.deleteSession(token);
      return null;
    }
    return row.user_id;
  }

  async deleteSession(token) {
    if (!token) return;
    this.db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }

  async purgeExpiredSessions() {
    this.db
      .prepare('DELETE FROM sessions WHERE expires_at > 0 AND expires_at < ?')
      .run(Date.now());
  }

  async addFriendship(userId, friendId) {
    const now = Date.now();
    const stmt = this.db.prepare(
      'INSERT OR IGNORE INTO friendships (user_id, friend_id, created_at) VALUES (?, ?, ?)'
    );
    stmt.run(userId, friendId, now);
    stmt.run(friendId, userId, now);
  }

  async removeFriendship(userId, friendId) {
    this.db
      .prepare(
        'DELETE FROM friendships WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)'
      )
      .run(userId, friendId, friendId, userId);
  }

  _hydratePosts(rows) {
    return rows.map((r) => {
      const lRows = this.db
        .prepare('SELECT user_id FROM post_likes WHERE post_id = ?')
        .all(r.id);
      return rowToPost(
        r,
        lRows.map((l) => l.user_id)
      );
    });
  }

  async createPost(p) {
    this.db
      .prepare(
        `INSERT INTO posts (id, kind, author_id, text, track, repost_count, reposted_from, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        p.id,
        p.kind,
        p.authorId,
        p.text || '',
        p.track ? JSON.stringify(p.track) : null,
        p.repostCount || 0,
        p.repostedFrom ? JSON.stringify(p.repostedFrom) : null,
        p.createdAt || Date.now()
      );
    return this.getPostById(p.id);
  }

  async getPostById(id) {
    const row = this.db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
    if (!row) return null;
    return this._hydratePosts([row])[0];
  }

  async incrementRepostCount(postId) {
    this.db.prepare('UPDATE posts SET repost_count = repost_count + 1 WHERE id = ?').run(postId);
  }

  async togglePostLike(postId, userId) {
    const exists = this.db
      .prepare('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?')
      .get(postId, userId);
    if (exists) {
      this.db
        .prepare('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?')
        .run(postId, userId);
    } else {
      this.db
        .prepare(
          'INSERT OR IGNORE INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)'
        )
        .run(postId, userId, Date.now());
    }
    return this.getPostById(postId);
  }

  async deletePost(postId, authorId) {
    const res = this.db
      .prepare('DELETE FROM posts WHERE id = ? AND author_id = ?')
      .run(postId, authorId);
    return Number(res.changes || 0) > 0;
  }

  async getUserPosts(authorId, limit = 50) {
    const rows = this.db
      .prepare('SELECT * FROM posts WHERE author_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(authorId, limit);
    return this._hydratePosts(rows);
  }

  async getFeedPosts(authorIds, limit = 60) {
    const unique = Array.from(new Set(authorIds.filter(Boolean)));
    if (!unique.length) return [];
    const ph = unique.map(() => '?').join(',');
    const rows = this.db
      .prepare(`SELECT * FROM posts WHERE author_id IN (${ph}) ORDER BY created_at DESC LIMIT ?`)
      .all(...unique, limit);
    return this._hydratePosts(rows);
  }

  async getUserPlaylists(userId) {
    const rows = this.db
      .prepare('SELECT * FROM user_playlists WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description || '',
      coverUrl: r.cover_url || '',
      tracks: safeJsonParse(r.tracks, []),
      updatedAt: Number(r.updated_at || 0),
    }));
  }

  async saveUserPlaylist(userId, pl) {
    const now = Date.now();
    const existing = this.db
      .prepare('SELECT user_id FROM user_playlists WHERE id = ?')
      .get(pl.id);
    if (existing && existing.user_id !== userId) {
      return this.getUserPlaylists(userId);
    }
    this.db
      .prepare(
        `INSERT INTO user_playlists (id, user_id, name, description, cover_url, tracks, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           cover_url = excluded.cover_url,
           tracks = excluded.tracks,
           updated_at = excluded.updated_at`
      )
      .run(
        pl.id,
        userId,
        String(pl.name || 'Плейлист').slice(0, 80),
        String(pl.description || '').slice(0, 200),
        String(pl.coverUrl || '').slice(0, 500),
        JSON.stringify(Array.isArray(pl.tracks) ? pl.tracks.slice(0, 300) : []),
        now
      );
    return this.getUserPlaylists(userId);
  }

  async deleteUserPlaylist(userId, playlistId) {
    this.db
      .prepare('DELETE FROM user_playlists WHERE id = ? AND user_id = ?')
      .run(playlistId, userId);
    return this.getUserPlaylists(userId);
  }

  async createFriendRequest(fromId, toId) {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO friend_requests (from_user_id, to_user_id, created_at) VALUES (?, ?, ?)'
      )
      .run(fromId, toId, Date.now());
  }

  async deleteFriendRequest(fromId, toId) {
    this.db
      .prepare('DELETE FROM friend_requests WHERE from_user_id = ? AND to_user_id = ?')
      .run(fromId, toId);
  }

  async hasFriendRequest(fromId, toId) {
    const r = this.db
      .prepare('SELECT 1 FROM friend_requests WHERE from_user_id = ? AND to_user_id = ?')
      .get(fromId, toId);
    return Boolean(r);
  }

  async getFriendRequestIds(userId) {
    const inc = this.db
      .prepare(
        'SELECT from_user_id FROM friend_requests WHERE to_user_id = ? ORDER BY created_at DESC'
      )
      .all(userId);
    const out = this.db
      .prepare(
        'SELECT to_user_id FROM friend_requests WHERE from_user_id = ? ORDER BY created_at DESC'
      )
      .all(userId);
    return {
      incomingIds: inc.map((r) => r.from_user_id),
      outgoingIds: out.map((r) => r.to_user_id),
    };
  }

  async addDirectMessage({ id, senderId, receiverId, text, track, createdAt }) {
    const ts = createdAt || Date.now();
    this.db
      .prepare(
        'INSERT INTO direct_messages (id, sender_id, receiver_id, text, track_json, read_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)'
      )
      .run(id, senderId, receiverId, String(text || '').slice(0, 1000), track ? JSON.stringify(track) : null, ts);
    return {
      id,
      senderId,
      receiverId,
      text: String(text || '').slice(0, 1000),
      track: track || null,
      readAt: null,
      createdAt: ts,
    };
  }

  async getDirectMessages(userA, userB, limit = 80) {
    const rows = this.db
      .prepare(
        `SELECT id, sender_id, receiver_id, text, track_json, read_at, created_at
         FROM direct_messages
         WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(userA, userB, userB, userA, limit);
    return rows.reverse().map((r) => ({
      id: r.id,
      senderId: r.sender_id,
      receiverId: r.receiver_id,
      text: r.text || '',
      track: r.track_json ? JSON.parse(r.track_json) : null,
      readAt: r.read_at ? Number(r.read_at) : null,
      createdAt: Number(r.created_at),
    }));
  }

  async markDirectMessagesRead(receiverId, senderId) {
    this.db
      .prepare(
        'UPDATE direct_messages SET read_at = ? WHERE receiver_id = ? AND sender_id = ? AND read_at IS NULL'
      )
      .run(Date.now(), receiverId, senderId);
  }

  async getUnreadDmCounts(userId) {
    const rows = this.db
      .prepare(
        'SELECT sender_id, COUNT(*) AS cnt FROM direct_messages WHERE receiver_id = ? AND read_at IS NULL GROUP BY sender_id'
      )
      .all(userId);
    const out = {};
    for (const r of rows) out[r.sender_id] = Number(r.cnt || 0);
    return out;
  }

  async listUserUploads(userId) {
    const rows = this.db
      .prepare(
        'SELECT id, user_id, title, artist, mime_type, size_bytes, duration, created_at FROM user_uploads WHERE user_id = ? ORDER BY created_at DESC'
      )
      .all(userId);
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      title: r.title,
      artist: r.artist || '',
      mimeType: r.mime_type || 'audio/mpeg',
      sizeBytes: Number(r.size_bytes || 0),
      duration: Number(r.duration || 0),
      createdAt: Number(r.created_at || 0),
    }));
  }

  async saveUserUpload(userId, rec) {
    this.db
      .prepare(
        `INSERT INTO user_uploads (id, user_id, title, artist, mime_type, size_bytes, duration, audio_data, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        rec.id,
        userId,
        String(rec.title || 'Аудиофайл').slice(0, 120),
        String(rec.artist || 'Моя медиатека').slice(0, 80),
        String(rec.mimeType || 'audio/mpeg').slice(0, 64),
        rec.audioData.length,
        Math.max(0, Math.round(Number(rec.duration || 0))),
        rec.audioData,
        Date.now()
      );
    return this.listUserUploads(userId);
  }

  async getUserUploadById(id) {
    const r = this.db.prepare('SELECT * FROM user_uploads WHERE id = ?').get(id);
    if (!r) return null;
    return {
      id: r.id,
      userId: r.user_id,
      title: r.title,
      artist: r.artist || '',
      mimeType: r.mime_type || 'audio/mpeg',
      sizeBytes: Number(r.size_bytes || 0),
      duration: Number(r.duration || 0),
      audioData: Buffer.isBuffer(r.audio_data) ? r.audio_data : Buffer.from(r.audio_data),
      createdAt: Number(r.created_at || 0),
    };
  }

  async deleteUserUpload(userId, id) {
    this.db.prepare('DELETE FROM user_uploads WHERE id = ? AND user_id = ?').run(id, userId);
    return this.listUserUploads(userId);
  }
}

// ============================================================================
// 3. JSON Fallback Adapter (for older Node runtimes without node:sqlite)
// ============================================================================
class JsonFileAdapter {
  constructor(jsonPath) {
    this.driver = 'json';
    this.jsonPath = jsonPath;
    this.data = { users: {}, tokens: {}, posts: [] };
  }

  async init() {
    try {
      if (fs.existsSync(this.jsonPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.jsonPath, 'utf-8'));
        this.data = { users: {}, tokens: {}, posts: [], ...parsed };
      }
    } catch (err) {
      console.error('[SyncLine DB] Failed to load JSON DB:', err);
    }
  }

  _save() {
    fs.mkdirSync(path.dirname(this.jsonPath), { recursive: true });
    const tmp = `${this.jsonPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf-8');
    fs.renameSync(tmp, this.jsonPath);
  }

  async close() {}

  async getStats() {
    return {
      users: Object.keys(this.data.users).length,
      posts: (this.data.posts || []).length,
      dbDriver: this.driver,
    };
  }

  async getFriendIds(userId) {
    return Array.isArray(this.data.users[userId]?.friends) ? [...this.data.users[userId].friends] : [];
  }

  async getUserById(id) {
    return this.data.users[id] ? { ...this.data.users[id] } : null;
  }

  async getUserByUsername(username) {
    const low = String(username || '').toLowerCase();
    const u = Object.values(this.data.users).find((x) => x.username === low);
    return u ? { ...u } : null;
  }

  async getUserByEmail(email) {
    const low = String(email || '').trim().toLowerCase();
    if (!low) return null;
    const u = Object.values(this.data.users).find((x) => String(x.email || '').toLowerCase() === low);
    return u ? { ...u } : null;
  }

  async getUsersByIds(ids) {
    return Array.from(new Set(ids))
      .map((id) => this.data.users[id])
      .filter(Boolean)
      .map((u) => ({ ...u }));
  }

  async createUser(u) {
    this.data.users[u.id] = { ...u, friends: u.friends || [] };
    this._save();
    return { ...this.data.users[u.id] };
  }

  async updateUser(id, patch) {
    if (!this.data.users[id]) return null;
    Object.assign(this.data.users[id], patch);
    this._save();
    return { ...this.data.users[id] };
  }

  async searchUsers(excludeUserId, q, limit = 30) {
    const low = q.toLowerCase();
    return Object.values(this.data.users)
      .filter((u) => u.id !== excludeUserId)
      .filter(
        (u) =>
          !low ||
          u.username.includes(low) ||
          (u.displayName || '').toLowerCase().includes(low) ||
          (u.city || '').toLowerCase().includes(low) ||
          (u.country || '').toLowerCase().includes(low)
      )
      .slice(0, limit)
      .map((u) => ({ ...u }));
  }

  async createSession(token, userId, expiresAt) {
    this.data.tokens[token] = { userId, expiresAt };
    this._save();
  }

  async resolveSession(token) {
    const entry = this.data.tokens[token];
    if (!entry) return null;
    if (typeof entry === 'string') return entry;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      delete this.data.tokens[token];
      this._save();
      return null;
    }
    return entry.userId || null;
  }

  async deleteSession(token) {
    if (this.data.tokens[token]) {
      delete this.data.tokens[token];
      this._save();
    }
  }

  async purgeExpiredSessions() {
    const now = Date.now();
    let changed = false;
    for (const [tok, entry] of Object.entries(this.data.tokens)) {
      if (entry && typeof entry === 'object' && entry.expiresAt && now > entry.expiresAt) {
        delete this.data.tokens[tok];
        changed = true;
      }
    }
    if (changed) this._save();
  }

  async addFriendship(userId, friendId) {
    const a = this.data.users[userId];
    const b = this.data.users[friendId];
    if (a && !a.friends.includes(friendId)) a.friends.push(friendId);
    if (b && !b.friends.includes(userId)) b.friends.push(userId);
    this._save();
  }

  async removeFriendship(userId, friendId) {
    const a = this.data.users[userId];
    const b = this.data.users[friendId];
    if (a) a.friends = a.friends.filter((id) => id !== friendId);
    if (b) b.friends = b.friends.filter((id) => id !== userId);
    this._save();
  }

  async createPost(p) {
    if (!Array.isArray(this.data.posts)) this.data.posts = [];
    this.data.posts.unshift({ ...p, likes: p.likes || [] });
    this.data.posts = this.data.posts.slice(0, 500);
    this._save();
    return { ...this.data.posts[0] };
  }

  async getPostById(id) {
    const p = (this.data.posts || []).find((x) => x.id === id);
    return p ? { ...p } : null;
  }

  async incrementRepostCount(postId) {
    const p = (this.data.posts || []).find((x) => x.id === postId);
    if (p) {
      p.repostCount = (p.repostCount || 0) + 1;
      this._save();
    }
  }

  async togglePostLike(postId, userId) {
    const p = (this.data.posts || []).find((x) => x.id === postId);
    if (!p) return null;
    if (!Array.isArray(p.likes)) p.likes = [];
    if (p.likes.includes(userId)) p.likes = p.likes.filter((id) => id !== userId);
    else p.likes.push(userId);
    this._save();
    return { ...p };
  }

  async deletePost(postId, authorId) {
    const idx = (this.data.posts || []).findIndex((p) => p.id === postId && p.authorId === authorId);
    if (idx < 0) return false;
    this.data.posts.splice(idx, 1);
    this._save();
    return true;
  }

  async getUserPosts(authorId, limit = 50) {
    return (this.data.posts || [])
      .filter((p) => p.authorId === authorId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  async getFeedPosts(authorIds, limit = 60) {
    const set = new Set(authorIds);
    return (this.data.posts || [])
      .filter((p) => set.has(p.authorId))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  async getUserPlaylists(userId) {
    if (!this.data.playlists) this.data.playlists = {};
    return Array.isArray(this.data.playlists[userId]) ? this.data.playlists[userId] : [];
  }

  async saveUserPlaylist(userId, pl) {
    if (!this.data.playlists) this.data.playlists = {};
    const list = Array.isArray(this.data.playlists[userId]) ? this.data.playlists[userId] : [];
    const item = {
      id: pl.id,
      name: String(pl.name || 'Плейлист').slice(0, 80),
      description: String(pl.description || '').slice(0, 200),
      coverUrl: String(pl.coverUrl || '').slice(0, 500),
      tracks: Array.isArray(pl.tracks) ? pl.tracks.slice(0, 300) : [],
      updatedAt: Date.now(),
    };
    const idx = list.findIndex((p) => p.id === item.id);
    if (idx >= 0) list[idx] = item;
    else list.unshift(item);
    this.data.playlists[userId] = list;
    this._save();
    return list;
  }

  async deleteUserPlaylist(userId, playlistId) {
    if (!this.data.playlists) this.data.playlists = {};
    const list = Array.isArray(this.data.playlists[userId]) ? this.data.playlists[userId] : [];
    this.data.playlists[userId] = list.filter((p) => p.id !== playlistId);
    this._save();
    return this.data.playlists[userId];
  }

  async createFriendRequest(fromId, toId) {
    if (!Array.isArray(this.data.friendRequests)) this.data.friendRequests = [];
    if (!this.data.friendRequests.some((r) => r.fromId === fromId && r.toId === toId)) {
      this.data.friendRequests.unshift({ fromId, toId, createdAt: Date.now() });
      this._save();
    }
  }

  async deleteFriendRequest(fromId, toId) {
    if (!Array.isArray(this.data.friendRequests)) return;
    this.data.friendRequests = this.data.friendRequests.filter(
      (r) => !(r.fromId === fromId && r.toId === toId)
    );
    this._save();
  }

  async hasFriendRequest(fromId, toId) {
    return (this.data.friendRequests || []).some((r) => r.fromId === fromId && r.toId === toId);
  }

  async getFriendRequestIds(userId) {
    const list = this.data.friendRequests || [];
    return {
      incomingIds: list.filter((r) => r.toId === userId).map((r) => r.fromId),
      outgoingIds: list.filter((r) => r.fromId === userId).map((r) => r.toId),
    };
  }

  async listUserUploads(userId) {
    return (this.data.uploads || [])
      .filter((u) => u.userId === userId)
      .map(({ audioBase64, ...rest }) => rest);
  }

  async saveUserUpload(userId, rec) {
    if (!this.data.uploads) this.data.uploads = [];
    this.data.uploads.unshift({
      id: rec.id,
      userId,
      title: String(rec.title || 'Аудиофайл').slice(0, 120),
      artist: String(rec.artist || 'Моя медиатека').slice(0, 80),
      mimeType: rec.mimeType || 'audio/mpeg',
      sizeBytes: rec.audioData.length,
      duration: Math.max(0, Math.round(Number(rec.duration || 0))),
      audioBase64: rec.audioData.toString('base64'),
      createdAt: Date.now(),
    });
    this._save();
    return this.listUserUploads(userId);
  }

  async getUserUploadById(id) {
    const item = (this.data.uploads || []).find((u) => u.id === id);
    if (!item) return null;
    const { audioBase64, ...rest } = item;
    return { ...rest, audioData: Buffer.from(audioBase64 || '', 'base64') };
  }

  async deleteUserUpload(userId, id) {
    this.data.uploads = (this.data.uploads || []).filter((u) => !(u.id === id && u.userId === userId));
    this._save();
    return this.listUserUploads(userId);
  }

  async addDirectMessage({ id, senderId, receiverId, text, track, createdAt }) {
    if (!this.data.directMessages) this.data.directMessages = [];
    const msg = {
      id,
      senderId,
      receiverId,
      text: String(text || '').slice(0, 1000),
      track: track || null,
      readAt: null,
      createdAt: createdAt || Date.now(),
    };
    this.data.directMessages.push(msg);
    this._save();
    return msg;
  }

  async getDirectMessages(userA, userB, limit = 80) {
    const list = (this.data.directMessages || []).filter(
      (m) =>
        (m.senderId === userA && m.receiverId === userB) ||
        (m.senderId === userB && m.receiverId === userA)
    );
    return list.slice(-limit);
  }

  async markDirectMessagesRead(receiverId, senderId) {
    const now = Date.now();
    for (const m of this.data.directMessages || []) {
      if (m.receiverId === receiverId && m.senderId === senderId && !m.readAt) {
        m.readAt = now;
      }
    }
    this._save();
  }

  async getUnreadDmCounts(userId) {
    const out = {};
    for (const m of this.data.directMessages || []) {
      if (m.receiverId === userId && !m.readAt) {
        out[m.senderId] = (out[m.senderId] || 0) + 1;
      }
    }
    return out;
  }
}

export async function createDatabase({ dataDir, legacyJsonPath }) {
  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  if (databaseUrl) {
    const pg = new PostgresAdapter(databaseUrl);
    await pg.init();
    return pg;
  }

  const sqlitePath =
    process.env.SQLITE_PATH ||
    path.join(dataDir, 'syncline.sqlite');

  try {
    const sqlite = new SqliteAdapter(sqlitePath, legacyJsonPath);
    await sqlite.init();
    return sqlite;
  } catch (err) {
    console.warn('[SyncLine DB] node:sqlite unavailable, falling back to JSON:', err.message);
    const jsonAdapter = new JsonFileAdapter(
      legacyJsonPath || path.join(dataDir, 'social-db.json')
    );
    await jsonAdapter.init();
    return jsonAdapter;
  }
}
