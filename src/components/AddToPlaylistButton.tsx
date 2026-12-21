import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus } from 'lucide-react';
import type { UnifiedPlaylist, UnifiedTrack } from '../../electron/types';
import { useI18n } from '../i18n';

interface AddToPlaylistButtonProps {
  track: UnifiedTrack;
  playlists: UnifiedPlaylist[];
  onAddToPlaylist: (playlistId: string, track: UnifiedTrack) => void;
  onCreatePlaylist?: (name: string, track?: UnifiedTrack) => void | Promise<void>;
  size?: number;
  className?: string;
  title?: string;
}

export const AddToPlaylistButton: React.FC<AddToPlaylistButtonProps> = ({
  track,
  playlists,
  onAddToPlaylist,
  onCreatePlaylist,
  size = 16,
  className = 'icon-action-btn',
  title,
}) => {
  const { t } = useI18n();
  const resolvedTitle = title ?? t('Добавить в плейлист');
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [pos, setPos] = useState<{ top: number; left: number; openUp: boolean }>({
    top: 0,
    left: 0,
    openUp: false,
  });
  const btnRef = useRef<HTMLButtonElement | null>(null);

  const inAnyPlaylist = playlists.some((pl) => pl.tracks.some((t) => t.id === track.id));

  const updatePos = () => {
    const el = btnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuWidth = 236;
    const estimatedHeight = Math.min(300, 96 + playlists.length * 34);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    const top = openUp ? rect.top - 6 : rect.bottom + 6;
    let left = rect.right - menuWidth;
    if (left < 10) left = rect.left;
    if (left + menuWidth > window.innerWidth - 10) {
      left = window.innerWidth - menuWidth - 10;
    }
    setPos({ top, left, openUp });
  };

  useEffect(() => {
    if (!open) return;
    updatePos();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setCreating(false);
      }
    };
    const onResize = () => updatePos();
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [open, playlists.length]);

  const handleToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!open) {
      updatePos();
      setCreating(false);
      setNewName('');
    }
    setOpen((v) => !v);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const trimmed = newName.trim();
    if (!trimmed || !onCreatePlaylist) return;
    await onCreatePlaylist(trimmed, track);
    setNewName('');
    setCreating(false);
    setOpen(false);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`${className} ${inAnyPlaylist ? 'playlist-added-btn' : ''} ${open ? 'active' : ''}`}
        onClick={handleToggle}
        title={resolvedTitle}
      >
        <Plus size={size} strokeWidth={1.75} />
      </button>

      {open &&
        createPortal(
          <>
            <div
              className="menu-backdrop"
              style={{ zIndex: 9998 }}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                setCreating(false);
              }}
            />
            <div
              className={`playlist-portal-menu ${pos.openUp ? 'open-up' : ''}`}
              style={{
                top: pos.top,
                left: pos.left,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="dropdown-title">{t('Добавить в плейлист')}</div>

              <div className="playlist-portal-list">
                {playlists.length === 0 ? (
                  <div className="dropdown-empty">{t('Пока нет плейлистов')}</div>
                ) : (
                  playlists.map((pl) => {
                    const alreadyIn = pl.tracks.some((t) => t.id === track.id);
                    return (
                      <button
                        key={pl.id}
                        type="button"
                        className={`dropdown-item ${alreadyIn ? 'in-playlist' : ''}`}
                        onClick={() => {
                          onAddToPlaylist(pl.id, track);
                          setOpen(false);
                        }}
                      >
                        <span className="truncate">{pl.name}</span>
                        <span className="dropdown-count">
                          {alreadyIn ? <Check size={13} color="#dc2626" /> : pl.tracks.length}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {onCreatePlaylist && (
                <div className="playlist-portal-create">
                  {creating ? (
                    <form onSubmit={handleCreateSubmit} className="playlist-quick-form">
                      <input
                        type="text"
                        className="playlist-quick-input"
                        placeholder={t('Название плейлиста...')}
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        autoFocus
                      />
                      <button type="submit" className="playlist-quick-save" title={t('Создать и добавить')}>
                        <Plus size={14} />
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="dropdown-item playlist-new-trigger"
                      onClick={() => setCreating(true)}
                    >
                      <Plus size={13} />
                      <span>{t('Новый плейлист')}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </>,
          document.body
        )}
    </>
  );
};
