import { UnifiedTrack } from './types';
import { searchYouTubeMusic } from './providers/ytmusic';
import { searchSoundCloud } from './providers/soundcloud';

const PENALTY_KEYWORDS = ['karaoke', 'instrumental', 'nightcore', '8d audio', 'slowed', 'cover', 'tribute'];

function normalize(str: string): string {
  return str
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlapScore(target: string, candidate: string): number {
  const tTokens = normalize(target).split(' ').filter((w) => w.length > 1);
  const cNorm = normalize(candidate);
  if (tTokens.length === 0) return 0;

  let hits = 0;
  for (const token of tTokens) {
    if (cNorm.includes(token)) hits++;
  }
  return (hits / tTokens.length) * 50;
}

function scoreCandidate(
  original: UnifiedTrack,
  candidate: UnifiedTrack,
  preferredSource: 'ytmusic' | 'soundcloud'
): number {
  let score = 0;

  const combinedCandidate = `${candidate.artist} ${candidate.title}`;
  score += tokenOverlapScore(original.title, combinedCandidate);
  score += tokenOverlapScore(original.artist, combinedCandidate) * 0.7;

  if (candidate.source === preferredSource) {
    score += 8;
  }

  // Duration closeness check
  if (original.duration > 0 && candidate.duration > 0) {
    const diff = Math.abs(original.duration - candidate.duration);
    if (diff <= 3) score += 35;
    else if (diff <= 8) score += 25;
    else if (diff <= 18) score += 10;
    else if (diff > 45) score -= 35;
  }

  // Penalize unwanted remixes/covers unless requested in original title
  const origLower = `${original.title} ${original.artist}`.toLowerCase();
  const candLower = `${candidate.title} ${candidate.artist}`.toLowerCase();
  for (const kw of PENALTY_KEYWORDS) {
    if (candLower.includes(kw) && !origLower.includes(kw)) {
      score -= 30;
    }
  }

  return score;
}

export async function findCandidatesForTrack(
  track: UnifiedTrack,
  preferredSource: 'ytmusic' | 'soundcloud' = 'ytmusic',
  cookiesBrowser?: string
): Promise<UnifiedTrack[]> {
  const query = `${track.artist} - ${track.title}`.trim();

  const [ytRes, scRes] = await Promise.allSettled([
    searchYouTubeMusic(query, 6, cookiesBrowser),
    searchSoundCloud(query, 5),
  ]);

  const candidates: UnifiedTrack[] = [];
  if (ytRes.status === 'fulfilled') candidates.push(...ytRes.value);
  if (scRes.status === 'fulfilled') candidates.push(...scRes.value);

  return candidates
    .filter((c) => Boolean(c.streamTargetUrl))
    .sort(
      (a, b) =>
        scoreCandidate(track, b, preferredSource) - scoreCandidate(track, a, preferredSource)
    );
}

export async function matchBestAudioSource(
  track: UnifiedTrack,
  preferredSource: 'ytmusic' | 'soundcloud' = 'ytmusic',
  cookiesBrowser?: string
): Promise<NonNullable<UnifiedTrack['matchedStream']>> {
  const ranked = await findCandidatesForTrack(track, preferredSource, cookiesBrowser);
  const best = ranked[0];
  if (!best || !best.streamTargetUrl) {
    throw new Error(`Не удалось подобрать аудиопоток для «${track.artist} — ${track.title}»`);
  }

  return {
    source: best.source as 'ytmusic' | 'soundcloud',
    sourceId: best.sourceId,
    title: best.title,
    artist: best.artist,
    streamTargetUrl: best.streamTargetUrl,
  };
}
