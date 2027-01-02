/**
 * Says so when a newer version of the site has gone up since this page was opened. The names of the files follow from what
 * is in them, so the page on the server then asks for others than the ones in use here.
 */
export function watchForUpdates(notice: HTMLElement): void {
  // On claude.ai an open page moves on to a new version by itself.
  if ('claude' in globalThis) return;
  const inUse = [...document.querySelectorAll('script[src], link[rel=stylesheet]')].map((x) => x.getAttribute('src') ?? x.getAttribute('href')!);
  const look = async () => {
    const html = await fetch(location.pathname, { cache: 'no-cache' }).then((r) => (r.ok ? r.text() : ''), () => '');
    // A network that wants a sign-in first answers with a page of its own.
    if (html.includes(`<title>${document.title}</title>`)) notice.hidden = inUse.every((name) => html.includes(name));
  };
  // When somebody comes back to the window, and when something that is only needed now turns out to have gone.
  for (const event of ['focus', 'vite:preloadError']) addEventListener(event, look);
  notice.querySelector('button')!.addEventListener('click', () => location.reload());
}
