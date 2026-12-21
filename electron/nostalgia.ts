/**
 * Monthly "Забытые треки / Ностальгия" algorithm:
 *
 * Roughly once a month (~30 days), inspects the user's per-track listening history
 * (and favourites/playlists), finds tracks that used to be enjoyed but haven't been
 * played in 25+ days, scores them by (days unheard × past affinity × cooldown),
 * and surfaces a dedicated throwback playlist at the top of the Home screen —
 * while also subtly bubbling a few forgotten tracks into regular mixes.
 */
import { AppStateData, NostalgiaPlaylist, TrackHistoryEntry, UnifiedTrack } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
export const MONTHLY_INTERVAL_MS = 30 * DAY_MS;
export const UNHEARD_THRESHOLD_DAYS = 25;
export const NOSTALGIA_BANNER_TTL_MS = 7 * DAY_MS;

interface ScoredForgotten {
  track: UnifiedTrack;
  daysUnheard: number;
  score: number;
}

function formatDaysRu(days: number): string {
  const d = Math.max(1, Math.round(days));
  if (d >= 30) {
    const months = Math.round(d / 30);
    if (months === 1) return 'около месяца';
    if (months >= 2 && months <= 4) return `${months} месяца`;
    return `${months} месяцев`;
  }
  return `${d} дн.`;
}

function collectCandidates(state: AppStateData, now: number): ScoredForgotten[] {
  const skipped = new Set(state.taste.skippedIds || []);
  const favIds = new Set(state.favorites.map((t) => t.id));
  const map = new Map<string, TrackHistoryEntry>();

  // 1. Real per-track play history
  for (const [id, entry] of Object.entries(state.trackHistory || {})) {
    if (!skipped.has(id)) map.set(id, entry);
  }

  // 2. Backfill favourites & playlists that were saved earlier but not yet in trackHistory
  for (const fav of state.favorites) {
    if (!map.has(fav.id) && !skipped.has(fav.id)) {
      map.set(fav.id, {
        track: fav,
        firstPlayedAt: now - 31 * DAY_MS,
        lastPlayedAt: now - 31 * DAY_MS,
        playCount: 2,
      });
    }
  }

  for (const pl of state.playlists) {
    for (const t of pl.tracks) {
      if (!map.has(t.id) && !skipped.has(t.id)) {
        const ts = pl.createdAt || now;
        map.set(t.id, {
          track: t,
          firstPlayedAt: ts,
          lastPlayedAt: ts,
          playCount: 1,
        });
      }
    }
  }

  const scored: ScoredForgotten[] = [];
  for (const entry of map.values()) {
    const daysUnheard = Math.max(0, (now - entry.lastPlayedAt) / DAY_MS);
    const daysScore = Math.min(daysUnheard, 180) * 1.4;
    const playAffinity = Math.log2(entry.playCount + 1) * 18;
    const favBonus = favIds.has(entry.track.id) ? 25 : 0;
    const recentNostalgiaPenalty =
      entry.lastNostalgiaAt && now - entry.lastNostalgiaAt < 60 * DAY_MS ? -45 : 0;

    const score = daysScore + playAffinity + favBonus + recentNostalgiaPenalty + Math.random() * 10;
    scored.push({ track: entry.track, daysUnheard, score });
  }

  return scored.sort((a, b) => b.score - a.score);
}

/**
 * Returns forgotten tracks (not heard for 25+ days) to subtly bubble up
 * inside the regular Home mixes during the monthly nostalgia window.
 */
export function getForgottenTracksForBoost(
  state: Pick<AppStateData, 'trackHistory' | 'favorites' | 'playlists' | 'taste'>,
  limit = 6,
  now = Date.now()
): UnifiedTrack[] {
  const candidates = collectCandidates(state as AppStateData, now);
  return candidates
    .filter((c) => c.daysUnheard >= UNHEARD_THRESHOLD_DAYS)
    .slice(0, limit)
    .map((c) => c.track);
}

export function buildNostalgiaPlaylist(
  state: AppStateData,
  opts: { force?: boolean; now?: number } = {}
): { playlist: NostalgiaPlaylist | null; isNewMonthlyOffer: boolean } {
  const now = opts.now ?? Date.now();
  const ns = state.nostalgia || { lastOfferedAt: 0, currentPlaylist: null };

  // If automatic check: respect dismissal and active 7-day monthly showcase
  if (!opts.force) {
    if (ns.dismissedUntil && now < ns.dismissedUntil) {
      return { playlist: null, isNewMonthlyOffer: false };
    }
    if (
      ns.currentPlaylist &&
      ns.lastOfferedAt > 0 &&
      now - ns.lastOfferedAt < NOSTALGIA_BANNER_TTL_MS
    ) {
      return { playlist: ns.currentPlaylist, isNewMonthlyOffer: false };
    }
    // Not yet time for the next monthly offer
    if (ns.lastOfferedAt > 0 && now - ns.lastOfferedAt < MONTHLY_INTERVAL_MS) {
      return { playlist: null, isNewMonthlyOffer: false };
    }
  }

  const all = collectCandidates(state, now);
  const strictOld = all.filter((c) => c.daysUnheard >= UNHEARD_THRESHOLD_DAYS);

  // Automatic monthly popup only fires when user actually has >= 3 forgotten tracks (25+ days)
  if (!opts.force && strictOld.length < 3) {
    return { playlist: null, isNewMonthlyOffer: false };
  }

  const chosen = (strictOld.length >= 3 ? strictOld : all).slice(0, 25);
  if (chosen.length === 0) {
    return { playlist: null, isNewMonthlyOffer: false };
  }

  const avgDaysUnheard = Math.round(
    chosen.reduce((sum, c) => sum + c.daysUnheard, 0) / chosen.length
  );
  const hasRealOld = strictOld.length >= 3;

  const covers: string[] = [];
  for (const c of chosen) {
    if (c.track.artworkUrl && !covers.includes(c.track.artworkUrl)) {
      covers.push(c.track.artworkUrl);
    }
    if (covers.length >= 4) break;
  }

  const topArtists = Array.from(
    new Set(chosen.map((c) => c.track.artist.split(/,| и | & /)[0].trim()).filter(Boolean))
  ).slice(0, 3);

  const subtitle = hasRealOld
    ? `Вы не слушали эти треки ${formatDaysRu(avgDaysUnheard)} • ${topArtists.join(', ')}`
    : `Самые давние треки вашей медиатеки • ${topArtists.join(', ')} (автопоказ сработает через месяц)`;

  const playlist: NostalgiaPlaylist = {
    id: 'mix_nostalgia_monthly',
    kind: 'replay',
    title: 'Давно не слушали — Ностальгия',
    subtitle,
    gradient: 'linear-gradient(135deg, #a855f7, #ec4899, #f59e0b)',
    seedArtists: topArtists,
    coverUrls: covers,
    tracks: chosen.map((c) => c.track),
    generatedAt: now,
    isMonthlyAuto: !opts.force,
    avgDaysUnheard,
  };

  return { playlist, isNewMonthlyOffer: !opts.force || hasRealOld };
}
