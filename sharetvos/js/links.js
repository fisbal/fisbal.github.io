/** What people paste: a YouTube address in any of its shapes, or the direct address of a video file. */
export function readLink(text) {
  const raw = String(text ?? '').trim();
  const found = raw.match(/https?:\/\/[^\s<>"']+/i)?.[0] ?? (/^[\w.-]+\.[a-z]{2,}\//i.test(raw) ? 'https://' + raw : null);
  if (!found) return /^[\w-]{11}$/.test(raw) ? { kind: 'yt', src: raw } : null;
  let u;
  try {
    u = new URL(found);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  if (host === 'youtu.be' || host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const id = host === 'youtu.be' ? u.pathname.slice(1).split('/')[0] : (u.searchParams.get('v') ?? u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]+)/)?.[1]);
    return /^[\w-]{11}$/.test(id ?? '') ? { kind: 'yt', src: id } : null;
  }
  if (/\.(mp4|m4v|webm|ogv|mov)$/i.test(u.pathname)) return { kind: 'file', src: u.href, title: decodeURIComponent(u.pathname.split('/').pop()) };
  return null;
}
