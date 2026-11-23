"""Verify a paired Mortis release using read-only GitHub and registry metadata."""
import base64
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
from http.client import HTTPException
import io
import json
import os
import re
import stat
import sys
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request
import zipfile
import zlib


REPO = "azuneko1110/mortis-ai"
SOURCE = "https://github.com/" + REPO
API = "https://api.github.com/repos/" + REPO + "/actions"
PUBLISHER = "publish-images.yml"
CI = ("ci.yaml", "backend-ci.yaml")
SERVICES = ("frontend", "backend")
DIGEST = r"sha256:[0-9a-f]{64}"
INDEX_TYPES = ("application/vnd.oci.image.index.v1+json",
               "application/vnd.docker.distribution.manifest.list.v2+json")
IMAGE_TYPES = ("application/vnd.oci.image.manifest.v1+json",
               "application/vnd.docker.distribution.manifest.v2+json")
CONFIG_TYPES = ("application/vnd.oci.image.config.v1+json",
                "application/vnd.docker.container.image.v1+json")
METADATA_LIMIT = 4 * 1024 * 1024
ZIP_LIMIT = 1024 * 1024
MANIFEST_LIMIT = 32768


class Refused(Exception):
    """Messages contain only fixed text and validated or locally chosen values."""


def require(condition, message):
    if not condition:
        raise Refused(message)


@contextmanager
def checking(stage):
    try:
        yield
    except Refused as error:
        raise Refused(f"{stage}: {error}") from None
    except HTTPError as error:
        raise Refused(f"{stage}: HTTP {error.code}. Check availability and read access.") from None
    except (OSError, HTTPException):
        raise Refused(f"{stage}: network or storage read failed.") from None
    except (KeyError, ValueError, TypeError, AttributeError, IndexError, RecursionError,
            zipfile.BadZipFile, RuntimeError, EOFError, zlib.error):
        raise Refused(f"{stage}: missing or malformed evidence.") from None


def parse_object(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, "Duplicate JSON key.")
            result[key] = value
        return result

    obj = json.loads(raw, object_pairs_hook=unique)
    require(isinstance(obj, dict), "Expected a JSON object.")
    return obj


def digest_of(raw):
    return "sha256:" + hashlib.sha256(raw).hexdigest()


def matches(pattern, value):
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None


def positive_integer(value):
    return type(value) is int and value > 0


class StorageRedirect(HTTPRedirectHandler):
    """Only artifact archives and registry blobs can redirect to signed storage URLs."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urlsplit(newurl)
        host = target.hostname or ""
        require(target.scheme == "https" and target.username is None and target.port in (None, 443)
                and host.endswith((".githubusercontent.com", ".blob.core.windows.net")),
                "Unexpected storage redirect.")
        # Use a fresh GET without the GitHub token, GHCR bearer or original headers.
        return Request(newurl)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise Refused("Unexpected metadata redirect.")


def fetch(url, headers, *, limit=METADATA_LIMIT, storage=False):
    opener = build_opener(StorageRedirect() if storage else NoRedirect())
    with opener.open(Request(url, headers=headers), timeout=30) as response:
        require(response.status == 200, "Incomplete HTTP response.")
        data = response.read(limit + 1)
    require(len(data) <= limit, "Response exceeds the expected size limit.")
    return data


class GitHub:
    def __init__(self, token):
        self.headers = {"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json",
                        "X-GitHub-Api-Version": "2022-11-28"}

    def metadata(self, path):
        return parse_object(fetch(API + path, self.headers))

    def archive(self, artifact_id):
        return fetch(f"{API}/artifacts/{artifact_id}/zip", self.headers, limit=ZIP_LIMIT, storage=True)


def check_run_identity(run, workflow, event, sha):
    require(run["repository"]["full_name"] == REPO and run["head_repository"]["full_name"] == REPO
            and positive_integer(run["repository"]["id"]) and run["head_repository"]["id"] == run["repository"]["id"]
            and run["path"] == ".github/workflows/" + workflow and run["event"] == event
            and run["head_branch"] == "main", "Repository, workflow, event or branch mismatch.")
    require(run["head_sha"] == sha, "Published commit mismatch.")


def check_success(run):
    require(run["status"] == "completed" and run["conclusion"] == "success",
            "Run must be completed and successful.")


def check_dispatch(github, run_id, attempt, sha, workflow):
    path = f"/runs/{run_id}"
    current = github.metadata(path)
    selected = github.metadata(f"{path}/attempts/{attempt}")
    for run in (current, selected):
        check_run_identity(run, workflow, "workflow_dispatch", sha)
        check_success(run)
        require(positive_integer(run["id"]) and run["id"] == run_id, "Publisher run ID mismatch.")
        require(positive_integer(run["run_attempt"]) and positive_integer(run["workflow_id"]),
                "Invalid publisher attempt or workflow ID.")
    require(selected["run_attempt"] == attempt and current["run_attempt"] >= attempt
            and selected["repository"]["id"] == current["repository"]["id"]
            and selected["workflow_id"] == current["workflow_id"], "Publisher attempt identity mismatch.")
    return selected["repository"]["id"]


def complete_list(page, field):
    rows = page[field]
    require(isinstance(rows, list) and type(page["total_count"]) is int and len(rows) == page["total_count"],
            "Result set is incomplete.")
    return rows


def check_ci(github, workflow, sha, repository_id):
    query = urlencode({"branch": "main", "event": "push", "head_sha": sha, "per_page": 100})
    rows = complete_list(github.metadata(f"/workflows/{workflow}/runs?{query}"), "workflow_runs")
    require(rows, "Missing CI evidence.")
    for row in rows:
        check_run_identity(row, workflow, "push", sha)
        require(row["repository"]["id"] == repository_id, "CI repository ID mismatch.")
        require(positive_integer(row["run_number"]), "Invalid CI run number.")
    numbers = {row["run_number"] for row in rows}
    require(len(numbers) == len(rows), "Ambiguous CI run numbers.")
    latest = max(rows, key=lambda row: row["run_number"])
    check_success(latest)
    return latest


def read_member(archive, name):
    with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
        entries = [item for item in bundle.infolist() if item.orig_filename == name]
        require(len(entries) == 1, f"Expected one root {name}.")
        item = entries[0]
        require(0 < item.file_size <= MANIFEST_LIMIT and not item.flag_bits & 1
                and stat.S_IFMT(item.external_attr >> 16) in (0, stat.S_IFREG)
                and item.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED),
                f"Invalid {name} archive entry.")
        with bundle.open(item) as member:
            raw = member.read(MANIFEST_LIMIT + 1)
        require(len(raw) == item.file_size, f"Incomplete {name}.")
    return raw


def read_manifest(archive, sha, run_url):
    raw = read_member(archive, "release.json")
    doc = parse_object(raw)
    require(set(doc) == {"commit", "images", "run"} and doc["commit"] == sha and doc["run"] == run_url,
            "Manifest fields, commit or publisher URL mismatch.")
    images = doc["images"]
    require(isinstance(images, dict) and set(images) == {"FRONTEND", "BACKEND"}, "Invalid image pair.")
    for service in SERVICES:
        prefix = f"ghcr.io/azuneko1110/mortis-ai-{service}@"
        require(matches(re.escape(prefix) + DIGEST, images[service.upper()]),
                f"Expected canonical immutable {service} reference.")
    return raw, images


def get_artifact(github, run_id, name, sha, repository_id):
    query = urlencode({"name": name, "per_page": 100})
    page = github.metadata(f"/runs/{run_id}/artifacts?{query}")
    rows = [row for row in complete_list(page, "artifacts") if row["name"] == name]
    require(len(rows) == 1, "Expected exactly one matching release artifact.")
    item = rows[0]
    expires = datetime.fromisoformat(item["expires_at"].replace("Z", "+00:00"))
    require(item["expired"] is False and expires.tzinfo is not None and expires > datetime.now(timezone.utc),
            "Release artifact expired or missing a valid expiry.")
    require(positive_integer(item["id"]) and matches(DIGEST, item["digest"]),
            "Missing artifact ID or SHA-256 digest.")
    # The listing is scoped to the authenticated run. Cross-check embedded identity when supplied.
    if "workflow_run" in item:
        owner = item["workflow_run"]
        require(owner["id"] == run_id and owner["head_sha"] == sha and owner["head_branch"] == "main"
                and owner["repository_id"] == owner["head_repository_id"] == repository_id,
                "Artifact run identity mismatch.")
    archive = github.archive(item["id"])
    require(digest_of(archive) == item["digest"], "Downloaded ZIP digest mismatch.")
    return item, archive


class Registry:
    def __init__(self, actor, token):
        credential = base64.b64encode(f"{actor}:{token}".encode()).decode("ascii")
        self.basic = "Basic " + credential

    def verify_image(self, reference, sha):
        repository, root_digest = reference.removeprefix("ghcr.io/").split("@")
        query = urlencode({"service": "ghcr.io", "scope": f"repository:{repository}:pull"})
        grant = parse_object(fetch("https://ghcr.io/token?" + query, {"Authorization": self.basic}))
        token = grant["token"]
        require(isinstance(token, str) and token and token.isascii() and not re.search(r"\s", token),
                "Invalid pull token.")
        headers = {"Authorization": "Bearer " + token, "Accept": ", ".join(INDEX_TYPES + IMAGE_TYPES)}

        def document(kind, digest, descriptor=None):
            require(matches(DIGEST, digest), "Invalid registry descriptor digest.")
            data = fetch(f"https://ghcr.io/v2/{repository}/{kind}/{digest}", headers, storage=kind == "blobs")
            require(digest_of(data) == digest, "Registry content digest mismatch.")
            if descriptor is not None:
                require(descriptor["size"] == len(data), "Registry descriptor size mismatch.")
            return parse_object(data)

        manifest = document("manifests", root_digest)
        require(manifest["schemaVersion"] == 2, "Unsupported registry manifest version.")
        if manifest["mediaType"] in INDEX_TYPES:
            entries = [entry for entry in manifest["manifests"]
                       if entry.get("platform", {}).get("os") == "linux"
                       and entry["platform"].get("architecture") == "amd64"]
            require(len(entries) == 1, "Expected one Linux AMD64 image in the index.")
            child = entries[0]
            require(child["mediaType"] in IMAGE_TYPES, "Unsupported AMD64 descriptor.")
            manifest = document("manifests", child["digest"], child)
            require(manifest["mediaType"] == child["mediaType"], "Image descriptor type mismatch.")
        require(manifest["schemaVersion"] == 2 and manifest["mediaType"] in IMAGE_TYPES,
                "Unsupported image manifest.")
        config = manifest["config"]
        require(config["mediaType"] in CONFIG_TYPES, "Unsupported image configuration.")
        image = document("blobs", config["digest"], config)
        require(image["os"] == "linux" and image["architecture"] == "amd64", "Image platform mismatch.")
        labels = image["config"]["Labels"]
        require(labels["org.opencontainers.image.source"] == SOURCE
                and labels["org.opencontainers.image.revision"] == sha, "Image source or revision mismatch.")


def collect_evidence(github, registry, run_id, attempt, sha, scope, mode):
    with checking("Dispatch inputs"):
        require(matches(r"[1-9][0-9]{0,18}", run_id) and matches(r"[1-9][0-9]{0,18}", attempt),
                "Expected positive decimal run ID and attempt.")
        require(matches(r"[0-9a-f]{40}", sha), "Expected a full lowercase commit SHA.")
        require(scope in (*SERVICES, "full") and mode in ("preflight", "apply"), "Unknown scope or mode.")
    run_id, attempt = int(run_id), int(attempt)
    run_url = f"{SOURCE}/actions/runs/{run_id}/attempts/{attempt}"
    with checking("Publisher"):
        repository_id = check_dispatch(github, run_id, attempt, sha, PUBLISHER)
    ci = {}
    for workflow in CI:
        with checking(workflow):
            ci[workflow] = check_ci(github, workflow, sha, repository_id)
    with checking("Release artifact"):
        artifact, archive = get_artifact(github, run_id, f"images-{sha}-{run_id}-{attempt}", sha, repository_id)
    with checking("Release manifest"):
        raw, images = read_manifest(archive, sha, run_url)
    for service in SERVICES:
        with checking(f"GHCR {service}"):
            registry.verify_image(images[service.upper()], sha)
    return {"repository_id": repository_id, "ci": ci, "artifact": artifact,
            "manifest": raw, "images": images, "run_url": run_url}


def verification_record(evidence, run_id, attempt, sha, scope, mode):
    ci = {}
    for name, row in evidence["ci"].items():
        require(positive_integer(row["id"]) and positive_integer(row["run_attempt"]), "Invalid CI identity.")
        ci[name] = [row["id"], row["run_attempt"]]
    return {"version": 1, "repository_id": evidence["repository_id"], "ci": ci,
            "publisher_run_id": int(run_id), "publisher_attempt": int(attempt), "commit": sha,
            "scope": scope, "mode": mode, "artifact_id": evidence["artifact"]["id"],
            "archive_digest": evidence["artifact"]["digest"], "manifest_digest": digest_of(evidence["manifest"]),
            "frontend_image": evidence["images"]["FRONTEND"], "backend_image": evidence["images"]["BACKEND"]}


def verify(github, registry, run_id, attempt, sha, scope, mode, record_path=None):
    evidence = collect_evidence(github, registry, run_id, attempt, sha, scope, mode)
    artifact, images, run_url = evidence["artifact"], evidence["images"], evidence["run_url"]
    if record_path is not None:
        with checking("Verification record"), open(record_path, "x", encoding="ascii") as output:
            json.dump(verification_record(evidence, run_id, attempt, sha, scope, mode), output, sort_keys=True)
    return (f"Publisher [run {run_id}, attempt {attempt}]({run_url}) verified for `{sha}`.\n\n"
            f"Both main-push CI workflows passed. Artifact `{artifact['id']}` matched `{artifact['digest']}`.\n\n"
            f"- Frontend: `{images['FRONTEND']}`\n- Backend: `{images['BACKEND']}`\n\n"
            f"Requested scope `{scope}` and mode `{mode}` are informational.")


def main():
    try:
        with checking("Workflow configuration"):
            token = os.environ["GH_TOKEN"]
            actor = os.environ["GITHUB_ACTOR"]
            require(token and actor, "Missing GitHub read credentials.")
        print(verify(GitHub(token), Registry(actor, token), os.getenv("PUBLISHER_RUN_ID"),
                     os.getenv("PUBLISHER_ATTEMPT"), os.getenv("EXPECTED_SHA"),
                     os.getenv("REQUESTED_SCOPE"), os.getenv("REQUESTED_MODE"), os.getenv("VERIFICATION_RECORD")))
    except Refused as error:
        print(f"Verification stopped. {error}")
        return 1
    except Exception:
        # Client/decoder exceptions can contain bearer tokens or signed storage URLs.
        print("Verification stopped. Unexpected verifier error while processing evidence.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
