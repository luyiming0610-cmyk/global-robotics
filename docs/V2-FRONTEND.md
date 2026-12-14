# V2 frontend refresh

Baseline: P23 commercial release, commit `460450da0cb90fa0c75bb57da8fdbcd977eb993d`.

- Shared screen design tokens: navy #0F172A, slate background #F8FAFC, blue #2563EB, border #E2E8F0. Local Inter and JetBrains Mono font packages; tabular numerals. Existing print styles retained.
- Homepage hero uses the repository's existing robotics concept image and labels it as a concept, not a verified product photograph. Homepage metadata and other sections remain intact. Existing header/footer navigation, consent and search behavior preserved.
- Product catalog, registered product images, product detail, recorded metrics, RFQ and admin shell refreshed. No invented product data or delivery estimates.
- Configurator is now full width with a sticky desktop summary, regular mobile flow, immediate validation, debounced public indicative price, explicit refresh, abort of obsolete requests, and unchanged RFQ payload. Only published prices may be displayed; configured RFQ still receives authoritative server validation. Existing consented `rfq_list` event on saved/changed configurations; no new tracking taxonomy.
- Source-owned shadcn-style Button and Radix-backed Sheet, not a full CLI migration. Radix controls mobile admin keyboard focus and Escape. Existing authorization filters and navigation destinations retained. Core CPQ labels and newly authored public copy localized; product-defined labels remain supplier-authored. Existing tables and other pages inherit the shared theme; not every route has been individually redesigned or translated.
- No database migration, new API, pricing algorithm, authentication or quote/order workflow change. No external deployment. Media CDN, image optimization pipeline, complete translation audit, real asset review, final full regression and frontend performance remain before public release.

Validation: local install runs existing public page tests and P1 isolated browser/business suite, actual TypeScript, changed ESLint, and production build. A short acceptance record and synthetic fixture screenshots are stored outside the project. Only claim completed checks from the actual log.

## Approved industrial design standard — 2026-12-14

- Theme: canvas #F8FAFC, surface #FFFFFF, ink #0F172A, secondary #475569, accent #1E40AF / #1E3A8A, divider #E2E8F0, 6px corners, no decorative shadows or hover scaling. Status dots #059669 / #DC2626 / #D97706. Screen-only CSS does not alter the existing PDF contract.
- Public 1280px container, desktop 12-column hero, 24px gap, 64–96px hero section; admin maximum 1600px with compact 16px cards, 40px table rows; CPQ 7:5 / 32px at desktop and 20px card padding.
- CPQ blocks incompatible options using the same existing configuration validator, shows genuine rule explanations, and permits compatible required bundles (including reciprocal dependencies). Submitted payload and server authority remain unchanged. Missing accessory mass and lead time explicitly display N/A / TBD. Public price response does not contain tier identity; PRICE UPDATED is shown only on a changed server-returned amount and never asserts a tier number.
- Tablet fixed summary while configuration section intersects viewport; expandable details, desktop sticky top 80px, mobile inline with 44px touch targets. Focus ring and reduced-motion support.
- Legacy screens inherit global tokens, density, type hierarchy, tables, button hierarchy. Primary markers are explicit on key actions; repeated record controls remain secondary. Manual pricing, mark-ready and buyer response preserve server actions with pending button feedback.
- Inter and JetBrains Mono are locally packaged. Noto Sans SC is a font-stack fallback, not a newly bundled Chinese font. Existing Chinese translation dictionary is preserved and extended where supported.
- Known release work: inspect all real pages and wide tables with production data, complete per-page numeric column classification and empty-state copy, verify native CJK font availability, run actual accessibility and multilingual review. No claim that every legacy layout already meets every individual spacing constraint.


## P25 responsive correction (after first local acceptance)
- Initial local run: dependency lock preservation and changed ESLint passed; public/option suite 42/42; P1 72/73, browser stopped on `/product-selection` at 1440px document overflow. Actual offending DOM node was not recorded in that run.
- Constrain selection grid, paired numeric inputs, unit selectors, category/attribute labels and result text. Preserve input names, bounds, query parameters, and selection engine. Remove global transform reset while retaining scale suppression.
- Browser now measures rendered content after local fonts/layout settle, checks each paired control at 390/768/1440/1920, and retains strict document overflow check. Failures emit structural diagnostics and screenshots without form values.
- No new dependencies or migrations. Real P1 and build remain the local acceptance gate.


## P25 shared header correction — second local acceptance
- Actual local Chromium: `/product-selection`, viewport 1440px, document 1463px. The 496px shared header action group ran from x=967 to x=1463; the inquiry CTA also ended at x=1463. This confirms the shared header, not the selection form, caused the remaining 23px overflow.
- Preserve header links, translations, mobile navigation and the 1280px public container. Allow its outer row and action/navigation groups to wrap; constrain intrinsic width without hiding controls or masking body overflow. Keep a potentially multi-line desktop sticky header in normal flow so the CPQ summary can retain top:80px.
- Add actual header boundary checks at existing public/locale viewport gates. Keep all prior selection form assertions and full P1 workflow. No package, schema, migration or backend changes.
- Standalone Chromium uses the measured class structure and synthetic content widths; real Next.js acceptance remains required.

## Screenshot-driven final polish
- Replace mismatched dark hero photograph with an original white-background illustrative 3D model, honest label, capability-led copy and 64px desktop navigation.
- Compact missing product imagery; provide configuration anchor; plain-language CPQ rule messages; keep tablet summary collapsed and cap expanded height to 42dvh.
- Compact bottom-right consent; avoid assistant overlap; scoped inquiry metrics and quotation list shortcut.
- Five synthetic showcase products with original studio-style WebP renders are seeded only in isolated browser capture/demo environments, not in the existing business database.
- No certification, actual manufacturer spec, real CAD or customer promise inferred from illustrations.
- Actual local visual and end-to-end acceptance is required before final release.

### Final polish follow-up: consent positioning
Actual P25 final-polish run: public/CPQ tests 42/42, P1 72/73; tablet consent geometry failed at 768px. The failure log did not contain computed geometry. The original override cleared `transform`, but not the independent `translate` property used by Tailwind CSS 4. This targeted correction resets individual transforms, keeps the 16px right inset, and adds computed geometry/ancestor diagnostics to the real browser test before and after viewport changes. Removed one unused demo script import. No consent or business logic changed. Real local acceptance remains required.

### Consent geometry assertion correction
Actual follow-up: 42/42 public/CPQ tests, 72/73 P1. The 390x900 viewport reported a fixed panel at x=38, y=752, width=336, height=132, right=374, bottom=884, translate/rotate/scale none, and an identity CSS transform matrix(1, 0, 0, 1, 0, 0). All placement bounds satisfied the design; the assertion incorrectly required the serialized transform string to equal none. Accept only a genuine identity matrix or none via DOMMatrixReadOnly.isIdentity, retaining every position, inset, dimension, independent transform, overlap and consent behavior check. No production UI or dependency changes. Remaining browser checks and build still require actual local execution.


## P25 consent source ownership — actual resize regression
- Actual Chromium after identity-matrix correction: home at 390px passed; resize RFQ from 390 to 768px yielded x=248, right=584, expected right=752, bottom=824 as expected, translate=-50%. The 168px horizontal error equals half of the 336px panel width. This is a real independent translate, not a unit-matrix false positive.
- Remove the legacy responsive positioning/translation utilities from the consent region at its source. The new dedicated gr-consent-panel class is the sole layout owner, independent of locale; preserve role, accessible label, children, accept/decline/withdraw and storage/network logic. No geometry transitions. Retain all prior offsets, bounds and overlap assertions.
- Browser now checks exact intended viewport and dedicated class and exercises both directions of resizing without remounting. Strict original geometry and real privacy workflow tests remain. No dependency or database changes.


## P25 desktop navigation source correction
- Actual consent-source run: public/CPQ 42/42, P1 72/73. The first recorded failure is now `More navigation missing` at `/product-selection` / 1440px; not a consent failure. Full downstream workflow/build remains pending.
- The prior AST insertion placed More inside a navigation element that can be a custom component. The log establishes DOM absence, not why the child was discarded. Render a compact desktop navigation directly in the verified shared header row, independent of that component. Retain the original navigation below 1280px and preserve mobile menus/actions. Desktop primary links are Products, Solutions, About; More links cover Product selection, Concepts, Industries, Resources and Contact. Desktop legacy dropdowns are replaced by direct links at this breakpoint, not removed from other layouts.
- Keep 64px desktop row, existing 1280px container, consent CSS/logic, and all existing overflow/commerce checks. Add actual visible-link, focus, keyboard activation and Escape assertions before long workflows and on both locales.
- Standalone geometry/AST tests are not full Next.js acceptance. No new packages, database changes, commit or deployment.


## P25 acceptance execution separation
- Actual desktop-navigation run passed header/consent, admin 8 destinations, bilingual and CPQ/approval/PDF/order browser checkpoints. The worker stopped at 421.95 seconds, consistent with the existing 420-second watchdog; the precise blocked operation was not logged. No application UI or business implementation is changed here.
- Separate the five-product populated catalogue into an independently selectable P1 test. Its own disposable PostgreSQL/Next/Chromium fixture is created by the existing P1 before/after lifecycle; no real business database is used. The original commerce test always checks the quotation and inquiry shortcuts, whether or not screenshots are requested.
- Only the five expected catalogue images are promoted to eager loading, scrolled into view and required to have nonzero decoded dimensions. Check every product heading and route at 390/768/1440, with bounded navigation/image/font/screenshot and cleanup steps. Missing assets or timeouts fail explicitly; no swallowed catalogue load failures.
- Run the original P1 suite and isolated catalogue in separate test processes with distinct watchdog budgets. Keep the default combined suite bounded as well. The business watchdog is 720s, catalogue-only 420s; explicit logs identify stage failures. No dependency installation, migration to an existing database, commit, push or deployment.
