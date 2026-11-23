import base64
from contextlib import redirect_stdout
from copy import deepcopy
import importlib.util
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request
import warnings
import zipfile


spec = importlib.util.spec_from_file_location(
    "published_release", Path(__file__).resolve().parents[1] / "scripts/verify-published-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)

SHA = "a" * 40
REPO = "azuneko1110/mortis-ai"
SOURCE = "https://github.com/" + REPO
RUN_URL = SOURCE + "/actions/runs/73/attempts/2"


def encode(obj):
    return json.dumps(obj).encode()


def archive(entries):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as bundle:
        for name, content in entries:
            bundle.writestr(name, content)
    return stream.getvalue()


def workflow_run(filename, event, run_id):
    return {"id": run_id, "run_attempt": 2, "workflow_id": run_id + 10, "run_number": 42,
            "repository": {"full_name": REPO, "id": 7}, "head_repository": {"full_name": REPO, "id": 7},
            "event": event, "path": ".github/workflows/" + filename, "head_sha": SHA,
            "head_branch": "main", "conclusion": "success", "status": "completed"}


class PublishedReleaseFixture(unittest.TestCase):
    def setUp(self):
        self.publisher = workflow_run("publish-images.yml", "workflow_dispatch", 73)
        self.attempt = deepcopy(self.publisher)
        self.ci = {name: [workflow_run(name, "push", i)]
                   for i, name in enumerate(("backend-ci.yaml", "ci.yaml"), 123)}
        self.registry = {}
        self.config = {"architecture": "amd64", "os": "linux", "config": {"Labels": {
            "org.opencontainers.image.source": SOURCE, "org.opencontainers.image.revision": SHA}}}
        self.manifest = {"run": RUN_URL, "commit": SHA, "images": {}}
        for service in ("frontend", "backend"):
            self.image(service)
        self.artifacts = [{"name": f"images-{SHA}-73-2", "id": 91, "expired": False,
                           "expires_at": "2099-01-01T00:00:00Z",
                           "workflow_run": {"id": 73, "head_sha": SHA, "head_branch": "main",
                                            "repository_id": 7, "head_repository_id": 7}}]
        self.package()
        self.calls = []
        self.unavailable = None
        patcher = patch.object(release, "fetch", side_effect=self.fetch)
        patcher.start()
        self.addCleanup(patcher.stop)

    def image(self, service, duplicate=False, single=False, platform="amd64"):
        repo = "azuneko1110/mortis-ai-" + service
        prefix = "https://ghcr.io/v2/" + repo + "/"

        def store(kind, content, media_type):
            data = encode(content)
            digest = release.digest_of(data)
            self.registry[prefix + kind + "/" + digest] = data
            return {"mediaType": media_type, "digest": digest, "size": len(data)}

        config = store("blobs", self.config, "application/vnd.oci.image.config.v1+json")
        image_type = "application/vnd.oci.image.manifest.v1+json"
        child = store("manifests", {"mediaType": image_type, "schemaVersion": 2,
                                    "config": config, "layers": []}, image_type)
        child["platform"] = {"os": "linux", "architecture": platform}
        index_type = "application/vnd.oci.image.index.v1+json"
        entries = [child, {"platform": {"os": "unknown", "architecture": "unknown"}}]
        if duplicate:
            entries.append(child)
        root = child if single else store(
            "manifests", {"mediaType": index_type, "schemaVersion": 2, "manifests": entries}, index_type)
        self.manifest["images"][service.upper()] = "ghcr.io/" + repo + "@" + root["digest"]

    def package(self, entries=None):
        self.zip = archive(entries if entries is not None else [("release.json", encode(self.manifest)),
                                                                ("images.env", "unused"), ("summary.md", "unused")])
        self.artifacts[0]["digest"] = release.digest_of(self.zip)

    def fetch(self, url, headers, *, limit=None, storage=False):
        self.calls.append(url)
        if self.unavailable and self.unavailable in url:
            raise HTTPError(url, 403, "private-error-secret", {}, None)
        parts = urlsplit(url)
        query = parse_qs(parts.query)
        if parts.hostname == "ghcr.io":
            if parts.path == "/token":
                self.assertEqual(headers["Authorization"], "Basic " + base64.b64encode(b"user:test-token").decode())
                self.assertEqual(query["service"], ["ghcr.io"])
                self.assertRegex(query["scope"][0], r"^repository:azuneko1110/mortis-ai-(frontend|backend):pull$")
                return encode({"token": "read-bearer"})
            self.assertEqual(headers["Authorization"], "Bearer read-bearer")
            self.assertEqual(storage, "/blobs/" in url)
            self.assertIn(url, self.registry)
            return self.registry[url]
        self.assertEqual(parts.hostname, "api.github.com")
        self.assertEqual(headers["Authorization"], "Bearer test-token")
        self.assertTrue(parts.path.startswith("/repos/" + REPO + "/actions/"))
        path = parts.path.split("/actions/")[1]
        if path == "runs/73":
            return encode(self.publisher)
        if path == "runs/73/attempts/2":
            return encode(self.attempt)
        if path.startswith("workflows/"):
            name = path.split("/")[1]
            self.assertEqual(query, {"branch": ["main"], "event": ["push"], "head_sha": [SHA], "per_page": ["100"]})
            return encode({"total_count": len(self.ci[name]), "workflow_runs": self.ci[name]})
        if path == "runs/73/artifacts":
            self.assertEqual(query["name"], [f"images-{SHA}-73-2"])
            return encode({"total_count": len(self.artifacts), "artifacts": self.artifacts})
        self.assertEqual(path, "artifacts/91/zip")
        self.assertTrue(storage)
        return self.zip

    def verify(self, **changes):
        args = dict(run_id="73", attempt="2", sha=SHA, scope="frontend", mode="apply")
        args.update(changes)
        return release.verify(release.GitHub("test-token"), release.Registry("user", "test-token"), **args)


class PublishedReleaseTest(PublishedReleaseFixture):
    def test_valid_pair_checks_both_images_in_all_modes(self):
        for scope in ("frontend", "backend", "full"):
            for mode in ("preflight", "apply"):
                with self.subTest(scope=scope, mode=mode):
                    self.calls.clear()
                    summary = self.verify(scope=scope, mode=mode)
                    self.assertIn(RUN_URL, summary)
                    self.assertIn(self.artifacts[0]["digest"], summary)
                    for service in ("frontend", "backend"):
                        self.assertTrue(any(f"mortis-ai-{service}/blobs/sha256:" in url for url in self.calls))
                        self.assertIn(self.manifest["images"][service.upper()], summary)

    def test_direct_image_manifest(self):
        self.image("backend", single=True)
        self.package()
        self.verify()

    def test_invalid_inputs_stop_before_network(self):
        for args in ({"sha": "abc"}, {"sha": SHA.upper()}, {"run_id": " 73"}, {"attempt": "0"},
                     {"scope": "installer"}, {"mode": "rollback"}):
            with self.subTest(args=args), self.assertRaisesRegex(release.Refused, "Dispatch inputs"):
                self.verify(**args)
        self.assertFalse(self.calls)

    def test_expected_sha_mismatch(self):
        with self.assertRaisesRegex(release.Refused, "Publisher.*commit mismatch"):
            self.verify(sha="b" * 40)
        self.assertFalse(any("/workflows/" in url for url in self.calls))

    def test_publisher_identity_and_success(self):
        for run in (self.publisher, self.attempt):
            for key, value in (("head_repository", {"full_name": "fork/mortis-ai"}),
                               ("repository", {"full_name": "other/mortis-ai"}), ("path", "other.yml"),
                               ("head_branch", "topic"), ("event", "push"), ("id", 72),
                               ("status", "in_progress"), ("conclusion", "failure"), ("run_attempt", 1)):
                with self.subTest(key=key), patch.dict(run, {key: value}):
                    with self.assertRaisesRegex(release.Refused, "Publisher"):
                        self.verify()
        self.assertFalse(any("/artifacts" in url for url in self.calls))

    def test_ci_must_have_successful_latest_main_push_for_each_workflow(self):
        for name, rows in self.ci.items():
            newer = dict(rows[0], run_number=43, conclusion="failure")
            for candidates in ([], [newer, *rows], rows * 2, [dict(rows[0], head_sha="b" * 40)],
                               [dict(rows[0], event="pull_request")], [dict(rows[0], path="other.yml")]):
                with self.subTest(name=name), patch.dict(self.ci, {name: candidates}):
                    with self.assertRaisesRegex(release.Refused, name):
                        self.verify()
        self.assertFalse(any("/artifacts" in url for url in self.calls))

    def test_artifact_must_be_unique_current_and_bound_to_run(self):
        item = self.artifacts[0]
        for candidates in ([], [dict(item, expired=True)], [dict(item, expires_at="2000-01-01T00:00:00Z")],
                           [dict(item, name="images-other")],
                           [item, item], [dict(item, workflow_run=dict(item["workflow_run"], id=72))],
                           [dict(item, digest="")], [dict(item, digest="sha256:" + "0" * 64)]):
            self.artifacts = candidates
            with self.subTest(candidates=len(candidates)), self.assertRaisesRegex(release.Refused, "Release artifact"):
                self.verify()
        self.assertFalse(any("ghcr.io" in url for url in self.calls))

    def test_partial_list_rejected(self):
        with self.assertRaisesRegex(release.Refused, "incomplete"):
            release.complete_list({"total_count": 2, "artifacts": [{}]}, "artifacts")

    def test_verified_historical_attempt_in_successful_run(self):
        self.publisher["run_attempt"] = 3
        self.assertIn(RUN_URL, self.verify())

    def test_inconsistent_artifact_repository(self):
        owner = self.artifacts[0]["workflow_run"]
        owner.update(repository_id=9, head_repository_id=9)
        with self.assertRaisesRegex(release.Refused, "Artifact run identity mismatch"):
            self.verify()
        self.assertFalse(any("/zip" in url for url in self.calls))

    def test_manifest_zip_and_json(self):
        raw = encode(self.manifest)
        for entries in ([], [("../release.json", raw)], [("release.json", raw)] * 2,
                        [("release.json", "x" * 32769)], [("release.json", "{")],
                        [("release.json", b'{"commit":"duplicate",' + raw[1:])]):
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", UserWarning)
                self.package(entries)
            with self.subTest(entries=len(entries)), self.assertRaisesRegex(release.Refused, "Release manifest"):
                self.verify()
        self.zip = b"invalid zip file"
        self.artifacts[0]["digest"] = release.digest_of(self.zip)
        with self.assertRaisesRegex(release.Refused, "Release manifest"):
            self.verify()

    def test_manifest_identity_and_references(self):
        pair = self.manifest["images"]
        for changes in ({"commit": "b" * 40}, {"run": RUN_URL[:-1] + "1"}, {"extra": "invalid"},
                        {"images": {"FRONTEND": pair["FRONTEND"]}},
                        {"images": dict(pair, BACKEND=pair["FRONTEND"])},
                        {"images": dict(pair, FRONTEND="ghcr.io/azuneko1110/mortis-ai-frontend:latest")}):
            with patch.dict(self.manifest, changes), self.assertRaisesRegex(release.Refused, "Release manifest"):
                self.package()
                self.verify()
        self.assertFalse(any("ghcr.io" in url for url in self.calls))

    def test_registry_digest_chain(self):
        for url in list(self.registry):
            with self.subTest(url=url), patch.dict(self.registry, {url: b"substituted content"}):
                with self.assertRaisesRegex(release.Refused, "Registry content digest mismatch"):
                    self.verify()

    def test_missing_or_ambiguous_amd64_child(self):
        for changes in ({"platform": "arm64"}, {"duplicate": True}):
            self.image("frontend", **changes)
            self.package()
            with self.assertRaisesRegex(release.Refused, "one Linux AMD64"):
                self.verify()

    def test_image_config_platform_and_oci_labels(self):
        labels = self.config["config"]["Labels"]
        for target, changes in ((self.config, {"architecture": "arm64"}), (self.config, {"os": "windows"}),
                                (labels, {"org.opencontainers.image.source": "other"}),
                                (labels, {"org.opencontainers.image.revision": "b" * 40})):
            with patch.dict(target, changes), self.assertRaisesRegex(release.Refused, "GHCR backend"):
                self.image("backend")
                self.package()
                self.verify()

    def test_unavailable_metadata_exits_nonzero_with_sanitized_diagnostic(self):
        env = {"GH_TOKEN": "test-token", "GITHUB_ACTOR": "user", "PUBLISHER_RUN_ID": "73",
               "PUBLISHER_ATTEMPT": "2", "EXPECTED_SHA": SHA, "REQUESTED_SCOPE": "full", "REQUESTED_MODE": "apply"}
        for where, stage in (("/attempts/", "Publisher"), ("/workflows/", "ci.yaml"),
                             ("/zip", "Release artifact"), ("/token?", "GHCR frontend"), ("/blobs/", "GHCR frontend")):
            self.unavailable = where
            output = io.StringIO()
            with self.subTest(where=where), patch.dict("os.environ", env), redirect_stdout(output):
                self.assertEqual(release.main(), 1)
            self.assertEqual(output.getvalue(), f"Verification stopped. {stage}: HTTP 403. Check availability and read access.\n")


class DownloadSecurityTest(unittest.TestCase):
    def test_storage_redirect_strips_credentials_and_restricts_destination(self):
        handler = release.StorageRedirect()
        request = Request("https://api.github.com/start", headers={"Authorization": "Bearer secret"})
        for url in ("https://pkg-containers.githubusercontent.com/blob", "https://store.blob.core.windows.net/file"):
            redirect = handler.redirect_request(request, None, 302, "", {}, url)
            self.assertEqual(redirect.full_url, url)
            self.assertFalse(redirect.has_header("Authorization"))
        for url in ("http://store.blob.core.windows.net/file", "https://ghcr.io.example.org/file",
                    "https://user@pkg-containers.githubusercontent.com/file"):
            with self.assertRaises(release.Refused):
                handler.redirect_request(request, None, 302, "", {}, url)
        with self.assertRaises(release.Refused):
            release.NoRedirect().redirect_request(request, None, 302, "", {}, "https://ghcr.io/other")
