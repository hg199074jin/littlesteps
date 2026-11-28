"""TDD service, storage, security, and CLI tests on synthetic SQLite and localhost HTTP."""

from __future__ import annotations

import contextlib
from datetime import date
import io
import json
import os
from pathlib import Path
import ssl
import stat
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock
import unittest.mock
import urllib.error
import urllib.request

from littlesteps import __main__ as cli_main
from littlesteps.server import create_server
from littlesteps.store import ConflictError, Store


REPO_ROOT = Path(__file__).resolve().parents[1]
SYNTH_DAY = date(2024, 5, 24)
SYNTH_INTAKE = {
    "schema_version": "synth/v1",
    "child": {
        "birth_date": "2023-03-14",
        "health": {
            "food_safety": "合成坐直看护",
            "development_assessment": None,
        },
    },
    "family": {
        "daytime": "合成白班照护",
        "evening": "合成晚间陪伴",
        "naps": None,
        "toys": ["叠叠杯", "布球"],
        "interests": ["杯子", "滚球"],
        "mode_minutes": {"day": 15, "evening": 15, "weekend": 24, "light": 9},
    },
    "observations": [
        {
            "domain": "精细动作",
            "ability_id": "fine_motor",
            "items": [{"behavior": "取杯", "reported_state": "偶尔出现"}],
        }
    ],
    "uncertainties": ["合成待核实记录A"],
    "abilities": {"sit_upright": "stable"},
    "permissions": {"standing": None, "feeding": None, "drinking": True},
}


class HttpClient:
    """Minimal stdlib HTTP client managing cookies, Origin, Host, and CSRF headers."""

    def __init__(self, base_url: str, default_origin: str | None = None):
        self.base_url = base_url.rstrip("/")
        self.default_origin = default_origin if default_origin is not None else self.base_url
        self.cookie: str | None = None
        self.csrf: str | None = None

    def request(
        self,
        method: str,
        path: str,
        payload: object = None,
        *,
        headers: dict[str, str] | None = None,
        include_origin: bool = True,
        include_csrf: bool = True,
        include_cookie: bool = True,
        raw_body: bytes | None = None,
    ) -> tuple[int, dict[str, str], object, bytes]:
        req_headers: dict[str, str] = {"Accept": "application/json"}
        if include_origin and self.default_origin:
            req_headers["Origin"] = self.default_origin
        if include_cookie and self.cookie:
            req_headers["Cookie"] = self.cookie
        if include_csrf and method != "GET" and path != "/api/login" and self.csrf:
            req_headers["X-CSRF-Token"] = self.csrf
        body_bytes = raw_body
        if payload is not None and raw_body is None:
            body_bytes = json.dumps(payload).encode("utf-8")
            req_headers["Content-Type"] = "application/json"
        elif method == "POST" and body_bytes is None:
            body_bytes = b"{}"
            req_headers["Content-Type"] = "application/json"
        if headers:
            req_headers.update(headers)

        req = urllib.request.Request(
            f"{self.base_url}{path}",
            data=body_bytes if method != "GET" else None,
            headers=req_headers,
            method=method,
        )
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                status = resp.status
                resp_headers = {k.lower(): v for k, v in resp.headers.items()}
                raw = resp.read()
        except urllib.error.HTTPError as err:
            status = err.code
            resp_headers = {k.lower(): v for k, v in err.headers.items()}
            raw = err.read()

        set_cookie = resp_headers.get("set-cookie")
        if set_cookie:
            cookie_pair = set_cookie.split(";", 1)[0].strip()
            if cookie_pair.endswith("="):
                self.cookie = None
            else:
                self.cookie = cookie_pair

        parsed: object = None
        if raw:
            with contextlib.suppress(ValueError):
                parsed = json.loads(raw.decode("utf-8"))
        if isinstance(parsed, dict) and "csrf" in parsed:
            self.csrf = parsed["csrf"]
        elif isinstance(parsed, dict) and parsed.get("authenticated") is False and path == "/api/logout":
            self.csrf = None
        return status, resp_headers, parsed, raw


class StoreAndCliTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="ls-synth-")
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        self.data_dir = self.root / "private-data"

    def test_data_dir_rejects_git_worktree_and_symlinks_and_enforces_0700_0600(self):
        with self.assertRaises(ValueError):
            Store(REPO_ROOT / "forbidden-in-worktree")
        with self.assertRaises(ValueError):
            Store(REPO_ROOT)
        with self.assertRaises(ValueError):
            Store(REPO_ROOT.parent)

        fake_repo = self.root / "fake-git-repo"
        fake_repo.mkdir()
        (fake_repo / ".git").write_text("gitdir: /tmp/nowhere\n", encoding="utf-8")
        with self.assertRaises(ValueError):
            Store(fake_repo / "nested" / "data")

        target_dir = self.root / "real-target"
        target_dir.mkdir()
        symlink_dir = self.root / "symlink-data"
        symlink_dir.symlink_to(target_dir)
        with self.assertRaises(ValueError):
            Store(symlink_dir)
        with self.assertRaises(ValueError):
            Store(symlink_dir / "child")

        pre_created = self.root / "wide-perms"
        pre_created.mkdir(mode=0o755)
        os.chmod(pre_created, 0o755)
        unrelated = pre_created / "unrelated.txt"
        unrelated.write_text("note", encoding="utf-8")
        os.chmod(unrelated, 0o644)
        with self.assertRaises(ValueError):
            Store(pre_created)
        self.assertEqual(stat.S_IMODE(unrelated.stat().st_mode), 0o644)

        os.chmod(pre_created, 0o700)
        os_chmod_target = pre_created / "littlesteps.db"
        os_chmod_target.symlink_to(target_dir / "other.db")
        with self.assertRaises(ValueError):
            Store(pre_created)
        os_chmod_target.unlink()

        store = Store(pre_created)
        self.addCleanup(store.close)
        self.assertEqual(stat.S_IMODE(pre_created.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(store.db_path.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(unrelated.stat().st_mode), 0o644)
        self.assertEqual(store.user_version(), 1)

    def test_windows_compatibility_guard_skips_posix_mode_and_rejects_public_dirs(self):
        win_dir = self.root / "win-localappdata"
        with mock.patch("littlesteps.store.PLATFORM_OS", "nt"), mock.patch("littlesteps.store._validate_windows_acl") as audit:
            store = Store(win_dir)
            self.addCleanup(store.close)
            self.assertEqual(store.user_version(), 1)
            audit.assert_called_with(win_dir)
            with self.assertRaises(ValueError):
                Store(self.root / "Public" / "shared-data")
            with self.assertRaises(ValueError):
                Store(self.root / "ProgramData" / "shared-data")
            audit.side_effect = ValueError("directory permissions")
            with self.assertRaises(ValueError):
                Store(win_dir)

    def test_windows_acl_checker_fails_closed_when_inspection_fails(self):
        from littlesteps.store import _validate_windows_acl
        with mock.patch.dict(os.environ, {"SystemRoot": "C:/Windows"}), mock.patch("littlesteps.store.subprocess.run") as runner:
            runner.return_value.returncode = 1
            runner.return_value.stdout = ""
            with self.assertRaises(ValueError):
                _validate_windows_acl(self.root)
            runner.return_value.returncode = 0
            runner.return_value.stdout = "BUILTIN\\Users|S-1-5-32-545\n"
            with self.assertRaises(ValueError):
                _validate_windows_acl(self.root)
            runner.return_value.stdout = "LOCAL\\Parent|S-1-5-21-1000\n"
            _validate_windows_acl(self.root)
            runner.side_effect = OSError("powershell unavailable")
            with self.assertRaises(ValueError):
                _validate_windows_acl(self.root)

    def test_durable_sqlite_persists_across_reopen_and_has_no_bootstrap_member(self):
        store = Store(self.data_dir)
        self.assertEqual(store.user_version(), 1)
        self.assertEqual(store.list_members(), [])
        member = store.add_member("owner-synth", "owner", "SynthPass#2026")
        self.assertEqual(member["role"], "owner")
        self.assertNotIn("password", member)
        self.assertNotIn("password_hash", member)
        with self.assertRaises(ConflictError):
            store.add_member("owner-synth", "caregiver", "OtherPass#2026")
        store.import_profile(SYNTH_INTAKE)
        store.close()

        reopened = Store(self.data_dir)
        self.addCleanup(reopened.close)
        self.assertEqual(reopened.user_version(), 1)
        authed = reopened.authenticate("owner-synth", "SynthPass#2026")
        self.assertEqual(authed["id"], member["id"])
        raw_profile = reopened.get_profile()
        self.assertEqual(raw_profile["_original"], SYNTH_INTAKE)
        self.assertIsNone(raw_profile["naps"])
        self.assertEqual(raw_profile["conflicts"], SYNTH_INTAKE["uncertainties"])

    def test_cli_add_member_and_import_profile_hide_sensitive_values(self):
        stdout = io.StringIO()
        stderr = io.StringIO()
        secret_pw = "UniqueSyntheticSecret!987"
        with (
            contextlib.redirect_stdout(stdout),
            contextlib.redirect_stderr(stderr),
            unittest.mock.patch("sys.stdin", io.StringIO(secret_pw + "\n")),
        ):
            code = cli_main.main(
                [
                    "add-member",
                    "--data-dir",
                    str(self.data_dir),
                    "--name",
                    "cli-owner",
                    "--role",
                    "owner",
                    "--password-stdin",
                ]
            )
        self.assertEqual(code, 0)
        combined = stdout.getvalue() + stderr.getvalue()
        self.assertNotIn(secret_pw, combined)
        self.assertNotIn("cli-owner", combined)
        self.assertNotIn("scrypt", combined)

        profile_file = self.root / "synth-profile.json"
        profile_file.write_text(json.dumps(SYNTH_INTAKE, ensure_ascii=False), encoding="utf-8")
        stdout2 = io.StringIO()
        stderr2 = io.StringIO()
        with contextlib.redirect_stdout(stdout2), contextlib.redirect_stderr(stderr2):
            code2 = cli_main.main(
                [
                    "import-profile",
                    "--data-dir",
                    str(self.data_dir),
                    "--profile",
                    str(profile_file),
                ]
            )
        self.assertEqual(code2, 0)
        combined2 = stdout2.getvalue() + stderr2.getvalue()
        self.assertNotIn("2023-03-14", combined2)
        self.assertNotIn("合成白班照护", combined2)
        self.assertNotIn("合成待核实记录A", combined2)

        store = Store(self.data_dir)
        self.addCleanup(store.close)
        self.assertEqual(store.get_profile()["_original"], SYNTH_INTAKE)


class HttpServiceTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="ls-http-")
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)
        self.data_dir = self.root / "data"
        self.store = Store(self.data_dir)
        self.addCleanup(self.store.close)
        self.owner = self.store.add_member("owner-a", "owner", "OwnerPass!123")
        self.caregiver = self.store.add_member("caregiver-b", "caregiver", "CarePass!456")

        self.server = create_server(
            self.store,
            host="127.0.0.1",
            port=0,
            https_origins=["https://family.tailnet.ts.net"],
            default_day=SYNTH_DAY,
        )
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self._stop_server)

    def _stop_server(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=3)

    def _login(self, name: str, password: str) -> HttpClient:
        client = HttpClient(self.base_url)
        status, headers, body, _ = client.request(
            "POST", "/api/login", {"name": name, "password": password}
        )
        self.assertEqual(status, 200, body)
        self.assertTrue(body["authenticated"])
        self.assertIn("httponly", headers["set-cookie"].lower())
        self.assertIn("samesite=strict", headers["set-cookie"].lower())
        return client

    def test_bind_security_and_static_allowlist_and_csp(self):
        with self.assertRaises(ValueError):
            create_server(self.store, host="0.0.0.0", port=0)
        with self.assertRaises(ValueError):
            create_server(self.store, host="192.168.1.50", port=0)
        with self.assertRaises(ValueError):
            create_server(self.store, host="127.0.0.1", port=0, https_origins=["http://insecure.example.com"])

        client = HttpClient(self.base_url)
        status, headers, body, _ = client.request("GET", "/healthz")
        self.assertEqual(status, 200)
        self.assertEqual(body, {"ok": True})
        self.assertIn("default-src 'self'", headers["content-security-policy"])
        self.assertNotIn("unsafe-inline", headers["content-security-policy"])
        self.assertNotIn("unsafe-eval", headers["content-security-policy"])

        for route in ("/", "/app.js", "/style.css", "/manifest.webmanifest", "/sw.js", "/icon.svg"):
            st, hdrs, _, raw = client.request("GET", route)
            self.assertEqual(st, 200, route)
            self.assertTrue(len(raw) > 0, route)
            self.assertIn("default-src 'self'", hdrs["content-security-policy"])

        for forbidden_static in ("/APP.JS", "/Style.css", "/index.html", "/../GOAL.md", "/web/", "/sw.JS"):
            st, _, err_body, _ = client.request("GET", forbidden_static)
            self.assertEqual(st, 404, forbidden_static)
            self.assertIsInstance(err_body, dict)
            self.assertIn("error", err_body)

        # Empty web_dir fails closed with 404 (no synthetic fallback HTML injected)
        empty_web = self.root / "empty-web"
        empty_web.mkdir()
        empty_srv = create_server(self.store, host="127.0.0.1", port=0, web_dir=empty_web)
        empty_thread = threading.Thread(target=empty_srv.serve_forever, daemon=True)
        empty_thread.start()
        try:
            empty_client = HttpClient(f"http://127.0.0.1:{empty_srv.server_address[1]}")
            st, _, err_body, _ = empty_client.request("GET", "/")
            self.assertEqual(st, 404)
            self.assertIn("error", err_body)
        finally:
            empty_srv.shutdown()
            empty_srv.server_close()
            empty_thread.join(timeout=3)

    def test_direct_tls_rfc1918_opt_in_and_handshake_policy(self):
        dummy_ctx = mock.MagicMock(spec=ssl.SSLContext)
        dummy_ctx.wrap_socket.side_effect = lambda sock, server_side=True: sock

        # Non-loopback RFC1918 requires both SSLContext/certs AND explicit matching https_origins
        with self.assertRaises(ValueError):
            create_server(self.store, host="192.168.1.50", port=8443, ssl_context=dummy_ctx)
        with self.assertRaises(ValueError):
            create_server(
                self.store,
                host="192.168.1.50",
                port=8443,
                https_origins=["https://192.168.1.50:8443"],
            )
        # Mismatched literal host or port in https_origins for direct LAN TLS must fail closed
        with self.assertRaises(ValueError):
            create_server(
                self.store,
                host="192.168.1.50",
                port=8443,
                https_origins=["https://192.168.1.99:8443"],
                ssl_context=dummy_ctx,
            )
        with self.assertRaises(ValueError):
            create_server(
                self.store,
                host="192.168.1.50",
                port=8443,
                https_origins=["https://192.168.1.50:9443"],
                ssl_context=dummy_ctx,
            )
        # TEST-NET documentation ranges (192.0.2.1, 198.51.100.1), public IPv4, and wildcard must fail closed
        for non_rfc1918 in ("192.0.2.1", "198.51.100.1", "203.0.113.1", "8.8.8.8", "0.0.0.0"):
            with self.subTest(host=non_rfc1918), self.assertRaises(ValueError):
                create_server(
                    self.store,
                    host=non_rfc1918,
                    port=8443,
                    https_origins=[f"https://{non_rfc1918}:8443"],
                    ssl_context=dummy_ctx,
                )
        # Missing or mismatched tls_cert / tls_key rejected
        with self.assertRaises(ValueError):
            create_server(self.store, host="127.0.0.1", port=0, tls_cert="/nonexistent.pem")

        # Direct TLS on loopback wraps per-connection socket in worker thread and marks session cookie Secure
        tls_srv = create_server(
            self.store,
            host="127.0.0.1",
            port=0,
            https_origins=["https://192.168.1.50:8443"],
            ssl_context=dummy_ctx,
        )
        tls_thread = threading.Thread(target=tls_srv.serve_forever, daemon=True)
        tls_thread.start()
        try:
            self.assertTrue(tls_srv.is_direct_tls)
            # Listening socket is NOT wrapped before accept; wrap_socket runs per connection in worker thread
            dummy_ctx.wrap_socket.assert_not_called()
            tls_client = HttpClient(
                f"http://127.0.0.1:{tls_srv.server_address[1]}",
                default_origin="https://192.168.1.50:8443",
            )
            st, hdrs, body, _ = tls_client.request(
                "POST",
                "/api/login",
                {"name": "owner-a", "password": "OwnerPass!123"},
                headers={"Host": "192.168.1.50:8443"},
            )
            self.assertEqual(st, 200)
            self.assertTrue(body["authenticated"])
            self.assertGreaterEqual(dummy_ctx.wrap_socket.call_count, 1)
            self.assertIn("secure", hdrs["set-cookie"].lower())
            self.assertEqual(hdrs.get("connection", "").lower(), "close")
        finally:
            tls_srv.shutdown()
            tls_srv.server_close()
            tls_thread.join(timeout=3)

    def test_host_origin_forwarded_headers_and_tailscale_https_origin(self):
        client = HttpClient(self.base_url)

        # Untrusted Host header fails closed with 403
        st, _, _, _ = client.request("GET", "/healthz", headers={"Host": "evil.example.com"})
        self.assertEqual(st, 403)
        st, _, _, _ = client.request("GET", "/healthz", headers={"Host": f"192.168.1.20:{self.port}"})
        self.assertEqual(st, 403)

        # Arbitrary forwarded headers fail closed with 403
        st, _, _, _ = client.request(
            "GET",
            "/healthz",
            headers={"X-Forwarded-Host": "evil.example.com", "X-Forwarded-Proto": "https"},
        )
        self.assertEqual(st, 403)

        # Configured HTTPS origin via loopback proxy (Tailscale Serve / local TLS proxy) succeeds and marks cookie Secure
        proxy_client = HttpClient(self.base_url, default_origin="https://family.tailnet.ts.net")
        st, hdrs, body, _ = proxy_client.request(
            "POST",
            "/api/login",
            {"name": "owner-a", "password": "OwnerPass!123"},
            headers={"Host": "family.tailnet.ts.net"},
        )
        self.assertEqual(st, 200)
        self.assertTrue(body["authenticated"])
        self.assertIn("secure", hdrs["set-cookie"].lower())
        self.assertIn("httponly", hdrs["set-cookie"].lower())
        self.assertIn("samesite=strict", hdrs["set-cookie"].lower())

        # Cross-origin mismatch between effective Host and Origin (even if both are configured) fails with 403
        st, _, _, _ = client.request(
            "POST",
            "/api/login",
            {"name": "owner-a", "password": "OwnerPass!123"},
            headers={"Origin": "https://family.tailnet.ts.net"},
        )
        self.assertEqual(st, 403)
        st, _, _, _ = proxy_client.request(
            "POST",
            "/api/login",
            {"name": "owner-a", "password": "OwnerPass!123"},
            headers={"Host": "family.tailnet.ts.net", "Origin": self.base_url},
        )
        self.assertEqual(st, 403)

        # Login without Origin or with untrusted Origin fails with 403
        st, _, _, _ = client.request(
            "POST",
            "/api/login",
            {"name": "owner-a", "password": "OwnerPass!123"},
            include_origin=False,
        )
        self.assertEqual(st, 403)
        st, _, _, _ = client.request(
            "POST",
            "/api/login",
            {"name": "owner-a", "password": "OwnerPass!123"},
            headers={"Origin": "https://untrusted.tailnet.ts.net"},
        )
        self.assertEqual(st, 403)

    def test_session_lifecycle_csrf_and_login_rate_limit(self):
        anon = HttpClient(self.base_url)
        st, hdrs, sess, _ = anon.request("GET", "/api/session")
        self.assertEqual(st, 200)
        self.assertEqual(sess, {"authenticated": False})
        self.assertIn("no-store", hdrs["cache-control"])

        st, _, _, _ = anon.request("GET", "/api/state")
        self.assertEqual(st, 401)
        st, _, _, _ = anon.request("POST", "/api/profile", {"interests": ["球"]})
        self.assertEqual(st, 401)

        owner = self._login("owner-a", "OwnerPass!123")
        st, _, sess, _ = owner.request("GET", "/api/session")
        self.assertEqual(st, 200)
        self.assertTrue(sess["authenticated"])
        self.assertEqual(sess["member"]["role"], "owner")

        # Missing or wrong CSRF token or Origin on mutation returns 403
        st, _, _, _ = owner.request(
            "POST", "/api/profile", {"interests": ["球"]}, include_csrf=False
        )
        self.assertEqual(st, 403)
        st, _, _, _ = owner.request(
            "POST",
            "/api/profile",
            {"interests": ["球"]},
            headers={"X-CSRF-Token": "wrong-token"},
        )
        self.assertEqual(st, 403)
        st, _, _, _ = owner.request(
            "POST", "/api/profile", {"interests": ["球"]}, include_origin=False
        )
        self.assertEqual(st, 403)

        # Logout invalidates session
        st, _, out_body, _ = owner.request("POST", "/api/logout", {})
        self.assertEqual(st, 200)
        self.assertEqual(out_body, {"authenticated": False})
        st, _, _, _ = owner.request("GET", "/api/state")
        self.assertEqual(st, 401)

        # Rate-limited login blocks brute force even when rotating X-Forwarded-For
        attacker = HttpClient(self.base_url)
        statuses = []
        for idx in range(6):
            st, _, _, _ = attacker.request(
                "POST",
                "/api/login",
                {"name": "owner-a", "password": f"wrong-{idx}"},
                headers={"X-Forwarded-For": f"10.0.0.{idx + 1}"},
            )
            statuses.append(st)
        self.assertEqual(statuses[:4], [401, 401, 401, 401])
        self.assertEqual(statuses[4], 429)
        self.assertEqual(statuses[5], 429)

    def test_roles_profile_feedback_plans_stale_conflict_rollback_and_restore(self):
        owner = self._login("owner-a", "OwnerPass!123")
        caregiver = self._login("caregiver-b", "CarePass!456")

        # Caregiver cannot import or edit profile
        st, _, _, _ = caregiver.request("POST", "/api/profile/import", SYNTH_INTAKE)
        self.assertEqual(st, 403)
        st, _, _, _ = caregiver.request("POST", "/api/profile", {"interests": ["球"]})
        self.assertEqual(st, 403)

        # Owner imports profile
        st, _, imp_body, _ = owner.request("POST", "/api/profile/import", SYNTH_INTAKE)
        self.assertEqual(st, 200, imp_body)
        self.assertNotIn("_original", imp_body["profile"])
        self.assertEqual(imp_body["age_months"], 14)

        # Owner updates editable field; original intake snapshot remains preserved in store/export
        st, _, upd_body, _ = owner.request(
            "POST", "/api/profile", {"interests": ["杯子", "翻书"]}
        )
        self.assertEqual(st, 200, upd_body)
        self.assertEqual(upd_body["profile"]["interests"], ["杯子", "翻书"])

        # Both owner and caregiver can read state and catalog; _original is never in state
        for client, expected_role in ((owner, "owner"), (caregiver, "caregiver")):
            st, _, state_body, _ = client.request("GET", "/api/state?mode=day")
            self.assertEqual(st, 200)
            self.assertEqual(state_body["member"]["role"], expected_role)
            self.assertNotIn("_original", state_body["profile"])
            self.assertEqual(state_body["age_months"], 14)
            self.assertTrue(len(state_body["activities"]) >= 1)

        st, _, _, _ = caregiver.request("GET", "/api/state?mode=invalid")
        self.assertEqual(st, 400)

        st, _, cat_body, _ = caregiver.request("GET", "/api/catalog")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(len(cat_body["activities"]), 20)
        stacking = next(a for a in cat_body["activities"] if a["id"] == "stacking-cups")

        # Caller-supplied date/day in HTTP feedback or ?day= query param is rejected with 400
        st, _, _, _ = caregiver.request("GET", "/api/state?mode=day&day=2024-05-24")
        self.assertEqual(st, 400)
        st, _, _, _ = caregiver.request(
            "POST",
            "/api/feedback",
            {
                "date": "2024-05-23",
                "activity_id": "stacking-cups",
                "activity_version": stacking["version"],
                "level": 2,
                "outcome": "independent",
                "behaviors": ["take_out"],
                "help": "none",
            },
        )
        self.assertEqual(st, 400)

        # Prior day record in store (e.g. recorded on 2024-05-23) + two HTTP records on server day 2024-05-24
        prior_rec = self.store.add_feedback(
            {
                "activity_id": "stacking-cups",
                "activity_version": stacking["version"],
                "level": 2,
                "outcome": "independent",
                "behaviors": ["take_out"],
                "help": "none",
                "interest": "high",
                "mood": "happy",
                "retry": "yes",
                "seconds": 180,
                "note": "合成记录0",
                "flags": [],
            },
            member=self.caregiver,
            day=date(2024, 5, 23),
        )
        fb_ids = [prior_rec["id"]]
        for idx in (1, 2):
            st, _, fb_resp, _ = caregiver.request(
                "POST",
                "/api/feedback",
                {
                    "activity_id": "stacking-cups",
                    "activity_version": stacking["version"],
                    "level": 2,
                    "outcome": "independent",
                    "behaviors": ["take_out"],
                    "help": "none",
                    "interest": "high",
                    "mood": "happy",
                    "retry": "yes",
                    "seconds": 180,
                    "note": f"合成记录{idx}",
                    "flags": [],
                },
            )
            self.assertEqual(st, 200, fb_resp)
            rec = fb_resp["record"]
            self.assertEqual(rec["caregiver"], "caregiver-b")
            self.assertEqual(rec["member_id"], self.caregiver["id"])
            self.assertEqual(rec["date"], "2024-05-24")
            fb_ids.append(rec["id"])

        # Report works for 7 and 30 days, includes schema_version=1, and rejects other values with 400
        st, _, rep_body, _ = caregiver.request("GET", "/api/report?days=7")
        self.assertEqual(st, 200)
        self.assertEqual(rep_body["schema_version"], 1)
        self.assertEqual(rep_body["days"], 7)
        st, _, _, _ = caregiver.request("GET", "/api/report?days=15")
        self.assertEqual(st, 400)

        # Caregiver is forbidden from plan preview/apply/rollback and export/restore
        plan_payload = {
            "schema_version": 1,
            "changes": [
                {"activity_id": "stacking-cups", "level": 3, "evidence_ids": fb_ids}
            ],
        }
        st, _, _, _ = caregiver.request("POST", "/api/plan/preview", plan_payload)
        self.assertEqual(st, 403)
        st, _, _, _ = caregiver.request("GET", "/api/export")
        self.assertEqual(st, 403)

        # Owner generates two plan previews; applying one or mutating state makes the other stale (409)
        st, _, pv1, _ = owner.request("POST", "/api/plan/preview", plan_payload)
        self.assertEqual(st, 200, pv1)
        st, _, pv2, _ = owner.request("POST", "/api/plan/preview", plan_payload)
        self.assertEqual(st, 200, pv2)

        st, _, ap1, _ = owner.request(
            "POST", "/api/plan/apply", {"preview_id": pv1["preview_id"]}
        )
        self.assertEqual(st, 200, ap1)
        first_plan_id = ap1["active_plan"]["id"]
        self.assertIsNone(ap1["active_plan"]["parent_id"])

        # Re-applying pv1 or applying stale pv2 returns 409 Conflict
        st, _, _, _ = owner.request(
            "POST", "/api/plan/apply", {"preview_id": pv1["preview_id"]}
        )
        self.assertEqual(st, 409)
        st, _, _, _ = owner.request(
            "POST", "/api/plan/apply", {"preview_id": pv2["preview_id"]}
        )
        self.assertEqual(st, 409)

        # Previewing and then mutating profile before apply also returns 409 Conflict;
        # full form-style update preserves existing abilities and structured object fields (C-1 regression)
        plan_payload_lvl2 = {
            "schema_version": 1,
            "changes": [
                {"activity_id": "stacking-cups", "level": 2, "evidence_ids": fb_ids}
            ],
        }
        st, _, pv3, _ = owner.request("POST", "/api/plan/preview", plan_payload_lvl2)
        self.assertEqual(st, 200, pv3)
        before_prof = self.store.get_profile()
        st, _, _, _ = owner.request(
            "POST",
            "/api/profile",
            {
                "birth_date": before_prof["birth_date"],
                "caregivers": before_prof["caregivers"],
                "routine": before_prof["routine"],
                "languages": before_prof["languages"],
                "health": before_prof["health"],
                "interests": ["杯子", "积木"],
                "abilities": {},
            },
        )
        self.assertEqual(st, 200)
        after_prof = self.store.get_profile()
        self.assertEqual(after_prof["abilities"], before_prof["abilities"])
        self.assertEqual(after_prof["caregivers"], before_prof["caregivers"])
        self.assertEqual(after_prof["routine"], before_prof["routine"])
        self.assertEqual(after_prof["languages"], before_prof["languages"])
        self.assertEqual(after_prof["health"], before_prof["health"])
        st, _, _, _ = owner.request(
            "POST", "/api/plan/apply", {"preview_id": pv3["preview_id"]}
        )
        self.assertEqual(st, 409)

        # Forging source='rollback' via apply_plan is rejected with 400; stale day advance invalidates preview with 409
        st, _, pv_day, _ = owner.request("POST", "/api/plan/preview", plan_payload_lvl2)
        self.assertEqual(st, 200, pv_day)
        st, _, _, _ = owner.request(
            "POST",
            "/api/plan/apply",
            {"preview_id": pv_day["preview_id"], "source": "rollback"},
        )
        self.assertEqual(st, 400)
        with self.assertRaises(ConflictError):
            self.store.apply_plan(pv_day["preview_id"], day=date(2024, 5, 25))

        # Fresh preview and apply creates second plan version linked to first
        st, _, pv4, _ = owner.request("POST", "/api/plan/preview", plan_payload_lvl2)
        self.assertEqual(st, 200, pv4)
        st, _, ap2, _ = owner.request(
            "POST", "/api/plan/apply", {"preview_id": pv4["preview_id"]}
        )
        self.assertEqual(st, 200, ap2)
        second_plan_id = ap2["active_plan"]["id"]
        self.assertEqual(ap2["active_plan"]["parent_id"], first_plan_id)

        # Rollback to first plan creates a new version linked in chronological chain and referencing historical target
        st, _, rb_body, _ = owner.request(
            "POST", "/api/plan/rollback", {"id": first_plan_id}
        )
        self.assertEqual(st, 200, rb_body)
        third_plan = rb_body["active_plan"]
        self.assertNotEqual(third_plan["id"], first_plan_id)
        self.assertEqual(third_plan["parent_id"], second_plan_id)
        self.assertEqual(third_plan["rollback_of"], first_plan_id)
        self.assertEqual(third_plan["source"], "rollback")
        self.assertEqual(third_plan["changes"][0]["level"], 3)

        # Export owner backup: contains _original, feedback, plans, and NO sessions or password hashes
        st, _, exported, raw_export = owner.request("GET", "/api/export")
        self.assertEqual(st, 200)
        self.assertEqual(exported["profile"]["_original"], SYNTH_INTAKE)
        self.assertEqual(len(exported["feedback"]), 3)
        self.assertEqual(len(exported["plans"]), 3)
        self.assertNotIn("sessions", exported)
        self.assertNotIn(b"scrypt$", raw_export)
        self.assertNotIn(b"OwnerPass!123", raw_export)

        # Invalid restore fails with 400 and leaves existing data completely intact
        bad_backup = json.loads(raw_export.decode("utf-8"))
        bad_backup["feedback"][0]["outcome"] = "independent"
        bad_backup["feedback"][0]["help"] = "physical"
        st, _, _, _ = owner.request("POST", "/api/restore", bad_backup)
        self.assertEqual(st, 400)
        bad_active = json.loads(raw_export.decode("utf-8"))
        bad_active["active_plan"] = "not-a-dict"
        st, _, _, _ = owner.request("POST", "/api/restore", bad_active)
        self.assertEqual(st, 400)
        self.assertEqual(len(self.store.list_feedback()), 3)

        # Mutate state (change birth_date) and then restore valid backup atomically (both raw and UI-wrapped)
        st, _, _, _ = owner.request(
            "POST", "/api/profile", {"birth_date": "2023-07-01"}
        )
        self.assertEqual(st, 200)
        st, _, restore_resp, _ = owner.request("POST", "/api/restore", {"backup": exported})
        self.assertEqual(st, 200, restore_resp)
        self.assertEqual(self.store.get_profile()["birth_date"], "2023-03-14")
        self.assertEqual(self.store.get_profile()["_original"], SYNTH_INTAKE)
        self.assertEqual(len(self.store.list_feedback()), 3)
        self.assertEqual(len(self.store.list_plans()), 3)

        # UI-wrapped {"raw": "<json>"} profile import also roundtrips cleanly
        st, _, wrapped_imp, _ = owner.request(
            "POST",
            "/api/profile/import",
            {"raw": json.dumps(SYNTH_INTAKE, ensure_ascii=False)},
        )
        self.assertEqual(st, 200, wrapped_imp)
        self.assertEqual(self.store.get_profile()["_original"], SYNTH_INTAKE)


if __name__ == "__main__":
    unittest.main()
