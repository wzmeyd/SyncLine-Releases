/**
 * UniWave recommendation engine ("Up Next" / Radio), modelled after YouTube Music:
 *
 * 1. Seed resolution — any track (Spotify / SoundCloud / YT Music) is mapped to a YT Music videoId.
 * 2. Candidate generation — YT Music's own Automix radio (`RDAMVM<videoId>` via /youtubei/v1/next),
 *    including YT Music's mood/genre chips ("Популярное", "Редкие треки", "Вечеринка", "2010-е"...),
 *    optionally mixed with SoundCloud "related tracks" (cross-service mix).
 * 3. Personal re-ranking — local taste profile (listens vs. early skips per artist, favourites).
 * 4. Filtering & diversity — dedupe against history/queue, drop skipped tracks,
 *    avoid the same artist more than twice in a row.
 */
import { RadioChip, RadioRequest, RadioResult, TasteProfile, UnifiedTrack } from './types';
import { searchYouTubeMusic } from './providers/ytmusic';
import { getSoundCloudRelated, searchSoundCloud } from './providers/soundcloud';

const YTM_HEADERS = {
  'Content-Type': 'application/json',
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Origin: 'https://music.youtube.com',
  Referer: 'https://music.youtube.com/',
};

const YTM_CONTEXT = {
  client: { clientName: 'WEB_REMIX', clientVersion: '1.20241118.01.00', hl: 'ru', gl: 'US' },
};

export function normalizeKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/feat\..*$|ft\..*$/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function primaryArtistKey(artist: string): string {
  return normalizeKey(artist.split(/,|&| и | x | feat\.| ft\./i)[0] || artist);
}

function songKey(t: UnifiedTrack): string {
  return `${primaryArtistKey(t.artist)}|${normalizeKey(t.title)}`;
}

function parseDuration(text?: string): number {
  if (!text) return 0;
  const parts = text.split(':').map((n) => parseInt(n, 10));
  if (parts.some(Number.isNaN)) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function mapPanelVideo(r: any): UnifiedTrack | null {
  if (!r?.videoId) return null;
  const title = (r.title?.runs || []).map((x: any) => x.text).join('').trim();
  if (!title) return null;

  // longBylineText: "Artist1, Artist2 • Album • 2003"
  const byline = (r.longBylineText?.runs || []).map((x: any) => x.text).join('');
  const parts = byline.split(' • ').map((p: string) => p.trim()).filter(Boolean);
  const artist = parts[0] || (r.shortBylineText?.runs || []).map((x: any) => x.text).join('') || 'YouTube Music';
  const album = parts.length >= 3 ? parts[1] : undefined;

  const thumbs = r.thumbnail?.thumbnails || [];
  const raw = thumbs.length ? thumbs[thumbs.length - 1].url : undefined;
  const artworkUrl = raw
    ? String(raw).replace(/=w\d+-h\d+[^&?]*/, '=w544-h544-l90-rj')
    : `https://i.ytimg.com/vi/${r.videoId}/hqdefault.jpg`;

  return {
    id: `ytmusic:${r.videoId}`,
    source: 'ytmusic',
    sourceId: r.videoId,
    title,
    artist,
    album,
    duration: parseDuration(r.lengthText?.runs?.[0]?.text),
    artworkUrl,
    externalUrl: `https://music.youtube.com/watch?v=${r.videoId}`,
    streamTargetUrl: `https://www.youtube.com/watch?v=${r.videoId}`,
  };
}

/** Fetch YT Music's Automix ("Радио") queue + mood chips for a videoId */
export async function fetchYtmRadio(
  videoId: string,
  chip?: RadioChip
): Promise<{ tracks: UnifiedTrack[]; chips: RadioChip[] }> {
  const body: Record<string, unknown> = {
    context: YTM_CONTEXT,
    videoId,
    playlistId: chip?.playlistId || `RDAMVM${videoId}`,
    params: chip?.params ? decodeURIComponent(chip.params) : 'wAEB',
    isAudioOnly: true,
    enablePersistentPlaylistPanel: true,
  };

  const res = await fetch('https://music.youtube.com/youtubei/v1/next?prettyPrint=false', {
    method: 'POST',
    headers: YTM_HEADERS,
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`YouTube Music radio error (${res.status})`);

  const json: any = await res.json();
  const queue =
    json?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
      ?.watchNextTabbedResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.musicQueueRenderer;

  const contents: any[] = queue?.content?.playlistPanelRenderer?.contents || [];
  const tracks: UnifiedTrack[] = [];
  for (const item of contents) {
    const r =
      item.playlistPanelVideoRenderer ||
      item.playlistPanelVideoWrapperRenderer?.primaryRenderer?.playlistPanelVideoRenderer;
    const t = mapPanelVideo(r);
    if (t) tracks.push(t);
  }

  const chipItems: any[] = queue?.subHeaderChipCloud?.chipCloudRenderer?.chips || [];
  const chips: RadioChip[] = chipItems
    .map((c) => {
      const cr = c.chipCloudChipRenderer;
      const we = cr?.navigationEndpoint?.queueUpdateCommand?.fetchContentsCommand?.watchEndpoint;
      const label = cr?.text?.runs?.[0]?.text;
      if (!label || !we?.playlistId) return null;
      return { label, playlistId: we.playlistId, params: we.params || '' };
    })
    .filter((c): c is RadioChip => Boolean(c));

  return { tracks, chips };
}

/** Map any seed track to a YT Music videoId */
async function resolveSeedVideoId(
  seed: UnifiedTrack,
  cachedMatch?: UnifiedTrack['matchedStream']
): Promise<string | undefined> {
  if (seed.source === 'ytmusic') return seed.sourceId;
  const m = seed.matchedStream || cachedMatch;
  if (m?.source === 'ytmusic') return m.sourceId;
  const found = await searchYouTubeMusic(`${seed.artist} ${seed.title}`, 3).catch(() => []);
  return found[0]?.sourceId;
}

function tokenizeWords(s: string): string[] {
  return normalizeKey(s)
    .split(' ')
    .filter((w) => w.length >= 2);
}

function isSameTrackMatch(seed: UnifiedTrack, candidate: UnifiedTrack): boolean {
  const candText = normalizeKey(`${candidate.artist} ${candidate.title}`);
  const titleWords = tokenizeWords(seed.title);
  const artistWords = tokenizeWords(seed.artist);

  if (titleWords.length === 0) return false;
  const titleHits = titleWords.filter((w) => candText.includes(w)).length;
  const titleRatio = titleHits / titleWords.length;

  const artistHit =
    artistWords.length === 0 || artistWords.some((w) => w.length >= 3 && candText.includes(w));

  return titleRatio >= 0.6 && artistHit;
}

function isStockOrGarbageTrack(t: UnifiedTrack): boolean {
  const s = `${t.title} ${t.artist}`.toLowerCase();
  return (
    /фоновая\s+музыка|background\s+music|royalty\s+free|no\s+copyright|без\s+авторских|музыка\s+для\s+(видео|монтажа|фона|сна|учебы|работы)|sound\s+effect|ringtone|рингтон|подкаст|\bpodcast\b|аудиокнига|\binterview\b|интервью/.test(
      s
    ) || /\.(mp3|wav|flac|ogg)$/i.test(t.title.trim())
  );
}

async function resolveSoundCloudSeedId(seed: UnifiedTrack): Promise<string | undefined> {
  if (seed.source === 'soundcloud') return seed.sourceId;
  const found = await searchSoundCloud(`${seed.artist} ${seed.title}`, 5).catch(() => []);
  const matched = found.find(
    (t) => t.duration > 60 && !isStockOrGarbageTrack(t) && isSameTrackMatch(seed, t)
  );
  return matched?.sourceId;
}

type LangBucket = 'cyrillic' | 'latin' | 'cjk' | 'arabic' | 'other';

function detectLangBucket(text: string): LangBucket {
  const cyr = (text.match(/[\u0400-\u04FF]/g) || []).length;
  const lat = (text.match(/[A-Za-z]/g) || []).length;
  const cjk = (text.match(/[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/g) || []).length;
  const ara = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const total = cyr + lat + cjk + ara;
  if (total === 0) return 'other';
  if (cyr >= 2 && cyr / total >= 0.28) return 'cyrillic';
  if (cjk >= 2 && cjk / total >= 0.28) return 'cjk';
  if (ara >= 2 && ara / total >= 0.28) return 'arabic';
  if (lat / total >= 0.45) return 'latin';
  return 'other';
}

function trackText(t: UnifiedTrack): string {
  return `${t.title} ${t.artist} ${t.album || ''}`;
}

function extractVibeTags(text: string): Set<string> {
  const s = text.toLowerCase();
  const tags = new Set<string>();
  if (/\b(phonk|drift|montagem|funk|фонк)\b/.test(s)) tags.add('phonk');
  if (/\b(rap|hip[\s-]?hop|trap|drill|freestyle|cypher|рэп|трэп|дрилл|фристайл|lil|young|mc|52)\b/.test(s))
    tags.add('hiphop');
  if (/\b(rock|metal|punk|grunge|post[\s-]?punk|indie|рок|панк|пост[\s-]?панк|метал|альтернатив)\b/.test(s))
    tags.add('rock');
  if (/\b(techno|house|dnb|drum\s*&?\s*bass|edm|dubstep|hardstyle|trance|rave|club|техно|хаус|электро)\b/.test(s))
    tags.add('electronic');
  if (/\b(lo[\s-]?fi|chill|ambient|acoustic|piano|акустик|фортепиан|спокойн)\b/.test(s))
    tags.add('chill');
  if (/\b(synthwave|retrowave|vaporwave|disco|диско)\b/.test(s)) tags.add('synth');
  return tags;
}

function extractVersionFlags(title: string): Set<string> {
  const s = title.toLowerCase();
  const flags = new Set<string>();
  if (/slowed|reverb|замедлен/.test(s)) flags.add('slowed');
  if (/sped[\s-]?up|nightcore|ускорен/.test(s)) flags.add('sped_up');
  if (/\b(remix|ремикс|bootleg|flip|edit)\b/.test(s)) flags.add('remix');
  if (/\b(cover|кавер)\b/.test(s)) flags.add('cover');
  if (/\b(karaoke|караоке|minus|минус)\b/.test(s)) flags.add('karaoke');
  if (/\b(instrumental|инструментал|beat|type beat)\b/.test(s)) flags.add('instrumental');
  if (/\b(live|концерт|акустика|unplugged)\b/.test(s)) flags.add('live');
  if (/bass[\s-]?boost|8d/.test(s)) flags.add('bass_boosted');
  return flags;
}

interface SimilarityContext {
  seedLang: LangBucket;
  /** True when a Latin-titled track belongs to a Russian/CIS artist scene (e.g. FRIENDLY THUG 52 NGG, Miyagi) */
  isCisScene: boolean;
  seedVibes: Set<string>;
  seedVersions: Set<string>;
  seedDuration: number;
  seedArtist: string;
}

function inferSimilarityContext(seed: UnifiedTrack, topCandidates: UnifiedTrack[]): SimilarityContext {
  const seedLang = detectLangBucket(trackText(seed));
  const sample = topCandidates.slice(0, 12);
  let cyrCount = 0;
  for (const c of sample) {
    if (detectLangBucket(trackText(c)) === 'cyrillic') cyrCount++;
  }
  const cyrRatio = sample.length > 0 ? cyrCount / sample.length : 0;
  const isCisScene = seedLang === 'cyrillic' || (seedLang === 'latin' && cyrRatio >= 0.35);

  return {
    seedLang,
    isCisScene,
    seedVibes: extractVibeTags(trackText(seed)),
    seedVersions: extractVersionFlags(seed.title),
    seedDuration: seed.duration || 0,
    seedArtist: primaryArtistKey(seed.artist),
  };
}

function similarityScore(
  t: UnifiedTrack,
  rank: number,
  sim: SimilarityContext,
  taste: TasteProfile,
  favArtists: Set<string>
): number {
  const a = primaryArtistKey(t.artist);
  const plays = taste.artistPlays[a] || 0;
  const skips = taste.artistSkips[a] || 0;

  // Base collaborative-filtering order from YT Music Automix / SoundCloud Related
  let score = -rank * 1.15;

  // 1. Language & Scene match (сильный сигнал языка исполнения)
  const candLang = detectLangBucket(trackText(t));
  if (sim.isCisScene) {
    if (candLang === 'cyrillic') score += 9;
    else if (candLang === 'latin') score += 1.5; // CIS artists often have English titles too
    else if (candLang === 'cjk' || candLang === 'arabic') score -= 18;
  } else if (sim.seedLang !== 'other') {
    if (candLang === sim.seedLang) score += 8.5;
    else if (candLang !== 'other') score -= 15;
  }

  // 2. Genre / Vibe tag overlap
  if (sim.seedVibes.size > 0) {
    const candVibes = extractVibeTags(trackText(t));
    for (const v of sim.seedVibes) {
      if (candVibes.has(v)) score += 5;
    }
  }

  // 3. Version purity (avoid slowed/karaoke/cover/remix spam unless seed itself is one)
  const candVersions = extractVersionFlags(t.title);
  for (const flag of candVersions) {
    if (sim.seedVersions.has(flag)) {
      score += 5;
    } else if (flag === 'karaoke' || flag === 'bass_boosted') {
      score -= 22;
    } else if (flag === 'slowed' || flag === 'sped_up' || flag === 'cover') {
      score -= 13;
    } else if (flag === 'remix' || flag === 'instrumental') {
      score -= 6;
    }
  }

  // 4. Duration proximity (keep normal tracks with normal tracks, mixes with mixes)
  if (sim.seedDuration > 30 && t.duration > 0) {
    const ratio = t.duration / sim.seedDuration;
    if (ratio >= 0.55 && ratio <= 1.55) {
      score += 2.5;
    } else if (t.duration < 55 || (sim.seedDuration < 420 && t.duration > 720)) {
      score -= 8;
    }
  }

  // 5. Gentle personal taste re-ranking (doesn't hijack seed's genre/language)
  score += Math.min(plays, 8) * 0.45;
  score -= Math.min(skips, 10) * 2.5;
  if (favArtists.has(a)) score += 2.2;
  if (skips >= 3 && skips > plays * 2) score -= 18;

  return score;
}

function diversify(tracks: UnifiedTrack[], maxRun = 2): UnifiedTrack[] {
  const pool = [...tracks];
  const out: UnifiedTrack[] = [];
  while (pool.length) {
    const lastArtists = out.slice(-maxRun).map((t) => primaryArtistKey(t.artist));
    const blocked =
      lastArtists.length === maxRun && lastArtists.every((a) => a === lastArtists[0])
        ? lastArtists[0]
        : null;
    let idx = blocked ? pool.findIndex((t) => primaryArtistKey(t.artist) !== blocked) : 0;
    if (idx < 0) idx = 0;
    out.push(pool.splice(idx, 1)[0]);
  }
  return out;
}

export async function buildRadio(
  req: RadioRequest,
  ctx: {
    taste: TasteProfile;
    favorites: UnifiedTrack[];
    recent: UnifiedTrack[];
    cachedMatch?: UnifiedTrack['matchedStream'];
  }
): Promise<RadioResult> {
  const { seed, chip, crossMix } = req;

  const [videoId, scSeedId] = await Promise.all([
    resolveSeedVideoId(seed, ctx.cachedMatch),
    crossMix || seed.source === 'soundcloud' ? resolveSoundCloudSeedId(seed) : Promise.resolve(undefined),
  ]);

  let ytTracks: UnifiedTrack[] = [];
  let chips: RadioChip[] = [];
  if (videoId) {
    try {
      const r = await fetchYtmRadio(videoId, chip);
      ytTracks = r.tracks;
      chips = r.chips;
    } catch {
      // fall through to SoundCloud
    }
  }

  const scTracks = scSeedId ? await getSoundCloudRelated(scSeedId, 20).catch(() => []) : [];

  // --- Filtering ---
  const seedTitleNorm = normalizeKey(seed.title);
  const excludeIds = new Set([...(req.excludeIds || []), ...ctx.taste.skippedIds, seed.id]);
  const excludeKeys = new Set([songKey(seed), ...ctx.recent.slice(0, 25).map(songKey)]);
  if (videoId) excludeIds.add(`ytmusic:${videoId}`);

  const seen = new Set<string>();
  const filter = (list: UnifiedTrack[]) =>
    list.filter((t) => {
      const k = songKey(t);
      if (excludeIds.has(t.id) || excludeKeys.has(k) || seen.has(k)) return false;
      if (isStockOrGarbageTrack(t)) return false;
      // Avoid queuing alternate uploads/remixes of the exact same song title right after the seed
      if (seedTitleNorm.length >= 4 && normalizeKey(t.title) === seedTitleNorm) return false;
      seen.add(k);
      return true;
    });

  const simCtx = inferSimilarityContext(seed, [...ytTracks, ...scTracks]);
  const favArtists = new Set(ctx.favorites.map((f) => primaryArtistKey(f.artist)));
  const rank = (list: UnifiedTrack[]) =>
    list
      .map((t, i) => ({ t, s: similarityScore(t, i, simCtx, ctx.taste, favArtists) }))
      .sort((a, b) => b.s - a.s)
      .map((x) => x.t);

  const ytRanked = rank(filter(ytTracks));
  const scRanked = rank(filter(scTracks));

  // --- Merge: SoundCloud seed -> stay tightly in SoundCloud related vibe; cross-mix -> every 4th from SC ---
  let merged: UnifiedTrack[];
  if (seed.source === 'soundcloud' && scRanked.length) {
    merged = scRanked.length >= 12 ? interleave(scRanked, ytRanked, 5) : interleave(scRanked, ytRanked, 2);
  } else if (crossMix && scRanked.length) {
    merged = interleave(ytRanked, scRanked, 4);
  } else {
    merged = ytRanked.length ? ytRanked : scRanked;
  }

  return { seedVideoId: videoId, tracks: diversify(merged).slice(0, 40), chips };
}

/** take `every` items from primary, then 1 from secondary, repeat */
function interleave(primary: UnifiedTrack[], secondary: UnifiedTrack[], every: number): UnifiedTrack[] {
  const out: UnifiedTrack[] = [];
  let i = 0;
  let j = 0;
  while (i < primary.length || j < secondary.length) {
    for (let k = 0; k < every && i < primary.length; k++) out.push(primary[i++]);
    if (j < secondary.length) out.push(secondary[j++]);
  }
  return out;
}
