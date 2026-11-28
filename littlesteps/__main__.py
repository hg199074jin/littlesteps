"""CLI entrypoint for `python3 -m littlesteps`."""

from __future__ import annotations

import argparse
import getpass
import json
from pathlib import Path
import sys
from typing import Sequence

from .server import create_server
from .store import Store


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="littlesteps",
        description="LittleSteps 小小成长本地服务与数据管理工具",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    serve_parser = subparsers.add_parser("serve", help="启动本地服务")
    serve_parser.add_argument("--data-dir", required=True, help="独立于 Git 的私有数据目录")
    serve_parser.add_argument("--host", default="127.0.0.1", help="监听地址（默认 127.0.0.1）")
    serve_parser.add_argument("--port", type=int, default=8421, help="监听端口（默认 8421）")
    serve_parser.add_argument(
        "--https-origin",
        action="append",
        default=[],
        help="允许的可信 HTTPS Origin（可重复指定）",
    )
    serve_parser.add_argument("--tls-cert", default=None, help="直接 TLS 模式的证书路径")
    serve_parser.add_argument("--tls-key", default=None, help="直接 TLS 模式的私钥路径")

    member_parser = subparsers.add_parser("add-member", help="添加家庭成员账号")
    member_parser.add_argument("--data-dir", required=True, help="独立于 Git 的私有数据目录")
    member_parser.add_argument("--name", required=True, help="成员登录名称")
    member_parser.add_argument(
        "--role",
        required=True,
        choices=("owner", "caregiver"),
        help="成员角色（owner 或 caregiver）",
    )
    member_parser.add_argument(
        "--password-stdin",
        action="store_true",
        help="从标准输入读取密码",
    )

    import_parser = subparsers.add_parser("import-profile", help="导入本地初始化档案 JSON")
    import_parser.add_argument("--data-dir", required=True, help="独立于 Git 的私有数据目录")
    import_parser.add_argument("--profile", required=True, help="本地档案 JSON 文件路径")

    return parser


def _cmd_serve(args: argparse.Namespace) -> int:
    store = Store(args.data_dir)
    server = None
    try:
        server = create_server(
            store,
            host=args.host,
            port=args.port,
            https_origins=args.https_origin,
            tls_cert=args.tls_cert,
            tls_key=args.tls_key,
        )
        scheme = "https" if server.is_direct_tls else "http"
        bound_host, bound_port = server.server_address[:2]
        print(f"LittleSteps 服务已启动：{scheme}://{bound_host}:{bound_port}", flush=True)
        server.serve_forever()
        return 0
    except KeyboardInterrupt:
        return 0
    finally:
        if server is not None:
            server.server_close()
        store.close()


def _cmd_add_member(args: argparse.Namespace) -> int:
    if args.password_stdin or not sys.stdin.isatty():
        password = sys.stdin.readline().rstrip("\r\n")
    else:
        password = getpass.getpass("请输入密码：")

    store = Store(args.data_dir)
    try:
        store.add_member(args.name, args.role, password)
    finally:
        store.close()
    print("家庭成员已添加。")
    return 0


def _cmd_import_profile(args: argparse.Namespace) -> int:
    profile_path = Path(args.profile).expanduser()
    if profile_path.is_symlink() or not profile_path.is_file():
        raise ValueError("档案文件路径无效。")
    try:
        raw_text = profile_path.read_text(encoding="utf-8")
        payload = json.loads(raw_text)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as err:
        raise ValueError("无法读取或解析档案 JSON 文件。") from err

    store = Store(args.data_dir)
    try:
        store.import_profile(payload)
    finally:
        store.close()
    print("档案导入成功。")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    try:
        args = parser.parse_args(list(argv) if argv is not None else None)
        if args.command == "serve":
            return _cmd_serve(args)
        if args.command == "add-member":
            return _cmd_add_member(args)
        if args.command == "import-profile":
            return _cmd_import_profile(args)
        parser.error("未知命令。")
        return 2
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else 1
    except Exception:
        print("操作未完成：输入参数或数据校验未通过。", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
