/**
 * Home screen: 5 personal mixes (like YouTube Music "Мой микс 1-3", "Микс открытий", "Любимое").
 *
 * Variety on every refresh comes from:
 *  - weighted RANDOM sampling of seed artists from the taste profile (not always the top ones);
 *  - random YT Music mood chip for some mixes ("Вечеринка", "Редкие треки", "2010-е"...);
 *  - jittered ordering of radio results;
 *  - excluding tracks already shown on previous refreshes (rolling history);
 *  - no duplicate tracks across the 5 mixes.
 */
import { HomeMix, RadioChip, TasteProfile, TrackHistoryEntry, UnifiedPlaylist, UnifiedTrack } from './types';
import { buildRadio, normalizeKey, primaryArtistKey } from './radio';
import { searchYouTubeMusic } from './providers/ytmusic';
import { getForgottenTracksForBoost } from './nostalgia';

export interface HomeCtx {
  taste: TasteProfile;
  favorites: UnifiedTrack[];
  recent: UnifiedTrack[];
  playlists: UnifiedPlaylist[];
  shownIds: string[];
  trackHistory?: Record<string, TrackHistoryEntry>;
  getCachedMatch: (id: string) => UnifiedTrack['matchedStream'] | undefined;
}

const MIX_SIZE = 25;

const COLD_START_QUERIES = [
  'Daft Punk Get Lucky',
  'The Weeknd Blinding Lights',
  'Arctic Monkeys Do I Wanna Know',
  'Billie Eilish bad guy',
  'Кино Группа крови',
  'Dua Lipa Levitating',
  'Tame Impala The Less I Know The Better',
  'Kendrick Lamar HUMBLE',
  'Fred again Delilah',
  'Земфира Хочешь',
  'Gorillaz Feel Good Inc',
  'Lana Del Rey Summertime Sadness',
  'Travis Scott SICKO MODE',
  'Massive Attack Teardrop',
  'Монеточка Каждый раз',
];

const MIX_DEFS: { kind: HomeMix['kind']; title: string; gradient: string }[] = [
  { kind: 'personal', title: 'Мой микс 1', gradient: 'linear-gradient(135deg,#ff4d6d,#7c3aed)' },
  { kind: 'personal', title: 'Мой микс 2', gradient: 'linear-gradient(135deg,#0ea5e9,#6366f1)' },
  { kind: 'personal', title: 'Мой микс 3', gradient: 'linear-gradient(135deg,#ff6b1a,#db2777)' },
  { kind: 'discover', title: 'Микс открытий', gradient: 'linear-gradient(135deg,#1ed760,#0d9488)' },
  { kind: 'replay', title: 'Любимое и знакомое', gradient: 'linear-gradient(135deg,#f59e0b,#ef4444)' },
];

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Keep the recommender's order roughly, but shake it up a bit */
function jitter<T>(arr: T[], strength = 6): T[] {
  return arr
    .map((item, i) => ({ item, s: i + Math.random() * strength }))
    .sort((a, b) => a.s - b.s)
    .map((x) => x.item);
}

function weightedSample<T>(items: { item: T; w: number }[], n: number): T[] {
  const pool = items.filter((x) => x.w > 0);
  const out: T[] = [];
  while (out.length < n && pool.length) {
    const total = pool.reduce((s, x) => s + x.w, 0);
    let r = Math.random() * total;
    let idx = 0;
    for (; idx < pool.length - 1; idx++) {
      r -= pool[idx].w;
      if (r <= 0) break;
    }
    out.push(pool.splice(idx, 1)[0].item);
  }
  return out;
}

function interleaveAll(lists: UnifiedTrack[][]): UnifiedTrack[] {
  const out: UnifiedTrack[] = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) for (const l of lists) if (l[i]) out.push(l[i]);
  return out;
}

/** Artist -> weight + their known tracks, derived from all user signals */
function buildSeedPool(ctx: HomeCtx): { item: UnifiedTrack[]; w: number }[] {
  const byArtist = new Map<string, { tracks: UnifiedTrack[]; w: number }>();
  const add = (t: UnifiedTrack, w: number) => {
    const k = primaryArtistKey(t.artist);
    if (!k) return;
    const e = byArtist.get(k) || { tracks: [], w: 0 };
    if (!e.tracks.some((x) => x.id === t.id)) e.tracks.push(t);
    e.w += w;
    byArtist.set(k, e);
  };

  ctx.favorites.forEach((t) => add(t, 6));
  (ctx.taste.importedSeedTracks || []).forEach((t) => add(t, 10));
  ctx.recent.forEach((t, i) => add(t, i < 10 ? 3.5 : 1.8));
  ctx.playlists.forEach((pl) => pl.tracks.slice(0, 80).forEach((t) => add(t, 2.5)));

  const skipped = new Set(ctx.taste.skippedIds);
  const result: { item: UnifiedTrack[]; w: number }[] = [];
  for (const [artist, e] of byArtist) {
    const plays = ctx.taste.artistPlays[artist] || 0;
    const skips = ctx.taste.artistSkips[artist] || 0;
    if (skips >= 3 && skips > plays * 2) continue; // user clearly dislikes
    const tracks = e.tracks.filter((t) => !skipped.has(t.id));
    if (!tracks.length) continue;
    result.push({ item: tracks, w: (e.w + plays * 1.5) / (1 + skips) });
  }
  return result;
}

async function coldStartSeeds(n: number): Promise<UnifiedTrack[][]> {
  const queries = shuffle(COLD_START_QUERIES).slice(0, n);
  const found = await Promise.all(
    queries.map((q) => searchYouTubeMusic(q, 1).catch(() => [] as UnifiedTrack[]))
  );
  return found.filter((f) => f.length > 0).map((f) => [f[0]]);
}

function pickSeedTrack(tracks: UnifiedTrack[]): UnifiedTrack {
  return tracks[Math.floor(Math.random() * tracks.length)];
}

function topArtists(tracks: UnifiedTrack[], n: number): string[] {
  const seen: string[] = [];
  for (const t of tracks) {
    const name = t.artist.split(/,| и | & /)[0].trim();
    if (name && !seen.some((s) => normalizeKey(s) === normalizeKey(name))) seen.push(name);
    if (seen.length >= n) break;
  }
  return seen;
}

function covers(tracks: UnifiedTrack[]): string[] {
  const out: string[] = [];
  for (const t of tracks) {
    if (t.artworkUrl && !out.includes(t.artworkUrl)) out.push(t.artworkUrl);
    if (out.length >= 4) break;
  }
  return out;
}

export async function generateHomeMixes(
  ctx: HomeCtx,
  current: HomeMix[] = [],
  onlyIndex?: number
): Promise<HomeMix[]> {
  const radioCtx = {
    taste: ctx.taste,
    favorites: ctx.favorites,
    recent: ctx.recent,
  };

  const radio = async (seed: UnifiedTrack, opts: { chip?: RadioChip; crossMix?: boolean } = {}) =>
    buildRadio(
      { seed, chip: opts.chip, crossMix: opts.crossMix ?? false },
      { ...radioCtx, cachedMatch: ctx.getCachedMatch(seed.id) }
    ).catch(() => ({ tracks: [] as UnifiedTrack[], chips: [] as RadioChip[] }));

  /** Radio of a seed, sometimes re-flavoured with a random mood chip */
  const flavouredRadio = async (
    seed: UnifiedTrack,
    chipChance: number,
    chipFilter?: RegExp,
    crossMix?: boolean
  ) => {
    const base = await radio(seed, { crossMix });
    const options = base.chips.filter((c) => (chipFilter ? chipFilter.test(c.label) : c.label !== 'Все'));
    if (options.length && Math.random() < chipChance) {
      const chip = options[Math.floor(Math.random() * options.length)];
      const flavoured = await radio(seed, { chip, crossMix });
      if (flavoured.tracks.length >= 8) return { tracks: flavoured.tracks, mood: chip.label };
    }
    return { tracks: base.tracks, mood: undefined as string | undefined };
  };

  // ---- Seeds ----
  const pool = buildSeedPool(ctx);
  const isColdStart = pool.length === 0;
  let seedGroups: UnifiedTrack[][] = pool.length > 0 ? weightedSample(pool, Math.min(9, pool.length)) : [];
  if (seedGroups.length === 0) {
    seedGroups = await coldStartSeeds(9);
  }
  const seedAt = (i: number) => (seedGroups.length ? pickSeedTrack(seedGroups[i % seedGroups.length]) : undefined);

  const knownArtists = new Set<string>([
    ...ctx.favorites.map((t) => primaryArtistKey(t.artist)),
    ...ctx.recent.map((t) => primaryArtistKey(t.artist)),
    ...(ctx.taste.importedSeedTracks || []).map((t) => primaryArtistKey(t.artist)),
    ...Object.keys(ctx.taste.artistPlays),
  ]);

  // Exclusions: tracks shown before + tracks in the mixes that we keep
  const shown = new Set(ctx.shownIds);
  const used = new Set<string>();
  current.forEach((m, i) => {
    if (onlyIndex !== undefined && i !== onlyIndex) m.tracks.forEach((t) => used.add(t.id));
  });

  const takeFresh = (candidates: UnifiedTrack[], n: number, allowShown = false): UnifiedTrack[] => {
    const out: UnifiedTrack[] = [];
    const keys = new Set<string>();
    const tryAdd = (t: UnifiedTrack, ignoreShown: boolean) => {
      const k = `${primaryArtistKey(t.artist)}|${normalizeKey(t.title)}`;
      if (used.has(t.id) || keys.has(k)) return;
      if (!ignoreShown && shown.has(t.id)) return;
      out.push(t);
      keys.add(k);
    };
    for (const t of candidates) {
      if (out.length >= n) break;
      tryAdd(t, allowShown);
    }
    // not enough fresh tracks? backfill with previously shown ones
    for (const t of candidates) {
      if (out.length >= n) break;
      tryAdd(t, true);
    }
    out.forEach((t) => used.add(t.id));
    return out;
  };

  const buildOne = async (index: number): Promise<HomeMix | null> => {
    const def = MIX_DEFS[index];
    const now = Date.now();
    let tracks: UnifiedTrack[] = [];
    let subtitle = '';
    let seedArtists: string[] = [];

    if (def.kind === 'personal') {
      const seeds = [seedAt(index * 2), seedAt(index * 2 + 1)].filter(Boolean) as UnifiedTrack[];
      const radios = await Promise.all(
        seeds.map((s) =>
          flavouredRadio(s, 0, undefined, index === 2 || s.source === 'soundcloud')
        )
      );
      // Anchor personal mixes with a few real tracks from the user's tuned profile / favorites
      const anchorPool = shuffle(
        [...(ctx.taste.importedSeedTracks || []), ...ctx.favorites].filter(
          (t) => !ctx.taste.skippedIds.includes(t.id)
        )
      ).slice(0, 6);
      const radioTracks = interleaveAll(radios.map((r) => jitter(r.tracks, 4)));
      const combined = interleaveAll([radioTracks, anchorPool]);
      tracks = takeFresh(combined, MIX_SIZE);
      seedArtists = seeds.map((s) => s.artist.split(/,| и | & /)[0].trim());
      subtitle = `${topArtists(tracks, 3).join(', ')} и другие`;
      if (index === 2) subtitle = `YT Music + SoundCloud • ${subtitle}`;
    } else if (def.kind === 'discover') {
      const seeds = [seedAt(6), seedAt(7)].filter(Boolean) as UnifiedTrack[];
      const radios = await Promise.all(
        seeds.map((s) => flavouredRadio(s, 0.4, /редк|рекоменд|rare|deep|recommend/i, true))
      );
      // Discover = artists you have NOT listened to yet
      const fresh = interleaveAll(radios.map((r) => jitter(r.tracks, 8))).filter(
        (t) => !knownArtists.has(primaryArtistKey(t.artist))
      );
      tracks = takeFresh(fresh.length >= 8 ? fresh : interleaveAll(radios.map((r) => jitter(r.tracks, 8))), MIX_SIZE);
      seedArtists = seeds.map((s) => s.artist);
      subtitle = `Новые для вас исполнители: ${topArtists(tracks, 3).join(', ')}`;
    } else {
      // Replay: resurfaced forgotten tracks + favourites + imported profile tracks + recent
      const forgotten = getForgottenTracksForBoost(
        {
          trackHistory: ctx.trackHistory || {},
          favorites: ctx.favorites,
          playlists: ctx.playlists,
          taste: ctx.taste,
        },
        6
      );
      const known = shuffle(
        [...ctx.favorites, ...(ctx.taste.importedSeedTracks || []), ...ctx.recent].filter(
          (t, i, arr) => arr.findIndex((x) => x.id === t.id) === i && !ctx.taste.skippedIds.includes(t.id)
        )
      );
      const seed = seedAt(8);
      const popular = seed
        ? await flavouredRadio(seed, 0, undefined, seed.source === 'soundcloud')
        : { tracks: [] };
      const knownPart = takeFresh([...forgotten, ...known], 15, true);
      const popPart = takeFresh(jitter(popular.tracks), MIX_SIZE - knownPart.length);
      // 2 familiar : 1 popular
      tracks = [];
      let a = 0;
      let b = 0;
      while (a < knownPart.length || b < popPart.length) {
        for (let k = 0; k < 2 && a < knownPart.length; k++) tracks.push(knownPart[a++]);
        if (b < popPart.length) tracks.push(popPart[b++]);
      }
      seedArtists = topArtists(knownPart, 3);
      subtitle = knownPart.length
        ? `Ваши любимые треки и хиты: ${topArtists(tracks, 3).join(', ')}`
        : `Популярное: ${topArtists(tracks, 3).join(', ')}`;
    }

    if (!tracks.length) return null;
    return {
      id: `mix_${index}`,
      kind: def.kind,
      title: def.kind === 'replay' && isColdStart ? 'Популярное сейчас' : def.title,
      subtitle: isColdStart && def.kind === 'personal' ? `${subtitle} • слушайте больше — станет точнее` : subtitle,
      gradient: def.gradient,
      seedArtists,
      coverUrls: covers(tracks),
      tracks,
      generatedAt: now,
    };
  };

  if (onlyIndex !== undefined) {
    const next = [...current];
    const rebuilt = await buildOne(onlyIndex);
    if (rebuilt) next[onlyIndex] = rebuilt;
    return next;
  }

  // Personal mixes first (they pick the best tracks), then discover, then replay
  const personal = await Promise.all([0, 1, 2].map(buildOne));
  const rest = [];
  for (const i of [3, 4]) rest.push(await buildOne(i));
  return [...personal, ...rest].filter((m): m is HomeMix => Boolean(m));
}
