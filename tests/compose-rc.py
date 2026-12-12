"""Disposable Docker acceptance. Run from the repository root with Python 3."""
import http.client
import argparse
import json
import os
import secrets
import socket
import ssl
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import urlparse

parser = argparse.ArgumentParser(description="Isolated candidate-image HTTPS acceptance")
parser.add_argument("--business-stage", choices=["login", "rfq", "quotation", "feedback", "order"])
args = parser.parse_args()
project = "grrc" + secrets.token_hex(5)
image = os.environ["RC_IMAGE"]
built_origin = subprocess.run(["docker", "run", "--rm", "--network", "none", "--entrypoint", "node",
                               image, "-e", "process.stdout.write(process.env.BUILT_SITE_ORIGIN || '')"],
                              capture_output=True, text=True, timeout=60, check=True).stdout.strip()
parsed_origin = urlparse(built_origin) if built_origin else None
if parsed_origin and (parsed_origin.scheme != "https" or parsed_origin.hostname != "localhost" or not parsed_origin.port):
    raise RuntimeError("Candidate image Origin is incompatible with isolated localhost HTTPS acceptance")
with tempfile.TemporaryDirectory(prefix="gr-rc-") as folder:
    root = Path(folder)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", parsed_origin.port if parsed_origin else 0))
        port = sock.getsockname()[1]
    origin = f"https://localhost:{port}"
    env = {**os.environ, "RELEASE_IMAGE":image, "SITE_DOMAIN":f"localhost:{port}",
           "PUBLIC_SITE_ORIGIN":built_origin, "CONFIG_DIR":root.as_posix(), "OPS_ALERT_WEBHOOK_URL":"",
           "PRODUCTION_RFQ_ENABLED":"true" if args.business_stage else "false","MAIL_NOTIFICATIONS_ENABLED":"false","OFFSITE_BACKUP_DIR":"/offsite"}
    for name in ["AUTH_SECRET","DB_OWNER_PASSWORD","APP_PASSWORD","BACKUP_PASSWORD"]:
        env[name] = secrets.token_hex(32)
    for name in ["BACKUP_DIR","OFFSITE_MOUNT"]:
        d = root / name
        d.mkdir()
        d.chmod(0o777)
        env[name] = d.as_posix()
    (root/"backup.key").write_text(secrets.token_hex(32))
    (root/"pg_service.conf").write_text("[robotics]\nhost=db\ndbname=robotics\nuser=robotics_backup\n")
    proxy = Path("deploy/caddy/Caddyfile").read_text().replace("{$SITE_DOMAIN:localhost} {","localhost {\n tls internal")
    (root/"Caddyfile").write_text(proxy)
    overlay = root/"overlay.yaml"
    overlay.write_text(f"""services:
  web:
    environment:
      GR_BUYER_FEEDBACK_DIAGNOSTICS: "{1 if args.business_stage else 0}"
  https-proxy:
    ports: !override ["127.0.0.1:{port}:443"]
    volumes:
      - "{(root/'Caddyfile').as_posix()}:/etc/caddy/Caddyfile:ro"
""",encoding="utf-8")
    command = ["docker","compose","--env-file","deploy/production.env.example","-p",project,"-f","deploy/compose.production.yaml","-f","deploy/compose.https.yaml","-f",str(overlay),"--profile","https"]
    def dc(*args, stdin=None, extra=None):
        result = subprocess.run(command+list(args),input=stdin,text=True,encoding="utf-8",errors="replace",capture_output=True,
                                env={**env,**(extra or {})},timeout=360)
        if result.returncode:
            msg=result.stderr[-1200:]
            for k in ("APP_PASSWORD","DB_OWNER_PASSWORD","BACKUP_PASSWORD","AUTH_SECRET"):
                msg=msg.replace(env[k],"[redacted]")
            raise RuntimeError(msg)
        return result.stdout.strip()
    def sql(query):
        return dc("exec","-T","db","psql","-XAt","-v","ON_ERROR_STOP=1","-U","postgres","-d","robotics",stdin=query)
    def request(path, data=None, headers=None):
        conn=http.client.HTTPSConnection("localhost",port,context=ctx,timeout=30)
        try:
            conn.request("POST" if data is not None else "GET",path,
                         json.dumps(data) if data is not None else None,
                         {"Origin":origin,"Content-Type":"application/json",**(headers or {})})
            response=conn.getresponse()
            return response.status, dict(response.getheaders()),response.read()
        finally: conn.close()
    try:
        dc("build","scheduler")
        dc("up","-d","--wait","db")
        dc("exec","-T","-e","APP_PASSWORD","-e","BACKUP_PASSWORD","db","psql","-X","-U","postgres","-d","robotics",stdin=Path("deploy/init-roles.sql").read_text())
        admin_url=f"postgresql://postgres:{env['DB_OWNER_PASSWORD']}@db:5432/robotics"
        dc("run","-T","--rm","--no-deps","-e","DATABASE_URL","web","node","node_modules/prisma/build/index.js","migrate","deploy",extra={"DATABASE_URL":admin_url})
        sql("REVOKE ALL ON _prisma_migrations FROM robotics_app; GRANT SELECT ON _prisma_migrations TO robotics_app;")
        password=secrets.token_hex(22)
        dc("run","-T","--rm","--no-deps","web","node","scripts/init-first-admin.mjs","rc@example.invalid",stdin=password)
        dc("up","-d","--no-build","--wait","web","attribution-worker","scheduler","https-proxy")
        expected_image_id = subprocess.check_output(
            ["docker", "image", "inspect", image,
             "--format", "{{.Id}}"],
            text=True
        ).strip()
        container_id = dc("ps", "-q", "web")
        actual_image_id = subprocess.check_output(
            ["docker", "inspect", container_id,
             "--format", "{{.Image}}"],
            text=True
        ).strip()
        assert actual_image_id == expected_image_id
        print("RUNNING WEB IMAGE VERIFIED:", actual_image_id, flush=True)

        # Start TLS issuance before reading the local CA.
        pem=dc("exec","-T","https-proxy","cat","/data/caddy/pki/authorities/local/root.crt")
        ctx=ssl.create_default_context(cadata=pem)
        assert request("/api/health")[0]==200
        if not args.business_stage:
            status, headers, _=request("/api/auth/sign-in/email",{"email":"rc@example.invalid","password":password})
            assert status==200, status
            cookie=next(v for k,v in headers.items() if k.lower()=="set-cookie")
            assert "secure" in cookie.lower() and "httponly" in cookie.lower()
        if args.business_stage:
            ca_file = root / "caddy-root-ca.pem"
            ca_file.write_text(pem, encoding="utf-8")
            business_env = {**env, "GR_TEST_ORIGIN": origin, "GR_TEST_PASSWORD": password,
                            "GR_TEST_STAGE": args.business_stage, "GR_TEST_COMPOSE_COMMAND": json.dumps(command[1:]),
                            "NODE_EXTRA_CA_CERTS": str(ca_file)}
            completed = subprocess.run(["node", "tests/production-business.mjs"], env=business_env,
                                       capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=900)
            for line in completed.stdout.splitlines():
                print(line, flush=True)
            if completed.returncode:
                # The browser harness emits only stage names and safe assertion metadata.
                print(completed.stderr[-2000:], flush=True)
                raise RuntimeError("Business acceptance failed at stage " + args.business_stage)
        assert request("/api/traffic",{"action":"grant","consent":True},{"Origin":"https://elsewhere.invalid"})[0]==403
        status,_,body=request("/api/traffic",{"action":"grant","consent":True})
        assert status==200
        assert request("/api/traffic",{"action":"withdraw","visitor":json.loads(body)["visitor"]})[0]==200
        for attempt in range(30):
            record=sql("""SELECT concat_ws('|',id,filename,sha256) FROM backup_records WHERE status='VERIFIED' AND encrypted AND "offsiteStatus"='VERIFIED' LIMIT 1;""")
            if record: break
            time.sleep(2)
        assert record, "scheduler backup missing"
        bid,filename,sha=record.split("|")
        dc("run","-T","--rm","--no-deps","-e","PG_RESTORE_DRILL_URL","-e","BACKUP_RECORD_ID","-e","BACKUP_ARCHIVE_PATH","-e","BACKUP_EXPECTED_SHA256","scheduler","scripts/restore-drill.mjs",
           extra={"PG_RESTORE_DRILL_URL":admin_url,"BACKUP_RECORD_ID":bid,"BACKUP_ARCHIVE_PATH":"/offsite/"+filename,"BACKUP_EXPECTED_SHA256":sha})
        assert sql("""SELECT count(*) FROM backup_records WHERE "restoreVerifiedAt" IS NOT NULL;""")=="1"
        sql("""INSERT INTO worker_heartbeats ("workerId",kind,instance,pid,status,"startedAt","lastBeatAt") VALUES ('rc-stale','attribution','rc',1,'RUNNING',now(),now()-interval '5 minutes');""")
        for _ in range(2):
            dc("exec","-T","scheduler","node","scripts/ops-monitor.mjs")
        assert sql("SELECT count(*) FROM operational_alerts WHERE key='worker.attribution.stale' AND status='OPEN' AND occurrences>=2;")=="1"
        sql("""UPDATE worker_heartbeats SET status='STOPPED' WHERE "workerId"='rc-stale';""")
        dc("exec","-T","scheduler","node","scripts/ops-monitor.mjs")
        assert sql("SELECT status FROM operational_alerts WHERE key='worker.attribution.stale';")=="RESOLVED"
        dc("restart","db","web","attribution-worker","scheduler")
        dc("up","-d","--wait","--no-build")
        assert request("/api/health")[0]==200
        previous=os.environ.get("RC_PREVIOUS_IMAGE")
        if previous:
            dc("up","-d","--no-build","--pull","never","--wait","web",extra={"RELEASE_IMAGE":previous})
            assert request("/api/health")[0]==200
            dc("up","-d","--no-build","--pull","never","--wait","web")
            assert request("/api/health")[0]==200
            print("Previous Web image and final release both passed readiness",flush=True)
        print("Passed trusted HTTPS login, cookie, origin rejection, consent withdrawal, encrypted backup, restore and restart",flush=True)
    finally:
        if args.business_stage:
            try:
                import re
                logs = dc("logs", "--no-color", "--tail", "1000", "web")
                print("BUYER FEEDBACK TRACE:", json.dumps({
                    "entered": logs.count("[Buyer feedback] ENTERED"),
                    "completed": logs.count("[Buyer feedback] COMPLETED"),
                    "failed": logs.count("[Buyer feedback failure]")
                }), flush=True)
                for line in logs.splitlines():
                    marker = "[Buyer feedback failure]"
                    if marker not in line:
                        continue
                    try:
                        data = json.loads(
                            line.split(marker, 1)[1].strip()
                        )
                        safe = {}
                        for key in [
                            "phase", "category",
                            "prismaCode", "databaseCode"
                        ]:
                            value = data.get(key)
                            if isinstance(value, str) and re.fullmatch(
                                r"[A-Za-z0-9_-]{1,80}", value
                            ):
                                safe[key] = value
                            else:
                                safe[key] = None
                        elapsed = data.get("elapsedMs")
                        safe["elapsedMs"] = (
                            elapsed if isinstance(elapsed, (int, float))
                            else None
                        )
                        print("SERVER FEEDBACK DIAGNOSTIC:",
                              json.dumps(safe), flush=True)
                    except (ValueError, TypeError):
                        pass
            except Exception:
                print("FEEDBACK DIAGNOSTICS UNAVAILABLE", flush=True)
        dc("down","--volumes","--remove-orphans")
