"""Static safety checks; no Docker, network, certificates or database access."""
import copy
from pathlib import Path
import unittest
from https import PG_IMAGE, validate_config


class IsolationTest(unittest.TestCase):
    def setUp(self):
        self.project = "mortis-https-" + "a" * 32
        self.database = "mortis_fullstack_" + "a" * 32
        self.directory = Path("/tmp/static-mortis-check")
        self.config = {"name": self.project, "networks": {"database": {"name": self.project + "_database", "internal": True}}, "volumes": {"portraits": {"name": self.project + "_portraits"}}, "services": {}}
        for name in ("caddy", "frontend", "backend", "postgres", "installer", "provider"):
            self.config["services"][name] = {"container_name": self.project + "-" + name, "platform": "linux/amd64", "restart": "no", "environment": {}}
        for name in ("backend", "installer"):
            self.config["services"][name]["environment"] = {"DB_HOST": "postgres", "DB_PORT": "5432", "DB_NAME": self.database}
        self.config["services"]["backend"]["environment"].update(SESSION_COOKIE_SECURE="true", APP_HOST="0.0.0.0", OPENAI_API_KEY="test-fixture-key", OPENAI_BASE_URL="http://127.0.0.1:4198/v1")
        self.config["services"]["postgres"].update(image=PG_IMAGE, tmpfs=["/var/lib/postgresql/data:rw,nosuid,noexec,size=512m,mode=700"], environment={"POSTGRES_DB": self.database})
        self.config["services"]["provider"]["network_mode"] = "service:backend"
        self.config["services"]["frontend"]["environment"]["PUBLIC_ORIGIN"] = "https://localhost:54321"

    def verify(self, config):
        validate_config(config, self.project, self.database, self.directory)

    def test_valid_isolated_configuration(self):
        self.verify(self.config)

    def test_refuses_unsafe_targets_and_mounts(self):
        changes = [
            lambda c: c["services"]["backend"]["environment"].update(DB_HOST="127.0.0.1"),
            lambda c: c["services"]["backend"]["environment"].update(DB_NAME="mortis_ai"),
            lambda c: c["services"]["postgres"]["environment"].update(POSTGRES_DB="mortis_ai"),
            lambda c: c["services"]["backend"].update(ports=[{"target": 8080, "host_ip": "127.0.0.1"}]),
            lambda c: c["services"]["caddy"].update(ports=[{"target": 443, "host_ip": "0.0.0.0"}]),
            lambda c: c["services"]["postgres"].update(volumes=[{"type": "volume", "source": "portraits"}]),
            lambda c: c["services"]["postgres"].update(tmpfs=[]),
            lambda c: c["volumes"]["portraits"].update(external=True),
            lambda c: c["volumes"]["portraits"].update(name="mortis-ai_postgres_data"),
            lambda c: c["networks"]["database"].update(internal=False),
            lambda c: c["services"]["backend"].update(volumes=[{"type": "bind", "source": "/private/data", "read_only": True}]),
            lambda c: c["services"]["backend"]["environment"].update(SESSION_COOKIE_SECURE="false"),
            lambda c: c["services"]["backend"]["environment"].update(OPENAI_API_KEY="not-a-fixture-key"),
            lambda c: c["services"]["backend"]["environment"].update(OPENAI_BASE_URL="https://api.openai.com/v1"),
            lambda c: c["services"]["provider"].update(network_mode="host"),
            lambda c: c["services"]["frontend"]["environment"].update(PUBLIC_ORIGIN="https://production.example"),
        ]
        for index, change in enumerate(changes):
            with self.subTest(case=index):
                config = copy.deepcopy(self.config)
                change(config)
                with self.assertRaises(RuntimeError):
                    self.verify(config)


if __name__ == "__main__":
    unittest.main()
