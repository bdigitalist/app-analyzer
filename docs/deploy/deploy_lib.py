#!/usr/bin/env python3
"""
App-analyzer VPS deploy — zero-downtime.

Build sırasında eski container ayakta kalır; swap saniyeler içinde.
Sporspec deploy_lib.py şablonundan uyarlanmıştır.
"""
from __future__ import annotations

import os
import sys
import tarfile
import time
from io import BytesIO
from pathlib import Path
from typing import Literal

_deploy_dir = Path(__file__).resolve().parent
ROOT = _deploy_dir.parent.parent

try:
    from dotenv import load_dotenv

    _env_local = ROOT / ".env.local"
    if _env_local.exists():
        load_dotenv(_env_local, override=True)
except ImportError:
    pass

from ssh_client import SSHClient, get_connection_config

DEPLOY_PATH_DEFAULT = "/srv/docker/app-analyzer"
COMPOSE_SERVICE = "app-analyzer"

SERVER_ENV_KEYS = [
    "APP_MODE",
    "NODE_ENV",
]

SERVER_ENV_DENYLIST = frozenset({
    "VPS_PASSWORD",
    "VPS_IP",
    "VPS_HOST",
    "VPS_USER",
    "VPS_KEY_PATH",
})

TAR_EXCLUDES = {
    "node_modules",
    ".next",
    ".git",
    "docs",
    "Docs",
    "data",
    ".cursor",
    "__pycache__",
}
TAR_EXCLUDE_SUFFIXES = (".md", ".log")


def stage(msg: str, n: int, total: int) -> None:
    print(f"\n{'=' * 60}", flush=True)
    print(f"  Adim {n}/{total}: {msg}", flush=True)
    print(f"{'=' * 60}", flush=True)


def build_server_env() -> str:
    overrides = {
        "APP_MODE": "public",
        "NODE_ENV": "production",
    }
    lines: list[str] = []
    for key in SERVER_ENV_KEYS:
        if key in SERVER_ENV_DENYLIST:
            raise SystemExit(f"Deploy engellendi: {key} SERVER_ENV_KEYS icinde olmamali.")
        val = overrides.get(key) or os.environ.get(key, "").strip()
        if not val:
            lines.append(f"{key}=")
            continue
        if any(c in val for c in ("\n", '"', "$", " ", "#")):
            escaped = val.replace("\\", "\\\\").replace('"', '\\"')
            lines.append(f'{key}="{escaped}"')
        else:
            lines.append(f"{key}={val}")
    return "\n".join(lines) + "\n"


def should_exclude(item: Path, root: Path) -> bool:
    try:
        rel = item.relative_to(root)
    except ValueError:
        return True
    parts = rel.parts
    excludes_lower = {p.lower() for p in TAR_EXCLUDES}
    if any(p.lower() in excludes_lower for p in parts):
        return True
    if item.name.startswith("."):
        if item.name in (".dockerignore",):
            return False
        if item.name.startswith(".env") or item.name.startswith(".git"):
            return True
        if item.name in (".DS_Store",):
            return True
    if item.suffix in TAR_EXCLUDE_SUFFIXES:
        return True
    if item.name.endswith(".test.ts") or item.name.endswith(".test.tsx"):
        return True
    return False


def create_source_tarball(root: Path) -> bytes:
    buf = BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for item in root.rglob("*"):
            if item.is_dir():
                continue
            if should_exclude(item, root):
                continue
            rel = item.relative_to(root)
            try:
                tar.add(item, arcname=rel.as_posix())
            except OSError:
                continue
    return buf.getvalue()


def clean_remote(ssh: SSHClient, deploy_path: str) -> None:
    print(f"  Temizlik: {deploy_path}", flush=True)
    ssh.run(
        f"if [ -f {deploy_path}/docker-compose.yml ]; then "
        f"cd {deploy_path} && docker compose down --remove-orphans; fi",
        timeout=120,
    )
    ssh.run(f"docker rm -f {COMPOSE_SERVICE} 2>/dev/null || true", timeout=60)
    out, _, _ = ssh.run(
        "docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | grep -i app-analyzer || true",
        timeout=30,
    )
    for line in (out or "").strip().splitlines():
        parts = line.strip().split()
        if len(parts) >= 2:
            img_id = parts[-1]
            ssh.run(f"docker rmi -f {img_id} 2>/dev/null || true", timeout=60)
    print("  Konteyner/imaj temizligi tamam.", flush=True)


def run_deploy(*, clean: bool = False) -> int:
    if sys.platform == "win32" and hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8")
        except Exception:
            pass

    step = 0
    total = 9 if clean else 8

    def next_stage(msg: str) -> None:
        nonlocal step
        step += 1
        stage(msg, step, total)

    print(f"\n  Hedef: {COMPOSE_SERVICE}", flush=True)

    next_stage("Yerel .env.local ve VPS baglanti kontrolu")
    try:
        config = get_connection_config()
        print(f"  VPS: {config['hostname']}:{config.get('port', 22)} ({config['username']})", flush=True)
    except ValueError as e:
        print(str(e), file=sys.stderr)
        return 1

    deploy_path = os.environ.get("VPS_DEPLOY_PATH", DEPLOY_PATH_DEFAULT).strip()
    compose_path = ROOT / "docker-compose.yml"
    dockerfile_path = ROOT / "Dockerfile"
    if not compose_path.exists() or not dockerfile_path.exists():
        print("  docker-compose.yml veya Dockerfile bulunamadi.", file=sys.stderr)
        return 1
    print(f"  Deploy dizini: {deploy_path}", flush=True)

    server_env = build_server_env()

    next_stage("SSH baglantisi")
    with SSHClient(config) as ssh:
        ssh.connect()
        print("  Baglanti kuruldu.", flush=True)

        if clean:
            next_stage("Temizlik (--clean)")
            clean_remote(ssh, deploy_path)

        next_stage("Sunucuda deploy dizini")
        ssh.run(f"mkdir -p {deploy_path}")
        print(f"  Hazir: {deploy_path}", flush=True)

        next_stage("docker-compose.yml ve Dockerfile yukleme")
        sftp = ssh.open_sftp()
        sftp.putfo(
            BytesIO(compose_path.read_text(encoding="utf-8").encode("utf-8")),
            f"{deploy_path}/docker-compose.yml",
        )
        sftp.putfo(
            BytesIO(dockerfile_path.read_text(encoding="utf-8").encode("utf-8")),
            f"{deploy_path}/Dockerfile",
        )
        ignore = ROOT / ".dockerignore"
        if ignore.exists():
            sftp.putfo(
                BytesIO(ignore.read_text(encoding="utf-8").encode("utf-8")),
                f"{deploy_path}/.dockerignore",
            )
        print("  compose + Dockerfile yazildi.", flush=True)

        next_stage("Sunucu .env yazma")
        sftp.putfo(BytesIO(server_env.encode("utf-8")), f"{deploy_path}/.env")
        print(f"  Yazildi: {deploy_path}/.env", flush=True)

        next_stage("Kaynak kodu yukleme (tar)")
        print("  Tarball olusturuluyor...", flush=True)
        tarball = create_source_tarball(ROOT)
        print(f"  Boyut: ~{len(tarball) // 1024} KB", flush=True)
        remote_tar = f"{deploy_path}/source.tar.gz"
        sftp.putfo(BytesIO(tarball), remote_tar)
        sftp.close()
        out, err, code = ssh.run(
            f"cd {deploy_path} && find . -mindepth 1 -maxdepth 1"
            " ! -name '.env' ! -name 'docker-compose.yml' ! -name 'Dockerfile'"
            " ! -name '.dockerignore' ! -name 'source.tar.gz'"
            " -exec rm -rf {{}} + && tar -xzf source.tar.gz && rm -f source.tar.gz",
            timeout=180,
        )
        if code != 0:
            print(err or out, file=sys.stderr)
            return 1
        print("  Kaynak hazir.", flush=True)

        next_stage(f"docker compose build ({COMPOSE_SERVICE})")
        build_cmd = (
            f"cd {deploy_path} && docker compose build"
            f" --progress=plain {COMPOSE_SERVICE}"
        )
        print(f"  Komut: {build_cmd}", flush=True)
        out, err, code = ssh.run(build_cmd, timeout=1200)
        if out:
            for line in out.strip().split("\n")[-30:]:
                print(f"  {line}", flush=True)
        if code != 0:
            print(err or out, file=sys.stderr)
            print("  HATA: docker compose build basarisiz.", file=sys.stderr)
            return 1
        print("  Build tamam.", flush=True)

        next_stage(f"docker compose up -d ({COMPOSE_SERVICE})")
        up_cmd = (
            f"cd {deploy_path} && docker compose up -d --no-deps --force-recreate "
            f"{COMPOSE_SERVICE}"
        )
        out, err, code = ssh.run(up_cmd, timeout=180)
        if out:
            print(out, flush=True)
        if code != 0:
            print(err or out, file=sys.stderr)
            return 1

        # Health check
        print("  Health check...", flush=True)
        time.sleep(5)
        for attempt in range(10):
            h_out, _, h_code = ssh.run(
                "curl -sf http://localhost:3100 > /dev/null && echo OK || echo FAIL",
                timeout=10,
            )
            if "OK" in (h_out or ""):
                print("  Container saglikli.", flush=True)
                break
            print(f"  Health check {attempt + 1}/10 bekleniyor...", flush=True)
            time.sleep(3)

        # Cleanup old images
        ssh.run("docker image prune -f", timeout=120)
        ssh.run("docker builder prune -af --force", timeout=120)

        next_stage("Konteyner durumu")
        out, _, _ = ssh.run(f"cd {deploy_path} && docker compose ps", timeout=30)
        print(out, flush=True)

    print(f"\n{'=' * 60}", flush=True)
    print("  Deploy tamamlandi.", flush=True)
    print(f"{'=' * 60}\n", flush=True)
    return 0
