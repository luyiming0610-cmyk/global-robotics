# V2 release and commercial boundary

**Owner decision:** publish the full project source and deployment documentation in the existing public `global-robotics` repository under the [Commercial Evaluation License](../LICENSE). No separate showcase repository is planned. Public visibility does not grant commercial use or redistribution rights. Third-party terms and previously granted license rights remain unaffected. Do not publish credentials, private data or database backups. Commercial contact: see LICENSE.

## Pre-push gate (manual, fail closed)
- Review Git remote and its visibility; review every staged path and `git diff --cached`. Use an explicit allowlist, not `git add .`.
- Audit tracked files, index and reachable Git history with a secret scanner (for example the pinned official Gitleaks Docker image ghcr.io/gitleaks/gitleaks:v8.30.1). A `.gitignore` change cannot remove previous commits or rotate leaked keys. Exclude `.env` variants except sanitized `.env.example`, database backups/exports, archive packages, credentials, private certificates and customer data. Preserve legitimate `prisma/migrations/**/migration.sql` rather than banning SQL wholesale.
- Verify `.env.example` with placeholders and comments; do not copy real `.env`. Review lockfile, third-party licenses, public image provenance and deployment templates. Reserve commercial rights only for code/assets you own; select the actual license before public release. BSL 1.1 is source-available and its change-date/license terms must be reviewed; it is not an MIT-style open source license.
- Execute actual lint/typecheck/full regression/build and the isolated demo. Run the dedicated production/staging smoke check when real hosting exists. Record non-blocking warnings accurately. Keep main untouched until the candidate is verified.
- Only after explicit visibility/licensing decision, staged review and all gates: commit using Conventional Commits (`feat(ui): ...`), merge a reviewed candidate to main, tag `v2.0.0`, push approved content and prepare GitHub Release. Push only the explicitly approved release commit and release tag to the verified public repository. Do not push unrelated branches or tags.

## Showcase metadata
Description: End-to-end B2B industrial commerce and rule-based CPQ engine with immutable pricing snapshots.
Topics: nextjs, typescript, prisma, postgresql, cpq, b2b-ecommerce, industrial-automation, tailwindcss, radix-ui.

## README and deployment truthfulness
Use real preview URL/video only after hosting/recording. No domain yet. Do not claim CE certification, STEP/URDF assets, real product specifications, production traffic or Redis unless implemented and verified. Do not describe indicative public pricing as a final approved quotation. The five showcase records are synthetic. Any commercial catalog must use verified manufacturer content. Use existing Compose names and actual runtime commands, not invented `redis` services or `seed:demo` aliases.

Run `node scripts/release-preflight.mjs` on the clean committed release candidate. This checks tracked and historical suspicious filenames, ignore rules, required `.env.example` and `LICENSE`, and requires a successful redacted Gitleaks history scan. It intentionally blocks unresolved candidates (including non-migration SQL for review), and does not modify history, rotate credentials, change remote visibility, or push. Review actual licensing/visibility and final tests separately.

The final closeout scans all locally reachable Git refs and a separate copy of tracked plus unignored candidate files. Docker uses read-only source mounts, no network during scans, built-in rules, and redacted reports reduced to rule/path/line/commit metadata. The image ID and scan status are recorded outside the repository. Do not treat a regex-only fallback, unavailable scanner, or unreviewed finding as a pass. If a real credential is found, revoke/rotate it before reviewing history remediation. The committed-candidate gate must be run again on the exact final commit.

## Reviewed scanner fixture — 2026-12-14

The default rules remain enabled and all raw findings are reported. Only one exact synthetic encryption-test finding in tests/scheduler-business.test.mjs, line 23, rule generic-api-key, is accepted after both line and LF-normalized whole-file SHA-256 verification. Historical review is restricted to commit 1a92a4d1eb7edf3a98fc81a3295437bf868eeb03; directory review checks the actual scanned copy. A different file, line, rule, commit, changed fixture, extra finding or scanner error remains blocking. Raw finding exit 23 is not described as zero findings. Separate exit code keeps scanner errors blocking.
