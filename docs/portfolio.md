# Phase 10 · Anubhav Mishra’s portfolio

The [portfolio repository](https://github.com/anubhav-n-mishra/portfolio) owns the site at [anubhav.kuroex.in](https://anubhav.kuroex.in). The proposed `/gran/` route is a static edition alongside the normal and IDE views. The existing custom domain and résumé paths stay unchanged.

The portfolio build extracts selected public fields from its existing TypeScript data. A GRAN preview program validates, orders and escapes the records and renders HTML with inline CSS. HTML disclosure controls work without JavaScript. The original project archive and IDE use the same source data. The Next.js export includes the finished document and the original photographic assets.

The site pins compiler commit `c4c26925a5b7d0e10584eb1a304e2bf043def516` (0.4.1 preview). From the portfolio branch run `npm ci`, `npm run build:gran`, then `npm run build`. The case study in the portfolio's `gran/README.md` includes setup, tests, measurements and rollback instructions.

Local evidence covers 19 entries, identical native and WASI HTML, a static export and Chrome and Edge navigation. The generator uses the Rust-backed profile. The IDE still uses Next.js. Production deployment and a live route check require a separately approved portfolio change.
