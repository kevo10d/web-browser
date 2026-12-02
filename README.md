# Web Browser

A tabbed web browser in a single static page (plain HTML/CSS/JS, no build step).

- Tabs, address bar (URL or search), back/forward/reload/home, bookmarks bar, history, start page
- Pages render in iframes. Sites that forbid framing (Google, YouTube main site, X, Facebook, GitHub, ...) show a panel with an "Open in new tab" button
- YouTube watch links are converted to embeds; Google searches are redirected to the selected frame-friendly engine (Bing by default)
- Installable (PWA): in Safari tap Share > Add to Home Screen. The app shell works offline.

Serve the folder with any static server, e.g. `python3 -m http.server`.
