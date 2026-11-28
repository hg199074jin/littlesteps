"""Issue a LAN-only TLS leaf and a public household trust certificate with OpenSSL."""

import argparse
import ipaddress
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


RFC1918 = tuple(ipaddress.ip_network(value) for value in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))


def run(work, *args):
    subprocess.run(["openssl", *args], cwd=work, check=True, capture_output=True, timeout=25)


def build(directory, address):
    target = ipaddress.IPv4Address(address)
    if not any(target in network for network in RFC1918):
        raise ValueError("Choose a private IPv4 address on the household LAN.")
    if any((folder / ".git").exists() for folder in (directory, *directory.parents)):
        raise ValueError("Store certificates outside a Git checkout.")
    if directory.exists():
        raise ValueError("Choose a new destination to avoid replacing an existing certificate.")
    directory.mkdir(mode=0o700)
    try:
        with tempfile.TemporaryDirectory(dir=directory) as scratch:
            work = Path(scratch)
            (work / "leaf.ext").write_text(
                "basicConstraints=critical,CA:FALSE\n"
                "keyUsage=critical,digitalSignature,keyEncipherment\n"
                "extendedKeyUsage=serverAuth\n"
                f"subjectAltName=IP:{target}\n", encoding="ascii",
            )
            run(work, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "365",
                "-subj", "/CN=LittleSteps Local Trust", "-addext", "basicConstraints=critical,CA:TRUE,pathlen:0",
                "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-keyout", "ca.key", "-out", "lan-trust.pem")
            run(work, "req", "-new", "-newkey", "rsa:2048", "-nodes", "-sha256", "-subj", f"/CN={target}",
                "-keyout", "lan.key", "-out", "leaf.csr")
            run(work, "x509", "-req", "-sha256", "-days", "364", "-in", "leaf.csr", "-CA", "lan-trust.pem",
                "-CAkey", "ca.key", "-CAcreateserial", "-extfile", "leaf.ext", "-out", "lan.pem")
            run(work, "x509", "-in", "lan-trust.pem", "-outform", "DER", "-out", "lan-trust.cer")
            run(work, "verify", "-CAfile", "lan-trust.pem", "-verify_ip", str(target), "lan.pem")
            for name in ("lan-trust.pem", "lan-trust.cer", "lan.pem", "lan.key"):
                path = directory / name
                (work / name).replace(path)
                path.chmod(0o600)
    except (OSError, subprocess.SubprocessError):
        # This invocation created the destination, so it owns cleanup on failure.
        shutil.rmtree(directory, ignore_errors=True)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--address", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if os.name == "posix":
        os.umask(0o077)
    try:
        build(args.output.expanduser().resolve(), args.address)
    except (ValueError, OSError, subprocess.SubprocessError):
        parser.exit(1, "Could not create a verified LAN certificate. Check OpenSSL, the private IPv4 address, and the destination.\n")
    print("Verified LAN certificate created. Install only lan-trust.cer on your phone.")


if __name__ == "__main__":
    main()
