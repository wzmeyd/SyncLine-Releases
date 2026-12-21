import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Globe,
  Loader2,
  Server,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import type { AppLanguage, AppSettings, HomeMix, SocialUser } from '../../electron/types';
import { LANGUAGE_OPTIONS, useI18n } from '../i18n';

interface OnboardingAuthPayload {
  language: AppLanguage;
  serverUrl: string;
  token: string;
  user: SocialUser;
  friends: SocialUser[];
}

interface OnboardingGateProps {
  settings: AppSettings;
  initialStep: 'language' | 'auth';
  onComplete: (payload: OnboardingAuthPayload) => Promise<void> | void;
  onHomeMixesUpdated?: (mixes: HomeMix[]) => void;
  onNotify: (msg: string, type?: 'info' | 'error') => void;
}

const DEFAULT_SERVER_URL = 'https://syncwave-d99a41b53d61.herokuapp.com';

export const OnboardingGate: React.FC<OnboardingGateProps> = ({
  settings,
  initialStep,
  onComplete,
  onHomeMixesUpdated,
  onNotify,
}) => {
  const { lang, setLang, t } = useI18n();
  const [step, setStep] = useState<'language' | 'auth' | 'taste'>(initialStep);
  const [authMode, setAuthMode] = useState<'register' | 'login' | 'code'>('register');
  const [serverUrl, setServerUrl] = useState(settings.social?.serverUrl || DEFAULT_SERVER_URL);
  const [showServerInput, setShowServerInput] = useState(false);

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [loginCodeInput, setLoginCodeInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [pendingAuth, setPendingAuth] = useState<OnboardingAuthPayload | null>(null);
  const [tasteUrl, setTasteUrl] = useState('');
  const [tuningTaste, setTuningTaste] = useState(false);
  const [tasteError, setTasteError] = useState<string | null>(null);

  const handleSelectLang = (nextLang: AppLanguage) => {
    setLang(nextLang);
    window.uniwave.saveSettings({ language: nextLang }).catch(() => {});
  };

  const handleContinueFromLanguage = () => {
    window.uniwave.saveSettings({ language: lang }).catch(() => {});
    setStep('auth');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const base = (serverUrl.trim() || DEFAULT_SERVER_URL).replace(/\/$/, '');
    if (!base) {
      setErrorMsg(t('Укажите адрес сервера'));
      return;
    }

    setSubmitting(true);
    try {
      if (base.includes('127.0.0.1:43850') || base.includes('localhost:43850')) {
        await window.uniwave.startLocalSocialServer().catch(() => {});
      }

      if (authMode === 'code') {
        const res = await fetch(`${base}/api/auth/device-code/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: loginCodeInput.trim() }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || t('Ошибка сервера ({status})', { status: res.status }));
        try {
          localStorage.setItem('syncline_onboarded', '1');
        } catch {
          // ignore
        }
        await onComplete({
          language: lang,
          serverUrl: base,
          token: json.token,
          user: json.user,
          friends: json.friends || [],
        });
        onNotify(t('Вход по коду выполнен: @{username}!', { username: json.user.username }));
        return;
      }

      if (password.length < 4) {
        throw new Error(t('Пароль должен быть не короче 4 символов'));
      }

      const endpoint = authMode === 'register' ? '/api/register' : '/api/login';
      const body =
        authMode === 'register'
          ? {
              username: username.trim(),
              displayName: displayName.trim() || username.trim(),
              email: emailInput.trim() || undefined,
              password,
              linkedServices: {
                ytmusic: true,
                soundcloud: true,
                spotify: Boolean(settings.spotify.refreshToken || settings.spotify.clientId),
                spotifyName: settings.spotify.userDisplayName,
              },
            }
          : { username: username.trim(), password };

      const res = await fetch(`${base}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Ошибка сервера ({status})', { status: res.status }));

      try {
        localStorage.setItem('syncline_onboarded', '1');
      } catch {
        // ignore
      }
      const payload: OnboardingAuthPayload = {
        language: lang,
        serverUrl: base,
        token: json.token,
        user: json.user,
        friends: json.friends || [],
      };
      onNotify(
        authMode === 'register'
          ? t('Аккаунт @{username} создан!', { username: json.user.username })
          : t('Добро пожаловать, {name}!', { name: json.user.displayName })
      );
      if (authMode === 'register') {
        setPendingAuth(payload);
        setTasteError(null);
        setStep('taste');
      } else {
        await onComplete(payload);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFinishTaste = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!pendingAuth) return;
    const trimmed = tasteUrl.trim();
    if (!trimmed) {
      await onComplete({ ...pendingAuth, language: lang });
      return;
    }
    setTuningTaste(true);
    setTasteError(null);
    try {
      const res = await window.uniwave.tuneTasteFromUrl(trimmed);
      if (onHomeMixesUpdated) onHomeMixesUpdated(res.mixes);
      onNotify(t('Вкус подстроен по {n} трекам — миксы обновлены', { n: res.tracksAnalyzed }));
      await onComplete({ ...pendingAuth, language: lang });
    } catch (err) {
      const raw = err instanceof Error ? err.message : t('Не удалось проанализировать ссылку');
      const msg = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
      setTasteError(msg || t('Не удалось проанализировать ссылку'));
    } finally {
      setTuningTaste(false);
    }
  };

  const handleSkipTaste = async () => {
    if (!pendingAuth) return;
    await onComplete({ ...pendingAuth, language: lang });
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9990,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        background:
          'radial-gradient(ellipse 70% 50% at 50% 0%, rgba(229, 36, 59, 0.14), transparent 65%), #09090b',
        overflowY: 'auto',
      }}
    >
      {/* Top-right compact language switcher on auth & taste steps */}
      {step !== 'language' && (
        <div
          style={{
            position: 'fixed',
            top: 18,
            right: 20,
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: 4,
            borderRadius: 10,
            background: 'rgba(24, 24, 27, 0.9)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {LANGUAGE_OPTIONS.map((opt) => (
            <button
              key={opt.code}
              type="button"
              onClick={() => handleSelectLang(opt.code)}
              style={{
                padding: '5px 9px',
                borderRadius: 7,
                border: 'none',
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
                background: lang === opt.code ? 'var(--accent)' : 'transparent',
                color: lang === opt.code ? '#fff' : 'var(--text-muted)',
              }}
            >
              {opt.badge}
            </button>
          ))}
        </div>
      )}

      <div
        style={{
          width: '100%',
          maxWidth: 460,
          background: 'rgba(18, 18, 22, 0.96)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 16,
          padding: '28px 28px 24px',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)',
          display: 'flex',
          flexDirection: 'column',
          gap: 20,
        }}
      >
        {/* Brand + Step Badge */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 9,
                background: 'var(--accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 2.5,
                boxShadow: '0 0 18px rgba(229, 36, 59, 0.35)',
              }}
            >
              <span style={{ width: 2.5, height: 10, borderRadius: 2, background: '#fff' }} />
              <span style={{ width: 2.5, height: 17, borderRadius: 2, background: '#fff' }} />
              <span style={{ width: 2.5, height: 12, borderRadius: 2, background: '#fff' }} />
            </div>
            <span style={{ fontSize: 18, fontWeight: 800, letterSpacing: '-0.02em' }}>
              SyncLine
            </span>
          </div>

          <span
            style={{
              fontSize: 11.5,
              fontWeight: 600,
              color: 'var(--text-muted)',
              padding: '4px 10px',
              borderRadius: 999,
              background: 'rgba(255, 255, 255, 0.05)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            {step === 'language'
              ? t('Шаг 1 из 3 • Язык')
              : step === 'auth'
                ? t('Шаг 2 из 3 • Аккаунт')
                : t('Шаг 3 из 3 • Вкус')}
          </span>
        </div>

        {step === 'taste' ? (
          <form onSubmit={handleFinishTaste} style={{ display: 'flex', flexDirection: 'column', gap: 15 }}>
            <div>
              <h1 style={{ margin: '0 0 6px', fontSize: 21, fontWeight: 700, letterSpacing: '-0.02em' }}>
                {t('Настройте рекомендации под свой вкус')}
              </h1>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.48 }}>
                {t(
                  'По желанию — вставьте ссылку на профиль/лайки SoundCloud или плейлист Spotify / YouTube Music. SyncLine проанализирует ваших артистов и сразу соберёт 5 миксов под вас.'
                )}
              </p>
            </div>

            <div className="form-group">
              <label>{t('Ссылка на профиль или плейлист (необязательно)')}</label>
              <input
                type="url"
                className="text-input"
                value={tasteUrl}
                onChange={(e) => setTasteUrl(e.target.value)}
                placeholder={t(
                  'https://soundcloud.com/username или ссылка на плейлист Spotify / YT Music'
                )}
                autoFocus
              />
            </div>

            {tasteError && (
              <div
                style={{
                  padding: '9px 12px',
                  borderRadius: 8,
                  background: 'rgba(239, 68, 68, 0.14)',
                  border: '1px solid rgba(239, 68, 68, 0.35)',
                  color: '#fca5a5',
                  fontSize: 12.5,
                }}
              >
                {tasteError}
              </div>
            )}

            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="secondary-btn"
                onClick={handleSkipTaste}
                disabled={tuningTaste}
                style={{ padding: '11px 16px', fontSize: 13.5 }}
              >
                {t('Пропустить')}
              </button>
              <button
                type="submit"
                className="primary-btn"
                disabled={tuningTaste}
                style={{
                  flex: 1,
                  justifyContent: 'center',
                  padding: '11px 16px',
                  fontSize: 13.5,
                }}
              >
                {tuningTaste ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
                {tuningTaste
                  ? t('Анализ...')
                  : tasteUrl.trim()
                    ? t('Подстроить вкус и войти')
                    : t('Продолжить')}
              </button>
            </div>

            <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>
              {t('Можно сделать позже в «Настройки и аккаунты»')}
            </div>
          </form>
        ) : step === 'language' ? (
          <>
            <div>
              <h1 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em' }}>
                {t('Добро пожаловать в SyncLine')}
              </h1>
              <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                {t('Выберите язык интерфейса, чтобы продолжить')}
              </p>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {LANGUAGE_OPTIONS.map((opt) => {
                const active = lang === opt.code;
                return (
                  <button
                    key={opt.code}
                    type="button"
                    onClick={() => handleSelectLang(opt.code)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '14px 16px',
                      borderRadius: 12,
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
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <span
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 9,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 12,
                          fontWeight: 700,
                          background: active ? 'var(--accent)' : 'rgba(255,255,255,0.06)',
                          color: active ? '#fff' : 'var(--text-secondary)',
                        }}
                      >
                        {opt.badge}
                      </span>
                      <div>
                        <div style={{ fontSize: 15, fontWeight: 600 }}>{opt.nativeName}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {opt.englishName}
                        </div>
                      </div>
                    </div>
                    {active ? (
                      <Check size={18} style={{ color: 'var(--accent)' }} />
                    ) : (
                      <Globe size={16} style={{ color: 'var(--text-muted)', opacity: 0.4 }} />
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="primary-btn"
              onClick={handleContinueFromLanguage}
              style={{
                width: '100%',
                justifyContent: 'center',
                padding: '11px 16px',
                fontSize: 14,
              }}
            >
              {t('Продолжить')} <ArrowRight size={16} />
            </button>
          </>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <h1 style={{ margin: '0 0 6px', fontSize: 21, fontWeight: 700, letterSpacing: '-0.02em' }}>
                {t('Создайте аккаунт SyncLine')}
              </h1>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.45 }}>
                {t('Синхронизация плейлистов, лайков, друзей и совместных комнат между устройствами')}
              </p>
            </div>

            <div className="social-auth-tabs" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className={`filter-pill ${authMode === 'register' ? 'active' : ''}`}
                onClick={() => {
                  setAuthMode('register');
                  setErrorMsg(null);
                }}
              >
                {t('Создать аккаунт')}
              </button>
              <button
                type="button"
                className={`filter-pill ${authMode === 'login' ? 'active' : ''}`}
                onClick={() => {
                  setAuthMode('login');
                  setErrorMsg(null);
                }}
              >
                {t('Войти')}
              </button>
              <button
                type="button"
                className={`filter-pill ${authMode === 'code' ? 'active' : ''}`}
                onClick={() => {
                  setAuthMode('code');
                  setErrorMsg(null);
                }}
              >
                {t('По коду')}
              </button>
            </div>

            {authMode === 'code' ? (
              <div className="form-group">
                <label>{t('6-значный код с другого устройства')}</label>
                <input
                  type="text"
                  className="text-input"
                  value={loginCodeInput}
                  onChange={(e) => setLoginCodeInput(e.target.value)}
                  placeholder={t('например: 482-915')}
                  autoFocus
                  required
                />
              </div>
            ) : (
              <>
                <div className="form-group">
                  <label>
                    {authMode === 'login'
                      ? t('Логин (@username) или Email')
                      : t('Юзернейм (@username)')}
                  </label>
                  <input
                    type="text"
                    className="text-input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={
                      authMode === 'login'
                        ? t('например: alex_music или mail@example.com')
                        : t('например: alex_music')
                    }
                    autoFocus
                    required
                  />
                </div>

                {authMode === 'register' && (
                  <>
                    <div className="form-group">
                      <label>{t('Имя')}</label>
                      <input
                        type="text"
                        className="text-input"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder={t('например: Алекс')}
                      />
                    </div>
                    <div className="form-group">
                      <label>{t('Почта (Email, необязательно)')}</label>
                      <input
                        type="email"
                        className="text-input"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder={t('name@example.com — для входа и восстановления')}
                      />
                    </div>
                  </>
                )}

                <div className="form-group">
                  <label>{t('Пароль')}</label>
                  <input
                    type="password"
                    className="text-input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('Минимум 4 символа')}
                    minLength={4}
                    required
                  />
                </div>
              </>
            )}

            {showServerInput && (
              <div className="form-group">
                <label>{t('Сервер подключения')}</label>
                <input
                  type="text"
                  className="text-input"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder={DEFAULT_SERVER_URL}
                />
              </div>
            )}

            {errorMsg && (
              <div
                style={{
                  padding: '9px 12px',
                  borderRadius: 8,
                  background: 'rgba(239, 68, 68, 0.14)',
                  border: '1px solid rgba(239, 68, 68, 0.35)',
                  color: '#fca5a5',
                  fontSize: 12.5,
                }}
              >
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              className="primary-btn"
              disabled={submitting}
              style={{
                width: '100%',
                justifyContent: 'center',
                padding: '11px 16px',
                fontSize: 14,
                marginTop: 2,
              }}
            >
              {submitting ? (
                <Loader2 size={16} className="spin" />
              ) : authMode === 'register' ? (
                <UserPlus size={16} />
              ) : (
                <Users size={16} />
              )}
              {authMode === 'register'
                ? t('Создать профиль и войти')
                : authMode === 'code'
                  ? t('Войти по коду')
                  : t('Войти в SyncLine')}
            </button>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                marginTop: 2,
              }}
            >
              <button
                type="button"
                className="inline-link-btn"
                style={{ fontSize: 12.5, color: 'var(--text-muted)' }}
                onClick={() => setStep('language')}
              >
                <ArrowLeft size={13} /> {t('Назад к выбору языка')}
              </button>

              <button
                type="button"
                className="inline-link-btn"
                style={{ fontSize: 12, color: 'var(--text-muted)' }}
                onClick={() => setShowServerInput((v) => !v)}
              >
                <Server size={12} />{' '}
                {showServerInput ? t('Скрыть адрес сервера') : t('Изменить сервер')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
