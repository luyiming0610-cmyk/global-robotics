\set ON_ERROR_STOP on
\getenv app_password APP_PASSWORD
\getenv backup_password BACKUP_PASSWORD
BEGIN;
CREATE ROLE robotics_app LOGIN PASSWORD :'app_password';
CREATE ROLE robotics_backup LOGIN PASSWORD :'backup_password';
GRANT CONNECT ON DATABASE robotics TO robotics_app, robotics_backup;
GRANT USAGE ON SCHEMA public TO robotics_app, robotics_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO robotics_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO robotics_app;
GRANT pg_read_all_data TO robotics_backup;
COMMIT;
