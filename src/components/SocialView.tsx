import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Headphones,
  Heart,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Music2,
  Play,
  Plus,
  Quote,
  Repeat2,
  Search,
  Send,
  Server,
  Shield,
  Smartphone,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  DirectMessage,
  RoomState,
  SocialPost,
  SocialUser,
  UnifiedPlaylist,
  UnifiedTrack,
} from '../../electron/types';
import { SOURCE_META, SourceBadge } from './SourceBadge';
import { AddToPlaylistButton } from './AddToPlaylistButton';
import { ProfileEditModal } from './ProfileEditModal';
import { useI18n } from '../i18n';

interface SocialViewProps {
  settings: AppSettings;
  preferredSubTab?: 'feed' | 'rooms' | 'discover';
  wsConnected: boolean;
  me: SocialUser | null;
  friends: SocialUser[];
  friendRequests: { incoming: SocialUser[]; outgoing: SocialUser[] };
  onFriendRequestsChanged: (reqs: { incoming: SocialUser[]; outgoing: SocialUser[] }) => void;
  unreadDmCounts?: Record<string, number>;
  onUnreadDmCountsChanged?: (counts: Record<string, number>) => void;
  latestDmEvent?: { message: DirectMessage; sender: SocialUser } | null;
  feedPosts: SocialPost[];
  activeRoom: RoomState | null;
  currentTrack: UnifiedTrack | null;
  favorites: UnifiedTrack[];
  recentTracks: UnifiedTrack[];
  favoriteIds: Set<string>;
  onAuthSuccess: (data: {
    serverUrl: string;
    token: string;
    user: SocialUser;
    friends: SocialUser[];
  }) => void;
  onProfileUpdated: (updated: SocialUser) => void;
  onLogout: () => void;
  onFriendsChanged: (friends: SocialUser[]) => void;
  onFeedChanged: (posts: SocialPost[]) => void;
  onCreateRoom: (name: string) => void;
  onJoinRoom: (code: string) => void;
  onLeaveRoom: () => void;
  onListenAlong: (friendUserId: string) => void;
  onInviteFriend: (friendUserId: string) => void;
  onRoomPlayTrack: (track: UnifiedTrack) => void;
  onRoomSendChat: (text: string) => void;
  onPlayTrack: (track: UnifiedTrack) => void;
  onToggleFavorite: (track: UnifiedTrack) => void;
  playlists: UnifiedPlaylist[];
  onAddToPlaylist: (playlistId: string, track: UnifiedTrack) => void;
  onCreatePlaylist?: (name: string, track?: UnifiedTrack) => void | Promise<void>;
  onToggleHideActivity: () => void;
  onGoToSettings: () => void;
  onNotify: (msg: string, type?: 'info' | 'error') => void;
}

const UserAvatar: React.FC<{ user: SocialUser; size?: 'sm' | 'md' | 'lg' }> = ({
  user,
  size = 'md',
}) => {
  const cls =
    size === 'lg' ? 'profile-avatar-xl' : size === 'sm' ? 'social-avatar-xs' : 'social-avatar-md';
  if (user.avatarUrl) {
    return <img src={user.avatarUrl} alt={user.displayName} className={cls} />;
  }
  return (
    <div className={cls} style={{ background: user.avatarColor }}>
      {user.displayName.slice(0, 2).toUpperCase()}
    </div>
  );
};

export const SocialView: React.FC<SocialViewProps> = ({
  settings,
  preferredSubTab,
  wsConnected,
  me,
  friends,
  friendRequests,
  onFriendRequestsChanged,
  unreadDmCounts = {},
  onUnreadDmCountsChanged,
  latestDmEvent,
  feedPosts,
  activeRoom,
  currentTrack,
  favorites,
  recentTracks,
  favoriteIds,
  onAuthSuccess,
  onProfileUpdated,
  onLogout,
  onFriendsChanged,
  onFeedChanged,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onListenAlong,
  onInviteFriend,
  onRoomPlayTrack,
  onRoomSendChat,
  onPlayTrack,
  onToggleFavorite,
  playlists,
  onAddToPlaylist,
  onCreatePlaylist,
  onToggleHideActivity,
  onGoToSettings,
  onNotify,
}) => {
  const { t: tr, formatTimeAgo } = useI18n();
  const [serverUrl, setServerUrl] = useState(
    settings.social?.serverUrl && !settings.social.serverUrl.includes('127.0.0.1')
      ? settings.social.serverUrl
      : 'https://syncwave-d99a41b53d61.herokuapp.com'
  );
  const [serverStatus, setServerStatus] = useState<{
    running: boolean;
    url: string;
    lanUrls: string[];
  } | null>(null);
  const [startingServer, setStartingServer] = useState(false);

  // Auth form
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'code'>('register');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [loginCodeInput, setLoginCodeInput] = useState('');
  const [submittingAuth, setSubmittingAuth] = useState(false);

  // Account security modal (email binding, password change, phone login code)
  const [securityModalOpen, setSecurityModalOpen] = useState(false);
  const [secEmail, setSecEmail] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);
  const [secNewPassword, setSecNewPassword] = useState('');
  const [savingPass, setSavingPass] = useState(false);
  const [deviceCodeData, setDeviceCodeData] = useState<{
    code: string;
    handoffUrl: string;
    expiresInSec: number;
  } | null>(null);
  const [loadingDeviceCode, setLoadingDeviceCode] = useState(false);

  // Direct Message (DM) friend chat state
  const [activeDmFriend, setActiveDmFriend] = useState<SocialUser | null>(null);
  const [dmMessages, setDmMessages] = useState<DirectMessage[]>([]);
  const [loadingDm, setLoadingDm] = useState(false);
  const [dmInput, setDmInput] = useState('');
  const [sendingDm, setSendingDm] = useState(false);
  const dmEndRef = useRef<HTMLDivElement | null>(null);

  const openDmWithFriend = async (friend: SocialUser) => {
    setActiveDmFriend(friend);
    setDmInput('');
    if (!settings.social?.token) return;
    setLoadingDm(true);
    try {
      const base = settings.social.serverUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/api/dm/${encodeURIComponent(friend.id)}`, {
        headers: { Authorization: `Bearer ${settings.social.token}` },
      });
      if (res.ok) {
        const json = await res.json();
        setDmMessages(json.messages || []);
        if (json.unread && onUnreadDmCountsChanged) {
          onUnreadDmCountsChanged(json.unread);
        }
      }
    } finally {
      setLoadingDm(false);
    }
  };

  useEffect(() => {
    if (!latestDmEvent || !activeDmFriend) return;
    const { message } = latestDmEvent;
    const isForThisChat =
      message.senderId === activeDmFriend.id || message.receiverId === activeDmFriend.id;
    if (!isForThisChat) return;
    setDmMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
    if (message.senderId === activeDmFriend.id && settings.social?.token) {
      const base = settings.social.serverUrl.replace(/\/$/, '');
      fetch(`${base}/api/dm/${encodeURIComponent(activeDmFriend.id)}`, {
        headers: { Authorization: `Bearer ${settings.social.token}` },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (j?.unread && onUnreadDmCountsChanged) onUnreadDmCountsChanged(j.unread);
        })
        .catch(() => {});
    }
  }, [latestDmEvent, activeDmFriend, settings.social?.serverUrl, settings.social?.token, onUnreadDmCountsChanged]);

  useEffect(() => {
    if (activeDmFriend) {
      dmEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [dmMessages, activeDmFriend]);

  const handleSendDm = async (e?: React.FormEvent, attachTrack?: UnifiedTrack | null) => {
    if (e) e.preventDefault();
    if (!activeDmFriend || !settings.social?.token) return;
    const text = dmInput.trim();
    if (!text && !attachTrack) return;
    setSendingDm(true);
    try {
      const base = settings.social.serverUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/api/dm/${encodeURIComponent(activeDmFriend.id)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.social.token}`,
        },
        body: JSON.stringify({ text, track: attachTrack || null }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Не удалось отправить сообщение'));
      if (json.message) {
        setDmMessages((prev) =>
          prev.some((m) => m.id === json.message.id) ? prev : [...prev, json.message]
        );
      }
      setDmInput('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : tr('Не удалось отправить сообщение'), 'error');
    } finally {
      setSendingDm(false);
    }
  };

  // Sub-tabs
  const [subTab, setSubTab] = useState<'feed' | 'rooms' | 'discover' | 'profile'>(
    preferredSubTab || 'feed'
  );
  const [feedSideTab, setFeedSideTab] = useState<'likes' | 'recent' | 'friends'>('likes');

  useEffect(() => {
    if (preferredSubTab) {
      setViewedProfile(null);
      setSubTab(preferredSubTab);
    }
  }, [preferredSubTab]);
  const [editModalOpen, setEditModalOpen] = useState(false);

  // People search
  const [peopleQuery, setPeopleQuery] = useState('');
  const [foundUsers, setFoundUsers] = useState<SocialUser[]>([]);
  const [searchingPeople, setSearchingPeople] = useState(false);

  // Quote composer
  const [quoteText, setQuoteText] = useState('');
  const [attachCurrentTrack, setAttachCurrentTrack] = useState(false);
  const [postingQuote, setPostingQuote] = useState(false);

  // Viewed profile (self or friend)
  const [viewedProfile, setViewedProfile] = useState<{
    user: SocialUser;
    posts: SocialPost[];
    likedTracks: UnifiedTrack[];
    isFriend: boolean;
  } | null>(null);
  const [profileSubTab, setProfileSubTab] = useState<'posts' | 'likes'>('posts');
  const [loadingProfile, setLoadingProfile] = useState(false);

  // Friends & Rooms controls
  const [friendUsername, setFriendUsername] = useState('');
  const [addingFriend, setAddingFriend] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [roomNameInput, setRoomNameInput] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    window.uniwave.getLocalSocialServerStatus().then(setServerStatus).catch(() => {});
  }, []);

  const loadFeed = useCallback(async () => {
    if (!settings.social?.token || !settings.social?.serverUrl) return;
    try {
      const base = settings.social.serverUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/api/feed`, {
        headers: { Authorization: `Bearer ${settings.social.token}` },
      });
      if (res.ok) {
        const json = await res.json();
        onFeedChanged(json.posts || []);
      }
    } catch {
      // ignore
    }
  }, [onFeedChanged, settings.social?.serverUrl, settings.social?.token]);

  useEffect(() => {
    if (me && settings.social?.token) {
      loadFeed();
    }
  }, [me?.id, settings.social?.token, loadFeed]);

  const searchPeople = useCallback(
    async (q: string) => {
      if (!settings.social?.token || !settings.social?.serverUrl) return;
      setSearchingPeople(true);
      try {
        const base = settings.social.serverUrl.replace(/\/$/, '');
        const res = await fetch(`${base}/api/users/search?q=${encodeURIComponent(q.trim())}`, {
          headers: { Authorization: `Bearer ${settings.social.token}` },
        });
        if (res.ok) {
          const json = await res.json();
          setFoundUsers(json.users || []);
        }
      } finally {
        setSearchingPeople(false);
      }
    },
    [settings.social?.serverUrl, settings.social?.token]
  );

  const addFriendByUsername = async (targetUsername: string) => {
    if (!settings.social?.token) return;
    setAddingFriend(true);
    try {
      const base = settings.social.serverUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/api/friends/add`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.social.token}`,
        },
        body: JSON.stringify({ username: targetUsername }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Не удалось отправить запрос'));
      onFriendsChanged(json.friends || []);
      if (json.friendRequests) onFriendRequestsChanged(json.friendRequests);
      loadFeed();
      const cleanName = targetUsername.replace(/^@/, '');
      if (json.status === 'accepted') {
        onNotify(tr('Пользователь @{username} теперь в друзьях!', { username: cleanName }));
      } else if (json.status === 'already_friends') {
        onNotify(tr('@{username} уже в друзьях', { username: cleanName }));
      } else {
        onNotify(tr('Запрос на дружбу отправлен @{username}', { username: cleanName }));
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setAddingFriend(false);
    }
  };

  const handleAcceptFriendRequest = async (userId: string) => {
    if (!settings.social?.token) return;
    const base = settings.social.serverUrl.replace(/\/$/, '');
    const res = await fetch(`${base}/api/friends/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.social.token}`,
      },
      body: JSON.stringify({ userId }),
    });
    const json = await res.json();
    if (res.ok) {
      onFriendsChanged(json.friends || []);
      if (json.friendRequests) onFriendRequestsChanged(json.friendRequests);
      loadFeed();
      onNotify(tr('Запрос в друзья принят!'));
    }
  };

  const handleDeclineFriendRequest = async (userId: string, isCancel = false) => {
    if (!settings.social?.token) return;
    const base = settings.social.serverUrl.replace(/\/$/, '');
    const res = await fetch(`${base}/api/friends/decline`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.social.token}`,
      },
      body: JSON.stringify({ userId }),
    });
    const json = await res.json();
    if (res.ok) {
      if (json.friendRequests) onFriendRequestsChanged(json.friendRequests);
      onNotify(isCancel ? tr('Запрос отменён') : tr('Запрос отклонён'));
    }
  };

  const openUserProfile = async (targetUsername: string) => {
    if (!settings.social?.token) return;
    setSubTab('profile');
    setLoadingProfile(true);
    try {
      const base = settings.social.serverUrl.replace(/\/$/, '');
      const res = await fetch(
        `${base}/api/users/profile/${encodeURIComponent(targetUsername)}`,
        {
          headers: { Authorization: `Bearer ${settings.social.token}` },
        }
      );
      if (res.ok) {
        const json = await res.json();
        setViewedProfile(json);
      }
    } finally {
      setLoadingProfile(false);
    }
  };

  const handleStartLocalServer = async () => {
    setStartingServer(true);
    try {
      const st = await window.uniwave.startLocalSocialServer();
      setServerStatus(st);
      setServerUrl(st.url);
      onNotify(
        st.running ? tr('Локальный сервер SyncLine Social запущен') : tr('Не удалось запустить сервер'),
        st.running ? 'info' : 'error'
      );
    } finally {
      setStartingServer(false);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const base = serverUrl.trim().replace(/\/$/, '');
    if (!base) {
      onNotify(tr('Укажите адрес сервера'), 'error');
      return;
    }

    setSubmittingAuth(true);
    try {
      if (base.includes('127.0.0.1:43850') || base.includes('localhost:43850')) {
        const st = await window.uniwave.startLocalSocialServer();
        setServerStatus(st);
      }

      if (authMode === 'code') {
        const res = await fetch(`${base}/api/auth/device-code/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: loginCodeInput.trim() }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || tr('Ошибка сервера ({status})', { status: res.status }));
        onAuthSuccess({
          serverUrl: base,
          token: json.token,
          user: json.user,
          friends: json.friends || [],
        });
        setLoginCodeInput('');
        onNotify(tr('Вход по коду выполнен: @{username}!', { username: json.user.username }));
        return;
      }

      const endpoint = authMode === 'register' ? '/api/register' : '/api/login';
      const body =
        authMode === 'register'
          ? {
              username,
              displayName: displayName || username,
              email: emailInput.trim() || undefined,
              password,
              linkedServices: {
                ytmusic: true,
                soundcloud: true,
                spotify: Boolean(settings.spotify.refreshToken || settings.spotify.clientId),
                spotifyName: settings.spotify.userDisplayName,
              },
            }
          : { username, password };

      const res = await fetch(`${base}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Ошибка сервера ({status})', { status: res.status }));

      onAuthSuccess({
        serverUrl: base,
        token: json.token,
        user: json.user,
        friends: json.friends || [],
      });
      onNotify(
        authMode === 'register'
          ? tr('Аккаунт @{username} создан!', { username: json.user.username })
          : tr('Добро пожаловать, {name}!', { name: json.user.displayName })
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSubmittingAuth(false);
    }
  };

  const openSecurityModal = () => {
    setSecEmail(me?.email || '');
    setSecNewPassword('');
    setDeviceCodeData(null);
    setSecurityModalOpen(true);
    // Refresh private email from /api/me if missing
    if (settings.social?.token) {
      const base = (
        settings.social.serverUrl || 'https://syncwave-d99a41b53d61.herokuapp.com'
      ).replace(/\/$/, '');
      fetch(`${base}/api/me`, {
        headers: { Authorization: `Bearer ${settings.social.token}` },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.user) {
            onProfileUpdated(d.user);
            if (typeof d.user.email === 'string') setSecEmail(d.user.email);
          }
        })
        .catch(() => {});
    }
  };

  const handleSaveEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings.social?.token) return;
    setSavingEmail(true);
    try {
      const base = (
        settings.social.serverUrl || 'https://syncwave-d99a41b53d61.herokuapp.com'
      ).replace(/\/$/, '');
      const res = await fetch(`${base}/api/auth/email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.social.token}`,
        },
        body: JSON.stringify({ email: secEmail.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Не удалось сохранить почту'));
      if (json.user) onProfileUpdated(json.user);
      onNotify(
        secEmail.trim()
          ? tr('Почта {email} привязана к аккаунту!', { email: secEmail.trim() })
          : tr('Почта отвязана от аккаунта')
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSavingEmail(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings.social?.token || secNewPassword.length < 4) {
      onNotify(tr('Пароль должен быть не короче 4 символов'), 'error');
      return;
    }
    setSavingPass(true);
    try {
      const base = (
        settings.social.serverUrl || 'https://syncwave-d99a41b53d61.herokuapp.com'
      ).replace(/\/$/, '');
      const res = await fetch(`${base}/api/auth/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.social.token}`,
        },
        body: JSON.stringify({ newPassword: secNewPassword }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Не удалось обновить пароль'));
      setSecNewPassword('');
      onNotify(tr('Новый пароль сохранён!'));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setSavingPass(false);
    }
  };

  const handleGenerateDeviceCode = async () => {
    if (!settings.social?.token) return;
    setLoadingDeviceCode(true);
    try {
      const base = (
        settings.social.serverUrl || 'https://syncwave-d99a41b53d61.herokuapp.com'
      ).replace(/\/$/, '');
      const res = await fetch(`${base}/api/auth/device-code`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${settings.social.token}` },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Не удалось создать код'));
      setDeviceCodeData(json);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setLoadingDeviceCode(false);
    }
  };

  const handlePublishQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quoteText.trim() || !settings.social?.token) return;
    setPostingQuote(true);
    try {
      const base = settings.social.serverUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/api/posts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.social.token}`,
        },
        body: JSON.stringify({
          kind: 'quote',
          text: quoteText.trim(),
          track: attachCurrentTrack && currentTrack ? currentTrack : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Не удалось опубликовать'));
      setQuoteText('');
      setAttachCurrentTrack(false);
      onFeedChanged([json.post, ...feedPosts.filter((p) => p.id !== json.post.id)]);
      onNotify(tr('Цитата опубликована!'));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setPostingQuote(false);
    }
  };

  const handleLikePost = async (postId: string) => {
    if (!settings.social?.token) return;
    const base = settings.social.serverUrl.replace(/\/$/, '');
    const res = await fetch(`${base}/api/posts/${encodeURIComponent(postId)}/like`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${settings.social.token}` },
    });
    if (res.ok) {
      const { post } = await res.json();
      onFeedChanged(feedPosts.map((p) => (p.id === post.id ? post : p)));
      if (viewedProfile) {
        setViewedProfile({
          ...viewedProfile,
          posts: viewedProfile.posts.map((p) => (p.id === post.id ? post : p)),
        });
      }
    }
  };

  const handleRepostPost = async (orig: SocialPost) => {
    if (!settings.social?.token) return;
    const base = settings.social.serverUrl.replace(/\/$/, '');
    const res = await fetch(`${base}/api/posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.social.token}`,
      },
      body: JSON.stringify({
        kind: 'repost',
        text: orig.text,
        track: orig.track,
        originalPostId: orig.id,
      }),
    });
    if (res.ok) {
      const { post } = await res.json();
      onFeedChanged([
        post,
        ...feedPosts.map((p) =>
          p.id === orig.id ? { ...p, repostCount: p.repostCount + 1 } : p
        ),
      ]);
      onNotify(tr('Репост опубликован в вашем профиле!'));
    }
  };

  const handleDeletePost = async (postId: string) => {
    if (!settings.social?.token) return;
    const base = settings.social.serverUrl.replace(/\/$/, '');
    const res = await fetch(`${base}/api/posts/${encodeURIComponent(postId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${settings.social.token}` },
    });
    if (res.ok) {
      onFeedChanged(feedPosts.filter((p) => p.id !== postId));
      if (viewedProfile) {
        setViewedProfile({
          ...viewedProfile,
          posts: viewedProfile.posts.filter((p) => p.id !== postId),
        });
      }
    }
  };

  const handleAddFriend = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = friendUsername.trim();
    if (!target || !settings.social?.token) return;
    setAddingFriend(true);
    try {
      const base = settings.social.serverUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/api/friends/add`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.social.token}`,
        },
        body: JSON.stringify({ username: target }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || tr('Не удалось отправить запрос'));
      onFriendsChanged(json.friends || []);
      if (json.friendRequests) onFriendRequestsChanged(json.friendRequests);
      setFriendUsername('');
      loadFeed();
      const cleanName = target.replace(/^@/, '');
      if (json.status === 'accepted') {
        onNotify(tr('Пользователь @{username} теперь в друзьях!', { username: cleanName }));
      } else if (json.status === 'already_friends') {
        onNotify(tr('@{username} уже в друзьях', { username: cleanName }));
      } else {
        onNotify(tr('Запрос на дружбу отправлен @{username}', { username: cleanName }));
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setAddingFriend(false);
    }
  };

  const handleRemoveFriend = async (friendId: string) => {
    if (!settings.social?.token) return;
    const base = settings.social.serverUrl.replace(/\/$/, '');
    const res = await fetch(`${base}/api/friends/remove`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.social.token}`,
      },
      body: JSON.stringify({ userId: friendId }),
    });
    if (res.ok) {
      const json = await res.json();
      onFriendsChanged(json.friends || []);
    }
  };

  const copyText = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const renderPostCard = (post: SocialPost) => {
    const isOwn = me?.id === post.author.id;
    const location = [post.author.city, post.author.country].filter(Boolean).join(', ');
    return (
      <article key={post.id} className="post-card">
        <div className="post-header">
          <div
            className="post-author-btn"
            onClick={() => openUserProfile(post.author.username)}
          >
            <UserAvatar user={post.author} size="md" />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <strong>{post.author.displayName}</strong>
                <span className="muted" style={{ fontSize: 12 }}>
                  @{post.author.username}
                </span>
                {post.kind === 'repost' && (
                  <span className="post-kind-tag">
                    <Repeat2 size={11} />
                    {post.repostedFrom
                      ? tr('репост от @{username}', { username: post.repostedFrom.username })
                      : tr('репост трека')}
                  </span>
                )}
              </div>
              <div className="muted" style={{ fontSize: 11.5 }}>
                {formatTimeAgo(post.createdAt)}
                {location ? ` • ${location}` : ''}
              </div>
            </div>
          </div>

          {isOwn && (
            <button
              className="icon-action-btn danger-hover"
              title={tr('Удалить пост')}
              onClick={() => handleDeletePost(post.id)}
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>

        {post.text && (
          <div className={post.kind === 'quote' ? 'post-quote-text' : 'post-comment-text'}>
            {post.kind === 'quote' ? `«${post.text}»` : post.text}
          </div>
        )}

        {post.track && (
          <div className="post-track-embed">
            {post.track.artworkUrl ? (
              <img src={post.track.artworkUrl} alt="" className="post-track-cover" />
            ) : (
              <div className="post-track-cover">
                <Music2 size={18} />
              </div>
            )}
            <div className="queue-item-meta">
              <div className="queue-item-title">{post.track.title}</div>
              <div className="queue-item-sub">
                <SourceBadge source={post.track.source} compact />
                <span className="truncate">{post.track.artist}</span>
              </div>
            </div>
            <AddToPlaylistButton
              track={post.track}
              playlists={playlists}
              onAddToPlaylist={onAddToPlaylist}
              onCreatePlaylist={onCreatePlaylist}
              size={16}
            />
            <button
              className={`icon-action-btn ${favoriteIds.has(post.track.id) ? 'fav-active' : ''}`}
              onClick={() => onToggleFavorite(post.track!)}
              title={tr('Лайкнуть трек')}
            >
              <Heart
                size={16}
                fill={favoriteIds.has(post.track.id) ? 'currentColor' : 'none'}
              />
            </button>
            <button
              className="primary-btn"
              style={{ padding: '7px 12px' }}
              onClick={() => onPlayTrack(post.track!)}
            >
              <Play size={14} />
            </button>
          </div>
        )}

        <div className="post-footer">
          <button
            className={`post-action-btn ${post.likedByMe ? 'liked' : ''}`}
            onClick={() => handleLikePost(post.id)}
          >
            <Heart size={15} fill={post.likedByMe ? 'currentColor' : 'none'} />
            <span>{post.likesCount}</span>
          </button>

          <button className="post-action-btn" onClick={() => handleRepostPost(post)}>
            <Repeat2 size={15} />
            <span>{post.repostCount > 0 ? post.repostCount : tr('Репост')}</span>
          </button>
        </div>
      </article>
    );
  };

  // --- Not logged in view ---
  if (!settings.social?.token || !me) {
    return (
      <div className="social-page">
        <div className="page-header">
          <div>
            <h1 className="page-title">{tr('Друзья, профиль и совместное прослушивание')}</h1>
            <p className="page-subtitle">
              {tr(
                'Создайте профиль SyncLine с аватаркой, баннером, цитатами, репостами треков и комнатами для совместного прослушивания.'
              )}
            </p>
          </div>
        </div>

        <div className="settings-grid">
          <form className="settings-card" onSubmit={handleAuthSubmit}>
            <div className="social-auth-tabs">
              <button
                type="button"
                className={`filter-pill ${authMode === 'register' ? 'active' : ''}`}
                onClick={() => setAuthMode('register')}
              >
                {tr('Создать аккаунт')}
              </button>
              <button
                type="button"
                className={`filter-pill ${authMode === 'login' ? 'active' : ''}`}
                onClick={() => setAuthMode('login')}
              >
                {tr('Войти')}
              </button>
              <button
                type="button"
                className={`filter-pill ${authMode === 'code' ? 'active' : ''}`}
                onClick={() => setAuthMode('code')}
              >
                {tr('По коду с телефона')}
              </button>
            </div>

            <div className="form-group">
              <label>{tr('Адрес сервера SyncLine')}</label>
              <input
                type="text"
                className="text-input"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="https://syncwave-d99a41b53d61.herokuapp.com"
              />
            </div>

            {authMode === 'code' ? (
              <div className="form-group">
                <label>{tr('6-значный код с другого устройства')}</label>
                <input
                  type="text"
                  className="text-input"
                  value={loginCodeInput}
                  onChange={(e) => setLoginCodeInput(e.target.value)}
                  placeholder={tr('например: 482-915')}
                  required
                />
              </div>
            ) : (
              <>
                <div className="form-group">
                  <label>
                    {authMode === 'login'
                      ? tr('Логин (@username) или Email')
                      : tr('Юзернейм (@username)')}
                  </label>
                  <input
                    type="text"
                    className="text-input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={
                      authMode === 'login'
                        ? tr('например: alex_music или mail@example.com')
                        : tr('например: alex_music')
                    }
                    required
                  />
                </div>

                {authMode === 'register' && (
                  <>
                    <div className="form-group">
                      <label>{tr('Имя')}</label>
                      <input
                        type="text"
                        className="text-input"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder={tr('например: Алекс')}
                      />
                    </div>
                    <div className="form-group">
                      <label>{tr('Почта (Email, необязательно)')}</label>
                      <input
                        type="email"
                        className="text-input"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder={tr('name@example.com — для входа и восстановления')}
                      />
                    </div>
                  </>
                )}

                <div className="form-group">
                  <label>{tr('Пароль')}</label>
                  <input
                    type="password"
                    className="text-input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={tr('Минимум 4 символа')}
                    required
                  />
                </div>
              </>
            )}

            <button type="submit" className="primary-btn" disabled={submittingAuth}>
              {submittingAuth ? <Loader2 size={16} className="spin" /> : <Users size={16} />}
              {authMode === 'register'
                ? tr('Создать профиль и войти')
                : authMode === 'code'
                  ? tr('Войти по коду')
                  : tr('Войти в SyncLine')}
            </button>
          </form>

          <section className="settings-card">
            <div className="settings-card-header">
              <div className="card-icon yt-glow">
                <Server size={20} />
              </div>
              <div>
                <h2>{tr('Встроенный сервер для друзей')}</h2>
                <p>
                  {tr(
                    'Запустите сервер прямо на этом ПК — друзья в вашей локальной сети, Tailscale или Radmin VPN смогут подключиться и слушать музыку вместе с вами.'
                  )}
                </p>
              </div>
            </div>

            <div className="diagnostics-box" style={{ marginTop: 0 }}>
              <div className="diag-header">
                {tr('Статус локального сервера:')}{' '}
                <span className={serverStatus?.running ? 'ok-color' : 'muted'}>
                  {serverStatus?.running ? tr('Работает (порт 43850)') : tr('Остановлен')}
                </span>
              </div>
              {serverStatus?.lanUrls && serverStatus.lanUrls.length > 0 && (
                <div className="diag-items">
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {tr('Адрес для подключения друзей:')}
                  </div>
                  {serverStatus.lanUrls.map((u) => (
                    <div key={u} className="redirect-uri-row">
                      <code>{u}</code>
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() => {
                          copyText(u);
                          onNotify(tr('Адрес сервера скопирован'));
                        }}
                      >
                        <Copy size={12} /> {tr('Копировать')}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              className="secondary-btn"
              onClick={handleStartLocalServer}
              disabled={startingServer}
            >
              {startingServer ? <Loader2 size={15} className="spin" /> : <Server size={15} />}
              {serverStatus?.running
                ? tr('Проверить локальный сервер')
                : tr('Запустить локальный сервер')}
            </button>
          </section>
        </div>
      </div>
    );
  }

  // --- Logged in Discord/Instagram-style Profile Banner ---
  const displayedUser = subTab === 'profile' && viewedProfile ? viewedProfile.user : me;
  const isViewingSelf = displayedUser.id === me.id;
  const locationText = [displayedUser.city, displayedUser.country].filter(Boolean).join(', ');

  return (
    <div className="social-page">
      {/* Discord/Instagram Profile Banner Card */}
      <div className="profile-hero-card">
        <div
          className="profile-hero-banner"
          style={{
            background: displayedUser.bannerUrl
              ? `url(${displayedUser.bannerUrl}) center/cover no-repeat`
              : displayedUser.bannerGradient &&
                  displayedUser.bannerGradient !== 'linear-gradient(135deg, #6366f1, #8b5cf6, #ec4899)'
                ? displayedUser.bannerGradient
                : '#1e1e22',
          }}
        >
          {!isViewingSelf && (
            <button
              className="banner-back-btn"
              onClick={() => {
                setViewedProfile(null);
                setSubTab('feed');
              }}
            >
              <ArrowLeft size={14} /> {tr('Назад к ленте')}
            </button>
          )}
          <div className="banner-top-actions">
            {isViewingSelf && (
              <>
                <button
                  className="banner-action-btn"
                  onClick={onToggleHideActivity}
                  title={tr('Скрывать или показывать друзьям, что вы сейчас слушаете')}
                >
                  {settings.social?.hideActivity ? <EyeOff size={14} /> : <Eye size={14} />}
                  {settings.social?.hideActivity ? tr('Активность скрыта') : tr('Активность видна')}
                </button>
                <button className="banner-action-btn" onClick={openSecurityModal}>
                  <Shield size={14} /> {tr('Безопасность и почта')}
                </button>
                <button className="banner-action-btn" onClick={() => setEditModalOpen(true)}>
                  <Edit3 size={14} /> {tr('Настроить профиль')}
                </button>
                <button
                  className="banner-action-btn danger"
                  onClick={() => {
                    const tok = settings.social?.token;
                    const srv = (
                      settings.social?.serverUrl || 'https://syncwave-d99a41b53d61.herokuapp.com'
                    ).replace(/\/$/, '');
                    if (tok) {
                      fetch(`${srv}/api/logout`, {
                        method: 'POST',
                        headers: { Authorization: `Bearer ${tok}` },
                      }).catch(() => {});
                    }
                    onLogout();
                  }}
                  title={tr('Выйти')}
                >
                  <LogOut size={14} />
                </button>
              </>
            )}
          </div>
        </div>

        <div className="profile-hero-body">
          <div className="profile-hero-avatar-offset">
            <UserAvatar user={displayedUser} size="lg" />
            <span
              className="avatar-status-dot lg"
              style={{
                background: (isViewingSelf ? wsConnected : displayedUser.online)
                  ? '#22c55e'
                  : '#64748b',
              }}
            />
          </div>

          <div className="profile-hero-meta">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 className="social-profile-name">{displayedUser.displayName}</h1>
              <span className="muted">@{displayedUser.username}</span>
              {locationText && (
                <span className="location-pill">
                  <MapPin size={12} /> {locationText}
                </span>
              )}
            </div>

            {displayedUser.bio && <p className="profile-bio-text">{displayedUser.bio}</p>}

            <div className="linked-accounts-row">
              <SourceBadge source="ytmusic" compact />
              <SourceBadge source="soundcloud" compact />
              {displayedUser.linkedServices?.spotify ? (
                <span
                  className="source-badge"
                  style={{
                    color: SOURCE_META.spotify.color,
                    backgroundColor: SOURCE_META.spotify.bg,
                    borderColor: `${SOURCE_META.spotify.color}40`,
                  }}
                >
                  <span className="source-dot" style={{ background: SOURCE_META.spotify.color }} />
                  Spotify
                  {displayedUser.linkedServices.spotifyName
                    ? ` (${displayedUser.linkedServices.spotifyName})`
                    : ''}
                </span>
              ) : isViewingSelf ? (
                <button className="mini-btn" onClick={onGoToSettings}>
                  {tr('+ Привязать Spotify')}
                </button>
              ) : null}

              <span className="profile-stats-inline">
                <strong>{displayedUser.friendsCount ?? friends.length}</strong> {tr('друзей')} •{' '}
                <strong>{displayedUser.likedTracksCount ?? favoriteIds.size}</strong> {tr('лайков треков')}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="filter-pills">
        <button
          className={`filter-pill ${subTab === 'feed' ? 'active' : ''}`}
          onClick={() => {
            setViewedProfile(null);
            setSubTab('feed');
            loadFeed();
          }}
        >
          <Quote size={14} /> {tr('Профиль и лента')}
        </button>
        <button
          className={`filter-pill ${subTab === 'rooms' ? 'active' : ''}`}
          onClick={() => {
            setViewedProfile(null);
            setSubTab('rooms');
          }}
        >
          <Headphones size={14} /> {tr('Друзья и комнаты')} ({friends.length})
          {friendRequests.incoming.length > 0 && (
            <span
              style={{
                marginLeft: 6,
                minWidth: 18,
                height: 18,
                padding: '0 5px',
                borderRadius: 999,
                background: '#dc2626',
                color: '#fff',
                fontSize: 11,
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 0 10px rgba(220, 38, 38, 0.65)',
              }}
            >
              {friendRequests.incoming.length}
            </span>
          )}
        </button>
        <button
          className={`filter-pill ${subTab === 'discover' ? 'active' : ''}`}
          onClick={() => {
            setViewedProfile(null);
            setSubTab('discover');
            searchPeople(peopleQuery);
          }}
        >
          <Search size={14} /> {tr('Поиск людей')}
        </button>
      </div>

      {/* TAB 1: MUSIC SOCIAL FEED (QUOTES + REPOSTS) + RIGHT LIKES SIDEBAR */}
      {subTab === 'feed' && (
        <div className="feed-split-layout">
          <div className="feed-layout feed-main-col">
            <form className="quote-composer-card" onSubmit={handlePublishQuote}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <UserAvatar user={me} size="sm" />
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <textarea
                    className="quote-textarea"
                    rows={2}
                    placeholder={tr('Поделитесь цитатой из песни или мыслью...')}
                    value={quoteText}
                    onChange={(e) => setQuoteText(e.target.value)}
                    maxLength={400}
                  />

                  {attachCurrentTrack && currentTrack && (
                    <div className="attached-track-chip">
                      <Music2 size={13} />
                      <span className="truncate">
                        {tr('Прикреплён трек:')} <strong>{currentTrack.artist} — {currentTrack.title}</strong>
                      </span>
                      <button
                        type="button"
                        className="icon-action-btn"
                        onClick={() => setAttachCurrentTrack(false)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  )}

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    {currentTrack ? (
                      <button
                        type="button"
                        className={`mini-btn ${attachCurrentTrack ? 'active-chip' : ''}`}
                        onClick={() => setAttachCurrentTrack((v) => !v)}
                      >
                        <Music2 size={13} />
                        {attachCurrentTrack ? tr('Трек прикреплён') : tr('Прикрепить текущий трек')}
                      </button>
                    ) : (
                      <span className="muted" style={{ fontSize: 12 }}>
                        {tr('Включите трек, чтобы прикрепить его к цитате')}
                      </span>
                    )}

                    <button
                      type="submit"
                      className="primary-btn"
                      disabled={postingQuote || !quoteText.trim()}
                    >
                      {postingQuote ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                      {tr('Опубликовать')}
                    </button>
                  </div>
                </div>
              </div>
            </form>

            {feedPosts.length === 0 ? (
              <div className="empty-state">
                <Quote size={36} style={{ opacity: 0.35, marginBottom: 10 }} />
                <h3>{tr('Лента пока пуста')}</h3>
                <p>
                  {tr('Опубликуйте первую цитату выше, сделайте репост любимого трека или добавьте друзей')}
                </p>
              </div>
            ) : (
              <div className="posts-list">{feedPosts.map(renderPostCard)}</div>
            )}
          </div>

          {/* Right Sidebar: Likes, Recent & Friends */}
          <aside className="feed-side-panel">
            <div className="feed-side-tabs">
              <button
                type="button"
                className={`feed-side-tab ${feedSideTab === 'likes' ? 'active' : ''}`}
                onClick={() => setFeedSideTab('likes')}
              >
                <Heart size={13} />
                <span>{tr('Лайки')}</span>
                <span className="feed-side-count">{favorites.length}</span>
              </button>
              <button
                type="button"
                className={`feed-side-tab ${feedSideTab === 'recent' ? 'active' : ''}`}
                onClick={() => setFeedSideTab('recent')}
              >
                <Music2 size={13} />
                <span>{tr('Недавние')}</span>
              </button>
              <button
                type="button"
                className={`feed-side-tab ${feedSideTab === 'friends' ? 'active' : ''}`}
                onClick={() => setFeedSideTab('friends')}
              >
                <Users size={13} />
                <span>{tr('Друзья')}</span>
                <span className="feed-side-count">{friends.length}</span>
              </button>
            </div>

            {feedSideTab === 'likes' && (
              <div className="feed-side-list">
                {favorites.length === 0 ? (
                  <div className="feed-side-empty">
                    {tr('Лайкнутые треки появятся здесь')}
                  </div>
                ) : (
                  favorites.slice(0, 14).map((t) => (
                    <div
                      key={`side_like_${t.id}`}
                      role="button"
                      tabIndex={0}
                      className={`feed-side-track ${currentTrack?.id === t.id ? 'active' : ''}`}
                      onClick={() => onPlayTrack(t)}
                    >
                      {t.artworkUrl ? (
                        <img src={t.artworkUrl} alt="" className="feed-side-cover" />
                      ) : (
                        <div className="feed-side-cover">
                          <Music2 size={14} />
                        </div>
                      )}
                      <div className="feed-side-meta">
                        <div className="feed-side-title">{t.title}</div>
                        <div className="feed-side-sub">{t.artist}</div>
                      </div>
                      <AddToPlaylistButton
                        track={t}
                        playlists={playlists}
                        onAddToPlaylist={onAddToPlaylist}
                        onCreatePlaylist={onCreatePlaylist}
                        size={14}
                      />
                      <Play size={13} className="feed-side-play-icon" />
                    </div>
                  ))
                )}
              </div>
            )}

            {feedSideTab === 'recent' && (
              <div className="feed-side-list">
                {recentTracks.length === 0 ? (
                  <div className="feed-side-empty">
                    {tr('История прослушиваний пока пуста')}
                  </div>
                ) : (
                  recentTracks.slice(0, 14).map((t) => (
                    <div
                      key={`side_rec_${t.id}`}
                      role="button"
                      tabIndex={0}
                      className={`feed-side-track ${currentTrack?.id === t.id ? 'active' : ''}`}
                      onClick={() => onPlayTrack(t)}
                    >
                      {t.artworkUrl ? (
                        <img src={t.artworkUrl} alt="" className="feed-side-cover" />
                      ) : (
                        <div className="feed-side-cover">
                          <Music2 size={14} />
                        </div>
                      )}
                      <div className="feed-side-meta">
                        <div className="feed-side-title">{t.title}</div>
                        <div className="feed-side-sub">{t.artist}</div>
                      </div>
                      <AddToPlaylistButton
                        track={t}
                        playlists={playlists}
                        onAddToPlaylist={onAddToPlaylist}
                        onCreatePlaylist={onCreatePlaylist}
                        size={14}
                      />
                      <Play size={13} className="feed-side-play-icon" />
                    </div>
                  ))
                )}
              </div>
            )}

            {feedSideTab === 'friends' && (
              <div className="feed-side-list">
                {friends.length === 0 ? (
                  <div className="feed-side-empty">
                    {tr('Пока нет друзей — найдите людей во вкладке «Поиск людей»')}
                  </div>
                ) : (
                  friends.map((f) => (
                    <div key={`side_fr_${f.id}`} className="feed-side-track">
                      <UserAvatar user={f} size="sm" />
                      <div className="feed-side-meta">
                        <div className="feed-side-title">{f.displayName}</div>
                        <div className="feed-side-sub">
                          {f.nowPlaying?.track
                            ? `${f.nowPlaying.track.artist} — ${f.nowPlaying.track.title}`
                            : f.online
                              ? tr('В сети')
                              : `@${f.username}`}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </aside>
        </div>
      )}

      {/* TAB 2: CO-LISTENING ROOMS & FRIENDS */}
      {subTab === 'rooms' && (
        <>
          {activeRoom ? (
            <section className="room-panel">
              <div className="room-panel-header">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span className="online-pill online">
                      <Headphones size={12} /> {tr('Совместная комната')}
                    </span>
                    <h2 style={{ margin: 0, fontSize: 18 }}>{activeRoom.name}</h2>
                  </div>
                  <div className="redirect-uri-row" style={{ marginTop: 8 }}>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {tr('Код комнаты:')}
                    </span>
                    <code>{activeRoom.code}</code>
                    <button className="mini-btn" onClick={() => copyText(activeRoom.code)}>
                      {copiedCode ? <Check size={12} /> : <Copy size={12} />}
                      {copiedCode ? tr('Скопировано') : tr('Копировать')}
                    </button>
                  </div>
                </div>

                <button className="danger-btn" onClick={onLeaveRoom}>
                  <X size={15} /> {tr('Выйти из комнаты')}
                </button>
              </div>

              <div className="room-members-bar">
                {activeRoom.members.map((m) => (
                  <div
                    key={m.id}
                    className="room-member-pill"
                    style={{ cursor: 'pointer' }}
                    onClick={() => openUserProfile(m.username)}
                  >
                    <UserAvatar user={m} size="sm" />
                    <span>{m.displayName}</span>
                    {m.id === activeRoom.hostId && <span className="muted">{tr('(хост)')}</span>}
                  </div>
                ))}
              </div>

              <div className="room-body-grid">
                <div className="room-col">
                  <div className="room-col-title">
                    <Music2 size={15} /> {tr('Сейчас играет для всех')}
                  </div>
                  {activeRoom.track ? (
                    <div className="friend-now-playing" style={{ marginBottom: 14 }}>
                      {activeRoom.track.artworkUrl ? (
                        <img src={activeRoom.track.artworkUrl} alt="" className="queue-item-cover" />
                      ) : (
                        <div className="queue-item-cover" />
                      )}
                      <div className="queue-item-meta">
                        <div className="queue-item-title">{activeRoom.track.title}</div>
                        <div className="queue-item-sub">
                          <SourceBadge source={activeRoom.track.source} compact />
                          <span className="truncate">{activeRoom.track.artist}</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="muted" style={{ fontSize: 13 }}>
                      {tr('Включите любой трек в поиске или миксах — он сразу заиграет у всех в комнате!')}
                    </p>
                  )}

                  <div className="room-col-title">
                    {tr('Общая очередь комнаты ({n})', { n: activeRoom.queue.length })}
                  </div>
                  <div className="room-queue-list">
                    {activeRoom.queue.length === 0 ? (
                      <div className="muted" style={{ fontSize: 12.5 }}>
                        {tr('Очередь комнаты пуста.')}
                      </div>
                    ) : (
                      activeRoom.queue.map((t, i) => (
                        <div
                          key={`${t.id}_${i}`}
                          className={`queue-item ${activeRoom.track?.id === t.id ? 'active' : ''}`}
                          onClick={() => onRoomPlayTrack(t)}
                        >
                          {t.artworkUrl ? (
                            <img src={t.artworkUrl} alt="" className="queue-item-cover" />
                          ) : (
                            <div className="queue-item-cover" />
                          )}
                          <div className="queue-item-meta">
                            <div className="queue-item-title">{t.title}</div>
                            <div className="queue-item-sub">
                              <span
                                className="source-dot"
                                style={{ background: SOURCE_META[t.source].color }}
                              />
                              <span className="truncate">{t.artist}</span>
                            </div>
                          </div>
                          <Play size={14} />
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="room-col">
                  <div className="room-col-title">
                    <MessageCircle size={15} /> {tr('Чат комнаты')}
                  </div>
                  <div className="room-chat-messages">
                    {activeRoom.messages.map((m) => (
                      <div
                        key={m.id}
                        className={`chat-msg ${m.userId === 'system' ? 'system' : ''}`}
                      >
                        {m.userId !== 'system' && (
                          <strong style={{ color: m.avatarColor || '#a5b4fc' }}>
                            {m.username}:{' '}
                          </strong>
                        )}
                        <span>{m.text}</span>
                      </div>
                    ))}
                  </div>
                  <div className="chat-reactions-row">
                    {['🔥', '❤️', '🎵', '🤘', '👏'].map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        className="mini-btn"
                        onClick={() => onRoomSendChat(emoji)}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                  <form
                    className="chat-input-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!chatInput.trim()) return;
                      onRoomSendChat(chatInput.trim());
                      setChatInput('');
                    }}
                  >
                    <input
                      type="text"
                      className="text-input"
                      placeholder={tr('Написать в комнату...')}
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                    />
                    <button type="submit" className="primary-btn">
                      <Send size={15} />
                    </button>
                  </form>
                </div>
              </div>
            </section>
          ) : (
            <section className="room-launcher-bar">
              <div style={{ display: 'flex', gap: 8, flex: 1, minWidth: 240 }}>
                <input
                  type="text"
                  className="text-input"
                  placeholder={tr('Название комнаты (необязательно)')}
                  value={roomNameInput}
                  onChange={(e) => setRoomNameInput(e.target.value)}
                />
                <button
                  className="primary-btn"
                  onClick={() => {
                    onCreateRoom(roomNameInput.trim() || tr('Комната {name}', { name: me.displayName }));
                    setRoomNameInput('');
                  }}
                >
                  <Plus size={16} /> {tr('Создать комнату')}
                </button>
              </div>

              <form
                style={{ display: 'flex', gap: 8 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (joinCode.trim()) {
                    onJoinRoom(joinCode.trim());
                    setJoinCode('');
                  }
                }}
              >
                <input
                  type="text"
                  className="text-input"
                  style={{ width: 170 }}
                  placeholder={tr('Код SYNC-XXXX')}
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                />
                <button type="submit" className="secondary-btn">
                  {tr('Войти по коду')}
                </button>
              </form>
            </section>
          )}

          {(friendRequests.incoming.length > 0 || friendRequests.outgoing.length > 0) && (
            <section className="settings-card">
              {friendRequests.incoming.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <h2 style={{ margin: 0, fontSize: 16, color: '#fca5a5' }}>
                    {tr('Входящие запросы в друзья ({n})', { n: friendRequests.incoming.length })}
                  </h2>
                  <div className="friends-grid">
                    {friendRequests.incoming.map((u) => (
                      <div key={`inc_${u.id}`} className="friend-card">
                        <div
                          className="friend-card-top"
                          style={{ cursor: 'pointer' }}
                          onClick={() => openUserProfile(u.username)}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 11, flex: 1, minWidth: 0 }}>
                            <UserAvatar user={u} size="md" />
                            <div style={{ minWidth: 0 }}>
                              <div className="truncate" style={{ fontWeight: 700, fontSize: 14 }}>
                                {u.displayName}
                              </div>
                              <div className="muted truncate" style={{ fontSize: 12 }}>
                                @{u.username}
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="friend-card-actions" style={{ marginTop: 8 }}>
                          <button
                            className="primary-btn"
                            style={{ flex: 1, justifyContent: 'center', padding: '7px 10px' }}
                            onClick={() => handleAcceptFriendRequest(u.id)}
                          >
                            <Check size={14} /> {tr('Принять')}
                          </button>
                          <button
                            className="secondary-btn"
                            style={{ padding: '7px 12px' }}
                            onClick={() => handleDeclineFriendRequest(u.id, false)}
                          >
                            <X size={14} /> {tr('Отклонить')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {friendRequests.outgoing.length > 0 && (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    marginTop: friendRequests.incoming.length > 0 ? 14 : 0,
                  }}
                >
                  <h3 style={{ margin: 0, fontSize: 14, color: 'var(--text-muted)' }}>
                    {tr('Исходящие запросы ({n})', { n: friendRequests.outgoing.length })}
                  </h3>
                  <div className="friends-grid">
                    {friendRequests.outgoing.map((u) => (
                      <div key={`out_${u.id}`} className="friend-card">
                        <div className="friend-card-top">
                          <div
                            style={{ display: 'flex', alignItems: 'center', gap: 11, flex: 1, minWidth: 0, cursor: 'pointer' }}
                            onClick={() => openUserProfile(u.username)}
                          >
                            <UserAvatar user={u} size="md" />
                            <div style={{ minWidth: 0 }}>
                              <div className="truncate" style={{ fontWeight: 600, fontSize: 14 }}>
                                {u.displayName}
                              </div>
                              <div className="muted truncate" style={{ fontSize: 12 }}>
                                {tr('Ожидает подтверждения')} • @{u.username}
                              </div>
                            </div>
                          </div>
                          <button
                            className="secondary-btn"
                            style={{ padding: '6px 10px', fontSize: 12 }}
                            onClick={() => handleDeclineFriendRequest(u.id, true)}
                          >
                            {tr('Отменить')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          <section className="settings-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <h2 style={{ margin: '0 0 4px', fontSize: 17 }}>
                  {tr('Друзья — кто что сейчас слушает ({n})', { n: friends.length })}
                </h2>
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  {tr('Нажмите на друга, чтобы открыть его профиль, или «Слушать тоже» для синхронизации')}
                </p>
              </div>

              <form onSubmit={handleAddFriend} style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  className="text-input"
                  style={{ width: 210 }}
                  placeholder={tr('Добавить друга (@логин)')}
                  value={friendUsername}
                  onChange={(e) => setFriendUsername(e.target.value)}
                />
                <button type="submit" className="primary-btn" disabled={addingFriend}>
                  <UserPlus size={15} /> {tr('Добавить')}
                </button>
              </form>
            </div>

            {friends.length === 0 ? (
              <div className="empty-state" style={{ padding: '24px 16px' }}>
                <Users size={34} style={{ opacity: 0.4, marginBottom: 8 }} />
                <p>{tr('Добавьте друга по юзернейму сверху, чтобы видеть его треки и цитаты.')}</p>
              </div>
            ) : (
              <div className="friends-grid">
                {friends.map((fr) => (
                  <div key={fr.id} className="friend-card">
                    <div className="friend-card-top">
                      <div
                        style={{ display: 'flex', alignItems: 'center', gap: 11, flex: 1, minWidth: 0, cursor: 'pointer' }}
                        onClick={() => openUserProfile(fr.username)}
                      >
                        <div style={{ position: 'relative' }}>
                          <UserAvatar user={fr} size="md" />
                          <span
                            className="avatar-status-dot"
                            style={{ background: fr.online ? '#22c55e' : '#64748b' }}
                          />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="truncate" style={{ fontWeight: 700, fontSize: 14.5 }}>
                            {fr.displayName}
                          </div>
                          <div className="muted truncate" style={{ fontSize: 12 }}>
                            @{fr.username}
                            {fr.city ? ` • ${fr.city}` : ''}
                          </div>
                        </div>
                      </div>
                      <button
                        className="icon-action-btn danger-hover"
                        title={tr('Удалить из друзей')}
                        onClick={() => handleRemoveFriend(fr.id)}
                      >
                        <X size={15} />
                      </button>
                    </div>

                    {fr.online && fr.nowPlaying?.track ? (
                      <div className="friend-now-playing">
                        {fr.nowPlaying.track.artworkUrl ? (
                          <img
                            src={fr.nowPlaying.track.artworkUrl}
                            alt=""
                            className="queue-item-cover"
                          />
                        ) : (
                          <div className="queue-item-cover" />
                        )}
                        <div className="queue-item-meta">
                          <div className="queue-item-title">{fr.nowPlaying.track.title}</div>
                          <div className="queue-item-sub">
                            <SourceBadge source={fr.nowPlaying.track.source} compact />
                            <span className="truncate">{fr.nowPlaying.track.artist}</span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="friend-idle-box">
                        {fr.online ? tr('Сейчас ничего не играет') : tr('Офлайн')}
                      </div>
                    )}

                    <div className="friend-card-actions">
                      <button
                        className="secondary-btn"
                        style={{ position: 'relative' }}
                        onClick={() => openDmWithFriend(fr)}
                      >
                        <MessageCircle size={15} /> {tr('Чат')}
                        {(unreadDmCounts[fr.id] || 0) > 0 && (
                          <span
                            style={{
                              minWidth: 18,
                              height: 18,
                              padding: '0 5px',
                              borderRadius: 999,
                              background: '#dc2626',
                              color: '#fff',
                              fontSize: 10.5,
                              fontWeight: 800,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            {unreadDmCounts[fr.id]}
                          </span>
                        )}
                      </button>

                      {fr.online && (fr.nowPlaying?.track || fr.roomId) && (
                        <button
                          className="primary-btn"
                          style={{ flex: 1, justifyContent: 'center' }}
                          onClick={() => onListenAlong(fr.id)}
                        >
                          <Headphones size={15} />
                          {fr.roomId ? tr('В комнату') : tr('Слушать тоже')}
                        </button>
                      )}

                      {activeRoom && fr.online && fr.roomId !== activeRoom.code && (
                        <button
                          className="secondary-btn"
                          onClick={() => {
                            onInviteFriend(fr.id);
                            onNotify(tr('Приглашение отправлено @{username}', { username: fr.username }));
                          }}
                        >
                          {tr('Пригласить')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {/* TAB 2.5: SEARCH OTHER ACCOUNTS */}
      {subTab === 'discover' && (
        <section className="settings-card">
          <div>
            <h2 style={{ margin: '0 0 4px', fontSize: 17 }}>{tr('Поиск пользователей SyncLine')}</h2>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              {tr('Ищите аккаунты по имени, @юзернейму, городу или стране — открывайте профили и добавляйте в друзья')}
            </p>
          </div>

          <form
            className="search-form"
            onSubmit={(e) => {
              e.preventDefault();
              searchPeople(peopleQuery);
            }}
          >
            <div className="search-input-wrap">
              <Search size={16} className="search-icon" />
              <input
                type="text"
                className="search-input"
                placeholder={tr('Имя, @username, город или страна...')}
                value={peopleQuery}
                onChange={(e) => {
                  setPeopleQuery(e.target.value);
                  searchPeople(e.target.value);
                }}
              />
            </div>
            <button type="submit" className="primary-btn" disabled={searchingPeople}>
              {searchingPeople ? <Loader2 size={15} className="spin" /> : <Search size={15} />}
              {tr('Найти')}
            </button>
          </form>

          {searchingPeople ? (
            <div className="empty-state" style={{ padding: 28 }}>
              <Loader2 size={26} className="spin" />
            </div>
          ) : foundUsers.length === 0 ? (
            <div className="empty-state" style={{ padding: 28 }}>
              <Users size={34} style={{ opacity: 0.4, marginBottom: 8 }} />
              <p>
                {peopleQuery
                  ? tr('По запросу «{q}» пользователей не найдено', { q: peopleQuery })
                  : tr(
                      'На этом сервере пока нет других зарегистрированных аккаунтов. Пригласите друзей подключиться к вашему серверу!'
                    )}
              </p>
            </div>
          ) : (
            <div className="friends-grid">
              {foundUsers.map((u) => {
                const alreadyFriend = friends.some((f) => f.id === u.id);
                const reqSent = friendRequests.outgoing.some((r) => r.id === u.id);
                const reqReceived = friendRequests.incoming.some((r) => r.id === u.id);
                const loc = [u.city, u.country].filter(Boolean).join(', ');
                return (
                  <div key={u.id} className="discover-user-card">
                    <div
                      className="discover-user-banner"
                      style={{
                        background: u.bannerUrl
                          ? `url(${u.bannerUrl}) center/cover no-repeat`
                          : u.bannerGradient &&
                              u.bannerGradient !== 'linear-gradient(135deg, #6366f1, #8b5cf6, #ec4899)'
                            ? u.bannerGradient
                            : '#1e1e22',
                      }}
                    />
                    <div className="discover-user-body">
                      <div
                        className="discover-user-avatar"
                        onClick={() => openUserProfile(u.username)}
                      >
                        <UserAvatar user={u} size="md" />
                      </div>
                      <div
                        style={{ cursor: 'pointer' }}
                        onClick={() => openUserProfile(u.username)}
                      >
                        <div className="truncate" style={{ fontWeight: 700, fontSize: 15 }}>
                          {u.displayName}
                        </div>
                        <div className="muted truncate" style={{ fontSize: 12 }}>
                          @{u.username}
                          {loc ? ` • ${loc}` : ''}
                        </div>
                      </div>
                      {u.bio && (
                        <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                          {u.bio}
                        </div>
                      )}
                      <div className="friend-card-actions" style={{ marginTop: 10 }}>
                        <button
                          className="secondary-btn"
                          style={{ flex: 1, justifyContent: 'center', padding: '7px 10px' }}
                          onClick={() => openUserProfile(u.username)}
                        >
                          {tr('Профиль')}
                        </button>
                        {alreadyFriend ? (
                          <span className="online-pill online">{tr('В друзьях')}</span>
                        ) : reqReceived ? (
                          <button
                            className="primary-btn"
                            style={{ padding: '7px 12px' }}
                            onClick={() => handleAcceptFriendRequest(u.id)}
                          >
                            <Check size={14} /> {tr('Принять')}
                          </button>
                        ) : reqSent ? (
                          <button
                            className="secondary-btn"
                            style={{ padding: '7px 12px' }}
                            onClick={() => handleDeclineFriendRequest(u.id, true)}
                          >
                            {tr('Отправлен')}
                          </button>
                        ) : (
                          <button
                            className="primary-btn"
                            style={{ padding: '7px 12px' }}
                            disabled={addingFriend}
                            onClick={() => addFriendByUsername(u.username)}
                          >
                            <UserPlus size={14} /> {tr('Запрос')}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: PROFILE WALL (POSTS + LIKED TRACKS) */}
      {subTab === 'profile' && (
        <div>
          {loadingProfile ? (
            <div className="empty-state">
              <Loader2 size={28} className="spin" />
            </div>
          ) : viewedProfile ? (
            <>
              <div className="filter-pills" style={{ marginBottom: 14 }}>
                <button
                  className={`filter-pill ${profileSubTab === 'posts' ? 'active' : ''}`}
                  onClick={() => setProfileSubTab('posts')}
                >
                  {tr('Цитаты и репосты ({n})', { n: viewedProfile.posts.length })}
                </button>
                <button
                  className={`filter-pill ${profileSubTab === 'likes' ? 'active' : ''}`}
                  onClick={() => setProfileSubTab('likes')}
                >
                  {tr('Лайкнутые треки ({n})', { n: viewedProfile.likedTracks.length })}
                </button>
              </div>

              {profileSubTab === 'posts' ? (
                viewedProfile.posts.length === 0 ? (
                  <div className="empty-state">{tr('Пока нет цитат и репостов')}</div>
                ) : (
                  <div className="posts-list">{viewedProfile.posts.map(renderPostCard)}</div>
                )
              ) : viewedProfile.likedTracks.length === 0 ? (
                <div className="empty-state">{tr('Пока нет лайкнутых треков')}</div>
              ) : (
                <div className="posts-list">
                  {viewedProfile.likedTracks.map((t) => (
                    <div key={t.id} className="post-track-embed">
                      {t.artworkUrl ? (
                        <img src={t.artworkUrl} alt="" className="post-track-cover" />
                      ) : (
                        <div className="post-track-cover">
                          <Music2 size={18} />
                        </div>
                      )}
                      <div className="queue-item-meta">
                        <div className="queue-item-title">{t.title}</div>
                        <div className="queue-item-sub">
                          <SourceBadge source={t.source} compact />
                          <span className="truncate">{t.artist}</span>
                        </div>
                      </div>
                      <AddToPlaylistButton
                        track={t}
                        playlists={playlists}
                        onAddToPlaylist={onAddToPlaylist}
                        onCreatePlaylist={onCreatePlaylist}
                        size={16}
                      />
                      <button
                        className="primary-btn"
                        style={{ padding: '7px 12px' }}
                        onClick={() => onPlayTrack(t)}
                      >
                        <Play size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

      {securityModalOpen && settings.social.token && (
        <div className="modal-overlay" onClick={() => setSecurityModalOpen(false)}>
          <div
            className="modal-content"
            style={{ maxWidth: 480, display: 'flex', flexDirection: 'column', gap: 16 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0, fontSize: 17, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Shield size={18} /> {tr('Безопасность, почта и вход на другом ПК')}
              </h2>
              <button className="icon-action-btn" onClick={() => setSecurityModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form
              onSubmit={handleSaveEmail}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                padding: 12,
                borderRadius: 10,
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border)',
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Mail size={14} /> {tr('Привязка почты (Email)')}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {me.email
                  ? tr('Привязана почта: {email}', { email: me.email })
                  : tr('Почта пока не привязана — с ней можно входить по email.')}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="email"
                  className="text-input"
                  value={secEmail}
                  onChange={(e) => setSecEmail(e.target.value)}
                  placeholder="name@example.com"
                />
                <button type="submit" className="primary-btn" disabled={savingEmail}>
                  {savingEmail ? <Loader2 size={14} className="spin" /> : tr('Сохранить')}
                </button>
              </div>
            </form>

            <form
              onSubmit={handleChangePassword}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                padding: 12,
                borderRadius: 10,
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border)',
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                <KeyRound size={14} /> {tr('Задать новый пароль для @{username}', { username: me.username })}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {tr('Если забыл старый пароль — задай новый прямо здесь, раз ты уже вошёл на этом ПК.')}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="password"
                  className="text-input"
                  value={secNewPassword}
                  onChange={(e) => setSecNewPassword(e.target.value)}
                  placeholder={tr('Новый пароль (от 4 символов)')}
                  minLength={4}
                  required
                />
                <button type="submit" className="primary-btn" disabled={savingPass}>
                  {savingPass ? <Loader2 size={14} className="spin" /> : tr('Обновить')}
                </button>
              </div>
            </form>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                padding: 12,
                borderRadius: 10,
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border)',
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Smartphone size={14} /> {tr('Быстрый вход на другом ПК (без пароля)')}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {tr('Создай одноразовый 6-значный код для входа в SyncLine на другом компьютере (действует 5 минут).')}
              </div>
              <button
                type="button"
                className="secondary-btn"
                onClick={handleGenerateDeviceCode}
                disabled={loadingDeviceCode}
              >
                {loadingDeviceCode ? <Loader2 size={14} className="spin" /> : <Smartphone size={14} />}
                {tr('Получить 6-значный код входа')}
              </button>
              {deviceCodeData && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 2 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 14px',
                      borderRadius: 8,
                      background: 'rgba(220,38,38,0.12)',
                      border: '1px solid rgba(220,38,38,0.35)',
                    }}
                  >
                    <span
                      style={{
                        fontFamily: 'monospace',
                        fontSize: 22,
                        fontWeight: 700,
                        letterSpacing: '0.14em',
                        color: '#fca5a5',
                      }}
                    >
                      {deviceCodeData.code}
                    </span>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => {
                        copyText(deviceCodeData.code);
                        onNotify(tr('Код скопирован'));
                      }}
                    >
                      <Copy size={12} /> {tr('Копировать')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeDmFriend && (
        <div className="modal-overlay" onClick={() => setActiveDmFriend(null)}>
          <div
            className="modal-card"
            style={{
              maxWidth: 520,
              width: '100%',
              height: 'min(620px, 84vh)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              padding: 18,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingBottom: 10,
                borderBottom: '1px solid var(--border-subtle)',
              }}
            >
              <div
                style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
                onClick={() => {
                  const uname = activeDmFriend.username;
                  setActiveDmFriend(null);
                  openUserProfile(uname);
                }}
              >
                <div style={{ position: 'relative' }}>
                  <UserAvatar user={activeDmFriend} size="md" />
                  <span
                    className="avatar-status-dot"
                    style={{ background: activeDmFriend.online ? '#22c55e' : '#64748b' }}
                  />
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{activeDmFriend.displayName}</div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    @{activeDmFriend.username} •{' '}
                    {activeDmFriend.online ? tr('В сети') : tr('Офлайн')}
                  </div>
                </div>
              </div>
              <button className="icon-action-btn" onClick={() => setActiveDmFriend(null)}>
                <X size={18} />
              </button>
            </div>

            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                padding: '4px 2px',
              }}
            >
              {loadingDm ? (
                <div className="empty-state" style={{ padding: 32 }}>
                  <Loader2 size={24} className="spin" />
                </div>
              ) : dmMessages.length === 0 ? (
                <div className="empty-state" style={{ padding: 36 }}>
                  <MessageCircle size={32} style={{ opacity: 0.35, marginBottom: 8 }} />
                  <p style={{ margin: 0 }}>{tr('Пока нет сообщений — напишите первым!')}</p>
                </div>
              ) : (
                dmMessages.map((m) => {
                  const isMine = m.senderId === me.id;
                  return (
                    <div
                      key={m.id}
                      style={{
                        alignSelf: isMine ? 'flex-end' : 'flex-start',
                        maxWidth: '82%',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        padding: '9px 13px',
                        borderRadius: isMine ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
                        background: isMine ? 'rgba(220, 38, 38, 0.22)' : 'var(--bg-elevated)',
                        border: isMine
                          ? '1px solid rgba(220, 38, 38, 0.42)'
                          : '1px solid var(--border-subtle)',
                      }}
                    >
                      {m.text && (
                        <div style={{ fontSize: 13.5, lineHeight: 1.4, wordBreak: 'break-word' }}>
                          {m.text}
                        </div>
                      )}
                      {m.track && (
                        <div
                          className="post-track-embed"
                          style={{ margin: 0, padding: '6px 8px', background: 'rgba(0,0,0,0.28)' }}
                        >
                          {m.track.artworkUrl ? (
                            <img src={m.track.artworkUrl} alt="" className="queue-item-cover" />
                          ) : (
                            <div className="queue-item-cover">
                              <Music2 size={14} />
                            </div>
                          )}
                          <div className="queue-item-meta">
                            <div className="queue-item-title">{m.track.title}</div>
                            <div className="queue-item-sub">
                              <span className="truncate">{m.track.artist}</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="primary-btn"
                            style={{ padding: '6px 9px' }}
                            onClick={() => onPlayTrack(m.track!)}
                          >
                            <Play size={13} />
                          </button>
                        </div>
                      )}
                      <div
                        style={{
                          fontSize: 10.5,
                          color: 'var(--text-muted)',
                          textAlign: isMine ? 'right' : 'left',
                        }}
                      >
                        {formatTimeAgo(m.createdAt)}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={dmEndRef} />
            </div>

            <form
              onSubmit={(e) => handleSendDm(e)}
              style={{
                display: 'flex',
                gap: 8,
                paddingTop: 8,
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              {currentTrack && (
                <button
                  type="button"
                  className="secondary-btn"
                  style={{ padding: '0 11px' }}
                  disabled={sendingDm}
                  title={tr('Отправить текущий трек в чат')}
                  onClick={() => handleSendDm(undefined, currentTrack)}
                >
                  <Music2 size={15} />
                </button>
              )}
              <input
                type="text"
                className="text-input"
                style={{ flex: 1 }}
                placeholder={tr('Написать сообщение...')}
                value={dmInput}
                onChange={(e) => setDmInput(e.target.value)}
                autoFocus
              />
              <button
                type="submit"
                className="primary-btn"
                disabled={sendingDm || !dmInput.trim()}
              >
                {sendingDm ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
              </button>
            </form>
          </div>
        </div>
      )}

      {editModalOpen && settings.social.token && (
        <ProfileEditModal
          user={me}
          serverUrl={settings.social.serverUrl}
          token={settings.social.token}
          onClose={() => setEditModalOpen(false)}
          onSaved={(updated) => {
            onProfileUpdated(updated);
            if (viewedProfile && viewedProfile.user.id === updated.id) {
              setViewedProfile({ ...viewedProfile, user: updated });
            }
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
