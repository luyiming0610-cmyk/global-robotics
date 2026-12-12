-- Stable digest over original columns for the 31-to-34 comparison.
-- The migration ledger and three new operations tables are checked separately.
SELECT format(
  'SELECT %L, count(*), encode(sha256(convert_to(coalesce(string_agg(h, '''' ORDER BY h), ''''), ''UTF8'')), ''hex'') FROM (SELECT encode(sha256(convert_to((to_jsonb(t) - %L::text[])::text, ''UTF8'')), ''hex'') AS h FROM %I.%I t) r;',
  tablename,
  CASE tablename WHEN 'companies' THEN '{status}' WHEN 'contacts' THEN '{position}'
       WHEN 'traffic_visitors' THEN '{revokedAt}' ELSE '{}' END,
  schemaname, tablename)
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename NOT IN ('_prisma_migrations','worker_heartbeats','operational_alerts','backup_records')
ORDER BY tablename
\gexec
