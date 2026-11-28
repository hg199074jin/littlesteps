"""Stdlib HTTP/HTTPS server with strict Host/Origin/CSRF/CSP and role gates."""

from __future__ import annotations

from datetime import date
import hmac
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import os
from pathlib import Path
import socket
import ssl
import threading
from typing import Iterable
from urllib.parse import parse_qs, urlparse

from . import domain
from .store import AuthError, ConflictError, ForbiddenError, RateLimitError, Store


REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_WEB_DIR = REPO_ROOT / "web"
SESSION_COOKIE_NAME = "littlesteps_session"
MAX_BODY_BYTES = 1_048_576  # 1 MiB for regular JSON mutations
MAX_RESTORE_BODY_BYTES = 32 * 1024 * 1024  # 32 MiB for full backup restore
CONNECTION_TIMEOUT_SECONDS = 5.0
MAX_CONCURRENT_CONNECTIONS = 32

RFC1918_NETWORKS = (
    ipaddress.IPv4Network("10.0.0.0/8"),
    ipaddress.IPv4Network("172.16.0.0/12"),
    ipaddress.IPv4Network("192.168.0.0/16"),
)

CSP_POLICY = (
    "default-src 'self'; base-uri 'self'; form-action 'self'; "
    "script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; "
    "connect-src 'self'; manifest-src 'self'; worker-src 'self'; "
    "object-src 'none'; frame-src 'none'; frame-ancestors 'none'"
)

STATIC_ROUTES: dict[str, tuple[str, str]] = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "application/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json; charset=utf-8"),
    "/sw.js": ("sw.js", "application/javascript; charset=utf-8"),
    "/icon.svg": ("icon.svg", "image/svg+xml; charset=utf-8"),
}


def _normalize_https_origin(raw_url: str) -> tuple[str, str, str, int]:
    """Return (origin, netloc, hostname, port) for an explicit https:// origin."""
    if not isinstance(raw_url, str) or not raw_url.strip():
        raise ValueError("HTTPS Origin 不能为空。")
    raw = raw_url.strip()
    if "*" in raw or any(ch.isspace() for ch in raw):
        raise ValueError("HTTPS Origin 不能包含通配符或空白字符。")
    parsed = urlparse(raw)
    if parsed.scheme != "https":
        raise ValueError("仅支持 https:// 协议的显式可信源。")
    if parsed.username or parsed.password or not parsed.hostname:
        raise ValueError("HTTPS Origin 主机名格式无效。")
    if parsed.path not in ("", "/") or parsed.params or parsed.query or parsed.fragment:
        raise ValueError("HTTPS Origin 不能包含路径、查询参数或片段。")
    try:
        port = parsed.port or 443
    except ValueError as err:
        raise ValueError("HTTPS Origin 端口无效。") from err

    host = parsed.hostname.lower()
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    netloc = f"{host}:{port}" if port != 443 else host
    origin = f"https://{netloc}"
    return origin, netloc, parsed.hostname.lower(), port


def _is_loopback_ip(addr: str) -> bool:
    if not addr:
        return False
    text = addr.strip()
    if text.lower() == "localhost":
        return True
    try:
        ip = ipaddress.ip_address(text)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return bool(ip.is_loopback)


def _is_rfc1918_ipv4(addr: str) -> bool:
    if not addr:
        return False
    try:
        ip = ipaddress.ip_address(addr.strip())
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return isinstance(ip, ipaddress.IPv4Address) and any(
        ip in network for network in RFC1918_NETWORKS
    )


class LittleStepsHTTPServer(ThreadingHTTPServer):
    """ThreadingHTTPServer with per-connection worker TLS handshake and bounded concurrency."""

    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        server_address: tuple[str, int],
        handler_class: type[BaseHTTPRequestHandler],
        *,
        store: Store,
        bind_host: str,
        ssl_context: ssl.SSLContext | None,
        allow_private_lan_peers: bool,
        https_origins: dict[str, str],
        web_dir: Path,
        default_day: date | None = None,
    ):
        super().__init__(server_address, handler_class)
        self.store = store
        self.bind_host = bind_host
        self.ssl_context = ssl_context
        self.is_direct_tls = ssl_context is not None
        self.allow_private_lan_peers = allow_private_lan_peers
        # Map of normalized origin ("https://host[:port]") -> netloc ("host[:port]")
        self.https_origins = https_origins
        self.https_hosts = set(https_origins.values())
        self.web_dir = web_dir
        self.default_day = default_day
        self._worker_gate = threading.BoundedSemaphore(MAX_CONCURRENT_CONNECTIONS)

    def process_request_thread(
        self,
        request: socket.socket,
        client_address: tuple[str, int],
    ) -> None:
        if not self._worker_gate.acquire(timeout=CONNECTION_TIMEOUT_SECONDS):
            self.shutdown_request(request)
            return
        active_sock = request
        try:
            with suppress_os_error():
                active_sock.settimeout(CONNECTION_TIMEOUT_SECONDS)
            if self.ssl_context is not None:
                try:
                    active_sock = self.ssl_context.wrap_socket(
                        active_sock,
                        server_side=True,
                    )
                    with suppress_os_error():
                        active_sock.settimeout(CONNECTION_TIMEOUT_SECONDS)
                except (ssl.SSLError, OSError, TimeoutError):
                    self.shutdown_request(active_sock)
                    return
            self.finish_request(active_sock, client_address)
        except Exception:
            self.handle_error(active_sock, client_address)
        finally:
            self.shutdown_request(active_sock)
            self._worker_gate.release()

    def loopback_hosts(self) -> set[str]:
        port = self.server_address[1]
        return {
            f"127.0.0.1:{port}",
            f"localhost:{port}",
            f"[::1]:{port}",
            "127.0.0.1",
            "localhost",
            "[::1]",
        }

    def allowed_hosts(self) -> set[str]:
        if self.allow_private_lan_peers:
            return set(self.https_hosts)
        return self.loopback_hosts() | set(self.https_hosts)


class suppress_os_error:
    def __enter__(self) -> None:
        return None

    def __exit__(self, exc_type: object, exc: object, tb: object) -> bool:
        return exc_type is not None and issubclass(exc_type, OSError)


class LittleStepsRequestHandler(BaseHTTPRequestHandler):
    """Fail-closed HTTP request handler with zero request/body/stack logging."""

    server: LittleStepsHTTPServer
    protocol_version = "HTTP/1.1"
    timeout = CONNECTION_TIMEOUT_SECONDS

    def log_message(self, format: str, *args: object) -> None:
        return

    def log_error(self, format: str, *args: object) -> None:
        return

    def version_string(self) -> str:
        return "LittleSteps"

    def _peer_ip(self) -> str:
        return str(self.client_address[0]) if self.client_address else ""

    def _resolve_request_origin(self) -> tuple[bool, bool, str]:
        """Validate peer, Host, and proxy headers.

        Returns (allowed, is_https_request, effective_origin).
        """
        peer_ip = self._peer_ip()
        is_loopback_peer = _is_loopback_ip(peer_ip)
        if self.server.allow_private_lan_peers:
            if not (is_loopback_peer or _is_rfc1918_ipv4(peer_ip)):
                return False, False, ""
        else:
            if not is_loopback_peer:
                return False, False, ""

        raw_hosts = self.headers.get_all("Host") or []
        if len(raw_hosts) != 1:
            return False, False, ""
        host = raw_hosts[0].strip().lower()
        if not host or "," in host or any(ch.isspace() for ch in host):
            return False, False, ""

        if host not in self.server.allowed_hosts():
            return False, False, ""

        xf_host_list = self.headers.get_all("X-Forwarded-Host") or []
        xf_proto_list = self.headers.get_all("X-Forwarded-Proto") or []
        forwarded_list = self.headers.get_all("Forwarded") or []

        if self.server.is_direct_tls:
            if xf_host_list or xf_proto_list or forwarded_list:
                return False, False, ""
            return True, True, f"https://{host}"

        # Non-TLS listener: only loopback peer is reachable.
        if xf_host_list or xf_proto_list or forwarded_list:
            if not is_loopback_peer or not self.server.https_hosts or forwarded_list:
                return False, False, ""
            if len(xf_host_list) > 1 or len(xf_proto_list) > 1:
                return False, False, ""
            if xf_proto_list and xf_proto_list[0].strip().lower() != "https":
                return False, False, ""
            if xf_host_list:
                xf_host = xf_host_list[0].strip().lower()
                if xf_host not in self.server.https_hosts:
                    return False, False, ""
                if host != xf_host and host not in self.server.loopback_hosts():
                    return False, False, ""
                return True, True, f"https://{xf_host}"
            if host not in self.server.https_hosts:
                return False, False, ""
            return True, True, f"https://{host}"

        if host in self.server.https_hosts:
            return True, True, f"https://{host}"
        if host in self.server.loopback_hosts():
            return True, False, f"http://{host}"
        return False, False, ""

    def _verify_mutation_origin(self, expected_origin: str) -> bool:
        origins = self.headers.get_all("Origin") or []
        if len(origins) != 1 or not expected_origin:
            return False
        origin = origins[0].strip().lower()
        if not origin or origin == "null":
            return False
        return hmac.compare_digest(origin, expected_origin.lower())

    def _get_session_token(self) -> str | None:
        raw_cookie = self.headers.get("Cookie")
        if not raw_cookie:
            return None
        jar = cookies.SimpleCookie()
        try:
            jar.load(raw_cookie)
        except cookies.CookieError:
            return None
        morsel = jar.get(SESSION_COOKIE_NAME)
        if morsel is None or not morsel.value:
            return None
        return morsel.value

    def _send_bytes(
        self,
        status: int,
        body: bytes,
        content_type: str,
        *,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.send_header("Content-Security-Policy", CSP_POLICY)
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, private")
        self.send_header("Pragma", "no-cache")
        self.send_header("Vary", "Cookie, Origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _send_json(
        self,
        status: int,
        payload: dict,
        *,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send_bytes(
            status,
            raw,
            "application/json; charset=utf-8",
            extra_headers=extra_headers,
        )

    def _send_error_json(self, status: int, message: str) -> None:
        self._send_json(status, {"error": message})

    def _read_json_body(self, *, max_bytes: int = MAX_BODY_BYTES) -> dict:
        if self.headers.get_all("Transfer-Encoding"):
            raise ValueError("不支持分块传输编码。")
        raw_lengths = self.headers.get_all("Content-Length") or []
        if len(raw_lengths) != 1:
            raise ValueError("请求必须包含唯一且明确的 Content-Length。")
        raw_len = raw_lengths[0].strip()
        if not raw_len or "," in raw_len or not raw_len.isdigit():
            raise ValueError("Content-Length 格式无效。")
        length = int(raw_len)
        if length > max_bytes:
            raise OverflowError("请求内容过大。")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        if len(raw) != length:
            raise ValueError("请求体长度与 Content-Length 不一致。")
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as err:
            raise ValueError("请求体不是有效的 JSON。") from err
        if not isinstance(parsed, dict):
            raise ValueError("请求体必须是 JSON 对象。")
        return parsed

    def _format_session_cookie(self, token: str, *, is_https: bool, clear: bool = False) -> str:
        attrs = [
            f"{SESSION_COOKIE_NAME}={'' if clear else token}",
            "Path=/",
            "HttpOnly",
            "SameSite=Strict",
        ]
        if clear:
            attrs.append("Max-Age=0")
        if is_https:
            attrs.append("Secure")
        return "; ".join(attrs)

    def _serve_static(self, route_path: str) -> None:
        entry = STATIC_ROUTES.get(route_path)
        if entry is None:
            self._send_error_json(404, "未找到请求的资源。")
            return
        filename, content_type = entry
        web_dir = self.server.web_dir
        target = web_dir / filename

        if target.is_symlink() or os.path.islink(str(target)):
            self._send_error_json(403, "拒绝访问符号链接资源。")
            return

        if web_dir.is_dir() and not web_dir.is_symlink():
            try:
                names = set(os.listdir(web_dir))
            except OSError:
                names = set()
            if filename in names and target.is_file():
                resolved_dir = web_dir.resolve()
                resolved_target = target.resolve()
                if resolved_target.parent != resolved_dir:
                    self._send_error_json(403, "拒绝访问越界资源。")
                    return
                data = resolved_target.read_bytes()
                self._send_bytes(200, data, content_type)
                return

        self._send_error_json(404, "未找到请求的资源。")

    def do_GET(self) -> None:
        try:
            ok_peer, _, _ = self._resolve_request_origin()
            if not ok_peer:
                self._send_error_json(403, "访问来源未获授权。")
                return
            if self.headers.get_all("Transfer-Encoding"):
                self._send_error_json(400, "GET 请求不支持分块传输编码。")
                return
            get_lengths = self.headers.get_all("Content-Length") or []
            if get_lengths and (len(get_lengths) != 1 or get_lengths[0].strip() != "0"):
                self._send_error_json(400, "GET 请求不能携带请求体。")
                return

            parsed = urlparse(self.path)
            path = parsed.path
            query = parse_qs(parsed.query, keep_blank_values=True)

            if path == "/healthz":
                if parsed.query:
                    self._send_error_json(400, "健康检查不支持查询参数。")
                    return
                self._send_json(200, {"ok": True})
                return

            if path in STATIC_ROUTES:
                self._serve_static(path)
                return

            if path == "/api/session":
                if parsed.query:
                    self._send_error_json(400, "会话检查不支持查询参数。")
                    return
                token = self._get_session_token()
                sess = self.server.store.get_session(token)
                if sess is None:
                    self._send_json(200, {"authenticated": False})
                else:
                    self._send_json(
                        200,
                        {
                            "authenticated": True,
                            "csrf": sess["csrf"],
                            "member": sess["member"],
                        },
                    )
                return

            if not path.startswith("/api/"):
                self._send_error_json(404, "未找到请求的资源。")
                return

            if path not in ("/api/state", "/api/catalog", "/api/report", "/api/export"):
                self._send_error_json(404, "未找到请求的接口。")
                return

            sess = self.server.store.get_session(self._get_session_token())
            if sess is None:
                self._send_error_json(401, "请先登录。")
                return
            member = sess["member"]

            if path == "/api/state":
                if set(query) - {"mode"}:
                    self._send_error_json(400, "不支持的查询参数。")
                    return
                modes = query.get("mode", ["day"])
                if len(modes) != 1:
                    self._send_error_json(400, "陪伴模式参数无效。")
                    return
                state = self.server.store.get_state(
                    mode=modes[0],
                    day=self.server.default_day,
                    member=member,
                )
                self._send_json(200, state)
                return

            if path == "/api/catalog":
                if parsed.query:
                    self._send_error_json(400, "活动目录不支持查询参数。")
                    return
                activities = domain.load_catalog()
                self._send_json(200, {"activities": activities})
                return

            if path == "/api/report":
                if set(query) - {"days"}:
                    self._send_error_json(400, "不支持的查询参数。")
                    return
                days_list = query.get("days", ["7"])
                if len(days_list) != 1 or days_list[0] not in ("7", "30"):
                    self._send_error_json(400, "报告天数只能选择 7 或 30。")
                    return
                report = self.server.store.get_report(
                    days=int(days_list[0]),
                    day=self.server.default_day,
                )
                self._send_json(200, report)
                return

            if path == "/api/export":
                if parsed.query:
                    self._send_error_json(400, "备份导出不支持查询参数。")
                    return
                if member.get("role") != "owner":
                    self._send_error_json(403, "只有家庭管理员可以导出完整备份。")
                    return
                exported = self.server.store.export_data()
                self._send_json(200, exported)
                return

        except ValueError as err:
            self._send_error_json(400, str(err) or "请求参数无效。")
        except Exception:
            self._send_error_json(500, "服务暂时不可用，请稍后再试。")

    def do_POST(self) -> None:
        try:
            ok_peer, is_https, effective_origin = self._resolve_request_origin()
            if not ok_peer:
                self._send_error_json(403, "访问来源未获授权。")
                return

            parsed = urlparse(self.path)
            path = parsed.path

            known_post_routes = {
                "/api/login",
                "/api/logout",
                "/api/profile",
                "/api/profile/import",
                "/api/feedback",
                "/api/restore",
                "/api/plan/preview",
                "/api/plan/apply",
                "/api/plan/rollback",
            }
            if path not in known_post_routes:
                self._send_error_json(404, "未找到请求的接口。")
                return

            if parsed.query:
                self._send_error_json(400, "请求不支持查询参数。")
                return

            if path == "/api/login":
                if not self._verify_mutation_origin(effective_origin):
                    self._send_error_json(403, "请求来源未通过安全校验。")
                    return
                payload = self._read_json_body()
                if set(payload) - {"name", "password"}:
                    self._send_error_json(400, "登录请求包含未知字段。")
                    return
                name = payload.get("name")
                password = payload.get("password")
                if not isinstance(name, str) or not name.strip() or not isinstance(password, str) or not password:
                    self._send_error_json(400, "请填写成员名称和密码。")
                    return
                member = self.server.store.authenticate(
                    name,
                    password,
                    client_key=self._peer_ip(),
                )
                session_info = self.server.store.create_session(member["id"])
                cookie_header = self._format_session_cookie(
                    session_info["token"],
                    is_https=is_https,
                    clear=False,
                )
                self._send_json(
                    200,
                    {
                        "authenticated": True,
                        "csrf": session_info["csrf"],
                        "member": session_info["member"],
                    },
                    extra_headers={"Set-Cookie": cookie_header},
                )
                return

            # All other POST endpoints require an authenticated session first (401).
            raw_token = self._get_session_token()
            sess = self.server.store.get_session(raw_token)
            if sess is None:
                self._send_error_json(401, "请先登录。")
                return

            # Require explicit Origin matching effective Host origin + per-session CSRF token (403).
            if not self._verify_mutation_origin(effective_origin):
                self._send_error_json(403, "请求来源未通过安全校验。")
                return
            csrf_headers = self.headers.get_all("X-CSRF-Token") or []
            if len(csrf_headers) != 1 or not hmac.compare_digest(csrf_headers[0].strip(), sess["csrf"]):
                self._send_error_json(403, "安全令牌无效，请刷新页面后重试。")
                return

            member = sess["member"]
            server_day = self.server.default_day

            if path == "/api/logout":
                self._read_json_body()
                self.server.store.delete_session(raw_token)
                cookie_header = self._format_session_cookie(
                    "",
                    is_https=is_https,
                    clear=True,
                )
                self._send_json(
                    200,
                    {"authenticated": False},
                    extra_headers={"Set-Cookie": cookie_header},
                )
                return

            if path == "/api/feedback":
                payload = self._read_json_body()
                if "date" in payload or "day" in payload:
                    self._send_error_json(400, "反馈不能由客户端指定系统日期。")
                    return
                record = self.server.store.add_feedback(
                    payload,
                    member=member,
                    day=server_day,
                )
                self._send_json(200, {"record": record})
                return

            # All remaining mutations are owner-only (403 for caregiver).
            if member.get("role") != "owner":
                self._send_error_json(403, "只有家庭管理员可以执行此操作。")
                return

            if path == "/api/profile":
                payload = self._read_json_body()
                updated = self.server.store.update_profile(payload)
                self._send_json(
                    200,
                    {
                        "profile": updated,
                        "age_months": domain.age_months(updated, server_day),
                    },
                )
                return

            if path == "/api/profile/import":
                payload = self._read_json_body()
                if set(payload) == {"raw"}:
                    raw_val = payload["raw"]
                    if isinstance(raw_val, str):
                        try:
                            payload = json.loads(raw_val)
                        except json.JSONDecodeError as err:
                            raise ValueError("导入的档案不是有效的 JSON。") from err
                    elif isinstance(raw_val, dict):
                        payload = raw_val
                    else:
                        raise ValueError("导入的档案格式无效。")
                imported = self.server.store.import_profile(payload)
                self._send_json(
                    200,
                    {
                        "profile": imported,
                        "age_months": domain.age_months(imported, server_day),
                    },
                )
                return

            if path == "/api/restore":
                payload = self._read_json_body(max_bytes=MAX_RESTORE_BODY_BYTES)
                if set(payload) == {"backup"} and isinstance(payload.get("backup"), dict):
                    payload = payload["backup"]
                result = self.server.store.restore_backup(payload)
                self._send_json(200, result)
                return

            if path == "/api/plan/preview":
                payload = self._read_json_body()
                preview = self.server.store.preview_plan(payload, day=server_day)
                self._send_json(200, preview)
                return

            if path == "/api/plan/apply":
                payload = self._read_json_body()
                if set(payload) - {"preview_id", "source"} or "preview_id" not in payload:
                    self._send_error_json(400, "必须提供有效的 preview_id。")
                    return
                source = payload.get("source", "import")
                applied = self.server.store.apply_plan(
                    payload["preview_id"],
                    source=source,
                    day=server_day,
                )
                self._send_json(200, applied)
                return

            if path == "/api/plan/rollback":
                payload = self._read_json_body()
                if set(payload) != {"id"}:
                    self._send_error_json(400, "必须提供要回滚的计划版本 ID。")
                    return
                rolled = self.server.store.rollback_plan(
                    payload["id"],
                    day=server_day,
                )
                self._send_json(200, rolled)
                return

        except RateLimitError as err:
            self._send_json(
                429,
                {"error": str(err) or "登录尝试过于频繁，请稍后再试。"},
                extra_headers={"Retry-After": "60"},
            )
        except AuthError as err:
            self._send_error_json(401, str(err) or "认证未通过。")
        except ForbiddenError as err:
            self._send_error_json(403, str(err) or "无权执行此操作。")
        except ConflictError as err:
            self._send_error_json(409, str(err) or "请求与当前状态冲突。")
        except OverflowError as err:
            self._send_error_json(413, str(err) or "请求内容过大。")
        except ValueError as err:
            self._send_error_json(400, str(err) or "请求内容未通过校验。")
        except Exception:
            self._send_error_json(500, "服务暂时不可用，请稍后再试。")

    def do_PUT(self) -> None:
        self._send_error_json(405, "不支持的请求方法。")

    def do_DELETE(self) -> None:
        self._send_error_json(405, "不支持的请求方法。")

    def do_PATCH(self) -> None:
        self._send_error_json(405, "不支持的请求方法。")


def create_server(
    store: Store,
    host: str = "127.0.0.1",
    port: int = 8421,
    https_origins: Iterable[str] | None = None,
    *,
    tls_cert: str | Path | None = None,
    tls_key: str | Path | None = None,
    ssl_context: ssl.SSLContext | None = None,
    web_dir: str | Path | None = None,
    default_day: date | None = None,
) -> LittleStepsHTTPServer:
    """Create a LittleSteps HTTP/HTTPS server failing closed to loopback by default."""
    if not isinstance(host, str) or not host.strip():
        raise ValueError("必须指定有效的监听地址。")
    clean_host = host.strip()
    if type(port) is not int or not 0 <= port <= 65535:
        raise ValueError("监听端口必须在 0 到 65535 之间。")

    normalized_origins: dict[str, str] = {}
    parsed_origins: list[tuple[str, str, str, int]] = []
    for raw_origin in https_origins or ():
        origin, netloc, origin_host, origin_port = _normalize_https_origin(raw_origin)
        normalized_origins[origin] = netloc
        parsed_origins.append((origin, netloc, origin_host, origin_port))

    if (tls_cert is None) != (tls_key is None):
        raise ValueError("必须同时提供 TLS 证书和私钥文件。")

    active_ssl_context = ssl_context
    if active_ssl_context is None and tls_cert is not None and tls_key is not None:
        cert_path = Path(tls_cert)
        key_path = Path(tls_key)
        if not cert_path.is_file() or not key_path.is_file():
            raise ValueError("TLS 证书或私钥文件不存在。")
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(certfile=str(cert_path), keyfile=str(key_path))
        active_ssl_context = ctx

    is_loopback = _is_loopback_ip(clean_host)
    is_private_lan = _is_rfc1918_ipv4(clean_host)

    if not is_loopback:
        if not is_private_lan:
            raise ValueError("默认仅允许监听回环地址或经显式 TLS 配置的 RFC1918 私有局域网 IPv4 地址。")
        if active_ssl_context is None or not parsed_origins:
            raise ValueError("非回环局域网地址必须同时配置 TLS 证书和显式 --https-origin。")
        for _, _, origin_host, origin_port in parsed_origins:
            if origin_host != clean_host.lower():
                raise ValueError("直接局域网 TLS 模式的 --https-origin 主机必须与监听的私有 IPv4 完全一致。")
            if port != 0 and origin_port != port:
                raise ValueError("直接局域网 TLS 模式的 --https-origin 端口必须与监听端口完全一致。")

    resolved_web_dir = Path(web_dir) if web_dir is not None else DEFAULT_WEB_DIR

    server = LittleStepsHTTPServer(
        (clean_host, port),
        LittleStepsRequestHandler,
        store=store,
        bind_host=clean_host,
        ssl_context=active_ssl_context,
        allow_private_lan_peers=is_private_lan and active_ssl_context is not None,
        https_origins=normalized_origins,
        web_dir=resolved_web_dir,
        default_day=default_day,
    )

    if is_private_lan and port == 0:
        actual_port = server.server_address[1]
        netloc = f"{clean_host.lower()}:{actual_port}" if actual_port != 443 else clean_host.lower()
        server.https_origins = {f"https://{netloc}": netloc}
        server.https_hosts = {netloc}

    return server
