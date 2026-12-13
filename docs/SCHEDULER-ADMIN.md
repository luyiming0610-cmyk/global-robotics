# Scheduler administration (P22.4)

Entry: Admin → System Status → Scheduler. Routes: `/admin/system/jobs`, `/admin/system/jobs/[jobKey]`, `/admin/system/jobs/runs`.

## Controls and permissions

Only the existing administrator permission `users.manage` can access this module. Mutations recheck the live user role and session under the role-management advisory lock, and serialize on the job row. Impersonated sessions cannot operate the scheduler. Forms include the displayed row version. A stale form, disabled task, active or expired RUNNING lease, or missing eligible worker is handled without overriding ownership. The Queue now action changes only `nextRunAt` for a future IDLE task with a recent distributed heartbeat advertising the task. It is not an execution guarantee. Neither the web application nor an admin action performs a backup or starts a job directly. Enabling preserves the schedule (overdue jobs become eligible); changing interval preserves the next scheduled time and takes effect at completion. Minimum intervals: monitor 15 s, cleanup 60 s, backup 300 s. Maximum is PostgreSQL INTEGER capacity. Do not restart the old V1 scheduler against the same database during deployment.

The audit table records actor ID, operation, job key and before/after configuration in the same database transaction as the change. It is append-only through application code; database administrators and the existing broadly granted application DB role are not cryptographically prevented from altering it. The module displays the most recent 20 administrative changes. It does not display secrets, raw execution summaries, or arbitrary error detail.

## Monitoring

The overview refreshes every 15 seconds when visible. Runtime ownership comes from `scheduled_jobs`; active worker evidence comes from `worker_heartbeats` (90-second threshold, most recent 100 rows). The seven-day success rate includes only terminal runs and includes timeouts in its denominator; no completed runs displays an em dash. The chart uses seven UTC calendar days from `scheduled_job_runs`. History is filtered and bounded to 50 entries per page, maximum 200 pages per filter. Date/time is shown in UTC. No sample data is inserted into any existing database.

## Migration and release

The additive migration `20261213000200_scheduler_admin_audit` creates a separate audit table and indexes with a foreign key to `scheduled_jobs`. It does not change existing row data. It takes a foreign-key validation lock on the small scheduler configuration table. Installer integration applies all migrations to a fresh, disposable PostgreSQL 17 container, not to the development or production database. Before migrating an existing database, follow AGENTS.md and OPERATIONS.md: inspect pending migrations and grants, verify a pre-migration archive and recovery, confirm target and maintenance window, obtain explicit approval. Deploy reviewed schema before starting the V2 Web image. No implicit migrations at Web startup.

The installer runs scheduler unit tests, mail regression, existing multi-worker integration and the complete P22.3 business/restore fixture with real P22.4 control/audit/statistics cases. It generates Prisma client source and runs TypeScript and changed-file ESLint. The production browser acceptance suite additionally exercises admin navigation, history filters and restricted role access, to be executed with the new candidate image during P22.6/P25. It must not be run against an existing customer database.
