"""Shared stdlib-only guards; install in a root-controlled module directory."""

import json
import os
from pathlib import Path
import re
import selectors
import shutil
import stat
import subprocess
import time

POLICY = Path("/etc/mortis-backup/policy.json")
STAGE = "preflight"
STAGES = {"preflight", "policy", "inventory", "dump", "dump_validation", "portraits",
          "configuration", "manifest", "archive", "collection", "repository",
          "upload", "snapshot_verification", "offsite", "cleanup", "success_record", "retention",
          "integrity"}
CODES = {"validation_failed", "disk_reserve", "staging_limit", "entry_limit", "process_failed",
         "process_timeout", "interrupted", "permission_denied", "io_failed"}


class Failure(RuntimeError):
    def __init__(self, code, exit_code=None, stage=None):
        super().__init__(code)
        self.code, self.exit_code, self.stage = code, exit_code, stage


def stage(value):
    assert value in STAGES
    global STAGE
    STAGE = value


def diagnostic(error, program):
    code = error.code if isinstance(error, Failure) else (
        "permission_denied" if isinstance(error, PermissionError) else
        "process_failed" if isinstance(error, subprocess.CalledProcessError) else
        "process_timeout" if isinstance(error, subprocess.TimeoutExpired) else
        "io_failed" if isinstance(error, OSError) else "validation_failed")
    result = {"event": "failed", "program": program, "stage": STAGE, "code": code}
    if isinstance(error, Failure) and error.stage in STAGES:
        result["stage"] = error.stage
    exit_code = getattr(error, "returncode", getattr(error, "exit_code", None))
    if isinstance(exit_code, int):
        result["subprocess_exit"] = exit_code
    return json.dumps(result)


def trusted_path(path):
    for node in (path, *path.parents):
        info = node.lstat()
        if info.st_uid != 0 or info.st_mode & 0o022 or stat.S_ISLNK(info.st_mode):
            raise Failure("validation_failed")


def validate_policy(value):
    if set(value) - {"local_repository_id", "offsite_repository_id", "max_staging_bytes", "min_free_bytes"}:
        raise Failure("validation_failed")
    result = {"max_staging_bytes": 4 * 1024**3, "min_free_bytes": 10 * 1024**3, **value}
    identities = [result.get(key, "") for key in ("local_repository_id", "offsite_repository_id")]
    if not all(isinstance(i, str) and re.fullmatch(r"[0-9a-f]{64}", i) for i in identities) \
            or identities[0] == identities[1]:
        raise Failure("validation_failed")
    for key, minimum in (("max_staging_bytes", 64 * 1024**2), ("min_free_bytes", 1024**3)):
        if type(result[key]) is not int or not minimum <= result[key] <= 1024**5:
            raise Failure("validation_failed")
    return result


def load_policy():
    stage("policy")
    trusted_path(POLICY)
    fd = os.open(POLICY, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd) as source:
        if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
            raise Failure("validation_failed")
        return validate_policy(json.loads(source.read(4096)))


class Budget:
    def __init__(self, path, maximum, reserve):
        self.path, self.maximum, self.reserve = path, maximum, reserve
        self.written, self.entries = 0, 0
        self.check()

    def check(self, amount=0):
        if self.written + amount > self.maximum:
            raise Failure("staging_limit")
        # Reserve includes the next write and a filesystem allocation margin.
        if shutil.disk_usage(self.path).free < self.reserve + amount + 1024 * 1024:
            raise Failure("disk_reserve")

    def entry(self):
        self.check()
        self.entries += 1
        if self.entries > 10000:
            raise Failure("entry_limit")

    def write(self, output, data):
        self.check(len(data))
        result = output.write(data)
        if result != len(data):
            raise Failure("io_failed")
        self.written += result
        self.check()
        return result


class Writer:
    def __init__(self, output, budget):
        self.output, self.budget = output, budget

    def write(self, data):
        return self.budget.write(self.output, data)


def stream_process(args, output, budget, env, timeout=3600, collector=False):
    """Bound writes and monitor reserve while waiting; never log subprocess text."""
    with subprocess.Popen(args, env=env, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE if collector else subprocess.DEVNULL) as process:
        try:
            deadline = time.monotonic() + timeout
            with selectors.DefaultSelector() as selector:
                selector.register(process.stdout, selectors.EVENT_READ)
                while True:
                    budget.check()
                    if time.monotonic() >= deadline:
                        raise Failure("process_timeout")
                    if not selector.select(timeout=1):
                        continue
                    chunk = os.read(process.stdout.fileno(), 1024 * 1024)
                    if not chunk:
                        break
                    budget.write(output, chunk)
            code = process.wait(timeout=max(1, deadline - time.monotonic()))
            if code:
                error = Failure("process_failed", code)
                if collector:
                    # Only consume our collector's allowlisted diagnostic fields.
                    try:
                        details = json.loads(process.stderr.read(4096))
                        if details.get("program") == "collector" and details.get("stage") in STAGES and details.get("code") in CODES:
                            error = Failure(details["code"], code, details["stage"])
                    except (ValueError, UnicodeError):
                        pass
                raise error
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
