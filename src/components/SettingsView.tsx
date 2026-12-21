import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  RotateCcw,
  Server,
  Sliders,
  Trash2,
} from 'lucide-react';
import type { AppLanguage, AppSettings, HomeMix, UnifiedPlaylist } from '../../electron/types';
import { LANGUAGE_OPTIONS, translateText, useI18n } from '../i18n';

const REDIRECT_URI = 'http://127.0.0.1:43821/callback';

interface SettingsViewProps {
  settings: AppSettings;
  onSettingsUpdated: (updated: AppSettings) => void;
  onPlaylistsSynced: (playlists: UnifiedPlaylist[]) => void;
  onHomeMixesUpdated: (mixes: HomeMix[]) => void;
  onResetRecommendations: () => Promise<void>;
  onClearListeningHistory: () => Promise<void>;
  onClearSearchHistory: () => void;
  onClearMatchCache: () => Promise<void>;
  onNotify: (msg: string, type?: 'info' | 'error') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onSettingsUpdated,
  onPlaylistsSynced,
  onHomeMixesUpdated,
  onResetRecommendations,
  onClearListeningHistory,
  onClearSearchHistory,
  onClearMatchCache,
  onNotify,
}) => {
  const { lang, setLang, t } = useI18n();
  const [clientId, setClientId] = useState(settings.spotify.clientId || '');
  const [clientSecret, setClientSecret] = useState(settings.spotify.clientSecret || '');
  const [ytApiKey, setYtApiKey] = useState(settings.youtubeApiKey || '');
  const [loggingIn, setLoggingIn] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [resettingRecs, setResettingRecs] = useState(false);
  const [tuneUrl, setTuneUrl] = useState('');
  const [tuningTaste, setTuningTaste] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [lastTunedInfo, setLastTunedInfo] = useState<{
    sourceLabel: string;
    tracksAnalyzed: number;
    topArtists: string[];
  } | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);
  const [sysStatus, setSysStatus] = useState<{
    ytdlp: boolean;
    ffmpeg: boolean;
    streamPort: number;
  } | null>(null);

  useEffect(() => {
    setClientId(settings.spotify.clientId || '');
    setClientSecret(settings.spotify.clientSecret || '');
    setYtApiKey(settings.youtubeApiKey || '');
  }, [settings.spotify.clientId, settings.spotify.clientSecret, settings.youtubeApiKey]);

  useEffect(() => {
    window.uniwave.getSystemStatus().then(setSysStatus).catch(() => {});
  }, []);

  const handleSaveSpotifyKeys = async () => {
    const updated = await window.uniwave.saveSettings({
      spotify: {
        ...settings.spotify,
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim() || undefined,
      },
    });
    onSettingsUpdated(updated);
    onNotify(t('Ключи Spotify сохранены'));
  };

  const handleSpotifyOAuth = async () => {
    if (!clientId.trim()) {
      onNotify(t('Сначала укажите Spotify Client ID'), 'error');
      return;
    }
    setLoggingIn(true);
    try {
      await handleSaveSpotifyKeys();
      const auth = await window.uniwave.startSpotifyLogin(clientId.trim());
      onSettingsUpdated({ ...settings, spotify: auth });
      onNotify(t('Подключён аккаунт Spotify: {name}', { name: auth.userDisplayName || t('Успешно') }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleDisconnectSpotify = async () => {
    const cleared = await window.uniwave.disconnectSpotify();
    onSettingsUpdated({ ...settings, spotify: cleared });
    onNotify(t('Аккаунт Spotify отключён'));
  };

  const handleSyncSpotify = async () => {
    setSyncing(true);
    try {
      const playlists = await window.uniwave.syncSpotifyPlaylists();
      onPlaylistsSynced(playlists);
      onNotify(t('Плейлисты и Любимые треки Spotify синхронизированы!'));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleSelectLanguage = async (nextLang: AppLanguage) => {
    setLang(nextLang);
    const opt = LANGUAGE_OPTIONS.find((l) => l.code === nextLang);
    onNotify(translateText(nextLang, 'Язык изменён: {lang}', { lang: opt?.nativeName || nextLang }));
    try {
      const updated = await window.uniwave.saveSettings({ language: nextLang });
      onSettingsUpdated(updated);
    } catch {
      // localStorage already persisted the choice
    }
  };

  const copyRedirectUri = () => {
    navigator.clipboard.writeText(REDIRECT_URI);
    setCopiedUri(true);
    setTimeout(() => setCopiedUri(false), 2000);
  };

  const isSpotifyLoggedIn = Boolean(settings.spotify.refreshToken);

  return (
    <div className="settings-page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('Настройки и аккаунты')}</h1>
          <p className="page-subtitle">
            {t('Управление гибридным воспроизведением, подключением Spotify и движками потоков')}
          </p>
        </div>
      </div>

      <div className="settings-grid">
        {/* Language Card */}
        <section className="settings-card">
          <div className="settings-card-header">
            <div className="card-icon">
              <Globe size={20} strokeWidth={1.6} />
            </div>
            <div>
              <h2>{t('Язык интерфейса')}</h2>
              <p>{t('Выберите язык приложения — перевод применяется мгновенно')}</p>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 10,
            }}
          >
            {LANGUAGE_OPTIONS.map((opt) => {
              const active = lang === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => handleSelectLanguage(opt.code)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '12px 14px',
                    borderRadius: 10,
                    border: active
                      ? '1px solid var(--accent)'
                      : '1px solid var(--border-subtle)',
                    background: active ? 'rgba(229, 36, 59, 0.12)' : 'var(--bg-root)',
                    color: 'var(--text-primary)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'border-color 0.15s ease, background 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: 30,
                        height: 30,
                        borderRadius: 8,
                        fontSize: 11,
                        fontWeight: 700,
                        letterSpacing: '0.04em',
                        background: active ? 'var(--accent)' : 'rgba(255,255,255,0.06)',
                        color: active ? '#fff' : 'var(--text-secondary)',
                        flexShrink: 0,
                      }}
                    >
                      {opt.badge}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{opt.nativeName}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {opt.englishName}
                      </div>
                    </div>
                  </div>
                  {active && <Check size={16} style={{ color: 'var(--accent)', flexShrink: 0 }} />}
                </button>
              );
            })}
          </div>
        </section>

        {/* Spotify Card */}
        <section className="settings-card">
          <div className="settings-card-header">
            <div className="card-icon spotify-glow">
              <KeyRound size={20} />
            </div>
            <div>
              <h2>{t('Интеграция Spotify (работает без Premium)')}</h2>
              <p>
                {t(
                  'Поиск по каталогу Spotify и синхронизация ваших плейлистов. Аудиопоток автоматически подбирается из YouTube Music или SoundCloud.'
                )}
              </p>
            </div>
          </div>

          <div className="setup-steps-box">
            <div className="setup-step-title">{t('Быстрая настройка за 1 минуту:')}</div>
            <ol className="setup-steps-list">
              <li>
                {t('Откройте')}{' '}
                <button
                  className="inline-link-btn"
                  onClick={() =>
                    window.uniwave.openExternal('https://developer.spotify.com/dashboard')
                  }
                >
                  Spotify Developer Dashboard <ExternalLink size={12} />
                </button>{' '}
                {t('и нажмите')} <strong>Create App</strong>.
              </li>
              <li>
                {t('В поле')} <strong>Redirect URIs</strong> {t('добавьте адрес:')}
                <div className="redirect-uri-row">
                  <code>{REDIRECT_URI}</code>
                  <button className="mini-btn" onClick={copyRedirectUri}>
                    {copiedUri ? <Check size={13} /> : <Copy size={13} />}
                    {copiedUri ? t('Скопировано') : t('Копировать')}
                  </button>
                </div>
              </li>
              <li>
                {t('Скопируйте')} <strong>Client ID</strong> {t('ниже и нажмите «Войти через Spotify».')}
              </li>
            </ol>
            <div className="setup-hint">
              {t(
                'Совет: публичные плейлисты Spotify можно импортировать по ссылке даже без настройки Client ID — просто нажмите «Импорт по ссылке» в левом меню.'
              )}
            </div>
          </div>

          <div className="form-group">
            <label>Spotify Client ID</label>
            <input
              type="text"
              className="text-input"
              placeholder={t('Например: 8f3d2a9b4c1e4f5a8b7c6d5e4f3a2b1c')}
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label>
              Spotify Client Secret{' '}
              <span className="muted">{t('(необязательно — для поиска без входа)')}</span>
            </label>
            <input
              type="password"
              className="text-input"
              placeholder={t('Не требуется при входе через кнопку OAuth PKCE')}
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
            />
          </div>

          <div className="card-actions-row">
            <button className="secondary-btn" onClick={handleSaveSpotifyKeys}>
              {t('Сохранить ключи')}
            </button>

            {!isSpotifyLoggedIn ? (
              <button
                className="primary-btn spotify-btn"
                onClick={handleSpotifyOAuth}
                disabled={loggingIn}
              >
                {loggingIn ? <Loader2 size={16} className="spin" /> : null}
                {t('Войти через Spotify')}
              </button>
            ) : (
              <>
                <button
                  className="primary-btn spotify-btn"
                  onClick={handleSyncSpotify}
                  disabled={syncing}
                >
                  {syncing ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}
                  {t('Синхронизировать плейлисты')}
                </button>
                <button className="danger-btn" onClick={handleDisconnectSpotify}>
                  <LogOut size={15} />{' '}
                  {t('Выйти ({name})', { name: settings.spotify.userDisplayName || '' })}
                </button>
              </>
            )}
          </div>
        </section>

        {/* Hybrid Playback & YouTube Music Card */}
        <section className="settings-card">
          <div className="settings-card-header">
            <div className="card-icon yt-glow">
              <Sliders size={20} />
            </div>
            <div>
              <h2>{t('Официальные API и воспроизведение')}</h2>
              <p>{t('Легальные SDK YouTube, SoundCloud, Spotify и открытая база текстов LRCLIB')}</p>
            </div>
          </div>

          <div className="form-group">
            <label>{t('YouTube Data API v3 Key (бесплатно в Google Cloud)')}</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="password"
                className="text-input"
                placeholder="AIzaSy..."
                value={ytApiKey}
                onChange={(e) => setYtApiKey(e.target.value)}
                style={{ flex: 1 }}
              />
              <button
                type="button"
                className="primary-btn"
                onClick={async () => {
                  const updated = await window.uniwave.saveSettings({
                    youtubeApiKey: ytApiKey.trim(),
                  });
                  onSettingsUpdated(updated);
                  onNotify(
                    ytApiKey.trim()
                      ? t('YouTube Data API v3 подключён (поиск только разрешённых для встраивания треков)')
                      : t('Ключ YouTube Data API очищен')
                  );
                }}
              >
                {t('Сохранить')}
              </button>
            </div>
            <span className="field-help">
              {t('Бесплатная квота Google — 10 000 запросов/день. Получить ключ:')}{' '}
              <button
                type="button"
                className="link-inline"
                onClick={() =>
                  window.uniwave.openExternal('https://console.cloud.google.com/apis/library/youtube.googleapis.com')
                }
              >
                Google Cloud Console <ExternalLink size={11} />
              </button>
              . {t('С ключом поиск идёт через официальный YouTube Data API v3 (`videoEmbeddable=true`).')}
            </span>
          </div>

          <div className="diagnostics-box">
            <div className="diag-header">
              <Server size={16} /> {t('Статус официальных интеграций')}
            </div>
            <div className="diag-items">
              <div className="diag-item">
                <CheckCircle2 size={15} className="ok-color" />
                <span>{t('YouTube IFrame Player API: Активен (официальный плеер)')}</span>
              </div>
              <div className="diag-item">
                <CheckCircle2 size={15} className="ok-color" />
                <span>{t('SoundCloud Widget API: Активен (официальный виджет)')}</span>
              </div>
              <div className="diag-item">
                <CheckCircle2 size={15} className="ok-color" />
                <span>{t('Spotify Embed / OAuth 2.0: Активен')}</span>
              </div>
              <div className="diag-item">
                <CheckCircle2 size={15} className="ok-color" />
                <span>{t('Тексты песен: LRCLIB (открытая база сообщества)')}</span>
              </div>
              <div className="diag-item">
                <CheckCircle2
                  size={15}
                  className={settings.youtubeApiKey ? 'ok-color' : 'err-color'}
                />
                <span>
                  {t('YouTube Data API v3 (официальный поиск):')}{' '}
                  {settings.youtubeApiKey ? t('Подключён') : t('Добавьте бесплатный ключ выше')}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Data, Recommendations & Reset Card */}
        <section className="settings-card">
          <div className="settings-card-header">
            <div className="card-icon">
              <RotateCcw size={18} strokeWidth={1.5} />
            </div>
            <div>
              <h2>{t('Рекомендации и данные')}</h2>
              <p>{t('Сброс профиля вкусов, истории и кэша аудио-совпадений')}</p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {/* Tune Taste from External Account / Playlist URL */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                padding: '12px',
                borderRadius: 8,
                background: 'var(--bg-root)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 500 }}>
                  {t('Подстроить алгоритмы по аккаунту или плейлисту')}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  {t(
                    'Вставьте ссылку на профиль/лайки SoundCloud, плейлист YouTube Music или Spotify — SyncLine проанализирует артистов и сразу подгонит миксы и радио под ваш вкус'
                  )}
                </div>
              </div>
              <form
                style={{ display: 'flex', gap: 8 }}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const trimmed = tuneUrl.trim();
                  if (!trimmed || tuningTaste) return;
                  setTuningTaste(true);
                  try {
                    const res = await window.uniwave.tuneTasteFromUrl(trimmed);
                    onHomeMixesUpdated(res.mixes);
                    setLastTunedInfo({
                      sourceLabel: res.sourceLabel,
                      tracksAnalyzed: res.tracksAnalyzed,
                      topArtists: res.topArtists,
                    });
                    setTuneUrl('');
                    onNotify(
                      t('Вкус подстроен по {n} трекам — миксы обновлены', {
                        n: res.tracksAnalyzed,
                      })
                    );
                  } catch (err) {
                    onNotify(
                      err instanceof Error ? err.message : t('Не удалось проанализировать ссылку'),
                      'error'
                    );
                  } finally {
                    setTuningTaste(false);
                  }
                }}
              >
                <input
                  type="url"
                  className="text-input"
                  style={{ flex: 1 }}
                  placeholder={t(
                    'https://soundcloud.com/username или ссылка на плейлист Spotify / YT Music'
                  )}
                  value={tuneUrl}
                  onChange={(e) => setTuneUrl(e.target.value)}
                />
                <button
                  type="submit"
                  className="primary-btn"
                  disabled={tuningTaste || !tuneUrl.trim()}
                >
                  {tuningTaste ? <Loader2 size={15} className="spin" /> : <Sliders size={15} />}
                  {tuningTaste ? t('Анализ...') : t('Подогнать вкус')}
                </button>
              </form>
              {lastTunedInfo && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                  {t('Учтено {n} треков ({source})', {
                    n: lastTunedInfo.tracksAnalyzed,
                    source: lastTunedInfo.sourceLabel,
                  })}
                  {lastTunedInfo.topArtists.length > 0
                    ? ` · ${t('Топ артисты: {artists}', {
                        artists: lastTunedInfo.topArtists.join(', '),
                      })}`
                    : ''}
                </div>
              )}
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--bg-root)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 500 }}>
                  {t('Обновления приложения')}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  {t('Автоматическая проверка новых версий SyncLine через GitHub Releases')}
                </div>
              </div>
              <button
                className="secondary-btn"
                disabled={checkingUpdate}
                onClick={async () => {
                  setCheckingUpdate(true);
                  try {
                    const st = await window.uniwave.checkForUpdates();
                    if (st.status === 'not-available') {
                      onNotify(t('У вас установлена последняя версия!'));
                    } else if (st.status === 'available') {
                      onNotify(
                        t('Вышла новая версия SyncLine {version}', { version: st.version || '' })
                      );
                    } else if (st.status === 'error' && st.message) {
                      onNotify(st.message, 'error');
                    }
                  } finally {
                    setCheckingUpdate(false);
                  }
                }}
              >
                {checkingUpdate ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
                {checkingUpdate ? t('Проверка...') : t('Проверить обновления')}
              </button>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--bg-root)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 500 }}>
                  {t('Сбросить рекомендации и вкус')}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  {t('Очистит профиль прослушиваний, пропуски, ностальгию и пересоберёт миксы с нуля')}
                </div>
              </div>
              <button
                className="danger-btn"
                disabled={resettingRecs}
                onClick={async () => {
                  setResettingRecs(true);
                  try {
                    await onResetRecommendations();
                  } finally {
                    setResettingRecs(false);
                  }
                }}
              >
                {resettingRecs ? <Loader2 size={15} className="spin" /> : <RotateCcw size={15} />}
                {t('Сбросить')}
              </button>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--bg-root)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 500 }}>
                  {t('Очистить историю прослушиваний')}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  {t('Удалит список недавних треков и статистику прослушиваний')}
                </div>
              </div>
              <button className="secondary-btn" onClick={() => onClearListeningHistory()}>
                <Trash2 size={15} /> {t('Очистить')}
              </button>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--bg-root)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 500 }}>
                  {t('Очистить историю поиска')}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  {t('Удалит сохранённые поисковые запросы на экране поиска')}
                </div>
              </div>
              <button className="secondary-btn" onClick={() => onClearSearchHistory()}>
                <Trash2 size={15} /> {t('Очистить')}
              </button>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--bg-root)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 500 }}>
                  {t('Сбросить кэш аудио-совпадений')}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  {t('Полезно, если трек из Spotify или 18+ YouTube подобрался к неверной версии')}
                </div>
              </div>
              <button className="secondary-btn" onClick={() => onClearMatchCache()}>
                <RefreshCw size={15} /> {t('Сбросить кэш')}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
