# SyncLine Social Server

Единый HTTP + WebSocket сервер для **SyncLine**: аккаунты, друзья, лента (цитаты, репосты, лайки), живой статус «Сейчас слушает» и синхронные комнаты совместного прослушивания.

## База данных

Сервер автоматически выбирает БД при запуске:
1. **PostgreSQL** — если задана переменная `DATABASE_URL` (продакшен: Neon, Supabase, Render, VPS). Таблицы `users`, `sessions`, `friendships`, `posts`, `post_likes` создаются автоматически.
2. **SQLite** — если `DATABASE_URL` не задан (локально, `data/syncline.sqlite`, режим WAL, без внешних зависимостей на Node 22+).

## Вариант 1: Бесплатный деплой в облако (Neon + Render)

1. Создай бесплатную PostgreSQL базу на [neon.tech](https://neon.tech) и скопируй **Connection String** (`postgresql://...`).
2. Залей проект на GitHub и на [render.com](https://render.com) создай **Web Service** (или Blueprint через `render.yaml`):
   - **Root Directory**: `server`
   - **Build Command**: `npm install --omit=dev`
   - **Start Command**: `node index.mjs`
   - **Environment Variable**: `DATABASE_URL` = строка подключения из Neon.
3. Проверь работу: открой `https://<твой-сервер>.onrender.com/api/health` — должно вернуть `{"ok":true,"service":"syncline-social","db":"postgres",...}`.

## Вариант 2: Свой VPS / локально через Docker (Node + PostgreSQL 16)

```bash
cd server
POSTGRES_PASSWORD=your_strong_password docker compose up -d --build
```

## Вариант 3: Локальный запуск с SQLite (без Docker)

```bash
cd server
npm install
npm start
```
