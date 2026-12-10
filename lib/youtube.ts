const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * The video id of a YouTube watch link (`youtube.com/watch?v=…` or
 * `youtu.be/…`), else null. Playlists, channels, shorts and anything else on
 * YouTube stay ordinary links.
 */
export function youTubeVideoId(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.replace(/^(www\.|m\.)/, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = url.pathname.slice(1);
  else if (host === 'youtube.com' && url.pathname === '/watch')
    id = url.searchParams.get('v');
  return id && VIDEO_ID.test(id) ? id : null;
}
