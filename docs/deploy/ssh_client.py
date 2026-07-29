"""Ortak SSH istemcisi — paramiko ile VPS'e bağlanır."""
from __future__ import annotations

import os
import sys
from pathlib import Path

try:
    import paramiko
except ImportError:
    paramiko = None


def get_connection_config() -> dict:
    host = os.environ.get("VPS_HOST", "").strip() or os.environ.get("VPS_IP", "").strip()
    user = os.environ.get("VPS_USER", "root").strip()
    password = os.environ.get("VPS_PASSWORD", "").strip()
    key_path = os.environ.get("VPS_KEY_PATH", "").strip()
    port = int(os.environ.get("VPS_PORT", "22"))

    if not host or not user:
        raise ValueError(
            "VPS_HOST/VPS_IP ve VPS_USER ortam değişkenleri gerekli. "
            "VPS_PASSWORD veya VPS_KEY_PATH ile kimlik doğrulama yapılır."
        )
    if not password and not key_path:
        raise ValueError("VPS_PASSWORD veya VPS_KEY_PATH gerekli.")

    return {
        "hostname": host,
        "port": port,
        "username": user,
        "password": password if password else None,
        "key_filename": key_path if key_path else None,
    }


class SSHClient:
    def __init__(self, config: dict | None = None):
        if paramiko is None:
            raise RuntimeError("paramiko yüklü değil: pip install paramiko")
        if config is None:
            config = get_connection_config()
        self.config = config
        self._client: paramiko.SSHClient | None = None

    def connect(self) -> paramiko.SSHClient:
        if self._client is not None:
            return self._client
        client = paramiko.SSHClient()
        client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        client.connect(
            hostname=self.config["hostname"],
            port=self.config.get("port", 22),
            username=self.config["username"],
            password=self.config.get("password"),
            key_filename=self.config.get("key_filename"),
            timeout=30,
        )
        self._client = client
        return client

    def run(self, command: str, timeout: int = 60) -> tuple[str, str, int]:
        client = self.connect()
        _, stdout, stderr = client.exec_command(command, timeout=timeout)
        out = stdout.read().decode("utf-8", errors="replace")
        err = stderr.read().decode("utf-8", errors="replace")
        code = stdout.channel.recv_exit_status()
        return out, err, code

    def open_sftp(self):
        return self.connect().open_sftp()

    def close(self) -> None:
        if self._client:
            self._client.close()
            self._client = None

    def __enter__(self) -> "SSHClient":
        self.connect()
        return self

    def __exit__(self, *args) -> None:
        self.close()
