import { importVenue, type ImportedVenue } from './importVenue';

/**
 * A company's own library of venues, read over the internet by a private
 * link that someone there makes and pastes in once.
 *
 * The link is the key to it, so it is kept only in this browser: never in a
 * map or a layout, which people pass on.
 */
const KEY = 'letissier-venue-feed';

export interface FeedVenue {
  id: string;
  /** The place, and what this drawing of it is called. */
  venue: string;
  title: string;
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
    else localStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

async function get(url: string, seconds: number): Promise<ArrayBuffer> {
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(seconds * 1000) });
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
  const body = await get(link, 20);
  let raw: { format?: unknown; version?: unknown; from?: unknown; venues?: unknown } | null = null;
  try {
    raw = JSON.parse(new TextDecoder().decode(body));
  } catch {
    // Said below.
  }
  if (raw?.format !== 'letissier/venue-feed' || !Array.isArray(raw.venues)) throw new Error('That link did not answer with a list of venues.');
  if (raw.version !== 1) throw new Error('That venue library is newer than this app. Reload or update it, then try again.');
  const venues = (raw.venues as Array<Record<string, unknown> | null>)
    .map((v) => ({ id: words(v?.id), venue: words(v?.venue), title: words(v?.title) }))
    .filter((v) => v.id && v.venue);
  return { from: words(raw.from) || 'the venue library', venues };
}

export async function fetchFeedVenue(link: string, id: string): Promise<ImportedVenue> {
  return importVenue('library.venue.json', await get(`${link}/${encodeURIComponent(id)}`, 120));
}

/** "Northbank Hall", with the drawing's own name only where the place has more than one. */
export function feedLabel(v: FeedVenue, all: FeedVenue[]): string {
  return v.title && all.filter((o) => o.venue === v.venue).length > 1 ? `${v.venue}: ${v.title}` : v.venue;
}
