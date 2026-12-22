import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { AppLanguage } from '../electron/types';

export type { AppLanguage };

export interface LanguageOption {
  code: AppLanguage;
  nativeName: string;
  englishName: string;
  badge: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: 'ru', nativeName: 'Русский', englishName: 'Russian', badge: 'RU' },
  { code: 'uk', nativeName: 'Українська', englishName: 'Ukrainian', badge: 'UA' },
  { code: 'en', nativeName: 'English', englishName: 'English', badge: 'EN' },
];

const STORAGE_KEY = 'syncline_lang';

type TranslationEntry = {
  uk: string;
  en: string;
};

const DICT: Record<string, TranslationEntry> = {
  // === Language Settings ===
  'Язык интерфейса': {
    uk: 'Мова інтерфейсу',
    en: 'Interface language',
  },
  'Выберите язык приложения — перевод применяется мгновенно': {
    uk: 'Оберіть мову додатку — переклад застосовується миттєво',
    en: 'Choose the app language — changes apply immediately',
  },
  'Язык изменён: {lang}': {
    uk: 'Мову змінено: {lang}',
    en: 'Language changed: {lang}',
  },

  // === First-Launch Onboarding ===
  'Добро пожаловать в SyncLine': {
    uk: 'Ласкаво просимо до SyncLine',
    en: 'Welcome to SyncLine',
  },
  'Выберите язык интерфейса, чтобы продолжить': {
    uk: 'Оберіть мову інтерфейсу, щоб продовжити',
    en: 'Choose your interface language to continue',
  },
  'Шаг 1 из 2 • Язык': {
    uk: 'Крок 1 з 2 • Мова',
    en: 'Step 1 of 2 • Language',
  },
  'Шаг 2 из 2 • Аккаунт': {
    uk: 'Крок 2 з 2 • Акаунт',
    en: 'Step 2 of 2 • Account',
  },
  'Шаг 1 из 3 • Язык': {
    uk: 'Крок 1 з 3 • Мова',
    en: 'Step 1 of 3 • Language',
  },
  'Шаг 2 из 3 • Аккаунт': {
    uk: 'Крок 2 з 3 • Акаунт',
    en: 'Step 2 of 3 • Account',
  },
  'Шаг 3 из 3 • Вкус': {
    uk: 'Крок 3 з 3 • Смак',
    en: 'Step 3 of 3 • Taste',
  },
  'Настройте рекомендации под свой вкус': {
    uk: 'Налаштуйте рекомендації під свій смак',
    en: 'Tune recommendations to your taste',
  },
  'По желанию — вставьте ссылку на профиль/лайки SoundCloud или плейлист Spotify / YouTube Music. SyncLine проанализирует ваших артистов и сразу соберёт 5 миксов под вас.': {
    uk: 'За бажанням — вставте посилання на профіль/лайки SoundCloud або плейлист Spotify / YouTube Music. SyncLine проаналізує ваших артистів і одразу збере 5 міксів під вас.',
    en: 'Optional — paste a SoundCloud profile/likes link or a Spotify / YouTube Music playlist. SyncLine will analyze your artists and immediately tailor 5 mixes to you.',
  },
  'Ссылка на профиль или плейлист (необязательно)': {
    uk: 'Посилання на профіль або плейлист (необов’язково)',
    en: 'Profile or playlist link (optional)',
  },
  'Подстроить вкус и войти': {
    uk: 'Підлаштувати смак і увійти',
    en: 'Tune Taste & Start',
  },
  'Пропустить': {
    uk: 'Пропустити',
    en: 'Skip',
  },
  'Можно сделать позже в «Настройки и аккаунты»': {
    uk: 'Можна зробити пізніше в «Налаштування та акаунти»',
    en: 'You can always do this later in Settings',
  },
  'Продолжить': {
    uk: 'Продовжити',
    en: 'Continue',
  },
  'Назад к выбору языка': {
    uk: 'Назад до вибору мови',
    en: 'Back to language',
  },
  'Создайте аккаунт SyncLine': {
    uk: 'Створіть акаунт SyncLine',
    en: 'Create your SyncLine account',
  },
  'Синхронизация плейлистов, лайков, друзей и совместных комнат между устройствами': {
    uk: 'Синхронізація плейлистів, лайків, друзів і спільних кімнат між пристроями',
    en: 'Sync playlists, likes, friends, and co-listening rooms across devices',
  },
  'По коду': {
    uk: 'За кодом',
    en: 'Device Code',
  },
  'Сервер подключения': {
    uk: 'Сервер підключення',
    en: 'Server URL',
  },
  'Скрыть адрес сервера': {
    uk: 'Сховати адресу сервера',
    en: 'Hide server URL',
  },
  'Изменить сервер': {
    uk: 'Змінити сервер',
    en: 'Change server',
  },

  // === Navigation & Sidebar ===
  'Главная': { uk: 'Головна', en: 'Home' },
  'Общий поиск': { uk: 'Загальний пошук', en: 'Unified Search' },
  'Друзья и Комнаты': { uk: 'Друзі та Кімнати', en: 'Friends & Rooms' },
  'Любимые треки': { uk: 'Улюблені треки', en: 'Liked Tracks' },
  'История прослушиваний': { uk: 'Історія прослуховувань', en: 'Listening History' },
  'Импорт по ссылке': { uk: 'Імпорт за посиланням', en: 'Import by Link' },
  'Настройки и аккаунты': { uk: 'Налаштування та акаунти', en: 'Settings & Accounts' },
  'Единые плейлисты': { uk: 'Спільні плейлисти', en: 'Unified Playlists' },
  'Создать новый микс-плейлист': { uk: 'Створити новий мікс-плейлист', en: 'Create new mix playlist' },
  'Открыть свой профиль и ленту': { uk: 'Відкрити свій профіль та стрічку', en: 'Open your profile & feed' },
  'В сети': { uk: 'У мережі', en: 'Online' },
  'Офлайн': { uk: 'Офлайн', en: 'Offline' },
  'Войти в аккаунт': { uk: 'Увійти в акаунт', en: 'Sign in' },
  'Профиль, друзья, комнаты': { uk: 'Профіль, друзі, кімнати', en: 'Profile, friends, rooms' },
  'тр.': { uk: 'тр.', en: 'tr.' },
  'Микс-плейлист': { uk: 'Мікс-плейлист', en: 'Mix Playlist' },
  'Микс': { uk: 'Мікс', en: 'Mix' },

  // === Home View ===
  'Для вас': { uk: 'Для вас', en: 'For You' },
  'Персональные подборки по вашим прослушиваниям и лайкам': {
    uk: 'Персональні добірки за вашими прослуховуваннями та лайками',
    en: 'Personalized mixes based on your listening and likes',
  },
  'Твои друзья слушают': { uk: 'Твої друзі слухають', en: 'Friends Are Listening' },
  'Треки, которые сейчас и недавно слушали друзья': {
    uk: 'Треки, які зараз і нещодавно слухали друзі',
    en: 'Tracks your friends are listening to now and recently',
  },
  'Лайки твоих друзей': { uk: 'Лайки твоїх друзів', en: 'Friends’ Likes' },
  'Песни из любимого ваших друзей': {
    uk: 'Пісні з улюбленого ваших друзів',
    en: 'Tracks from your friends’ favorites',
  },
  'Персональные миксы': { uk: 'Персональні мікси', en: 'Personal Mixes' },
  'Ностальгия': { uk: 'Ностальгія', en: 'Nostalgia' },
  'Собрать плейлист из треков, которые вы давно не слушали (автоматически появляется раз в месяц)': {
    uk: 'Зібрати плейлист із треків, які ви давно не слухали (з’являється автоматично раз на місяць)',
    en: 'Build a playlist from tracks you haven’t played in a while (appears monthly)',
  },
  'Подбираем...': { uk: 'Підбираємо...', en: 'Loading...' },
  'Обновить': { uk: 'Оновити', en: 'Refresh' },
  'Слушать плейлист': { uk: 'Слухати плейлист', en: 'Play Playlist' },
  'Слушать все': { uk: 'Слухати всі', en: 'Play All' },
  'Слушать всё': { uk: 'Слухати все', en: 'Play All' },
  'Ежемесячная подборка • Давно не слушали': {
    uk: 'Щомісячна добірка • Давно не слухали',
    en: 'Monthly Mix • Long Time No Listen',
  },
  'Ностальгия • Старые треки': {
    uk: 'Ностальгія • Старі треки',
    en: 'Nostalgia • Throwback Tracks',
  },
  '{subtitle} • {n} треков': {
    uk: '{subtitle} • {n} треків',
    en: '{subtitle} • {n} tracks',
  },
  'Слушать': { uk: 'Слухати', en: 'Listen' },
  'Скрыть на месяц': { uk: 'Сховати на місяць', en: 'Hide for a month' },
  'Миксы пока не загружены': { uk: 'Мікси ще не завантажені', en: 'Mixes not loaded yet' },
  'Нажмите «Обновить все 5», чтобы алгоритм собрал персональные подборки.': {
    uk: 'Натисніть «Згенерувати 5 міксів», щоб алгоритм зібрав персональні добірки.',
    en: 'Click "Generate 5 Mixes" to build your personalized mixes.',
  },
  'Сгенерировать 5 миксов': { uk: 'Згенерувати 5 міксів', en: 'Generate 5 Mixes' },
  'Обновить только этот микс': { uk: 'Оновити лише цей мікс', en: 'Refresh this mix only' },
  'Воспроизвести микс': { uk: 'Відтворити мікс', en: 'Play mix' },
  '{n} треков': { uk: '{n} треків', en: '{n} tracks' },
  'Открытия': { uk: 'Відкриття', en: 'Discovery' },
  'Хиты': { uk: 'Хіти', en: 'Hits' },
  'Алгоритм': { uk: 'Алгоритм', en: 'Algorithm' },
  'Вся история ({n}) →': { uk: 'Вся історія ({n}) →', en: 'Full history ({n}) →' },
  'Пока никто из друзей ничего не включал (или у них скрыта активность). Как только кто-то из друзей включит трек — здесь автоматически соберётся плейлист!': {
    uk: 'Поки ніхто з друзів нічого не вмикав (або у них прихована активність). Щойно хтось із друзів увімкне трек — тут автоматично збереться плейлист!',
    en: 'No friends have played anything yet (or their activity is hidden). As soon as a friend plays a track, a live playlist will appear here!',
  },
  'Плейлист друзей': { uk: 'Плейлист друзів', en: 'Friends Playlist' },
  '{n} треков от {friends} друзей • обновляется в реальном времени': {
    uk: '{n} треків від {friends} друзів • оновлюється в реальному часі',
    en: '{n} tracks from {friends} friends • updates in real time',
  },
  '{n} треков от 1 друга • обновляется в реальном времени': {
    uk: '{n} треків від 1 друга • оновлюється в реальному часі',
    en: '{n} tracks from 1 friend • updates in real time',
  },
  'Включить плейлист друзей': { uk: 'Увімкнути плейлист друзів', en: 'Play friends playlist' },
  'СЕЙЧАС СЛУШАЕТ': { uk: 'ЗАРАЗ СЛУХАЄ', en: 'LISTENING NOW' },
  'слушал(а) недавно': { uk: 'слухав(ла) нещодавно', en: 'listened recently' },
  'У твоих друзей пока нет лайкнутых треков. Как только друзья поставят ♥ на песнях — они сразу появятся здесь!': {
    uk: 'У твоїх друзів поки немає лайкнутих треків. Щойно друзі поставлять ♥ на піснях — вони одразу з’являться тут!',
    en: 'Your friends don’t have liked tracks yet. Once they ♥ songs, they’ll appear here!',
  },
  'в любимых • @{username}': { uk: 'в улюблених • @{username}', en: 'liked by • @{username}' },

  // === Mix / Nostalgia Detail ===
  'Персональный микс': { uk: 'Персональний мікс', en: 'Personal Mix' },
  'Воспроизвести ({n})': { uk: 'Відтворити ({n})', en: 'Play ({n})' },
  'Перемешать': { uk: 'Перемішати', en: 'Shuffle' },
  'Обновить треки': { uk: 'Оновити треки', en: 'Refresh Tracks' },
  'Сохранить как плейлист': { uk: 'Зберегти як плейлист', en: 'Save as Playlist' },
  'В миксе пока нет треков — нажмите «Обновить треки»': {
    uk: 'У міксі поки немає треків — натисніть «Оновити треки»',
    en: 'No tracks in this mix yet — click "Refresh Tracks"',
  },
  'Раз в месяц • Старые треки': {
    uk: 'Раз на місяць • Старі треки',
    en: 'Monthly • Throwback Tracks',
  },
  'Пересобрать': { uk: 'Перезібрати', en: 'Rebuild' },
  'Пока нет старых треков — слушайте музыку, и через месяц здесь появится подборка!': {
    uk: 'Поки немає старих треків — слухайте музику, і через місяць тут з’явиться добірка!',
    en: 'No older tracks yet — keep listening and a nostalgia mix will appear next month!',
  },

  // === Search View ===
  'Поиск треков и артистов': { uk: 'Пошук треків та артистів', en: 'Search tracks & artists' },
  'Найти везде': { uk: 'Знайти скрізь', en: 'Search All' },
  'Все сервисы': { uk: 'Усі сервіси', en: 'All Services' },
  'Spotify не подключён:': { uk: 'Spotify не підключено:', en: 'Spotify not connected:' },
  'YouTube Music и SoundCloud уже работают. Чтобы подключить каталог и плейлисты Spotify, укажите Client ID': {
    uk: 'YouTube Music та SoundCloud уже працюють. Щоб підключити каталог і плейлисти Spotify, вкажіть Client ID',
    en: 'YouTube Music and SoundCloud already work. To connect Spotify catalog & playlists, enter a Client ID',
  },
  'Подключить Spotify': { uk: 'Підключити Spotify', en: 'Connect Spotify' },
  'Ищем одновременно в YouTube Music, Spotify и SoundCloud...': {
    uk: 'Шукаємо одночасно в YouTube Music, Spotify та SoundCloud...',
    en: 'Searching YouTube Music, Spotify & SoundCloud simultaneously...',
  },
  'По вашему запросу в выбранном фильтре ничего не найдено': {
    uk: 'За вашим запитом у вибраному фільтрі нічого не знайдено',
    en: 'No results found for this query in the selected filter',
  },
  'История поиска': { uk: 'Історія пошуку', en: 'Search History' },
  'Очистить': { uk: 'Очистити', en: 'Clear' },
  'Убрать из истории поиска': { uk: 'Прибрати з історії пошуку', en: 'Remove from search history' },
  'Единый поиск по 3 музыкальным платформам': {
    uk: 'Єдиний пошук по 3 музичних платформах',
    en: 'Unified Search Across 3 Music Platforms',
  },
  'Находите официальные релизы, эксклюзивы YouTube Music и андеграунд-ремиксы SoundCloud и собирайте их в одну очередь или общий плейлист.': {
    uk: 'Знаходьте офіційні релізи, ексклюзиви YouTube Music та андеграунд-ремікси SoundCloud і збирайте їх в одну чергу або спільний плейлист.',
    en: 'Find official releases, YouTube Music exclusives, and SoundCloud remixes and combine them into one queue or unified playlist.',
  },

  // === Track Table & TrackRow ===
  'Трек / Исполнитель': { uk: 'Трек / Виконавець', en: 'Track / Artist' },
  'Сервис': { uk: 'Сервіс', en: 'Service' },
  'Время': { uk: 'Час', en: 'Duration' },
  'Действия': { uk: 'Дії', en: 'Actions' },
  'Пауза': { uk: 'Пауза', en: 'Pause' },
  'Воспроизвести': { uk: 'Відтворити', en: 'Play' },
  'Убрать из любимых': { uk: 'Прибрати з улюблених', en: 'Remove from Liked' },
  'В любимые': { uk: 'В улюблені', en: 'Add to Liked' },
  'Включить радио (похожие треки)': { uk: 'Увімкнути радіо (схожі треки)', en: 'Start radio (similar tracks)' },
  'Репостнуть трек в свой профиль': { uk: 'Репостнути трек у свій профіль', en: 'Repost track to your profile' },
  'Добавить в очередь': { uk: 'Додати в чергу', en: 'Add to queue' },
  'Удалить из плейлиста': { uk: 'Видалити з плейлиста', en: 'Remove from playlist' },

  // === AddToPlaylistButton ===
  'Добавить в плейлист': { uk: 'Додати в плейлист', en: 'Add to playlist' },
  'Пока нет плейлистов': { uk: 'Поки немає плейлистів', en: 'No playlists yet' },
  'Название плейлиста...': { uk: 'Назва плейлиста...', en: 'Playlist name...' },
  'Создать и добавить': { uk: 'Створити та додати', en: 'Create & add' },
  'Новый плейлист': { uk: 'Новий плейлист', en: 'New playlist' },

  // === Favorites, History & Playlist Views ===
  'Единая коллекция избранного из YouTube Music, Spotify и SoundCloud ({n})': {
    uk: 'Єдина колекція улюбленого з YouTube Music, Spotify та SoundCloud ({n})',
    en: 'Unified favorites collection from YouTube Music, Spotify & SoundCloud ({n})',
  },
  'Нажмите на сердечко рядом с любым треком, чтобы сохранить его здесь': {
    uk: 'Натисніть на сердечко поруч із будь-яким треком, щоб зберегти його тут',
    en: 'Click the heart next to any track to save it here',
  },
  'Последние воспроизведённые треки из всех сервисов ({n})': {
    uk: 'Останні відтворені треки з усіх сервісів ({n})',
    en: 'Recently played tracks from all services ({n})',
  },
  'Поиск по истории': { uk: 'Пошук по історії', en: 'Search history' },
  'В истории по этому запросу ничего не найдено': {
    uk: 'В історії за цим запитом нічого не знайдено',
    en: 'No tracks matching your search in history',
  },
  'История прослушиваний пока пуста — включите любой трек': {
    uk: 'Історія прослуховувань поки порожня — увімкніть будь-який трек',
    en: 'Listening history is empty — play any track to start',
  },
  'Открыть оригинал': { uk: 'Відкрити оригінал', en: 'Open Original' },
  'Удалить': { uk: 'Видалити', en: 'Delete' },
  'В этом плейлисте пока нет треков. Найдите музыку через Общий поиск и нажмите «+»!': {
    uk: 'У цьому плейлисті поки немає треків. Знайдіть музику через Загальний пошук та натисніть «+»!',
    en: 'No tracks in this playlist yet. Find music via Unified Search and click "+"!',
  },

  // === Queue Panel & Player Bar ===
  'Очередь ({n})': { uk: 'Черга ({n})', en: 'Queue ({n})' },
  'Автоподбор (бесконечное радио)': { uk: 'Автопідбір (нескінченне радіо)', en: 'Autoplay (Endless Radio)' },
  'Похожие треки добавляются автоматически': {
    uk: 'Схожі треки додаються автоматично',
    en: 'Similar tracks are queued automatically',
  },
  'Кросс-микс с SoundCloud': { uk: 'Крос-мікс із SoundCloud', en: 'SoundCloud Cross-Mix' },
  'Каждый 3-й трек — из «похожих» SoundCloud': {
    uk: 'Кожен 3-й трек — зі «схожих» SoundCloud',
    en: 'Every 3rd track from SoundCloud related',
  },
  'Радио: {artist} — {title}': { uk: 'Радіо: {artist} — {title}', en: 'Radio: {artist} — {title}' },
  'Очередь пуста': { uk: 'Черга порожня', en: 'Queue is empty' },
  'Подбираем следующие треки...': { uk: 'Підбираємо наступні треки...', en: 'Finding next tracks...' },
  'Открыть полноэкранный текст песни': { uk: 'Відкрити повноекранний текст пісні', en: 'Open fullscreen lyrics' },
  'Нажмите, чтобы выбрать другой аудиопоток': {
    uk: 'Натисніть, щоб обрати інший аудіопотік',
    en: 'Click to choose another audio stream',
  },
  'аудио: {source}': { uk: 'аудіо: {source}', en: 'audio: {source}' },
  'Добавить текущий трек в плейлист': { uk: 'Додати поточний трек у плейлист', en: 'Add current track to playlist' },
  'Репостнуть трек в профиль': { uk: 'Репостнути трек у профіль', en: 'Repost track to profile' },
  'Выберите трек из любого сервиса для воспроизведения': {
    uk: 'Оберіть трек із будь-якого сервісу для відтворення',
    en: 'Pick a track from any service to start playing',
  },
  'Случайный порядок': { uk: 'Випадковий порядок', en: 'Shuffle' },
  'Предыдущий': { uk: 'Попередній', en: 'Previous' },
  'Следующий': { uk: 'Наступний', en: 'Next' },
  'Режим повтора': { uk: 'Режим повтору', en: 'Repeat mode' },
  'Скорость воспроизведения': { uk: 'Швидкість відтворення', en: 'Playback speed' },
  'Скорость трека': { uk: 'Швидкість треку', en: 'Track speed' },
  'Сброс 1x': { uk: 'Скинути 1x', en: 'Reset 1x' },
  'Менять тональность (Slowed / Sped Up)': {
    uk: 'Змінювати тональність (Slowed / Sped Up)',
    en: 'Shift pitch (Slowed / Sped Up)',
  },
  'Текст песни (полноэкранный режим)': { uk: 'Текст пісні (повноекранний режим)', en: 'Lyrics (fullscreen)' },
  'Радио по текущему треку': { uk: 'Радіо за поточним треком', en: 'Radio from current track' },
  'Сменить подобранный аудиопоток': { uk: 'Змінити підібраний аудіопотік', en: 'Switch matched audio source' },
  'Очередь воспроизведения': { uk: 'Черга відтворення', en: 'Playback queue' },
  'Эквалайзер': { uk: 'Еквалайзер', en: 'Equalizer' },
  'Сброс': { uk: 'Скинути', en: 'Reset' },
  'Выключить эквалайзер': { uk: 'Вимкнути еквалайзер', en: 'Disable equalizer' },
  'Включить эквалайзер': { uk: 'Увімкнути еквалайзер', en: 'Enable equalizer' },
  'Ровный': { uk: 'Рівний', en: 'Flat' },
  'Рэп': { uk: 'Реп', en: 'Hip-Hop' },
  'Рок': { uk: 'Рок', en: 'Rock' },
  'Вокал': { uk: 'Вокал', en: 'Vocal' },
  'Электро': { uk: 'Електро', en: 'Electronic' },
  'Ночной': { uk: 'Нічний', en: 'Night' },
  'Устройство воспроизведения (наушники, колонки, Bluetooth)': {
    uk: 'Пристрій відтворення (навушники, колонки, Bluetooth)',
    en: 'Audio output device (headphones, speakers, Bluetooth)',
  },
  'Устройство вывода': { uk: 'Пристрій виведення', en: 'Output device' },
  'Обновить список устройств': { uk: 'Оновити список пристроїв', en: 'Refresh device list' },
  'По умолчанию (система)': { uk: 'За замовчуванням (система)', en: 'System Default' },
  'Аудиоустройство {n}': { uk: 'Аудіопристрій {n}', en: 'Audio Device {n}' },

  // === LyricsOverlay & OfficialSdkDock ===
  'Свернуть текст (Esc)': { uk: 'Згорнути текст (Esc)', en: 'Close lyrics (Esc)' },
  'Ищем синхронизированный текст...': { uk: 'Шукаємо синхронізований текст...', en: 'Searching synced lyrics...' },
  'Текст для этого трека не найден': { uk: 'Текст для цього треку не знайдено', en: 'No lyrics found for this track' },
  'Возможно, это инструментальная композиция, редкий ремикс или сет.': {
    uk: 'Можливо, це інструментальна композиція, рідкісний ремікс або сет.',
    en: 'This might be an instrumental track, a rare remix, or a DJ set.',
  },
  'Ошибка официального плеера': { uk: 'Помилка офіційного плеєра', en: 'Official player error' },
  'Не удалось определить ID видео YouTube': {
    uk: 'Не вдалося визначити ID відео YouTube',
    en: 'Could not determine YouTube video ID',
  },
  'Официальный плеер': { uk: 'Офіційний плеєр', en: 'Official Player' },
  'Развернуть плеер': { uk: 'Розгорнути плеєр', en: 'Expand player' },
  'Свернуть': { uk: 'Згорнути', en: 'Minimize' },

  // === App Modals ===
  'Новый единый плейлист': { uk: 'Новий спільний плейлист', en: 'New Unified Playlist' },
  'Название плейлиста': { uk: 'Назва плейлиста', en: 'Playlist name' },
  'Например: Вечерний микс (YT + Spotify + SC)': {
    uk: 'Наприклад: Вечірній мікс (YT + Spotify + SC)',
    en: 'e.g. Evening Mix (YT + Spotify + SC)',
  },
  'Описание (необязательно)': { uk: 'Опис (необов’язково)', en: 'Description (optional)' },
  'Любимые треки со всех платформ': {
    uk: 'Улюблені треки з усіх платформ',
    en: 'Favorite tracks from all platforms',
  },
  'Отмена': { uk: 'Скасувати', en: 'Cancel' },
  'Создать': { uk: 'Створити', en: 'Create' },
  'Импорт плейлиста или альбома по ссылке': {
    uk: 'Імпорт плейлиста або альбому за посиланням',
    en: 'Import Playlist or Album by Link',
  },
  'Вставьте публичную ссылку на плейлист/альбом из': {
    uk: 'Вставте публічне посилання на плейлист/альбом із',
    en: 'Paste a public playlist/album link from',
  },
  'или': { uk: 'або', en: 'or' },
  'После импорта в него можно добавлять треки из любых других сервисов!': {
    uk: 'Після імпорту в нього можна додавати треки з будь-яких інших сервісів!',
    en: 'Once imported, you can add tracks from any other service!',
  },
  'URL плейлиста / сета / альбома': {
    uk: 'URL плейлиста / сету / альбому',
    en: 'Playlist / Set / Album URL',
  },
  'https://open.spotify.com/playlist/... или https://soundcloud.com/...': {
    uk: 'https://open.spotify.com/playlist/... або https://soundcloud.com/...',
    en: 'https://open.spotify.com/playlist/... or https://soundcloud.com/...',
  },
  'Импортировать': { uk: 'Імпортувати', en: 'Import' },
  'Выбор аудиопотока для «{title}»': {
    uk: 'Вибір аудіопотоку для «{title}»',
    en: 'Select Audio Stream for "{title}"',
  },
  'Текущий поток:': { uk: 'Поточний потік:', en: 'Current stream:' },
  'Закрыть': { uk: 'Закрити', en: 'Close' },
  'Приглашение послушать вместе': { uk: 'Запрошення послухати разом', en: 'Co-Listening Invite' },
  'приглашает в комнату': { uk: 'запрошує до кімнати', en: 'invites you to room' },
  'Присоединиться': { uk: 'Приєднатися', en: 'Join' },
  'Позже': { uk: 'Пізніше', en: 'Later' },
  'Запрос в друзья': { uk: 'Запит у друзі', en: 'Friend Request' },
  'хочет добавить вас в друзья': { uk: 'хоче додати вас у друзі', en: 'wants to add you as a friend' },

  // === Auto-Updater ===
  'Доступно обновление': { uk: 'Доступне оновлення', en: 'Update Available' },
  'Вышла новая версия SyncLine {version}': {
    uk: 'Вийшла нова версія SyncLine {version}',
    en: 'SyncLine {version} is now available',
  },
  'Скачать обновление': { uk: 'Завантажити оновлення', en: 'Download Update' },
  'Загрузка обновления... {pct}%': {
    uk: 'Завантаження оновлення... {pct}%',
    en: 'Downloading update... {pct}%',
  },
  'Обновление готово!': { uk: 'Оновлення готове!', en: 'Update Ready!' },
  'Установить и перезапустить': { uk: 'Встановити й перезапустити', en: 'Install & Restart' },
  'Обновления приложения': { uk: 'Оновлення додатку', en: 'App Updates' },
  'Автоматическая проверка новых версий SyncLine через GitHub Releases': {
    uk: 'Автоматична перевірка нових версій SyncLine через GitHub Releases',
    en: 'Automatically checks GitHub Releases for new SyncLine versions',
  },
  'Проверить обновления': { uk: 'Перевірити оновлення', en: 'Check for Updates' },
  'Проверка...': { uk: 'Перевірка...', en: 'Checking...' },
  'У вас установлена последняя версия!': {
    uk: 'У вас встановлена остання версія!',
    en: 'You are on the latest version!',
  },

  // === Friend Direct Chat (DM) ===
  'Чат': { uk: 'Чат', en: 'Chat' },
  'Написать сообщение...': { uk: 'Написати повідомлення...', en: 'Write a message...' },
  'Пока нет сообщений — напишите первым!': {
    uk: 'Поки немає повідомлень — напишіть першим!',
    en: 'No messages yet — say hi!',
  },
  'Отправить текущий трек в чат': {
    uk: 'Надіслати поточний трек у чат',
    en: 'Share current track in chat',
  },
  'Сообщение от {name}: {text}': {
    uk: 'Повідомлення від {name}: {text}',
    en: 'Message from {name}: {text}',
  },
  '{name} отправил(а) вам трек': {
    uk: '{name} надіслав(ла) вам трек',
    en: '{name} sent you a track',
  },
  'Не удалось отправить сообщение': {
    uk: 'Не вдалося надіслати повідомлення',
    en: 'Failed to send message',
  },

  // === SettingsView ===
  'Управление гибридным воспроизведением, подключением Spotify и движками потоков': {
    uk: 'Керування мовою, підключенням Spotify, офіційними API та рекомендаціями',
    en: 'Manage language, Spotify integration, official APIs, and recommendations',
  },
  'Интеграция Spotify (работает без Premium)': {
    uk: 'Інтеграція Spotify (працює без Premium)',
    en: 'Spotify Integration (Works Without Premium)',
  },
  'Поиск по каталогу Spotify и синхронизация ваших плейлистов. Аудиопоток автоматически подбирается из YouTube Music или SoundCloud.': {
    uk: 'Пошук у каталозі Spotify та синхронізація ваших плейлистів. Аудіопотік автоматично підбирається з YouTube Music або SoundCloud.',
    en: 'Search the Spotify catalog and sync your playlists. Audio is automatically matched via YouTube Music or SoundCloud.',
  },
  'Быстрая настройка за 1 минуту:': { uk: 'Швидке налаштування за 1 хвилину:', en: 'Quick 1-minute setup:' },
  'Откройте': { uk: 'Відкрийте', en: 'Open' },
  'и нажмите': { uk: 'та натисніть', en: 'and click' },
  'В поле': { uk: 'У поле', en: 'In the' },
  'добавьте адрес:': { uk: 'додайте адресу:', en: 'field add:' },
  'Скопировано': { uk: 'Скопійовано', en: 'Copied' },
  'Копировать': { uk: 'Копіювати', en: 'Copy' },
  'Скопируйте': { uk: 'Скопіюйте', en: 'Copy your' },
  'ниже и нажмите «Войти через Spotify».': {
    uk: 'нижче та натисніть «Увійти через Spotify».',
    en: 'below and click "Sign in with Spotify".',
  },
  'Совет: публичные плейлисты Spotify можно импортировать по ссылке даже без настройки Client ID — просто нажмите «Импорт по ссылке» в левом меню.': {
    uk: 'Порада: публічні плейлисти Spotify можна імпортувати за посиланням навіть без налаштування Client ID — просто натисніть «Імпорт за посиланням» у лівому меню.',
    en: 'Tip: public Spotify playlists can be imported by link even without a Client ID — just click "Import by Link" in the sidebar.',
  },
  'Например: 8f3d2a9b4c1e4f5a8b7c6d5e4f3a2b1c': {
    uk: 'Наприклад: 8f3d2a9b4c1e4f5a8b7c6d5e4f3a2b1c',
    en: 'e.g. 8f3d2a9b4c1e4f5a8b7c6d5e4f3a2b1c',
  },
  '(необязательно — для поиска без входа)': {
    uk: '(необов’язково — для пошуку без входу)',
    en: '(optional — for search without login)',
  },
  'Не требуется при входе через кнопку OAuth PKCE': {
    uk: 'Не потрібен при вході через кнопку OAuth PKCE',
    en: 'Not required when signing in via OAuth PKCE',
  },
  'Сохранить ключи': { uk: 'Зберегти ключі', en: 'Save Keys' },
  'Войти через Spotify': { uk: 'Увійти через Spotify', en: 'Sign in with Spotify' },
  'Синхронизировать плейлисты': { uk: 'Синхронізувати плейлисти', en: 'Sync Playlists' },
  'Выйти ({name})': { uk: 'Вийти ({name})', en: 'Sign out ({name})' },
  'Официальные API и воспроизведение': {
    uk: 'Офіційні API та відтворення',
    en: 'Official APIs & Playback',
  },
  'Легальные SDK YouTube, SoundCloud, Spotify и открытая база текстов LRCLIB': {
    uk: 'Легальні SDK YouTube, SoundCloud, Spotify та відкрита база текстів LRCLIB',
    en: 'Official YouTube, SoundCloud, Spotify SDKs and open LRCLIB lyrics database',
  },
  'YouTube Data API v3 Key (бесплатно в Google Cloud)': {
    uk: 'YouTube Data API v3 Key (безкоштовно в Google Cloud)',
    en: 'YouTube Data API v3 Key (free in Google Cloud)',
  },
  'Сохранить': { uk: 'Зберегти', en: 'Save' },
  'Бесплатная квота Google — 10 000 запросов/день. Получить ключ:': {
    uk: 'Безкоштовна квота Google — 10 000 запитів/день. Отримати ключ:',
    en: 'Free Google quota: 10,000 requests/day. Get a key:',
  },
  'С ключом поиск идёт через официальный YouTube Data API v3 (`videoEmbeddable=true`).': {
    uk: 'З ключем пошук іде через офіційний YouTube Data API v3 (videoEmbeddable=true).',
    en: 'With a key, search uses the official YouTube Data API v3 (videoEmbeddable=true).',
  },
  'Статус официальных интеграций': { uk: 'Статус офіційних інтеграцій', en: 'Official Integrations Status' },
  'YouTube IFrame Player API: Активен (официальный плеер)': {
    uk: 'YouTube IFrame Player API: Активний (офіційний плеєр)',
    en: 'YouTube IFrame Player API: Active (official player)',
  },
  'SoundCloud Widget API: Активен (официальный виджет)': {
    uk: 'SoundCloud Widget API: Активний (офіційний віджет)',
    en: 'SoundCloud Widget API: Active (official widget)',
  },
  'Spotify Embed / OAuth 2.0: Активен': {
    uk: 'Spotify Embed / OAuth 2.0: Активний',
    en: 'Spotify Embed / OAuth 2.0: Active',
  },
  'Тексты песен: LRCLIB (открытая база сообщества)': {
    uk: 'Тексти пісень: LRCLIB (відкрита база спільноти)',
    en: 'Lyrics: LRCLIB (open community database)',
  },
  'YouTube Data API v3 (официальный поиск):': {
    uk: 'YouTube Data API v3 (офіційний пошук):',
    en: 'YouTube Data API v3 (official search):',
  },
  'Подключён': { uk: 'Підключено', en: 'Connected' },
  'Добавьте бесплатный ключ выше': { uk: 'Додайте безкоштовний ключ вище', en: 'Add a free key above' },
  'Рекомендации и данные': { uk: 'Рекомендації та дані', en: 'Recommendations & Data' },
  'Сброс профиля вкусов, истории и кэша аудио-совпадений': {
    uk: 'Скидання профілю смаків, історії та кешу аудіо-збігів',
    en: 'Reset taste profile, history, and audio match cache',
  },
  'Подстроить алгоритмы по аккаунту или плейлисту': {
    uk: 'Підлаштувати алгоритми за акаунтом або плейлистом',
    en: 'Tune recommendations from an account or playlist',
  },
  'Вставьте ссылку на профиль/лайки SoundCloud, плейлист YouTube Music или Spotify — SyncLine проанализирует артистов и сразу подгонит миксы и радио под ваш вкус': {
    uk: 'Вставте посилання на профіль/лайки SoundCloud, плейлист YouTube Music або Spotify — SyncLine проаналізує артистів і одразу підлаштує мікси та радіо під ваш смак',
    en: 'Paste a SoundCloud profile/likes link or a YouTube Music / Spotify playlist — SyncLine will analyze artists and immediately tailor mixes & radio to your taste',
  },
  'https://soundcloud.com/username или ссылка на плейлист Spotify / YT Music': {
    uk: 'https://soundcloud.com/username або посилання на плейлист Spotify / YT Music',
    en: 'https://soundcloud.com/username or Spotify / YT Music playlist link',
  },
  'Анализ...': { uk: 'Аналіз...', en: 'Analyzing...' },
  'Подогнать вкус': { uk: 'Підлаштувати смак', en: 'Tune Taste' },
  'Учтено {n} треков ({source})': { uk: 'Враховано {n} треків ({source})', en: 'Analyzed {n} tracks ({source})' },
  'Топ артисты: {artists}': { uk: 'Топ артисти: {artists}', en: 'Top artists: {artists}' },
  'Сбросить рекомендации и вкус': { uk: 'Скинути рекомендації та смак', en: 'Reset recommendations & taste' },
  'Очистит профиль прослушиваний, пропуски, ностальгию и пересоберёт миксы с нуля': {
    uk: 'Очистить профіль прослуховувань, пропуски, ностальгію та перезбере мікси з нуля',
    en: 'Clears listening profile, skips, nostalgia, and rebuilds mixes from scratch',
  },
  'Сбросить': { uk: 'Скинути', en: 'Reset' },
  'Очистить историю прослушиваний': { uk: 'Очистити історію прослуховувань', en: 'Clear listening history' },
  'Удалит список недавних треков и статистику прослушиваний': {
    uk: 'Видалить список нещодавніх треків та статистику прослуховувань',
    en: 'Removes recent tracks list and listening statistics',
  },
  'Очистить историю поиска': { uk: 'Очистити історію пошуку', en: 'Clear search history' },
  'Удалит сохранённые поисковые запросы на экране поиска': {
    uk: 'Видалить збережені пошукові запити на екрані пошуку',
    en: 'Removes saved search queries from the Search screen',
  },
  'Сбросить кэш аудио-совпадений': { uk: 'Скинути кеш аудіо-збігів', en: 'Clear audio match cache' },
  'Полезно, если трек из Spotify или 18+ YouTube подобрался к неверной версии': {
    uk: 'Корисно, якщо трек зі Spotify або YouTube підібрався до неправильної версії',
    en: 'Useful if a Spotify or YouTube track matched the wrong version',
  },
  'Сбросить кэш': { uk: 'Скинути кеш', en: 'Clear Cache' },

  // === ProfileEditModal ===
  'Не удалось загрузить изображение': { uk: 'Не вдалося завантажити зображення', en: 'Failed to load image' },
  'Не удалось прочитать файл': { uk: 'Не вдалося прочитати файл', en: 'Failed to read file' },
  'Не удалось сохранить профиль': { uk: 'Не вдалося зберегти профіль', en: 'Failed to save profile' },
  'Профиль обновлён!': { uk: 'Профіль оновлено!', en: 'Profile updated!' },
  'Кастомизация профиля': { uk: 'Кастомізація профілю', en: 'Customize Profile' },
  'Загрузить фото баннера': { uk: 'Завантажити фото банера', en: 'Upload banner image' },
  'Баннер': { uk: 'Банер', en: 'Banner' },
  'Убрать фото баннера': { uk: 'Прибрати фото банера', en: 'Remove banner image' },
  'Загрузить аватарку': { uk: 'Завантажити аватарку', en: 'Upload avatar' },
  'Без имени': { uk: 'Без імені', en: 'Unnamed' },
  'Градиент баннера (если не загружено фото)': {
    uk: 'Градієнт банера (якщо не завантажено фото)',
    en: 'Banner gradient (if no image uploaded)',
  },
  'Цвет аватарки': { uk: 'Колір аватарки', en: 'Avatar color' },
  'Убрать фото': { uk: 'Прибрати фото', en: 'Remove photo' },
  'Имя': { uk: 'Ім’я', en: 'Name' },
  'Юзернейм (@)': { uk: 'Юзернейм (@)', en: 'Username (@)' },
  'Страна проживания': { uk: 'Країна проживання', en: 'Country' },
  'Например: Украина': { uk: 'Наприклад: Україна', en: 'e.g. Ukraine' },
  'Город': { uk: 'Місто', en: 'City' },
  'Например: Киев': { uk: 'Наприклад: Київ', en: 'e.g. Kyiv' },
  'О себе / статус': { uk: 'Про себе / статус', en: 'Bio / status' },
  'Слушаю синтвейв и инди 24/7...': {
    uk: 'Слухаю синтвейв та інді 24/7...',
    en: 'Listening to synthwave & indie 24/7...',
  },
  'Сохранить профиль': { uk: 'Зберегти профіль', en: 'Save Profile' },

  // === SocialView ===
  'Друзья, профиль и совместное прослушивание': {
    uk: 'Друзі, профіль та спільне прослуховування',
    en: 'Friends, Profile & Co-Listening',
  },
  'Создайте профиль SyncLine с аватаркой, баннером, цитатами, репостами треков и комнатами для совместного прослушивания.': {
    uk: 'Створіть профіль SyncLine з аватаркою, банером, цитатами, репостами треків та кімнатами для спільного прослуховування.',
    en: 'Create a SyncLine profile with an avatar, banner, quotes, track reposts, and synchronized co-listening rooms.',
  },
  'Создать аккаунт': { uk: 'Створити акаунт', en: 'Create Account' },
  'Войти': { uk: 'Увійти', en: 'Sign In' },
  'По коду с телефона': { uk: 'За кодом з іншого ПК', en: 'Device Code' },
  'Адрес сервера SyncLine': { uk: 'Адреса сервера SyncLine', en: 'SyncLine Server URL' },
  '6-значный код с другого устройства': {
    uk: '6-значний код з іншого пристрою',
    en: '6-digit code from another device',
  },
  'например: 482-915': { uk: 'наприклад: 482-915', en: 'e.g. 482-915' },
  'Логин (@username) или Email': { uk: 'Логін (@username) або Email', en: 'Username (@handle) or Email' },
  'Юзернейм (@username)': { uk: 'Юзернейм (@username)', en: 'Username (@handle)' },
  'например: alex_music или mail@example.com': {
    uk: 'наприклад: alex_music або mail@example.com',
    en: 'e.g. alex_music or mail@example.com',
  },
  'например: alex_music': { uk: 'наприклад: alex_music', en: 'e.g. alex_music' },
  'например: Алекс': { uk: 'наприклад: Алекс', en: 'e.g. Alex' },
  'Почта (Email, необязательно)': { uk: 'Пошта (Email, необов’язково)', en: 'Email (optional)' },
  'name@example.com — для входа и восстановления': {
    uk: 'name@example.com — для входу та відновлення',
    en: 'name@example.com — for sign-in & recovery',
  },
  'Пароль': { uk: 'Пароль', en: 'Password' },
  'Минимум 4 символа': { uk: 'Мінімум 4 символи', en: 'At least 4 characters' },
  'Создать профиль и войти': { uk: 'Створити профіль та увійти', en: 'Create Profile & Sign In' },
  'Войти по коду': { uk: 'Увійти за кодом', en: 'Sign In with Code' },
  'Войти в SyncLine': { uk: 'Увійти в SyncLine', en: 'Sign In to SyncLine' },
  'Встроенный сервер для друзей': { uk: 'Вбудований сервер для друзів', en: 'Built-in Friends Server' },
  'Запустите сервер прямо на этом ПК — друзья в вашей локальной сети, Tailscale или Radmin VPN смогут подключиться и слушать музыку вместе с вами.': {
    uk: 'Запустіть сервер просто на цьому ПК — друзі у вашій локальній мережі, Tailscale або Radmin VPN зможуть підключитися та слухати музику разом із вами.',
    en: 'Run a server directly on this PC — friends on your LAN, Tailscale, or Radmin VPN can connect and listen together.',
  },
  'Статус локального сервера:': { uk: 'Статус локального сервера:', en: 'Local server status:' },
  'Работает (порт 43850)': { uk: 'Працює (порт 43850)', en: 'Running (port 43850)' },
  'Остановлен': { uk: 'Зупинено', en: 'Stopped' },
  'Адрес для подключения друзей:': { uk: 'Адреса для підключення друзів:', en: 'Address for friends to connect:' },
  'Проверить локальный сервер': { uk: 'Перевірити локальний сервер', en: 'Check Local Server' },
  'Запустить локальный сервер': { uk: 'Запустити локальний сервер', en: 'Start Local Server' },
  'Назад к ленте': { uk: 'Назад до стрічки', en: 'Back to Feed' },
  'Скрывать или показывать друзьям, что вы сейчас слушаете': {
    uk: 'Приховувати або показувати друзям, що ви зараз слухаєте',
    en: 'Hide or show what you are listening to from friends',
  },
  'Активность скрыта': { uk: 'Активність прихована', en: 'Activity Hidden' },
  'Активность видна': { uk: 'Активність видима', en: 'Activity Visible' },
  'Безопасность и почта': { uk: 'Безпека та пошта', en: 'Security & Email' },
  'Настроить профиль': { uk: 'Налаштувати профіль', en: 'Edit Profile' },
  'Выйти': { uk: 'Вийти', en: 'Sign Out' },
  '+ Привязать Spotify': { uk: '+ Підключити Spotify', en: '+ Connect Spotify' },
  'друзей': { uk: 'друзів', en: 'friends' },
  'лайков треков': { uk: 'лайків треків', en: 'liked tracks' },
  'Профиль и лента': { uk: 'Профіль і стрічка', en: 'Profile & Feed' },
  'Друзья и комнаты': { uk: 'Друзі та кімнати', en: 'Friends & Rooms' },
  'Поиск людей': { uk: 'Пошук людей', en: 'Find People' },
  'Поделитесь цитатой из песни или мыслью...': {
    uk: 'Поділіться цитатою з пісні або думкою...',
    en: 'Share a song lyric or thought...',
  },
  'Прикреплён трек:': { uk: 'Прикріплено трек:', en: 'Attached track:' },
  'Трек прикреплён': { uk: 'Трек прикріплено', en: 'Track attached' },
  'Прикрепить текущий трек': { uk: 'Прикріпити поточний трек', en: 'Attach current track' },
  'Включите трек, чтобы прикрепить его к цитате': {
    uk: 'Увімкніть трек, щоб прикріпити його до цитати',
    en: 'Play a track to attach it to your post',
  },
  'Опубликовать': { uk: 'Опублікувати', en: 'Post' },
  'Лента пока пуста': { uk: 'Стрічка поки порожня', en: 'Feed is empty' },
  'Опубликуйте первую цитату выше, сделайте репост любимого трека или добавьте друзей': {
    uk: 'Опублікуйте першу цитату вище, зробіть репост улюбленого треку або додайте друзів',
    en: 'Post your first quote above, repost a favorite track, or add friends',
  },
  'Лайки': { uk: 'Лайки', en: 'Likes' },
  'Недавние': { uk: 'Нещодавні', en: 'Recent' },
  'Друзья': { uk: 'Друзі', en: 'Friends' },
  'Лайкнутые треки появятся здесь': { uk: 'Лайкнуті треки з’являться тут', en: 'Liked tracks will appear here' },
  'История прослушиваний пока пуста': {
    uk: 'Історія прослуховувань поки порожня',
    en: 'Listening history is empty',
  },
  'Пока нет друзей — найдите людей во вкладке «Поиск людей»': {
    uk: 'Поки немає друзів — знайдіть людей у вкладці «Пошук людей»',
    en: 'No friends yet — find people in the "Find People" tab',
  },
  'Совместная комната': { uk: 'Спільна кімната', en: 'Co-Listening Room' },
  'Код комнаты:': { uk: 'Код кімнати:', en: 'Room code:' },
  'Выйти из комнаты': { uk: 'Вийти з кімнати', en: 'Leave Room' },
  '(хост)': { uk: '(хост)', en: '(host)' },
  'Сейчас играет для всех': { uk: 'Зараз грає для всіх', en: 'Now Playing for Everyone' },
  'Включите любой трек в поиске или миксах — он сразу заиграет у всех в комнате!': {
    uk: 'Увімкніть будь-який трек у пошуку чи міксах — він одразу заграє у всіх в кімнаті!',
    en: 'Play any track from search or mixes — it will sync for everyone in the room!',
  },
  'Общая очередь комнаты ({n})': { uk: 'Спільна черга кімнати ({n})', en: 'Shared Room Queue ({n})' },
  'Очередь комнаты пуста.': { uk: 'Черга кімнати порожня.', en: 'Room queue is empty.' },
  'Чат комнаты': { uk: 'Чат кімнати', en: 'Room Chat' },
  'Написать в комнату...': { uk: 'Написати в кімнату...', en: 'Message room...' },
  'Название комнаты (необязательно)': { uk: 'Назва кімнати (необов’язково)', en: 'Room name (optional)' },
  'Комната {name}': { uk: 'Кімната {name}', en: '{name}’s Room' },
  'Создать комнату': { uk: 'Створити кімнату', en: 'Create Room' },
  'Код SYNC-XXXX': { uk: 'Код SYNC-XXXX', en: 'Code SYNC-XXXX' },
  'Входящие запросы в друзья ({n})': { uk: 'Вхідні запити в друзі ({n})', en: 'Incoming Friend Requests ({n})' },
  'Принять': { uk: 'Прийняти', en: 'Accept' },
  'Отклонить': { uk: 'Відхилити', en: 'Decline' },
  'Исходящие запросы ({n})': { uk: 'Вихідні запити ({n})', en: 'Outgoing Requests ({n})' },
  'Ожидает подтверждения': { uk: 'Очікує підтвердження', en: 'Pending' },
  'Отменить': { uk: 'Скасувати', en: 'Cancel' },
  'Друзья — кто что сейчас слушает ({n})': {
    uk: 'Друзі — хто що зараз слухає ({n})',
    en: 'Friends — Now Listening ({n})',
  },
  'Нажмите на друга, чтобы открыть его профиль, или «Слушать тоже» для синхронизации': {
    uk: 'Натисніть на друга, щоб відкрити його профіль, або «Слухати теж» для синхронізації',
    en: 'Click a friend to view their profile, or "Listen Along" to sync playback',
  },
  'Добавить друга (@логин)': { uk: 'Додати друга (@логін)', en: 'Add friend (@username)' },
  'Добавить': { uk: 'Додати', en: 'Add' },
  'Добавьте друга по юзернейму сверху, чтобы видеть его треки и цитаты.': {
    uk: 'Додайте друга за юзернеймом зверху, щоб бачити його треки та цитати.',
    en: 'Add a friend by username above to see their tracks and quotes.',
  },
  'Удалить из друзей': { uk: 'Видалити з друзів', en: 'Remove friend' },
  'Сейчас ничего не играет': { uk: 'Зараз нічого не грає', en: 'Nothing playing right now' },
  'В комнату': { uk: 'У кімнату', en: 'Join Room' },
  'Слушать тоже': { uk: 'Слухати теж', en: 'Listen Along' },
  'Пригласить': { uk: 'Запросити', en: 'Invite' },
  'Поиск пользователей SyncLine': { uk: 'Пошук користувачів SyncLine', en: 'Find SyncLine Users' },
  'Ищите аккаунты по имени, @юзернейму, городу или стране — открывайте профили и добавляйте в друзья': {
    uk: 'Шукайте акаунти за ім’ям, @юзернеймом, містом або країною — відкривайте профілі та додавайте в друзі',
    en: 'Search accounts by name, @username, city, or country — view profiles and add friends',
  },
  'Имя, @username, город или страна...': {
    uk: 'Ім’я, @username, місто або країна...',
    en: 'Name, @username, city, or country...',
  },
  'Найти': { uk: 'Знайти', en: 'Search' },
  'По запросу «{q}» пользователей не найдено': {
    uk: 'За запитом «{q}» користувачів не знайдено',
    en: 'No users found for "{q}"',
  },
  'На этом сервере пока нет других зарегистрированных аккаунтов. Пригласите друзей подключиться к вашему серверу!': {
    uk: 'На цьому сервері поки немає інших зареєстрованих акаунтів. Запросіть друзів приєднатися!',
    en: 'No other registered accounts on this server yet. Invite your friends to join!',
  },
  'Профиль': { uk: 'Профіль', en: 'Profile' },
  'В друзьях': { uk: 'У друзях', en: 'Friends' },
  'Отправлен': { uk: 'Надіслано', en: 'Sent' },
  'Запрос': { uk: 'Запит', en: 'Add Friend' },
  'Цитаты и репосты ({n})': { uk: 'Цитати та репости ({n})', en: 'Quotes & Reposts ({n})' },
  'Лайкнутые треки ({n})': { uk: 'Лайкнуті треки ({n})', en: 'Liked Tracks ({n})' },
  'Пока нет цитат и репостов': { uk: 'Поки немає цитат і репостів', en: 'No quotes or reposts yet' },
  'Пока нет лайкнутых треков': { uk: 'Поки немає лайкнутих треків', en: 'No liked tracks yet' },
  'репост от @{username}': { uk: 'репост від @{username}', en: 'reposted from @{username}' },
  'репост трека': { uk: 'репост треку', en: 'reposted a track' },
  'Удалить пост': { uk: 'Видалити пост', en: 'Delete post' },
  'Лайкнуть трек': { uk: 'Лайкнути трек', en: 'Like track' },
  'Репост': { uk: 'Репост', en: 'Repost' },

  // === Security Modal ===
  'Безопасность, почта и вход на другом ПК': {
    uk: 'Безпека, пошта та вхід на іншому ПК',
    en: 'Security, Email & Cross-PC Login',
  },
  'Привязка почты (Email)': { uk: 'Прив’язка пошти (Email)', en: 'Link Email Address' },
  'Привязана почта: {email}': { uk: 'Прив’язана пошта: {email}', en: 'Linked email: {email}' },
  'Почта пока не привязана — с ней можно входить по email.': {
    uk: 'Пошта поки не прив’язана — з нею можна входити через email.',
    en: 'No email linked yet — link one to sign in by email.',
  },
  'Задать новый пароль для @{username}': {
    uk: 'Задати новий пароль для @{username}',
    en: 'Set New Password for @{username}',
  },
  'Если забыл старый пароль — задай новый прямо здесь, раз ты уже вошёл на этом ПК.': {
    uk: 'Якщо забули старий пароль — задайте новий прямо тут, оскільки ви вже увійшли на цьому ПК.',
    en: 'Forgot your old password? Set a new one right here since you’re already signed in on this PC.',
  },
  'Новый пароль (от 4 символов)': { uk: 'Новий пароль (від 4 символів)', en: 'New password (min 4 chars)' },
  'Быстрый вход на другом ПК (без пароля)': {
    uk: 'Швидкий вхід на іншому ПК (без пароля)',
    en: 'Quick Login on Another PC (Passwordless)',
  },
  'Создай одноразовый 6-значный код для входа в SyncLine на другом компьютере (действует 5 минут).': {
    uk: 'Створіть одноразовий 6-значний код для входу в SyncLine на іншому комп’ютері (діє 5 хвилин).',
    en: 'Generate a one-time 6-digit code to sign in to SyncLine on another computer (valid for 5 minutes).',
  },
  'Получить 6-значный код входа': { uk: 'Отримати 6-значний код входу', en: 'Generate 6-Digit Login Code' },

  // === Notifications & Status Messages ===
  'Ключи Spotify сохранены': { uk: 'Ключі Spotify збережено', en: 'Spotify keys saved' },
  'Сначала укажите Spotify Client ID': { uk: 'Спочатку вкажіть Spotify Client ID', en: 'Enter a Spotify Client ID first' },
  'Подключён аккаунт Spotify: {name}': { uk: 'Підключено акаунт Spotify: {name}', en: 'Connected Spotify account: {name}' },
  'Успешно': { uk: 'Успішно', en: 'Success' },
  'Аккаунт Spotify отключён': { uk: 'Акаунт Spotify відключено', en: 'Spotify account disconnected' },
  'Плейлисты и Любимые треки Spotify синхронизированы!': {
    uk: 'Плейлисти та Улюблені треки Spotify синхронізовано!',
    en: 'Spotify playlists & Liked Songs synced!',
  },
  'YouTube Data API v3 подключён (поиск только разрешённых для встраивания треков)': {
    uk: 'YouTube Data API v3 підключено (пошук лише дозволених для вбудовування треків)',
    en: 'YouTube Data API v3 connected (searching embeddable tracks only)',
  },
  'Ключ YouTube Data API очищен': { uk: 'Ключ YouTube Data API очищено', en: 'YouTube Data API key cleared' },
  'Вкус подстроен по {n} трекам — миксы обновлены': {
    uk: 'Смак підлаштовано за {n} треками — мікси оновлено',
    en: 'Taste tuned from {n} tracks — mixes updated',
  },
  'Не удалось проанализировать ссылку': {
    uk: 'Не вдалося проаналізувати посилання',
    en: 'Failed to analyze link',
  },
  'Ошибка загрузки данных: {err}': { uk: 'Помилка завантаження даних: {err}', en: 'Failed to load data: {err}' },
  'Пока нет сохранённых или прослушанных треков для ностальгии — послушайте пару треков!': {
    uk: 'Поки немає збережених чи прослуханих треків для ностальгії — послухайте кілька треків!',
    en: 'No saved or played tracks for Nostalgia yet — listen to a few tracks first!',
  },
  'Собран плейлист «{title}» ({n} тр.)': {
    uk: 'Зібрано плейлист «{title}» ({n} тр.)',
    en: 'Built playlist "{title}" ({n} tracks)',
  },
  'Напоминание скрыто — вернёмся с ностальгией через месяц': {
    uk: 'Нагадування приховано — повернемося з ностальгією через місяць',
    en: 'Reminder hidden — Nostalgia will return next month',
  },
  'Микс «{title}» обновлён новыми треками': {
    uk: 'Мікс «{title}» оновлено новими треками',
    en: 'Mix "{title}" updated with new tracks',
  },
  'Все 5 персональных миксов обновлены!': {
    uk: 'Усі 5 персональних міксів оновлено!',
    en: 'All 5 personal mixes updated!',
  },
  'Не удалось обновить миксы: {err}': {
    uk: 'Не вдалося оновити мікси: {err}',
    en: 'Failed to update mixes: {err}',
  },
  'Плейлист': { uk: 'Плейлист', en: 'Playlist' },
  'Синхронизированный облачный плейлист SyncLine': {
    uk: 'Синхронізований хмарний плейлист SyncLine',
    en: 'Synced SyncLine cloud playlist',
  },
  'Сохранено в плейлисты: «{name}»': {
    uk: 'Збережено в плейлисти: «{name}»',
    en: 'Saved to playlists: "{name}"',
  },
  'Устройство вывода: {label}': { uk: 'Пристрій виведення: {label}', en: 'Output device: {label}' },
  'Не удалось переключить устройство: {err}': {
    uk: 'Не вдалося перемкнути пристрій: {err}',
    en: 'Failed to switch output device: {err}',
  },
  'Ошибка воспроизведения «{title}»: {err}': {
    uk: 'Помилка відтворення «{title}»: {err}',
    en: 'Playback error "{title}": {err}',
  },
  'Далее: похожие на «{title}» ({n} тр.)': {
    uk: 'Далі: схожі на «{title}» ({n} тр.)',
    en: 'Up next: similar to "{title}" ({n} tracks)',
  },
  'Не удалось собрать радио: {err}': {
    uk: 'Не вдалося зібрати радіо: {err}',
    en: 'Failed to build radio: {err}',
  },
  'Входящий запрос в друзья от {name} (@{username})': {
    uk: 'Вхідний запит у друзі від {name} (@{username})',
    en: 'Incoming friend request from {name} (@{username})',
  },
  '{name} принял(а) ваш запрос в друзья!': {
    uk: '{name} прийняв(ла) ваш запит у друзі!',
    en: '{name} accepted your friend request!',
  },
  'Ошибка поиска: {err}': { uk: 'Помилка пошуку: {err}', en: 'Search error: {err}' },
  'Войдите в аккаунт SyncLine в разделе «Друзья и Комнаты», чтобы делать репосты': {
    uk: 'Увійдіть в акаунт SyncLine у розділі «Друзі та Кімнати», щоб робити репости',
    en: 'Sign in to SyncLine in "Friends & Rooms" to repost tracks',
  },
  'Ошибка репоста': { uk: 'Помилка репосту', en: 'Repost failed' },
  'Репост «{title}» опубликован в профиле!': {
    uk: 'Репост «{title}» опубліковано в профілі!',
    en: 'Reposted "{title}" to your profile!',
  },
  '«{title}» добавлен в общую очередь комнаты': {
    uk: '«{title}» додано до спільної черги кімнати',
    en: 'Added "{title}" to room queue',
  },
  '«{title}» добавлен в очередь': { uk: '«{title}» додано в чергу', en: 'Added "{title}" to queue' },
  'Трек уже есть в плейлисте «{name}»': {
    uk: 'Трек уже є в плейлисті «{name}»',
    en: 'Track is already in "{name}"',
  },
  'Добавлено в «{name}»': { uk: 'Додано в «{name}»', en: 'Added to "{name}"' },
  'Кросс-сервисный плейлист (YouTube Music + Spotify + SoundCloud)': {
    uk: 'Крос-сервісний плейлист (YouTube Music + Spotify + SoundCloud)',
    en: 'Cross-platform playlist (YouTube Music + Spotify + SoundCloud)',
  },
  'Создан «{name}» и добавлен трек': {
    uk: 'Створено «{name}» та додано трек',
    en: 'Created "{name}" and added track',
  },
  'Плейлист «{name}» создан': { uk: 'Плейлист «{name}» створено', en: 'Playlist "{name}" created' },
  'Создан плейлист «{name}»': { uk: 'Створено плейлист «{name}»', en: 'Created playlist "{name}"' },
  'Импортирован плейлист «{name}» ({n} треков)': {
    uk: 'Імпортовано плейлист «{name}» ({n} треків)',
    en: 'Imported playlist "{name}" ({n} tracks)',
  },
  'Источник аудио изменён на {source}': {
    uk: 'Джерело аудіо змінено на {source}',
    en: 'Audio source changed to {source}',
  },
  'Вы вышли из аккаунта SyncLine': { uk: 'Ви вийшли з акаунту SyncLine', en: 'Signed out of SyncLine' },
  'Подключаемся к прослушиванию друга...': {
    uk: 'Підключаємося до прослуховування друга...',
    en: 'Syncing with friend’s playback...',
  },
  'Ваша активность скрыта от друзей': {
    uk: 'Ваша активність прихована від друзів',
    en: 'Your activity is now hidden from friends',
  },
  'Друзья снова видят, что вы слушаете': {
    uk: 'Друзі знову бачать, що ви слухаєте',
    en: 'Friends can see what you’re listening to again',
  },
  'История прослушиваний очищена': { uk: 'Історію прослуховувань очищено', en: 'Listening history cleared' },
  'Плейлист «{name}» удалён': { uk: 'Плейлист «{name}» видалено', en: 'Playlist "{name}" deleted' },
  'Рекомендации и вкусы сброшены — обновляем миксы': {
    uk: 'Рекомендації та смаки скинуто — оновлюємо мікси',
    en: 'Recommendations & taste reset — refreshing mixes',
  },
  'История поиска очищена': { uk: 'Історію пошуку очищено', en: 'Search history cleared' },
  'Кэш аудио-совпадений сброшен': { uk: 'Кеш аудіо-збігів скинуто', en: 'Audio match cache cleared' },
  'Не удалось отправить запрос': { uk: 'Не вдалося надіслати запит', en: 'Failed to send request' },
  'Пользователь @{username} теперь в друзьях!': {
    uk: 'Користувач @{username} тепер у друзях!',
    en: '@{username} is now your friend!',
  },
  '@{username} уже в друзьях': { uk: '@{username} уже в друзях', en: '@{username} is already your friend' },
  'Запрос на дружбу отправлен @{username}': {
    uk: 'Запит на дружбу надіслано @{username}',
    en: 'Friend request sent to @{username}',
  },
  'Запрос в друзья принят!': { uk: 'Запит у друзі прийнято!', en: 'Friend request accepted!' },
  'Запрос отменён': { uk: 'Запит скасовано', en: 'Request cancelled' },
  'Запрос отклонён': { uk: 'Запит відхилено', en: 'Request declined' },
  'Локальный сервер SyncLine Social запущен': {
    uk: 'Локальний сервер SyncLine Social запущено',
    en: 'Local SyncLine Social server started',
  },
  'Не удалось запустить сервер': { uk: 'Не вдалося запустити сервер', en: 'Failed to start server' },
  'Укажите адрес сервера': { uk: 'Вкажіть адресу сервера', en: 'Enter server URL' },
  'Ошибка сервера ({status})': { uk: 'Помилка сервера ({status})', en: 'Server error ({status})' },
  'Вход по коду выполнен: @{username}!': {
    uk: 'Вхід за кодом виконано: @{username}!',
    en: 'Signed in with code: @{username}!',
  },
  'Аккаунт @{username} создан!': { uk: 'Акаунт @{username} створено!', en: 'Account @{username} created!' },
  'Добро пожаловать, {name}!': { uk: 'Вітаємо, {name}!', en: 'Welcome, {name}!' },
  'Не удалось сохранить почту': { uk: 'Не вдалося зберегти пошту', en: 'Failed to save email' },
  'Почта {email} привязана к аккаунту!': {
    uk: 'Пошту {email} прив’язано до акаунту!',
    en: 'Email {email} linked to account!',
  },
  'Почта отвязана от аккаунта': { uk: 'Пошту відв’язано від акаунту', en: 'Email unlinked from account' },
  'Пароль должен быть не короче 4 символов': {
    uk: 'Пароль має бути не коротшим за 4 символи',
    en: 'Password must be at least 4 characters',
  },
  'Не удалось обновить пароль': { uk: 'Не вдалося оновити пароль', en: 'Failed to update password' },
  'Новый пароль сохранён!': { uk: 'Новий пароль збережено!', en: 'New password saved!' },
  'Не удалось создать код': { uk: 'Не вдалося створити код', en: 'Failed to generate code' },
  'Не удалось опубликовать': { uk: 'Не вдалося опублікувати', en: 'Failed to publish' },
  'Цитата опубликована!': { uk: 'Цитату опубліковано!', en: 'Quote published!' },
  'Репост опубликован в вашем профиле!': {
    uk: 'Репост опубліковано у вашому профілі!',
    en: 'Repost published to your profile!',
  },
  'Адрес сервера скопирован': { uk: 'Адресу сервера скопійовано', en: 'Server URL copied' },
  'Приглашение отправлено @{username}': {
    uk: 'Запрошення надіслано @{username}',
    en: 'Invite sent to @{username}',
  },
  'Код скопирован': { uk: 'Код скопійовано', en: 'Code copied' },
};

export function translateText(
  lang: AppLanguage,
  ruText: string,
  params?: Record<string, string | number>
): string {
  let out = ruText;
  if (lang !== 'ru') {
    const entry = DICT[ruText];
    if (entry && entry[lang]) {
      out = entry[lang];
    }
  }
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      out = out.replaceAll(`{${k}}`, String(v));
    }
  }
  return out;
}

export function formatRelativeTime(lang: AppLanguage, ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) {
    if (lang === 'uk') return 'щойно';
    if (lang === 'en') return 'just now';
    return 'только что';
  }
  if (diffSec < 3600) {
    const m = Math.floor(diffSec / 60);
    if (lang === 'uk') return `${m} хв. тому`;
    if (lang === 'en') return `${m}m ago`;
    return `${m} мин. назад`;
  }
  if (diffSec < 86400) {
    const h = Math.floor(diffSec / 3600);
    if (lang === 'uk') return `${h} год. тому`;
    if (lang === 'en') return `${h}h ago`;
    return `${h} ч. назад`;
  }
  const locale = lang === 'uk' ? 'uk-UA' : lang === 'en' ? 'en-US' : 'ru-RU';
  return new Date(ts).toLocaleDateString(locale);
}

interface I18nContextValue {
  lang: AppLanguage;
  setLang: (lang: AppLanguage) => void;
  t: (ruText: string, params?: Record<string, string | number>) => string;
  formatTimeAgo: (ts: number) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'ru',
  setLang: () => {},
  t: (ruText, params) => translateText('ru', ruText, params),
  formatTimeAgo: (ts) => formatRelativeTime('ru', ts),
});

function readInitialLang(): AppLanguage {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'ru' || saved === 'uk' || saved === 'en') return saved;
  } catch {
    // ignore
  }
  return 'ru';
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<AppLanguage>(readInitialLang);

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next;
    }
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const t = useCallback(
    (ruText: string, params?: Record<string, string | number>) => translateText(lang, ruText, params),
    [lang]
  );

  const formatTimeAgo = useCallback((ts: number) => formatRelativeTime(lang, ts), [lang]);

  const value = useMemo(
    () => ({ lang, setLang, t, formatTimeAgo }),
    [lang, setLang, t, formatTimeAgo]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
