#!/usr/bin/env python3
"""Disposable production-image HTTPS verification. Never loads .env or publishes private APIs.

Requires locally built images, Docker Compose, Java 25 tools, OpenSSL, Node 24,
and the existing frontend Playwright installation. See deploy/README.md.
"""
import argparse
import base64
import hashlib
import http.server
import json
import os
from pathlib import Path
import re
import secrets
import signal
import shutil
import socket
import ssl
import subprocess
import tempfile
import tarfile
import threading
import time
import urllib.request
import uuid
import zipfile

ROOT = Path(__file__).resolve().parents[2]
LABEL = "com.mortisai.https-verification"
PG_IMAGE = "pgvector/pgvector@sha256:494f5c1091d49ad96d6070f07ce3c08d92912d6edce1e1595028eb6bbd1db71d"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def validate_config(config, project, database, directory):
    """Fail before creation if a generated configuration can reach existing storage."""
    require(re.fullmatch(r"mortis-https-[a-f0-9]{32}", project), "Invalid project identity")
    require(database == "mortis_fullstack_" + project.removeprefix("mortis-https-"), "Invalid database")
    require(config["name"] == project, "Wrong project")
    require(set(config["services"]) == {"caddy", "frontend", "backend", "postgres", "installer", "provider"}, "Unexpected services")
    for name, network in config["networks"].items():
        require(network["internal"] == (name != "ingress") and network["name"] == project + "_" + name and not network.get("external"), "Unsafe network")
    for name, volume in config["volumes"].items():
        require(volume["name"] == project + "_" + name and not volume.get("external") and not volume.get("driver_opts"), "Unsafe volume")
    allowed_binds = {str(directory / "Caddyfile"), str(directory / "certs"), str(ROOT / "frontend/tests/support/openai.mjs")}
    for name, service in config["services"].items():
        require(service["container_name"] == project + "-" + name, "Wrong container name")
        require(service["platform"] == "linux/amd64" and not service.get("privileged"), "Unsafe runtime")
        require(service["restart"] == "no", "Test restart policy must be bounded")
        require(name == "caddy" or "ingress" not in service.get("networks", {}), "Only Caddy may use ingress")
        for port in service.get("ports", []):
            require(name == "caddy" and port["host_ip"] == "127.0.0.1" and port["target"] in (80, 443), "Unsafe published port")
        for mount in service.get("volumes", []):
            if mount["type"] == "bind":
                require(mount["source"] in allowed_binds and mount["read_only"], "Unsafe host mount")
            else:
                require(mount["type"] == "volume" and mount["source"] in config["volumes"] and name != "postgres", "Unsafe data mount")
        environment = service.get("environment", {})
        if name in ("backend", "installer"):
            require(environment["DB_HOST"] == "postgres" and environment["DB_PORT"] == "5432" and environment["DB_NAME"] == database, "Unsafe database target")
        if name == "backend":
            require(environment["SESSION_COOKIE_SECURE"] == "true" and environment["APP_HOST"] == "0.0.0.0", "Authentication settings changed")
        if name == "frontend":
            require(re.fullmatch(r"https://localhost:[0-9]{5}", environment.get("PUBLIC_ORIGIN", "")), "Unsafe frontend origin")
        for key, value in environment.items():
            if key.endswith("API_KEY"):
                require(value in ("", "test-fixture-key", "xai-fixture-key", "embedding-fixture-key"), "Real provider key")
            if key.endswith("BASE_URL"):
                require(value == "http://127.0.0.1:4198/v1", "Nonlocal provider")
    pg = config["services"]["postgres"]
    require(pg["image"] == PG_IMAGE and not pg.get("volumes") and pg["tmpfs"] == ["/var/lib/postgresql/data:rw,nosuid,noexec,size=512m,mode=700"], "SQL must use disposable tmpfs")
    require(pg["environment"]["POSTGRES_DB"] == database, "Postgres database mismatch")
    require(config["services"]["provider"]["network_mode"] == "service:backend", "Provider must share backend loopback")


class Harness:
    def __init__(self, args):
        self.args = args
        self.run_id = uuid.uuid4().hex
        self.project = "mortis-https-" + self.run_id
        self.database = "mortis_fullstack_" + self.run_id
        self.user = "https_" + self.run_id[:12]
        self.password = secrets.token_urlsafe(36)
        self.control_key = secrets.token_urlsafe(36)
        self.directory = Path(tempfile.mkdtemp(prefix=self.project + "-")).resolve()
        self.directory.chmod(0o700)
        self.env = {k: os.environ[k] for k in ("PATH", "HOME", "USER", "TMPDIR", "JAVA_HOME") if k in os.environ}
        self.ids = {}
        self.baseline = {}
        self.control = None
        self.lock = threading.Lock()
        self.report = {"project": self.project, "provider": args.provider, "selection": args.grep or "full suite", "checks": [], "samples": {}}
        self.config = None

    def command(self, args, *, data=None, env=None, timeout=300, check=True, cwd=ROOT):
        result = subprocess.run(args, input=data, env=env or self.env, cwd=cwd, text=True, capture_output=True, timeout=timeout)
        if check and result.returncode:
            path = self.directory / "failure.log"
            path.write_text(result.stdout + result.stderr)
            path.chmod(0o600)
            raise RuntimeError("Command failed; private diagnostics: " + str(path))
        return result

    def docker(self, *args, **kwargs):
        return self.command(["docker", *args], **kwargs).stdout.strip()

    def inspect(self, kind, name):
        return json.loads(self.docker(kind, "inspect", name))[0]

    def resources(self, kind):
        args = {"container": ("ps", "-aq", "--no-trunc"), "volume": ("volume", "ls", "-q"), "network": ("network", "ls", "-q", "--no-trunc")}[kind]
        return set(self.docker(*args).split())

    def passed(self, message):
        self.report["checks"].append(message)
        print("PASS:", message, flush=True)

    def owned(self, kind, name):
        data = self.inspect(kind, name)
        labels = (data["Config"] if kind == "container" else data).get("Labels") or {}
        identity = data["Name"] if kind == "volume" else data["Id"]
        require(labels.get(LABEL) == self.run_id and labels.get("com.docker.compose.project") == self.project, "Unknown cleanup/resource ownership")
        require(identity not in self.baseline[kind], "Existing resource is not disposable")
        return data

    def verify(self, service):
        data = self.owned("container", self.ids[service])
        expected = self.config["services"][service]
        require(data["Name"] == "/" + expected["container_name"] and data["Config"]["Image"] == expected["image"], "Container identity changed")
        host = data["HostConfig"]
        require(not host["Privileged"] and not host.get("VolumesFrom"), "Unexpected container privileges")
        require(host["RestartPolicy"]["Name"] == "no", "Unexpected restart policy")
        for port, bindings in (host.get("PortBindings") or {}).items():
            require(service == "caddy" and port in ("80/tcp", "443/tcp") and all(b["HostIp"] == "127.0.0.1" for b in bindings), "Non-loopback/private published port")
        if service == "caddy" and data["State"]["Running"]:
            for port in ("80/tcp", "443/tcp"):
                require(data["NetworkSettings"]["Ports"].get(port) == host["PortBindings"][port], "Loopback ingress is not effective")
        if service == "provider":
            require(host["NetworkMode"] == "container:" + self.ids["backend"], "Provider namespace mismatch")
        else:
            require(set(data["NetworkSettings"]["Networks"]) == {self.config["networks"][n]["name"] for n in expected["networks"]}, "Unexpected network membership")
            for network in data["NetworkSettings"]["Networks"]:
                internal = self.owned("network", network)["Internal"]
                require(internal or (service == "caddy" and network == self.project + "_ingress"), "External application network")
        allowed = {str(self.directory / "Caddyfile"), str(self.directory / "certs"), str(ROOT / "frontend/tests/support/openai.mjs")}
        allowed = {str(Path(path).resolve()) for path in allowed}
        if self.report.get("docker", {}).get("OperatingSystem") == "Docker Desktop":
            allowed |= {"/host_mnt" + path for path in allowed}
        for mount in data["Mounts"]:
            if mount["Type"] == "volume":
                require(service != "postgres" and mount["Name"] in {v["name"] for v in self.config["volumes"].values()}, "Unexpected volume")
                self.owned("volume", mount["Name"])
            elif mount["Type"] == "bind":
                require(str(Path(mount["Source"]).resolve()) in allowed and not mount["RW"], "Unexpected host mount: " + mount["Source"])
            else:
                require(mount["Type"] == "tmpfs", "Unexpected mount type")
        actual = dict(item.split("=", 1) for item in data["Config"]["Env"])
        for key, value in expected.get("environment", {}).items():
            require(actual.get(key) == str(value), "Container environment mismatch")
        if service == "postgres":
            require(host["Tmpfs"].get("/var/lib/postgresql/data") == "rw,nosuid,noexec,size=512m,mode=700", "SQL storage is not tmpfs")
        return data

    def execute(self, service, *args, data=None):
        self.verify(service)
        return self.docker("exec", *(["-i"] if data is not None else []), self.ids[service], *args, data=data)

    def sql(self, query):
        return self.execute("postgres", "psql", "-X", "-U", self.user, "-d", self.database, "-At", "-v", "ON_ERROR_STOP=1", "-c", query)

    def database_proof(self):
        require(self.sql("SELECT current_database()||'|'||current_user||'|'||current_setting('server_version_num')").startswith(self.database + "|" + self.user + "|17"), "Database identity mismatch")

    def compose(self, *args):
        return self.docker("compose", "--env-file", "/dev/null", "-p", self.project, "-f", str(self.directory / "compose.json"), "--profile", "maintenance", *args)

    def wait(self, name, timeout=180):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            state = self.verify(name)["State"]
            if state.get("Health", {}).get("Status") == "healthy":
                return
            if state["Status"] == "exited":
                break
            time.sleep(1)
        log = self.command(["docker", "logs", self.ids[name]], check=False)
        path = self.directory / (name + ".log")
        path.write_text(log.stdout + log.stderr)
        path.chmod(0o600)
        raise RuntimeError("Readiness failed for " + name + "; private log: " + str(path))

    def port(self):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            return sock.getsockname()[1]

    def certificate(self):
        certs = self.directory / "certs"
        certs.mkdir(mode=0o700)
        self.command(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=Mortis disposable " + self.run_id, "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-keyout", str(certs / "ca.key"), "-out", str(certs / "ca.crt")])
        self.command(["openssl", "req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost", "-keyout", str(certs / "server.key"), "-out", str(certs / "server.csr")])
        ext = certs / "extensions"
        ext.write_text("subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n")
        self.command(["openssl", "x509", "-req", "-in", str(certs / "server.csr"), "-CA", str(certs / "ca.crt"), "-CAkey", str(certs / "ca.key"), "-CAcreateserial", "-days", "2", "-extfile", str(ext), "-out", str(certs / "leaf.crt")])
        self.command(["openssl", "verify", "-CAfile", str(certs / "ca.crt"), "-verify_hostname", "localhost", str(certs / "leaf.crt")])
        # Include the isolated root in this test chain so Chromium can match its SPKI.
        (certs / "server.crt").write_text((certs / "leaf.crt").read_text() + (certs / "ca.crt").read_text())
        public = self.command(["openssl", "x509", "-in", str(certs / "ca.crt"), "-pubkey", "-noout"]).stdout
        der = subprocess.run(["openssl", "pkey", "-pubin", "-outform", "DER"], input=public.encode(), capture_output=True, check=True, env=self.env).stdout
        self.pin = base64.b64encode(hashlib.sha256(der).digest()).decode()
        for path in certs.iterdir():
            path.chmod(0o600)
        # The issuing key is no longer needed and is never mounted into Caddy.
        (certs / "ca.key").unlink()
        self.tls = ssl.create_default_context(cafile=str(certs / "ca.crt"))

    def configure(self):
        self.https_port, self.http_port, self.control_port = self.port(), self.port(), self.port()
        require(len({self.https_port, self.http_port, self.control_port}) == 3, "Port collision")
        self.origin = "https://localhost:" + str(self.https_port)
        environment = self.env | {"DOMAIN": "localhost", "FRONTEND_IMAGE": self.args.frontend_image, "BACKEND_IMAGE": self.args.backend_image, "DB_NAME": self.database, "DB_USER": self.user, "DB_PASSWORD": self.password}
        config = json.loads(self.command(["docker", "compose", "--env-file", "/dev/null", "-p", self.project, "-f", "deploy/compose.yaml", "--profile", "maintenance", "config", "--format", "json"], env=environment).stdout)
        config["volumes"].pop("postgres_data")
        for kind in ("networks", "volumes"):
            for name, spec in config[kind].items():
                spec.update(name=self.project + "_" + name, labels={LABEL: self.run_id})
                if kind == "networks":
                    spec["internal"] = True
        # Docker does not publish ports for containers on internal-only networks.
        # Only Caddy joins this bridge; application/provider/SQL networks stay internal.
        config["networks"]["ingress"] = {"name": self.project + "_ingress", "internal": False, "labels": {LABEL: self.run_id}}
        for name, spec in config["services"].items():
            spec.update(container_name=self.project + "-" + name, labels={LABEL: self.run_id}, restart="no")
            spec.pop("ports", None)
        pg = config["services"]["postgres"]
        pg.pop("volumes")
        pg.update(image=PG_IMAGE, tmpfs=["/var/lib/postgresql/data:rw,nosuid,noexec,size=512m,mode=700"])
        backend = config["services"]["backend"]
        config["services"]["frontend"]["environment"]["PUBLIC_ORIGIN"] = self.origin
        backend["environment"].update(LLM_PROVIDER=self.args.provider, OPENAI_API_KEY="test-fixture-key" if self.args.provider == "openai" else "", XAI_API_KEY="xai-fixture-key" if self.args.provider == "xai" else "", OPENAI_BASE_URL="http://127.0.0.1:4198/v1", XAI_BASE_URL="http://127.0.0.1:4198/v1", OPENAI_TIMEOUT_SECONDS="20", XAI_TIMEOUT_SECONDS="20", EMBEDDING_BASE_URL="http://127.0.0.1:4198/v1", EMBEDDING_API_KEY="embedding-fixture-key", EMBEDDING_DIMENSIONS="3", MEMORY_SEMANTIC_ENABLED="true", MEMORY_LLM_MIN_TURNS="1", SUMMARY_RECENT_TURNS="2", SUMMARY_MIN_TURNS="2")
        installer = config["services"]["installer"]
        installer.update(entrypoint=["/bin/sh", "-c"], command=["exec sleep infinity"], tmpfs=["/tmp:rw,nosuid,noexec,size=256m,mode=1777"])
        config["services"]["provider"] = {"image": self.args.frontend_image, "platform": "linux/amd64", "container_name": self.project + "-provider", "labels": {LABEL: self.run_id}, "restart": "no", "network_mode": "service:backend", "entrypoint": ["node", "/fixture.mjs"], "environment": {"MORTIS_HTTPS_DISPOSABLE": "1", "FAKE_LLM_PORT": "4198", "FAKE_LLM_PROVIDER": self.args.provider}, "volumes": [{"type": "bind", "source": str(ROOT / "frontend/tests/support/openai.mjs"), "target": "/fixture.mjs", "read_only": True}], "read_only": True, "cap_drop": ["ALL"], "security_opt": ["no-new-privileges:true"], "mem_limit": "268435456"}
        caddy = config["services"]["caddy"]
        caddy["networks"]["ingress"] = None
        caddy["networks"]["application"] = None  # Test-only backend/provider inspection paths.
        caddy["ports"] = [{"target": 443, "published": str(self.https_port), "host_ip": "127.0.0.1", "protocol": "tcp"}, {"target": 80, "published": str(self.http_port), "host_ip": "127.0.0.1", "protocol": "tcp"}]
        caddy["volumes"][0]["source"] = str(self.directory / "Caddyfile")
        caddy["volumes"].append({"type": "bind", "source": str(self.directory / "certs"), "target": "/certs", "read_only": True})
        source = (ROOT / "deploy/Caddyfile").read_text()
        require(source.count("{$DOMAIN} {") == 1 and "lb_retries 0" in source, "Unexpected production Caddyfile")
        source = source.replace("{$DOMAIN} {", "https://localhost {\n tls /certs/server.crt /certs/server.key\n handle_path /__verify/backend/* {\n reverse_proxy backend:8080 {\n lb_retries 0\n }\n }\n handle_path /__verify/provider* {\n reverse_proxy backend:4198 {\n lb_retries 0\n }\n }")
        source = "{\n auto_https disable_redirects\n admin off\n}\n" + source + "\nhttp://localhost {\n redir " + self.origin + "{uri} 308\n}\n"
        (self.directory / "Caddyfile").write_text(source)
        validate_config(config, self.project, self.database, self.directory)
        self.config = config
        path = self.directory / "compose.json"
        path.write_text(json.dumps(config))
        path.chmod(0o600)
        self.compose("config", "--quiet")

    def install(self):
        self.docker("start", self.ids["postgres"])
        self.wait("postgres")
        self.database_proof()
        require(self.sql("SELECT count(*) FROM information_schema.tables WHERE table_schema='public'") == "0", "Nonempty database")
        self.sql("COMMENT ON DATABASE " + self.database + " IS 'mortis-fullstack:" + self.run_id + "'")
        self.docker("start", self.ids["installer"])
        admin_password = secrets.token_urlsafe(36)
        self.execute("installer", "sh", "-c", "umask 077; mkdir /tmp/bootstrap; cat > /tmp/bootstrap/input", data="bootstrap@example.test\nDisposable Bootstrap\n" + admin_password + "\n")
        for step in ("prepare", "bootstrap", "backfill", "finalize", "upgrade-security", "verify-security", "upgrade-schema", "verify-schema"):
            self.database_proof()
            args = ["java", "-jar", "/app/app.jar", "--installation-command=" + step, "--confirm-database=postgres:5432/" + self.database]
            if not step.startswith("verify"):
                args.append("--acknowledge-backup=true")
            if step == "bootstrap":
                args.append("--bootstrap-file=/tmp/bootstrap/input")
            require("Installation " + step + " succeeded." in self.execute("installer", *args), "Installation failed")
        self.execute("installer", "rm", "/tmp/bootstrap/input")
        self.passed("Disposable V15 installation and ownership verification")
        # The full suite has 47 specs. Each authenticated test claims an independent pair.
        self.pool = [[{"email": f"fullstack-{role}-{i}@example.test", "name": f"Fullstack {role.upper()} {i}", "password": secrets.token_urlsafe(32)} for role in ("a", "b")] for i in range(50)]
        jar = self.directory / "app.jar"
        self.docker("cp", self.ids["installer"] + ":/app/app.jar", str(jar))
        unpacked = self.directory / "fixture"
        unpacked.mkdir(mode=0o755)  # Contains public image classes only; JRE user must read docker-copied files.
        with zipfile.ZipFile(jar) as archive:
            for entry in archive.infolist():
                if entry.filename.startswith(("BOOT-INF/classes/", "BOOT-INF/lib/")):
                    require(".." not in Path(entry.filename).parts, "Unsafe jar entry")
                    archive.extract(entry, unpacked)
        jar.unlink()
        classpath = os.pathsep.join([str(unpacked / "BOOT-INF/classes"), str(unpacked / "BOOT-INF/lib/*")])
        self.command(["javac", "--release", "25", "-cp", classpath, "-d", str(unpacked), str(ROOT / "frontend/tests/support/fullstack/FixtureUsers.java")])
        # Docker's archive upload rejects read-only rootfs, including this tmpfs target.
        # Extract public fixture classes through the running non-root process instead.
        archive_path = self.directory / "fixture.tar"
        with tarfile.open(archive_path, "w") as archive:
            archive.add(unpacked, arcname="fixture")
        self.verify("installer")
        with archive_path.open("rb") as source:
            result = subprocess.run(["docker", "exec", "-i", self.ids["installer"], "tar", "--no-same-owner", "-xf", "-", "-C", "/tmp"], stdin=source, capture_output=True, env=self.env, timeout=180)
        archive_path.unlink()
        require(result.returncode == 0, "Fixture extraction into installer tmpfs failed")
        self.database_proof()
        fixture_env = {"MORTIS_HTTPS_DISPOSABLE": "1", "MORTIS_FULLSTACK_FIXTURE_USERS": "jdbc", "MORTIS_FULLSTACK_RUN_ID": self.run_id, "SPRING_DATASOURCE_URL": "jdbc:postgresql://postgres:5432/" + self.database, "SPRING_DATASOURCE_USERNAME": self.user, "SPRING_DATASOURCE_PASSWORD": self.password}
        # docker exec environment names only: generated values travel in the subprocess environment.
        args = ["docker", "exec", "-i"]
        for key in fixture_env:
            args += ["-e", key]
        args += [self.ids["installer"], "java", "-cp", "/tmp/fixture:/tmp/fixture/BOOT-INF/classes:/tmp/fixture/BOOT-INF/lib/*", "FixtureUsers"]
        self.command(args, env=self.env | fixture_env, data="".join(a["email"] + "\n" + a["name"] + "\n" + a["password"] + "\n" for pair in self.pool for a in pair))
        identities = self.directory / "identities.json"
        identities.write_text(json.dumps({"pool": self.pool, "controlKey": self.control_key}))
        identities.chmod(0o600)
        self.verify("installer")
        self.docker("stop", "--time", "2", self.ids["installer"])
        self.passed("Unique test account pairs provisioned by guarded JDBC fixture")

    def sample(self, name):
        with self.lock:
            sample = {}
            for service in ("backend", "frontend", "postgres", "caddy", "provider"):
                self.verify(service)
            rows = self.docker("stats", "--no-stream", "--format", "{{json .}}", *(self.ids[s] for s in ("backend", "frontend", "postgres", "caddy", "provider")))
            for row in rows.splitlines():
                stats = json.loads(row)
                service = stats["Name"].removeprefix(self.project + "-")
                sample[service] = {k: stats[k] for k in ("CPUPerc", "MemUsage", "MemPerc", "PIDs")}
                sample[service]["cgroup"] = self.execute(service, "sh", "-c", 'for f in memory.peak memory.events; do echo "$f"; cat "/sys/fs/cgroup/$f"; done')
                require("\noom_kill 0\n" in "\n" + sample[service]["cgroup"] + "\n", "Container OOM event")
            self.report["samples"][name] = sample

    def start_control(self):
        harness = self
        class Control(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass
            def do_GET(self):
                self.send_response(200 if self.path == "/ready" else 404)
                self.send_header("Content-Type", "application/json")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(json.dumps({"ready": self.path == "/ready", "directory": str(harness.directory)}).encode())
            def do_POST(self):
                status = 403
                if secrets.compare_digest(self.headers.get("X-Fixture-Key", ""), harness.control_key):
                    try:
                        if self.path.startswith("/expire/"):
                            user_id = self.path.removeprefix("/expire/")
                            require(re.fullmatch(r"[a-f0-9-]{36}", user_id), "Invalid user")
                            harness.database_proof()
                            harness.sql("UPDATE spring_session SET expiry_time=0,last_access_time=0 WHERE principal_name='" + user_id + "' AND EXISTS (SELECT 1 FROM app_users WHERE id='" + user_id + "'::uuid AND normalized_email LIKE 'fullstack-%@example.test')")
                            status = 204
                        elif self.path in ("/sample/active-sse", "/sample/concurrent-sse"):
                            harness.sample(self.path.rsplit("/", 1)[1])
                            status = 204
                    except Exception:
                        status = 503
                self.send_response(status)
                self.end_headers()
        self.control = http.server.ThreadingHTTPServer(("127.0.0.1", self.control_port), Control)
        threading.Thread(target=self.control.serve_forever, daemon=True).start()

    def ready(self):
        deadline = time.monotonic() + 90
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=self.tls))
        while time.monotonic() < deadline:
            try:
                with opener.open(self.origin + "/login", timeout=5) as response:
                    if response.status == 200:
                        return
            except Exception:
                time.sleep(1)
        raise RuntimeError("HTTPS readiness failed")

    def tests(self):
        self.start_control()
        environment = self.env | {"MORTIS_HTTPS_DISPOSABLE": "1", "MORTIS_HTTPS_ORIGIN": self.origin, "MORTIS_HTTPS_CA_SPKI": self.pin, "NODE_EXTRA_CA_CERTS": str(self.directory / "certs/ca.crt"), "MORTIS_FULLSTACK_READY_PORT": str(self.control_port), "MORTIS_HTTPS_HTTP_ORIGIN": "http://localhost:" + str(self.http_port), "MORTIS_HTTPS_RESULTS": str(self.directory / "results.json")}
        self.sample("idle")
        print("Running HTTPS Playwright suite with", self.args.provider, "fixture; logs remain private.", flush=True)
        args = ["node", "node_modules/@playwright/test/cli.js", "test", "--config", "playwright.https.config.ts"]
        if self.args.grep:
            args += ["--grep", self.args.grep]
        result = self.command(args, env=environment, timeout=1800, check=False, cwd=ROOT / "frontend")
        (self.directory / "playwright.log").write_text(result.stdout + result.stderr)
        report = json.loads((self.directory / "results.json").read_text())
        self.report["tests"] = report.get("stats", {})
        failed = []
        def visit(suite):
            for spec in suite.get("specs", []):
                if not spec["ok"]:
                    failed.append(spec["title"])
            for child in suite.get("suites", []):
                visit(child)
        visit(report)
        self.report["failed_tests"] = failed
        print("Test counts:", json.dumps(self.report["tests"]), flush=True)
        for title in failed:
            print("FAILED:", title, flush=True)
        self.report["tests_passed"] = result.returncode == 0
        self.sample("after-tests")

    def lifecycle(self):
        self.verify("frontend")
        self.docker("restart", "--time", "60", self.ids["frontend"])
        self.wait("frontend")
        self.ready()
        self.verify("caddy")
        self.docker("restart", "--time", "30", self.ids["caddy"])
        self.ready()
        self.verify("backend")
        started = time.monotonic()
        self.docker("stop", "--time", "60", self.ids["backend"])
        state = self.verify("backend")["State"]
        require(state["ExitCode"] in (0, 143) and not state["OOMKilled"], "Backend did not shut down cleanly")
        logs = self.command(["docker", "logs", self.ids["backend"]])
        require("Graceful shutdown complete" in logs.stdout + logs.stderr, "No graceful shutdown completion evidence")
        self.report["backend_shutdown_exit_code"] = state["ExitCode"]
        self.report["graceful_shutdown_seconds"] = round(time.monotonic() - started, 2)
        self.docker("start", self.ids["backend"])
        self.wait("backend")
        self.ready()
        self.passed("Frontend/Caddy restarts, backend graceful shutdown and restart, HTTPS recovery")

    def cleanup(self):
        if self.control:
            self.control.shutdown()
            self.control.server_close()
        if not self.baseline:
            return
        containers = self.docker("ps", "-aq", "--no-trunc", "--filter", "label=" + LABEL + "=" + self.run_id).split()
        for identity in containers:
            self.owned("container", identity)
            self.docker("stop", "--time", "10", identity)
            self.docker("rm", identity)
        for kind in ("volume", "network"):
            for identity in self.docker(kind, "ls", "-q", "--filter", "label=" + LABEL + "=" + self.run_id).split():
                self.owned(kind, identity)
                self.docker(kind, "rm", identity)
        for kind in self.baseline:
            require(self.baseline[kind] <= self.resources(kind), "Pre-existing resource removed")
        self.passed("Owned disposable resources removed; pre-existing Docker resources retained")

    def run(self):
        print("Private verification directory:", self.directory, flush=True)
        try:
            context = json.loads(self.docker("context", "inspect"))[0]
            require(context["Endpoints"]["docker"]["Host"].startswith("unix:///"), "Only local Docker is allowed")
            self.env["DOCKER_HOST"] = context["Endpoints"]["docker"]["Host"]
            info = json.loads(self.docker("info", "--format", "{{json .}}"))
            self.report["docker"] = {k: info[k] for k in ("OperatingSystem", "Architecture", "NCPU", "MemTotal")}
            for kind in ("container", "volume", "network"):
                self.baseline[kind] = self.resources(kind)
            require(not self.docker("ps", "-aq", "--filter", "label=com.docker.compose.project=" + self.project), "Project already exists")
            for image in (self.args.frontend_image, self.args.backend_image):
                metadata = self.inspect("image", image)
                require(metadata["Architecture"] == "amd64" and metadata["Config"]["User"] in ("node", "mortis"), "Unexpected application image")
            self.certificate()
            self.configure()
            self.passed("Static isolation, image, certificate and Compose preflight")
            self.compose("create")
            for service in ("postgres", "backend", "frontend", "caddy", "installer", "provider"):
                self.ids[service] = self.compose("ps", "-aq", service)
                self.verify(service)
            self.passed("Live container targets, mounts, labels, ports and networks verified before startup")
            self.install()
            self.docker("start", self.ids["backend"])
            self.wait("backend")
            self.docker("start", self.ids["provider"])
            require(json.loads(self.execute("provider", "node", "-e", "(async()=>{for(let i=0;i<50;i++){try{const r=await fetch('http://127.0.0.1:4198/health');if(r.ok){console.log(await r.text());return;}}catch{}await new Promise(r=>setTimeout(r,100));}process.exit(1);})()"))["provider"] == "fake", "Provider readiness")
            self.docker("start", self.ids["frontend"])
            self.wait("frontend")
            self.docker("start", self.ids["caddy"])
            self.verify("caddy")
            self.ready()
            require(self.execute("provider", "node", "-e", "fetch('http://frontend:3000/login',{headers:{'X-Forwarded-Proto':'https','X-Forwarded-Host':" + json.dumps("localhost:" + str(self.https_port)) + "}}).then(r=>console.log(r.status))") == "403", "Direct frontend peer was not rejected")
            self.passed("Direct internal frontend access with forged proxy headers rejected")
            self.passed("Trusted HTTPS to production SSR/backend with only local fake providers")
            self.tests()
            self.lifecycle()
            self.report["result"] = "passed" if self.report.get("tests_passed") else "failed"
        except (Exception, KeyboardInterrupt) as error:
            self.report.update(result="failed", error=str(error))
            print("FAIL:", error, flush=True)
        finally:
            try:
                self.cleanup()
            except Exception as error:
                self.report["cleanup_error"] = str(error)
                print("Cleanup refused:", error, flush=True)
            for name in ("compose.json", "identities.json"):
                (self.directory / name).unlink(missing_ok=True)
            shutil.rmtree(self.directory / "certs", ignore_errors=True)
            shutil.rmtree(self.directory / "fixture", ignore_errors=True)
            path = self.directory / "report.json"
            path.write_text(json.dumps(self.report, indent=2))
            for entry in self.directory.iterdir():
                if entry.is_file():
                    entry.chmod(0o600)
            print("Non-secret report:", path, flush=True)
        return 0 if self.report.get("result") == "passed" and "cleanup_error" not in self.report else 1


if __name__ == "__main__":
    def interrupted(_signal, _frame):
        raise KeyboardInterrupt("Verification interrupted; cleaning owned resources")
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frontend-image", required=True)
    parser.add_argument("--backend-image", required=True)
    parser.add_argument("--provider", choices=("openai", "xai"), required=True)
    parser.add_argument("--grep", help="Run a focused Playwright title regex; omitted runs the full suite")
    raise SystemExit(Harness(parser.parse_args()).run())
