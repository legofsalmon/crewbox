import { importVenue, type ImportedVenue } from './importVenue';
import type { VenueDef } from './types';

/**
 * A company's own library of venues, read over the internet by a private
 * link that someone there makes and pastes in once.
 *
 * The link is the key to it, so it is kept only in this browser: never in a
 * map or a layout, which people pass on.
 */
const KEY = 'letissier-venue-feed';
/** The link again, when it may save corrections, and which plan there each venue opened from it is. */
const SAVES = `${KEY}-saves`;
const SOURCES = `${KEY}-sources`;

export interface FeedVenue {
  id: string;
  /** The place, and what this drawing of it is called. */
  venue: string;
  title: string;
  /** When it last changed there, given back with a correction so nobody's newer one is lost. */
  updated: string;
}
export interface VenueFeed {
  /** Whose library it is. */
  from: string;
  venues: FeedVenue[];
}

/** The link as it will be used, or an error that says what is wrong with it. */
export function readFeedLink(text: string): string {
  let url: URL | null = null;
  try {
    url = new URL(text.trim());
  } catch {
    // Said below.
  }
  const local = url?.hostname === 'localhost' || url?.hostname === '127.0.0.1';
  if (!url || !/^\/venue-feed\/[\w-]{16,}\/?$/.test(url.pathname) || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
    throw new Error('That is not a venue library link. In Session Hire, a director makes one under Admin, Connections, Venues in other apps.');
  }
  return url.origin + url.pathname.replace(/\/$/, '');
}

export function savedFeed(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Remember the link, or forget it with null. False when the browser would not. */
export function saveFeed(link: string | null): boolean {
  try {
    if (link) localStorage.setItem(KEY, link);
    else {
      localStorage.removeItem(KEY);
      localStorage.removeItem(SAVES);
    }
    return true;
  } catch {
    return false;
  }
}

async function ask(url: string, seconds: number, init: RequestInit = {}): Promise<ArrayBuffer> {
  try {
    const res = await fetch(url, { ...init, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(seconds * 1000) });
    const body = await res.arrayBuffer();
    if (res.ok) return body;
    let said: unknown;
    try {
      said = (JSON.parse(new TextDecoder().decode(body)) as { error?: unknown }).error;
    } catch {
      // Not from the library itself, so there is nothing to pass on.
    }
    throw new Refused(typeof said === 'string' ? said : `The venue library answered ${res.status}. Try again in a minute.`);
  } catch (err) {
    if (err instanceof Refused) throw err;
    throw new Error('The venue library could not be reached. Check you are online and try again.');
  }
}
class Refused extends Error {}

const words = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 200) : '');

export async function listFeed(link: string): Promise<VenueFeed> {
  const body = await ask(link, 20);
  let raw: { format?: unknown; version?: unknown; from?: unknown; canSave?: unknown; venues?: unknown } | null = null;
  try {
    raw = JSON.parse(new TextDecoder().decode(body));
  } catch {
    // Said below.
  }
  if (raw?.format !== 'letissier/venue-feed' || !Array.isArray(raw.venues)) throw new Error('That link did not answer with a list of venues.');
  if (raw.version !== 1) throw new Error('That venue library is newer than this app. Reload or update it, then try again.');
  const venues = (raw.venues as Array<Record<string, unknown> | null>)
    .map((v) => ({ id: words(v?.id), venue: words(v?.venue), title: words(v?.title), updated: words(v?.updated) }))
    .filter((v) => v.id && v.venue);
  try {
    if (raw.canSave === true) localStorage.setItem(SAVES, link);
    else if (localStorage.getItem(SAVES) === link) localStorage.removeItem(SAVES);
  } catch {
    // Without storage there is nowhere to keep which venue came from where either.
  }
  return { from: words(raw.from) || 'the venue library', venues };
}

/** `updated` is the list's, given by an app that can save corrections back. */
export async function fetchFeedVenue(link: string, id: string, updated?: string): Promise<ImportedVenue> {
  const got = await importVenue('library.venue.json', await ask(`${link}/${encodeURIComponent(id)}`, 120));
  if (updated) remember(got.def.id, { id, updated });
  return got;
}

type Source = { id: string; updated: string };

function sources(): Record<string, Source> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(SOURCES) ?? '{}');
    return kept && typeof kept === 'object' ? (kept as Record<string, Source>) : {};
  } catch {
    return {};
  }
}
function remember(venue: string, source: Source) {
  try {
    localStorage.setItem(SOURCES, JSON.stringify({ ...sources(), [venue]: source }));
  } catch {
    // It can still be used here. Only saving back is lost.
  }
}

/** Whether corrections to this venue, by its def's id, can go back to the library it was opened from. */
export function canSaveToFeed(venue: string): boolean {
  try {
    const link = savedFeed();
    return !!link && localStorage.getItem(SAVES) === link && Object.hasOwn(sources(), venue);
  } catch {
    return false;
  }
}

/**
 * Put corrections back in the library, for everyone who opens the venue after.
 * Its size, which way up it is, its middle and its layers go; its name, its
 * drawing and where it stands in one show do not.
 */
export async function saveToFeed(def: VenueDef): Promise<void> {
  const link = savedFeed();
  const from = sources()[def.id];
  if (!link || !from) throw new Error('Open this venue from the library first, then make the corrections and save them.');
  const { id, metresPerUnit, origin, zUp, layers } = def;
  const body = await ask(`${link}/${encodeURIComponent(from.id)}`, 60, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ updated: from.updated, venue: { id, metresPerUnit, origin, zUp, layers } }),
  });
  let updated = '';
  try {
    updated = words((JSON.parse(new TextDecoder().decode(body)) as { updated?: unknown }).updated);
  } catch {
    // Said below.
  }
  if (!updated) throw new Error('The venue library did not say whether it saved that. Open the venue from it again to check.');
  remember(id, { id: from.id, updated });
}

/** "Northbank Hall", with the drawing's own name only where the place has more than one. */
export function feedLabel(v: FeedVenue, all: FeedVenue[]): string {
  return v.title && all.filter((o) => o.venue === v.venue).length > 1 ? `${v.venue}: ${v.title}` : v.venue;
}
