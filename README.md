# FitMarino website (GitHub Pages copy)

A standalone copy of the FitMarino one-page site, made from the claude.ai page on 2026-12-27.
No build step: plain HTML, CSS and JavaScript. Fonts load from Google Fonts.

## Files
- `index.html` - the whole page (styles and scripts inside).
- `img/` - the four Yanjee pictures.
- `favicon.svg` - the FitMarino lifebuoy icon for the browser tab.
- `.nojekyll` - tells GitHub Pages to serve the files as they are.
- `CNAME.example` - the domain to use. Rename it to `CNAME` (or type the domain in Settings > Pages) only once the domain is bought.

## Leaderboard data
The leaderboard reads the JSON inside `<script type="application/json" id="lbdata">` in `index.html`.
The nightly update and the Monday check replace only that JSON:

    {"weeks":["Jan 3","Jan 10","Jan 17","Jan 24","Jan 31"],"read":N,
     "asOf":"Jan 1","live":true,
     "walkers":[{"name":"First L.","km":[w1,...,wN],"walks":[optional counts]}]}

- `weeks`: the Sunday that ends each week, Philippine time. The buttons read "Week to Jan 3" and so on.
- `read`: how many weeks have started (0 to 5).
- `asOf` (optional): the date of the latest read, shown in the note above a week in progress.
- `live` (optional): `true` while the newest week read is still in progress. The page then marks that week "so far". Missing or `false` shows it as a finished week.
- `walkers`: names are first name and last initial. `km` has one entry per week read, with 0 for weeks before the walker joined.

## Turning on GitHub Pages
1. Make a public repository (for example `fitmarino-site`) and put these files at its root.
2. Settings > Pages > Build and deployment: Source "Deploy from a branch", branch `main`, folder `/ (root)`, Save.
3. The site appears at `https://USERNAME.github.io/fitmarino-site/` within a few minutes.

## Custom domain (from GitHub's docs)
Source: https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site

1. Verify the domain first (recommended by GitHub, to stop anyone else using it):
   profile Settings > Pages > Add a domain, then add the TXT record GitHub shows at the registrar.
2. At the registrar's DNS page, remove any parking records for the bare domain and `www`, then add:

   | Type  | Host / Name | Value              |
   |-------|-------------|--------------------|
   | A     | @ (blank)   | 185.199.108.153    |
   | A     | @ (blank)   | 185.199.109.153    |
   | A     | @ (blank)   | 185.199.110.153    |
   | A     | @ (blank)   | 185.199.111.153    |
   | CNAME | www         | USERNAME.github.io |

   Optional IPv6 (AAAA, host @): 2606:50c0:8000::153, 2606:50c0:8001::153, 2606:50c0:8002::153, 2606:50c0:8003::153.
   The www CNAME points to `USERNAME.github.io` with no repository name.
3. Repository Settings > Pages > Custom domain: `fitmarino.com`, Save (this adds the CNAME file).
4. When the check passes, tick "Enforce HTTPS" (GitHub says this can take up to 24 hours to become available).
