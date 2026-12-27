// Sets the saved light or dark mode before anything is drawn, so the window never
// flashes in the wrong theme. A classic script in <head> runs before the first
// paint; it is a separate file because the Content-Security-Policy blocks inline code.
// useApplyTheme (src/renderer/src/hooks/useTheme.ts) writes the values it reads.
const SOURCE = `(function () {
  var s = {};
  try { s = JSON.parse(localStorage.getItem('myzone:boot') || '{}') || {}; } catch (e) { /* first start */ }
  var media = function (q) { return !!window.matchMedia && window.matchMedia(q).matches; };
  var dark = s.theme === 'system' ? media('(prefers-color-scheme: dark)') : s.theme !== 'light';
  var calm = s.motion === 'reduced' || (s.motion !== 'full' && media('(prefers-reduced-motion: reduce)'));
  var root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.motion = calm ? 'reduced' : 'full';
  root.style.backgroundColor = dark ? '#0b1020' : '#f4f5fc';
})();
`;

/** @returns {import('vite').Plugin} */
export function themeBoot() {
  return {
    name: 'myzone-theme-boot',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.split('?')[0].endsWith('/theme-boot.js')) return next();
        res.setHeader('Content-Type', 'text/javascript');
        res.end(SOURCE);
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'theme-boot.js', source: SOURCE });
    },
    transformIndexHtml: { order: 'post', handler: (html) => html.replace(/(<meta charset="UTF-8" \/>)/, '$1\n    <script src="./theme-boot.js"></script>') },
  };
}
