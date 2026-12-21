import React, { useState } from 'react';
import { Camera, Image, Loader2, MapPin, X } from 'lucide-react';
import type { SocialUser } from '../../electron/types';
import { useI18n } from '../i18n';

const BANNER_GRADIENTS = [
  '#1e1e22',
  '#232328',
  '#1c1618',
  'linear-gradient(135deg, #4c0519, #9f1239, #e11d48)',
  'linear-gradient(135deg, #0ea5e9, #2563eb, #4f46e5)',
  'linear-gradient(135deg, #10b981, #0d9488, #0284c7)',
  'linear-gradient(135deg, #f97316, #ef4444, #db2777)',
  'linear-gradient(135deg, #f59e0b, #d97706, #b91c1c)',
  'linear-gradient(135deg, #1e293b, #334155, #6366f1)',
];

const AVATAR_COLORS = ['#6366f1', '#ec4899', '#10b981', '#f59e0b', '#06b6d4', '#8b5cf6', '#f43f5e'];

function resizeImageFile(file: File, maxW: number, maxH: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new window.Image();
      img.onload = () => {
        const ratio = Math.min(maxW / img.width, maxH / img.height, 1);
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas error'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.onerror = () => reject(new Error('Не удалось загрузить изображение'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

interface ProfileEditModalProps {
  user: SocialUser;
  serverUrl: string;
  token: string;
  onClose: () => void;
  onSaved: (updated: SocialUser) => void;
  onNotify: (msg: string, type?: 'info' | 'error') => void;
}

export const ProfileEditModal: React.FC<ProfileEditModalProps> = ({
  user,
  serverUrl,
  token,
  onClose,
  onSaved,
  onNotify,
}) => {
  const { t } = useI18n();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [username, setUsername] = useState(user.username);
  const [country, setCountry] = useState(user.country || '');
  const [city, setCity] = useState(user.city || '');
  const [bio, setBio] = useState(user.bio || '');
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl || '');
  const [bannerUrl, setBannerUrl] = useState(user.bannerUrl || '');
  const [bannerGradient, setBannerGradient] = useState(
    user.bannerGradient || BANNER_GRADIENTS[0]
  );
  const [avatarColor, setAvatarColor] = useState(user.avatarColor || AVATAR_COLORS[0]);
  const [saving, setSaving] = useState(false);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageFile(file, 256, 256);
      setAvatarUrl(dataUrl);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleBannerUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageFile(file, 960, 320);
      setBannerUrl(dataUrl);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const base = serverUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/api/profile/update`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          displayName,
          username,
          country,
          city,
          bio,
          avatarUrl,
          bannerUrl,
          bannerGradient,
          avatarColor,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || t('Не удалось сохранить профиль'));
      onSaved(json.user);
      onNotify(t('Профиль обновлён!'));
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <form
        className="modal-card profile-edit-modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h3>{t('Кастомизация профиля')}</h3>
          <button type="button" className="icon-action-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Live Discord/Instagram-style Preview */}
        <div className="profile-preview-card">
          <div
            className="profile-banner-img"
            style={{
              background: bannerUrl ? `url(${bannerUrl}) center/cover no-repeat` : bannerGradient,
            }}
          >
            <label className="banner-upload-btn" title={t('Загрузить фото баннера')}>
              <Image size={14} /> {t('Баннер')}
              <input type="file" accept="image/*" hidden onChange={handleBannerUpload} />
            </label>
            {bannerUrl && (
              <button
                type="button"
                className="banner-clear-btn"
                onClick={() => setBannerUrl('')}
                title={t('Убрать фото баннера')}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="profile-preview-body">
            <div className="profile-avatar-edit-wrap">
              {avatarUrl ? (
                <img src={avatarUrl} alt="" className="profile-avatar-xl" />
              ) : (
                <div className="profile-avatar-xl" style={{ background: avatarColor }}>
                  {(displayName || username || 'U').slice(0, 2).toUpperCase()}
                </div>
              )}
              <label className="avatar-upload-badge" title={t('Загрузить аватарку')}>
                <Camera size={14} />
                <input type="file" accept="image/*" hidden onChange={handleAvatarUpload} />
              </label>
            </div>

            <div style={{ marginTop: 8 }}>
              <div style={{ fontWeight: 800, fontSize: 17 }}>{displayName || t('Без имени')}</div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                @{username || 'username'}
                {(city || country) && (
                  <span style={{ marginLeft: 8 }}>
                    <MapPin size={11} style={{ display: 'inline', verticalAlign: '-1px' }} />{' '}
                    {[city, country].filter(Boolean).join(', ')}
                  </span>
                )}
              </div>
              {bio && <div style={{ fontSize: 12.5, marginTop: 4, color: '#cbd5e1' }}>{bio}</div>}
            </div>
          </div>
        </div>

        {/* Gradient & Color Pickers */}
        <div className="form-group">
          <label>{t('Градиент баннера (если не загружено фото)')}</label>
          <div className="swatch-row">
            {BANNER_GRADIENTS.map((g) => (
              <button
                key={g}
                type="button"
                className={`swatch-btn ${bannerGradient === g && !bannerUrl ? 'active' : ''}`}
                style={{ background: g }}
                onClick={() => {
                  setBannerUrl('');
                  setBannerGradient(g);
                }}
              />
            ))}
          </div>
        </div>

        <div className="form-group">
          <label>
            {t('Цвет аватарки')}{' '}
            {avatarUrl && (
              <button
                type="button"
                className="inline-link-btn"
                style={{ marginLeft: 8, fontSize: 12 }}
                onClick={() => setAvatarUrl('')}
              >
                {t('Убрать фото')}
              </button>
            )}
          </label>
          <div className="swatch-row">
            {AVATAR_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`swatch-btn circle ${avatarColor === c ? 'active' : ''}`}
                style={{ background: c }}
                onClick={() => setAvatarColor(c)}
              />
            ))}
          </div>
        </div>

        <div className="form-two-col">
          <div className="form-group">
            <label>{t('Имя')}</label>
            <input
              type="text"
              className="text-input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={40}
              required
            />
          </div>
          <div className="form-group">
            <label>{t('Юзернейм (@)')}</label>
            <input
              type="text"
              className="text-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              maxLength={24}
              required
            />
          </div>
        </div>

        <div className="form-two-col">
          <div className="form-group">
            <label>{t('Страна проживания')}</label>
            <input
              type="text"
              className="text-input"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              placeholder={t('Например: Украина')}
              maxLength={60}
            />
          </div>
          <div className="form-group">
            <label>{t('Город')}</label>
            <input
              type="text"
              className="text-input"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder={t('Например: Киев')}
              maxLength={60}
            />
          </div>
        </div>

        <div className="form-group">
          <label>{t('О себе / статус')}</label>
          <input
            type="text"
            className="text-input"
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder={t('Слушаю синтвейв и инди 24/7...')}
            maxLength={180}
          />
        </div>

        <div className="card-actions-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="secondary-btn" onClick={onClose}>
            {t('Отмена')}
          </button>
          <button type="submit" className="primary-btn" disabled={saving}>
            {saving ? <Loader2 size={16} className="spin" /> : null}
            {t('Сохранить профиль')}
          </button>
        </div>
      </form>
    </div>
  );
};
