"""Durable SQLite storage, scrypt authentication, sessions, and atomic transactions."""

from __future__ import annotations

from contextlib import contextmanager
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import stat
import subprocess
import sys
import threading
import time

from . import domain


SCHEMA_VERSION = 1
PLATFORM_OS = os.name
MAX_FEEDBACK_RECORDS = 10_000
MAX_PLAN_RECORDS = 2_000
VALID_ROLES = ("owner", "caregiver")
APPLY_PLAN_SOURCES = {"import", "preview", "manual"}
VALID_PLAN_SOURCES = APPLY_PLAN_SOURCES | {"rollback"}
ID_PATTERN = re.compile(r"[A-Za-z0-9_-]{1,128}")
REPO_ROOT = Path(__file__).resolve().parents[1]
MACOS_SYSTEM_SYMLINKS = {Path("/var"), Path("/tmp"), Path("/etc")}
APP_DB_FILES = {
    "littlesteps.db",
    "littlesteps.db-wal",
    "littlesteps.db-shm",
    "littlesteps.db-journal",
}
WINDOWS_BROAD_PRINCIPALS = (
    "everyone",
    "builtin\\users",
    "nt authority\\authenticated users",
    "nt authority\\anonymous logon",
    "builtin\\guests",
    "s-1-1-0",
    "s-1-5-11",
    "s-1-5-32-545",
    "s-1-5-32-546",
    "s-1-5-7",
)


class ConflictError(ValueError):
    """Raised when a mutation conflicts with current database state (HTTP 409)."""


class AuthError(PermissionError):
    """Raised when credentials or session authentication are invalid (HTTP 401)."""


class ForbiddenError(PermissionError):
    """Raised when an authenticated member lacks role/CSRF/Origin permission (HTTP 403)."""


class RateLimitError(PermissionError):
    """Raised when login attempts exceed the rate limit (HTTP 429)."""


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def utc_now_iso() -> str:
    return utc_now().isoformat()


def _parse_iso_tz(value: object, message: str = "时间戳格式无效。") -> datetime:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(message)
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError as err:
        raise ValueError(message) from err
    if parsed.tzinfo is None:
        raise ValueError(message)
    return parsed


def _resolve_day(day: date | str | None) -> date:
    if day is None:
        return date.today()
    if isinstance(day, date) and not isinstance(day, datetime):
        return day
    if isinstance(day, str):
        return domain.parse_date(day)
    raise ValueError("日期格式无效。")


def _check_no_symlinks_in_chain(raw_path: Path) -> None:
    if raw_path.is_symlink() or os.path.islink(str(raw_path)):
        raise ValueError("数据目录不能是符号链接。")
    abs_path = Path(os.path.abspath(str(raw_path)))
    if abs_path.is_symlink() or os.path.islink(str(abs_path)):
        raise ValueError("数据目录不能是符号链接。")
    for candidate in (abs_path, *abs_path.parents):
        if sys.platform == "darwin" and candidate in MACOS_SYSTEM_SYMLINKS:
            continue
        if candidate.is_symlink() or os.path.islink(str(candidate)):
            raise ValueError("数据目录路径不能包含符号链接。")


def _check_outside_git_worktrees(raw_path: Path) -> None:
    abs_path = Path(os.path.abspath(str(raw_path)))
    resolved = raw_path.resolve(strict=False)
    repo_resolved = REPO_ROOT.resolve(strict=False)
    for base in (abs_path, resolved):
        if base == repo_resolved or repo_resolved.is_relative_to(base) or base.is_relative_to(repo_resolved):
            raise ValueError("数据目录必须位于所有 Git 工作树之外。")
        for ancestor in (base, *base.parents):
            if ancestor.name == ".git":
                raise ValueError("数据目录必须位于所有 Git 工作树之外。")
            git_marker = ancestor / ".git"
            if git_marker.exists() or git_marker.is_symlink():
                raise ValueError("数据目录必须位于所有 Git 工作树之外。")


def _validate_windows_acl(abs_path: Path) -> None:
    system_root = os.environ.get("SystemRoot") or os.environ.get("WINDIR") or r"C:\Windows"
    ps_exe = str(Path(system_root) / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe")
    ps_script = (
        "$ErrorActionPreference = 'Stop'; "
        "$acl = Get-Acl -LiteralPath $env:LITTLESTEPS_ACL_PATH; "
        "$badSids = @('S-1-1-0','S-1-5-11','S-1-5-32-545','S-1-5-32-546','S-1-5-7'); "
        "foreach ($ace in $acl.Access) { "
        "  if ($ace.AccessControlType -ne 'Allow') { continue } "
        "  $id = [string]$ace.IdentityReference.Value; "
        "  try { $sid = $ace.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $sid = '' } "
        "  Write-Output ($id + '|' + $sid); "
        "  if ($badSids -contains $sid) { exit 2 } "
        "}"
    )
    env = dict(os.environ)
    env["LITTLESTEPS_ACL_PATH"] = str(abs_path)
    try:
        proc = subprocess.run(
            [ps_exe, "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
            env=env,
        )
    except (OSError, subprocess.SubprocessError) as err:
        raise ValueError("无法校验 Windows 数据目录 ACL 权限。") from err
    if getattr(proc, "returncode", 1) != 0:
        raise ValueError(
            "Windows 数据目录 ACL 权限过宽或无法验证，"
            "请执行 icacls \"<目录>\" /inheritance:r /grant:r \"%USERNAME%:(OI)(CI)F\" \"*S-1-5-18:(OI)(CI)F\"。"
        )
    stdout = getattr(proc, "stdout", "")
    if isinstance(stdout, str) and stdout:
        lowered = stdout.lower()
        if any(token in lowered for token in WINDOWS_BROAD_PRINCIPALS):
            raise ValueError(
                "Windows 数据目录包含宽泛用户组访问权限，"
                "请执行 icacls \"<目录>\" /inheritance:r /grant:r \"%USERNAME%:(OI)(CI)F\" \"*S-1-5-18:(OI)(CI)F\"。"
            )


def _validate_windows_data_dir(abs_path: Path) -> None:
    lowered_parts = {part.lower() for part in abs_path.parts}
    if "public" in lowered_parts or "programdata" in lowered_parts:
        raise ValueError(
            "Windows 数据目录不得位于 Public 或 ProgramData 等共享位置，"
            "请使用当前用户私有目录（例如 %LOCALAPPDATA%\\LittleSteps\\data）"
            "并执行 icacls \"<目录>\" /inheritance:r /grant:r \"%USERNAME%:(OI)(CI)F\"。"
        )
    _validate_windows_acl(abs_path)


def _tighten_db_artifact_permissions(abs_dir: Path) -> None:
    is_posix = PLATFORM_OS == "posix"
    for name in APP_DB_FILES:
        artifact = abs_dir / name
        if artifact.is_symlink() or os.path.islink(str(artifact)):
            raise ValueError("数据库文件不能是符号链接。")
        if artifact.exists():
            if not artifact.is_file():
                raise ValueError("数据库路径必须是普通文件。")
            if is_posix:
                st = artifact.stat()
                if hasattr(os, "getuid") and st.st_uid != os.getuid():
                    raise ValueError("数据库文件必须归当前系统用户所有。")
                os.chmod(artifact, 0o600)
                if stat.S_IMODE(artifact.stat().st_mode) != 0o600:
                    raise ValueError("数据库文件权限必须为 0600。")


def validate_data_dir(data_dir: str | Path) -> Path:
    if not data_dir or not str(data_dir).strip():
        raise ValueError("必须指定有效的数据目录。")
    raw_path = Path(data_dir).expanduser()
    _check_no_symlinks_in_chain(raw_path)
    _check_outside_git_worktrees(raw_path)

    abs_path = Path(os.path.abspath(str(raw_path)))
    is_posix = PLATFORM_OS == "posix"
    created = False
    if not abs_path.exists():
        abs_path.mkdir(parents=True, exist_ok=False, mode=0o700)
        created = True
        if is_posix:
            os.chmod(abs_path, 0o700)

    if abs_path.is_symlink() or not abs_path.is_dir():
        raise ValueError("数据目录必须是真实目录。")

    if is_posix:
        dir_stat = abs_path.stat()
        if hasattr(os, "getuid") and dir_stat.st_uid != os.getuid():
            raise ValueError("数据目录必须归当前系统用户所有。")
        dir_mode = stat.S_IMODE(dir_stat.st_mode)
        if dir_mode & 0o077 != 0:
            raise ValueError("数据目录权限不安全（包含组或其他用户权限），请设置为 0700。")
        if dir_mode != 0o700:
            if created:
                os.chmod(abs_path, 0o700)
            if stat.S_IMODE(abs_path.stat().st_mode) != 0o700:
                raise ValueError("数据目录权限必须为 0700。")
    elif PLATFORM_OS == "nt":
        _validate_windows_data_dir(abs_path)

    for entry in abs_path.iterdir():
        if entry.is_symlink() or os.path.islink(str(entry)):
            raise ValueError("数据目录内不能包含符号链接。")

    _tighten_db_artifact_permissions(abs_path)
    return abs_path


def _hash_password(password: str) -> str:
    if not isinstance(password, str) or not password.strip() or len(password) > 1024:
        raise ValueError("密码不能为空且长度需合理。")
    salt = secrets.token_bytes(16)
    n, r, p, dklen = 16384, 8, 1, 64
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=n,
        r=r,
        p=p,
        maxmem=32 * 1024 * 1024,
        dklen=dklen,
    )
    return f"scrypt${n}${r}${p}${salt.hex()}${derived.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    if not isinstance(password, str) or not isinstance(stored_hash, str):
        return False
    parts = stored_hash.split("$")
    if len(parts) != 6 or parts[0] != "scrypt":
        return False
    try:
        n = int(parts[1])
        r = int(parts[2])
        p = int(parts[3])
        salt = bytes.fromhex(parts[4])
        expected = bytes.fromhex(parts[5])
        derived = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=n,
            r=r,
            p=p,
            maxmem=32 * 1024 * 1024,
            dklen=len(expected),
        )
    except (ValueError, OverflowError):
        return False
    return hmac.compare_digest(derived, expected)


class Store:
    """Thread-safe, durable SQLite store for LittleSteps family data."""

    def __init__(
        self,
        data_dir: str | Path,
        *,
        max_login_failures: int = 4,
        login_window_seconds: float = 60.0,
        session_ttl_seconds: int = 7 * 24 * 3600,
    ):
        self.data_dir = validate_data_dir(data_dir)
        self.db_path = self.data_dir / "littlesteps.db"
        self.max_login_failures = max_login_failures
        self.login_window_seconds = login_window_seconds
        self.session_ttl_seconds = session_ttl_seconds
        self._lock = threading.RLock()
        self._login_failures: dict[str, list[float]] = {}
        self._dummy_hash = _hash_password("synthetic-dummy-password-for-timing")

        self._ensure_db_file()
        self._conn = sqlite3.connect(
            str(self.db_path),
            timeout=10.0,
            isolation_level=None,
            check_same_thread=False,
        )
        self._conn.row_factory = sqlite3.Row
        self._initialize_database()
        self._secure_files()

    def _ensure_db_file(self) -> None:
        if self.db_path.is_symlink() or os.path.islink(str(self.db_path)):
            raise ValueError("数据库文件不能是符号链接。")
        fd = os.open(str(self.db_path), os.O_CREAT | os.O_RDWR, 0o600)
        os.close(fd)
        _tighten_db_artifact_permissions(self.data_dir)

    def _secure_files(self) -> None:
        if self.data_dir.is_symlink() or os.path.islink(str(self.data_dir)):
            raise ValueError("数据目录不能是符号链接。")
        if PLATFORM_OS == "posix":
            dir_mode = stat.S_IMODE(self.data_dir.stat().st_mode)
            if dir_mode != 0o700:
                raise ValueError("数据目录权限必须为 0700。")
        _tighten_db_artifact_permissions(self.data_dir)

    def _initialize_database(self) -> None:
        with self._lock:
            self._conn.execute("PRAGMA foreign_keys = ON")
            self._conn.execute("PRAGMA busy_timeout = 5000")
            self._conn.execute("PRAGMA journal_mode = WAL")
            self._conn.execute("PRAGMA synchronous = FULL")
            self._conn.execute("PRAGMA temp_store = MEMORY")

            row = self._conn.execute("PRAGMA user_version").fetchone()
            current_version = int(row[0]) if row else 0
            if current_version not in (0, SCHEMA_VERSION):
                raise ValueError(f"不支持的数据库版本：{current_version}")

            self._conn.execute("BEGIN IMMEDIATE")
            try:
                self._conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS app_state (
                        key TEXT PRIMARY KEY,
                        value_json TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    )
                    """
                )
                self._conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS members (
                        seq INTEGER PRIMARY KEY AUTOINCREMENT,
                        id TEXT UNIQUE NOT NULL,
                        name TEXT UNIQUE NOT NULL,
                        role TEXT NOT NULL CHECK(role IN ('owner', 'caregiver')),
                        password_hash TEXT NOT NULL,
                        created_at TEXT NOT NULL
                    )
                    """
                )
                self._conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS sessions (
                        token_hash TEXT PRIMARY KEY,
                        csrf_token TEXT NOT NULL,
                        member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
                        created_at TEXT NOT NULL,
                        expires_at TEXT NOT NULL
                    )
                    """
                )
                self._conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS feedback (
                        seq INTEGER PRIMARY KEY AUTOINCREMENT,
                        id TEXT UNIQUE NOT NULL,
                        date TEXT NOT NULL,
                        created_at TEXT NOT NULL,
                        caregiver TEXT NOT NULL,
                        member_id TEXT NOT NULL,
                        record_json TEXT NOT NULL
                    )
                    """
                )
                self._conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS plans (
                        seq INTEGER PRIMARY KEY AUTOINCREMENT,
                        id TEXT UNIQUE NOT NULL,
                        created_at TEXT NOT NULL,
                        parent_id TEXT,
                        source TEXT NOT NULL,
                        rollback_of TEXT,
                        changes_json TEXT NOT NULL,
                        record_json TEXT NOT NULL
                    )
                    """
                )
                self._conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS plan_previews (
                        preview_id TEXT PRIMARY KEY,
                        payload_json TEXT NOT NULL,
                        changes_json TEXT NOT NULL,
                        diff_json TEXT NOT NULL,
                        parent_plan_id TEXT,
                        state_fingerprint TEXT NOT NULL,
                        day_iso TEXT,
                        created_at TEXT NOT NULL,
                        applied INTEGER NOT NULL DEFAULT 0,
                        stale INTEGER NOT NULL DEFAULT 0
                    )
                    """
                )
                now = utc_now_iso()
                self._conn.execute(
                    "INSERT OR IGNORE INTO app_state (key, value_json, updated_at) VALUES ('revision', '1', ?)",
                    (now,),
                )
                if current_version == 0:
                    self._conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
                self._conn.execute("COMMIT")
            except Exception:
                with contextmanager(lambda: (yield))():
                    try:
                        self._conn.execute("ROLLBACK")
                    except sqlite3.Error:
                        pass
                raise

    @contextmanager
    def _transaction(self, *, write: bool = False):
        with self._lock:
            if self._conn is None:
                raise RuntimeError("数据库连接已关闭。")
            self._conn.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            try:
                yield self._conn
                self._conn.execute("COMMIT")
            except Exception:
                try:
                    self._conn.execute("ROLLBACK")
                except sqlite3.Error:
                    pass
                raise

    def user_version(self) -> int:
        with self._lock:
            row = self._conn.execute("PRAGMA user_version").fetchone()
            return int(row[0]) if row else 0

    def close(self) -> None:
        with self._lock:
            if getattr(self, "_conn", None) is not None:
                try:
                    self._conn.close()
                finally:
                    self._conn = None

    # ------------------------------------------------------------------
    # Internal state helpers (must be called inside _transaction)
    # ------------------------------------------------------------------

    def _get_revision_in_tx(self, conn: sqlite3.Connection) -> int:
        row = conn.execute("SELECT value_json FROM app_state WHERE key = 'revision'").fetchone()
        return int(json.loads(row["value_json"])) if row else 1

    def _bump_revision_in_tx(self, conn: sqlite3.Connection) -> int:
        rev = self._get_revision_in_tx(conn) + 1
        now = utc_now_iso()
        conn.execute(
            """
            INSERT INTO app_state (key, value_json, updated_at)
            VALUES ('revision', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
            """,
            (json.dumps(rev), now),
        )
        conn.execute("UPDATE plan_previews SET stale = 1 WHERE applied = 0")
        return rev

    def _read_profile_in_tx(self, conn: sqlite3.Connection) -> dict:
        row = conn.execute("SELECT value_json FROM app_state WHERE key = 'profile'").fetchone()
        if not row:
            return {}
        data = json.loads(row["value_json"])
        return data if isinstance(data, dict) else {}

    def _write_profile_in_tx(self, conn: sqlite3.Connection, profile: dict) -> None:
        now = utc_now_iso()
        conn.execute(
            """
            INSERT INTO app_state (key, value_json, updated_at)
            VALUES ('profile', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
            """,
            (json.dumps(profile, ensure_ascii=False), now),
        )

    def _read_feedback_in_tx(self, conn: sqlite3.Connection) -> list[dict]:
        rows = conn.execute(
            "SELECT record_json FROM feedback ORDER BY date ASC, created_at ASC, seq ASC"
        ).fetchall()
        return [json.loads(row["record_json"]) for row in rows]

    def _read_plans_in_tx(self, conn: sqlite3.Connection) -> list[dict]:
        rows = conn.execute(
            "SELECT record_json FROM plans ORDER BY seq ASC"
        ).fetchall()
        return [json.loads(row["record_json"]) for row in rows]

    def _state_fingerprint_in_tx(
        self,
        conn: sqlite3.Connection,
        profile: dict,
        feedback: list[dict],
        plans: list[dict],
        effective_day: date | None = None,
    ) -> str:
        rev = self._get_revision_in_tx(conn)
        today = effective_day or date.today()
        canonical = json.dumps(
            {
                "revision": rev,
                "day": today.isoformat(),
                "age_months": domain.age_months(profile, today),
                "profile": {k: v for k, v in profile.items() if k != "_original"},
                "feedback_ids": [(r["id"], r["date"], r["outcome"], r["level"]) for r in feedback],
                "active_plan_id": plans[-1]["id"] if plans else None,
                "plan_count": len(plans),
            },
            sort_keys=True,
            ensure_ascii=False,
        )
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    # ------------------------------------------------------------------
    # Member management, authentication, rate limiting, and sessions
    # ------------------------------------------------------------------

    def add_member(self, name: str, role: str, password: str) -> dict:
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 80:
            raise ValueError("成员名称不能为空且长度不能超过 80 个字符。")
        clean_name = name.strip()
        if any(ord(ch) < 32 for ch in clean_name):
            raise ValueError("成员名称包含无效字符。")
        if role not in VALID_ROLES:
            raise ValueError("成员角色只能是 owner 或 caregiver。")
        pw_hash = _hash_password(password)
        now = utc_now_iso()

        with self._transaction(write=True) as conn:
            existing = conn.execute(
                "SELECT id FROM members WHERE name = ?", (clean_name,)
            ).fetchone()
            if existing is not None:
                raise ConflictError("成员名称已存在。")
            member_id = f"m-{secrets.token_hex(6)}"
            conn.execute(
                """
                INSERT INTO members (id, name, role, password_hash, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (member_id, clean_name, role, pw_hash, now),
            )
            return {"id": member_id, "name": clean_name, "role": role}

    def list_members(self) -> list[dict]:
        with self._transaction(write=False) as conn:
            rows = conn.execute(
                "SELECT id, name, role, created_at FROM members ORDER BY seq ASC"
            ).fetchall()
            return [
                {
                    "id": row["id"],
                    "name": row["name"],
                    "role": row["role"],
                    "created_at": row["created_at"],
                }
                for row in rows
            ]

    def _prune_failures(self, key: str, now: float) -> list[float]:
        cutoff = now - self.login_window_seconds
        kept = [ts for ts in self._login_failures.get(key, []) if ts >= cutoff]
        if kept:
            self._login_failures[key] = kept
        else:
            self._login_failures.pop(key, None)
        return kept

    def _check_rate_limit(self, keys: tuple[str, ...], now: float) -> None:
        for key in keys:
            if len(self._prune_failures(key, now)) >= self.max_login_failures:
                raise RateLimitError("登录尝试过于频繁，请稍后再试。")

    def _record_login_failure(self, keys: tuple[str, ...], now: float) -> None:
        for key in keys:
            kept = self._prune_failures(key, now)
            kept.append(now)
            self._login_failures[key] = kept

    def _clear_login_failures(self, keys: tuple[str, ...]) -> None:
        for key in keys:
            self._login_failures.pop(key, None)

    def authenticate(self, name: str, password: str, *, client_key: str = "loopback") -> dict:
        if not isinstance(name, str) or not name.strip() or not isinstance(password, str) or not password:
            raise ValueError("请填写成员名称和密码。")
        clean_name = name.strip()
        rate_keys = (f"client:{client_key}", f"user:{clean_name}")

        with self._lock:
            now = time.monotonic()
            self._check_rate_limit(rate_keys, now)

            row = self._conn.execute(
                "SELECT id, name, role, password_hash FROM members WHERE name = ?",
                (clean_name,),
            ).fetchone()
            if row is None:
                _verify_password(password, self._dummy_hash)
                self._record_login_failure(rate_keys, now)
                raise AuthError("成员名称或密码不正确。")

            if not _verify_password(password, row["password_hash"]):
                self._record_login_failure(rate_keys, now)
                raise AuthError("成员名称或密码不正确。")

            self._clear_login_failures(rate_keys)
            return {"id": row["id"], "name": row["name"], "role": row["role"]}

    def create_session(self, member_id: str) -> dict:
        raw_token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        csrf_token = secrets.token_urlsafe(32)
        now = utc_now()
        expires = now + timedelta(seconds=self.session_ttl_seconds)

        with self._transaction(write=True) as conn:
            member = conn.execute(
                "SELECT id, name, role FROM members WHERE id = ?", (member_id,)
            ).fetchone()
            if member is None:
                raise AuthError("成员不存在。")
            conn.execute(
                "DELETE FROM sessions WHERE expires_at <= ?",
                (now.isoformat(),),
            )
            conn.execute(
                """
                INSERT INTO sessions (token_hash, csrf_token, member_id, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (token_hash, csrf_token, member_id, now.isoformat(), expires.isoformat()),
            )
            return {
                "token": raw_token,
                "csrf": csrf_token,
                "member": {
                    "id": member["id"],
                    "name": member["name"],
                    "role": member["role"],
                },
            }

    def get_session(self, raw_token: str | None) -> dict | None:
        if not raw_token or not isinstance(raw_token, str):
            return None
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        now_iso = utc_now_iso()

        with self._transaction(write=False) as conn:
            row = conn.execute(
                """
                SELECT s.csrf_token, s.expires_at, m.id, m.name, m.role
                FROM sessions s
                JOIN members m ON m.id = s.member_id
                WHERE s.token_hash = ?
                """,
                (token_hash,),
            ).fetchone()
            if row is None:
                return None
            if row["expires_at"] <= now_iso:
                return None
            return {
                "csrf": row["csrf_token"],
                "member": {
                    "id": row["id"],
                    "name": row["name"],
                    "role": row["role"],
                },
            }

    def delete_session(self, raw_token: str | None) -> None:
        if not raw_token or not isinstance(raw_token, str):
            return
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        with self._transaction(write=True) as conn:
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))

    # ------------------------------------------------------------------
    # Profile operations
    # ------------------------------------------------------------------

    def get_profile(self) -> dict:
        with self._transaction(write=False) as conn:
            return self._read_profile_in_tx(conn)

    def get_public_profile(self) -> dict:
        profile = self.get_profile()
        return {k: v for k, v in profile.items() if k != "_original"}

    def import_profile(self, payload: dict) -> dict:
        normalized = domain.normalize_profile(payload)
        with self._transaction(write=True) as conn:
            self._write_profile_in_tx(conn, normalized)
            self._bump_revision_in_tx(conn)
            stored = self._read_profile_in_tx(conn)
            if stored != normalized or domain.validate_backup_profile(stored) != normalized:
                raise ValueError("档案导入后的往返校验失败。")
        return {k: v for k, v in stored.items() if k != "_original"}

    def update_profile(self, payload: dict) -> dict:
        with self._transaction(write=True) as conn:
            existing = self._read_profile_in_tx(conn)
            updated = domain.normalize_profile(payload, existing=existing)
            self._write_profile_in_tx(conn, updated)
            self._bump_revision_in_tx(conn)
            stored = self._read_profile_in_tx(conn)
            if stored != updated:
                raise ValueError("档案更新后的往返校验失败。")
        return {k: v for k, v in stored.items() if k != "_original"}

    # ------------------------------------------------------------------
    # Feedback operations
    # ------------------------------------------------------------------

    def list_feedback(self) -> list[dict]:
        with self._transaction(write=False) as conn:
            return self._read_feedback_in_tx(conn)

    def add_feedback(
        self,
        payload: dict,
        *,
        member: dict,
        day: date | str | None = None,
    ) -> dict:
        if not isinstance(payload, dict):
            raise ValueError("反馈内容必须是 JSON 对象。")
        if not isinstance(member, dict) or not member.get("id") or not member.get("name"):
            raise AuthError("需要有效的登录成员。")

        effective_day = _resolve_day(day)
        if "date" in payload and payload["date"] is not None:
            record_day = domain.parse_date(payload["date"])
            if record_day > effective_day:
                raise ValueError("反馈日期不能晚于当前日期。")
        else:
            record_day = effective_day

        clean_payload = {k: v for k, v in payload.items() if k != "date"}
        if "note" in clean_payload and clean_payload["note"] is None:
            clean_payload["note"] = ""

        with self._transaction(write=True) as conn:
            profile = self._read_profile_in_tx(conn)
            history = self._read_feedback_in_tx(conn)
            if len(history) >= MAX_FEEDBACK_RECORDS:
                raise ValueError("反馈记录数量已达上限。")
            canonical = domain.validate_feedback(
                clean_payload,
                profile,
                day=effective_day,
                history=history,
            )
            feedback_id = f"fb-{secrets.token_hex(6)}"
            while conn.execute("SELECT 1 FROM feedback WHERE id = ?", (feedback_id,)).fetchone():
                feedback_id = f"fb-{secrets.token_hex(6)}"

            created_at = utc_now_iso()
            record = {
                "id": feedback_id,
                "date": record_day.isoformat(),
                "created_at": created_at,
                "caregiver": str(member["name"]),
                "member_id": str(member["id"]),
                **canonical,
            }
            conn.execute(
                """
                INSERT INTO feedback (id, date, created_at, caregiver, member_id, record_json)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    record["id"],
                    record["date"],
                    record["created_at"],
                    record["caregiver"],
                    record["member_id"],
                    json.dumps(record, ensure_ascii=False),
                ),
            )
            self._bump_revision_in_tx(conn)
            return record

    # ------------------------------------------------------------------
    # Plan preview, apply, rollback, state, and report
    # ------------------------------------------------------------------

    def list_plans(self) -> list[dict]:
        with self._transaction(write=False) as conn:
            return self._read_plans_in_tx(conn)

    def get_state(
        self,
        *,
        mode: str = "day",
        day: date | str | None = None,
        member: dict | None = None,
    ) -> dict:
        effective_day = _resolve_day(day)
        with self._transaction(write=False) as conn:
            profile = self._read_profile_in_tx(conn)
            feedback = self._read_feedback_in_tx(conn)
            plans = self._read_plans_in_tx(conn)

        state = domain.build_state(profile, feedback, plans, mode=mode, day=effective_day)
        if isinstance(state.get("profile"), dict) and "_original" in state["profile"]:
            state["profile"] = {k: v for k, v in state["profile"].items() if k != "_original"}
        if member is not None:
            state["member"] = {
                "id": member["id"],
                "name": member["name"],
                "role": member["role"],
            }
        return state

    def get_report(
        self,
        *,
        days: int = 7,
        day: date | str | None = None,
    ) -> dict:
        effective_day = _resolve_day(day)
        with self._transaction(write=False) as conn:
            profile = self._read_profile_in_tx(conn)
            feedback = self._read_feedback_in_tx(conn)
            plans = self._read_plans_in_tx(conn)
        return domain.build_report(profile, feedback, plans, days=days, day=effective_day)

    def preview_plan(
        self,
        payload: dict,
        *,
        day: date | str | None = None,
    ) -> dict:
        effective_day = _resolve_day(day)
        with self._transaction(write=True) as conn:
            profile = self._read_profile_in_tx(conn)
            feedback = self._read_feedback_in_tx(conn)
            plans = self._read_plans_in_tx(conn)
            preview = domain.preview_plan(
                payload,
                profile,
                feedback,
                plans,
                day=effective_day,
            )
            fingerprint = self._state_fingerprint_in_tx(
                conn, profile, feedback, plans, effective_day
            )
            parent_plan_id = plans[-1]["id"] if plans else None
            preview_id = f"pv-{secrets.token_hex(8)}"
            canonical_payload = {"schema_version": 1, "changes": preview["changes"]}
            conn.execute(
                """
                INSERT INTO plan_previews (
                    preview_id, payload_json, changes_json, diff_json,
                    parent_plan_id, state_fingerprint, day_iso, created_at, applied, stale
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0)
                """,
                (
                    preview_id,
                    json.dumps(canonical_payload, ensure_ascii=False),
                    json.dumps(preview["changes"], ensure_ascii=False),
                    json.dumps(preview["diff"], ensure_ascii=False),
                    parent_plan_id,
                    fingerprint,
                    effective_day.isoformat(),
                    utc_now_iso(),
                ),
            )
            return {
                "preview_id": preview_id,
                "diff": preview["diff"],
                "changes": preview["changes"],
            }

    def _next_plan_id_in_tx(self, conn: sqlite3.Connection) -> str:
        row = conn.execute("SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM plans").fetchone()
        next_seq = int(row["next_seq"]) if row else 1
        candidate = f"plan-{next_seq}"
        while conn.execute("SELECT 1 FROM plans WHERE id = ?", (candidate,)).fetchone():
            next_seq += 1
            candidate = f"plan-{next_seq}"
        return candidate

    def apply_plan(
        self,
        preview_id: str,
        *,
        source: str = "import",
        day: date | str | None = None,
    ) -> dict:
        if not isinstance(preview_id, str) or not preview_id.strip():
            raise ValueError("必须提供有效的 preview_id。")
        if not isinstance(source, str) or source not in APPLY_PLAN_SOURCES:
            raise ValueError("计划来源无效。")
        clean_id = preview_id.strip()
        effective_day = _resolve_day(day)

        with self._transaction(write=True) as conn:
            row = conn.execute(
                "SELECT * FROM plan_previews WHERE preview_id = ?",
                (clean_id,),
            ).fetchone()
            if row is None:
                raise ValueError("未找到对应的计划预览，请先预览再确认。")

            profile = self._read_profile_in_tx(conn)
            feedback = self._read_feedback_in_tx(conn)
            plans = self._read_plans_in_tx(conn)
            if len(plans) >= MAX_PLAN_RECORDS:
                raise ValueError("计划版本数量已达上限。")
            current_fingerprint = self._state_fingerprint_in_tx(
                conn, profile, feedback, plans, effective_day
            )
            active_id = plans[-1]["id"] if plans else None

            if (
                int(row["applied"]) != 0
                or int(row["stale"]) != 0
                or row["day_iso"] != effective_day.isoformat()
                or row["state_fingerprint"] != current_fingerprint
                or row["parent_plan_id"] != active_id
            ):
                raise ConflictError("计划预览已过期或状态已变更，请重新生成预览。")

            stored_payload = json.loads(row["payload_json"])
            try:
                rechecked = domain.preview_plan(
                    stored_payload,
                    profile,
                    feedback,
                    plans,
                    day=effective_day,
                )
            except ValueError as err:
                raise ConflictError("档案或反馈已变化，原预览不再适用，请重新生成预览。") from err

            plan_id = self._next_plan_id_in_tx(conn)
            plan_record = {
                "id": plan_id,
                "changes": rechecked["changes"],
                "created_at": utc_now_iso(),
                "parent_id": active_id,
                "source": source,
            }
            conn.execute(
                """
                INSERT INTO plans (id, created_at, parent_id, source, rollback_of, changes_json, record_json)
                VALUES (?, ?, ?, ?, NULL, ?, ?)
                """,
                (
                    plan_record["id"],
                    plan_record["created_at"],
                    plan_record["parent_id"],
                    plan_record["source"],
                    json.dumps(plan_record["changes"], ensure_ascii=False),
                    json.dumps(plan_record, ensure_ascii=False),
                ),
            )
            conn.execute(
                "UPDATE plan_previews SET applied = 1, stale = 1 WHERE preview_id = ?",
                (clean_id,),
            )
            self._bump_revision_in_tx(conn)
            all_plans = self._read_plans_in_tx(conn)
            return {"active_plan": plan_record, "plans": all_plans}

    def rollback_plan(
        self,
        target_id: str,
        *,
        day: date | str | None = None,
    ) -> dict:
        if not isinstance(target_id, str) or not target_id.strip():
            raise ValueError("必须提供要回滚的计划版本 ID。")
        clean_id = target_id.strip()
        effective_day = _resolve_day(day)

        with self._transaction(write=True) as conn:
            profile = self._read_profile_in_tx(conn)
            feedback = self._read_feedback_in_tx(conn)
            plans = self._read_plans_in_tx(conn)
            if len(plans) >= MAX_PLAN_RECORDS:
                raise ValueError("计划版本数量已达上限。")
            target_plan = next((p for p in plans if p.get("id") == clean_id), None)
            if target_plan is None:
                raise ValueError("未找到指定的历史计划版本。")

            revalidated_changes = domain.revalidate_rollback(
                deepcopy(target_plan.get("changes", [])),
                profile,
                feedback,
                day=effective_day,
            )
            active_id = plans[-1]["id"] if plans else None
            plan_id = self._next_plan_id_in_tx(conn)
            new_plan = {
                "id": plan_id,
                "changes": deepcopy(revalidated_changes),
                "created_at": utc_now_iso(),
                "parent_id": active_id,
                "source": "rollback",
                "rollback_of": target_plan["id"],
            }
            conn.execute(
                """
                INSERT INTO plans (id, created_at, parent_id, source, rollback_of, changes_json, record_json)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    new_plan["id"],
                    new_plan["created_at"],
                    new_plan["parent_id"],
                    new_plan["source"],
                    new_plan["rollback_of"],
                    json.dumps(new_plan["changes"], ensure_ascii=False),
                    json.dumps(new_plan, ensure_ascii=False),
                ),
            )
            self._bump_revision_in_tx(conn)
            all_plans = self._read_plans_in_tx(conn)
            return {"active_plan": new_plan, "plans": all_plans}

    # ------------------------------------------------------------------
    # Export and atomic restore
    # ------------------------------------------------------------------

    def export_data(self) -> dict:
        with self._transaction(write=False) as conn:
            profile = self._read_profile_in_tx(conn)
            feedback = self._read_feedback_in_tx(conn)
            plans = self._read_plans_in_tx(conn)
        return {
            "version": SCHEMA_VERSION,
            "schema_version": SCHEMA_VERSION,
            "exported_at": utc_now_iso(),
            "profile": profile,
            "feedback": feedback,
            "plans": plans,
            "active_plan": plans[-1] if plans else None,
        }

    def restore_backup(self, payload: dict) -> dict:
        if not isinstance(payload, dict):
            raise ValueError("备份数据必须是 JSON 对象。")
        if "sessions" in payload:
            raise ValueError("备份文件不能包含会话数据。")

        allowed_top_keys = {
            "version",
            "schema_version",
            "exported_at",
            "profile",
            "feedback",
            "plans",
            "active_plan",
        }
        required_top_keys = {"profile", "feedback", "plans"}
        if not required_top_keys <= payload.keys() or set(payload) - allowed_top_keys:
            raise ValueError("备份文件字段不完整或包含未知字段。")

        if "version" not in payload and "schema_version" not in payload:
            raise ValueError("备份文件缺少版本号。")
        for ver_key in ("version", "schema_version"):
            if ver_key in payload:
                ver_val = payload[ver_key]
                if type(ver_val) is not int or ver_val != SCHEMA_VERSION:
                    raise ValueError("不支持的备份文件版本。")

        if "exported_at" in payload and payload["exported_at"] is not None:
            _parse_iso_tz(payload["exported_at"], "备份导出时间格式无效。")

        raw_profile = payload["profile"]
        if not isinstance(raw_profile, dict):
            raise ValueError("备份中的档案格式无效。")
        validated_profile = domain.validate_backup_profile(raw_profile) if raw_profile else {}

        raw_feedback = payload["feedback"]
        if not isinstance(raw_feedback, list) or len(raw_feedback) > 10_000:
            raise ValueError("备份中的反馈列表格式无效。")
        validated_feedback: list[dict] = []
        seen_feedback_ids: set[str] = set()
        for item in raw_feedback:
            checked_item = domain.validate_historical_feedback(item)
            fb_id = checked_item["id"]
            if fb_id in seen_feedback_ids:
                raise ValueError("备份中存在重复的反馈记录 ID。")
            seen_feedback_ids.add(fb_id)
            validated_feedback.append(checked_item)

        validated_feedback.sort(key=lambda r: (r["date"], r["created_at"]))

        raw_plans = payload["plans"]
        if not isinstance(raw_plans, list) or len(raw_plans) > 2_000:
            raise ValueError("备份中的计划列表格式无效。")

        validated_plans: list[dict] = []
        seen_plan_ids: set[str] = set()
        prev_plan_id: str | None = None
        prev_plan_dt: datetime | None = None
        required_plan_keys = {"id", "changes", "created_at", "parent_id", "source"}
        allowed_plan_keys = required_plan_keys | {"rollback_of"}

        for idx, plan in enumerate(raw_plans):
            if (
                not isinstance(plan, dict)
                or not required_plan_keys <= plan.keys()
                or set(plan) - allowed_plan_keys
            ):
                raise ValueError("备份中的计划记录字段无效。")
            plan_id = plan["id"]
            if not isinstance(plan_id, str) or not ID_PATTERN.fullmatch(plan_id):
                raise ValueError("备份中的计划 ID 格式无效。")
            if plan_id in seen_plan_ids:
                raise ValueError("备份中存在重复的计划 ID。")

            plan_dt = _parse_iso_tz(plan["created_at"], "备份中的计划时间应包含时区。")
            if prev_plan_dt is not None and plan_dt < prev_plan_dt:
                raise ValueError("备份中的计划时间顺序无效。")

            parent_id = plan["parent_id"]
            if idx == 0:
                if parent_id is not None:
                    raise ValueError("首条计划的 parent_id 必须为空。")
            else:
                if parent_id != prev_plan_id:
                    raise ValueError("备份中的计划父子链不一致。")

            source = plan["source"]
            if not isinstance(source, str) or source not in VALID_PLAN_SOURCES:
                raise ValueError("备份中的计划来源无效。")

            rollback_of = plan.get("rollback_of")
            if source == "rollback":
                if not isinstance(rollback_of, str) or rollback_of not in seen_plan_ids:
                    raise ValueError("备份中的回滚计划必须指向已存在的历史计划版本。")
            elif rollback_of is not None:
                raise ValueError("非回滚计划不能包含 rollback_of 字段。")

            checked_changes = deepcopy(
                domain.validate_historical_changes(plan["changes"], validated_feedback)
            )
            if source != "rollback" and len(checked_changes) == 0:
                raise ValueError("备份中的非回滚计划不能为空。")

            clean_plan = {
                "id": plan_id,
                "changes": checked_changes,
                "created_at": plan["created_at"],
                "parent_id": parent_id,
                "source": source,
            }
            if "rollback_of" in plan and rollback_of is not None:
                clean_plan["rollback_of"] = rollback_of

            seen_plan_ids.add(plan_id)
            prev_plan_id = plan_id
            prev_plan_dt = plan_dt
            validated_plans.append(clean_plan)

        if "active_plan" in payload and payload["active_plan"] is not None:
            if not isinstance(payload["active_plan"], dict):
                raise ValueError("备份中的计划字段无效。")
            if not validated_plans or payload["active_plan"].get("id") != validated_plans[-1]["id"]:
                raise ValueError("备份中的当前生效计划与计划历史不一致。")

        with self._transaction(write=True) as conn:
            self._write_profile_in_tx(conn, validated_profile)
            conn.execute("DELETE FROM feedback")
            for record in validated_feedback:
                conn.execute(
                    """
                    INSERT INTO feedback (id, date, created_at, caregiver, member_id, record_json)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        record["id"],
                        record["date"],
                        record["created_at"],
                        record["caregiver"],
                        record["member_id"],
                        json.dumps(record, ensure_ascii=False),
                    ),
                )
            conn.execute("DELETE FROM plans")
            for plan_record in validated_plans:
                conn.execute(
                    """
                    INSERT INTO plans (id, created_at, parent_id, source, rollback_of, changes_json, record_json)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        plan_record["id"],
                        plan_record["created_at"],
                        plan_record["parent_id"],
                        plan_record["source"],
                        plan_record.get("rollback_of"),
                        json.dumps(plan_record["changes"], ensure_ascii=False),
                        json.dumps(plan_record, ensure_ascii=False),
                    ),
                )
            self._bump_revision_in_tx(conn)

            if self._read_profile_in_tx(conn) != validated_profile:
                raise ValueError("恢复后的档案一致性校验失败。")
            if len(self._read_feedback_in_tx(conn)) != len(validated_feedback):
                raise ValueError("恢复后的反馈数量一致性校验失败。")
            if len(self._read_plans_in_tx(conn)) != len(validated_plans):
                raise ValueError("恢复后的计划数量一致性校验失败。")

        return {
            "ok": True,
            "restored": {
                "profile": True,
                "feedback": len(validated_feedback),
                "plans": len(validated_plans),
            },
        }
