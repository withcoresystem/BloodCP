#!/usr/bin/env python3
"""BloodCP Report & Notification helper.

Runs as root after the bloodcp_helper_exec_t -> unconfined_service_t SELinux
transition. Generates compact 2-3 page A4 PDF system reports (host, services,
storage, network, BloodCP paths and module status), stores them root-only
under /var/lib/bloodcp/report/files, schedules report generation and email
notifications, and sends email with SMTP AUTH (STARTTLS/TLS) or OAuth2
(XOAUTH2 for Microsoft 365 / Google Workspace / custom providers).

Secrets (SMTP password, OAuth2 client secret / refresh / access tokens) are
stored separately in /var/lib/bloodcp/report/secrets.json (0600 root) and are
never returned by the overview command or written to logs.
"""
from __future__ import annotations

import base64
import contextlib
import email.utils
import fcntl
import grp
import hashlib
import json
import mimetypes
import os
import platform
import pwd
import re
import secrets
import shutil
import signal
import smtplib
import socket
import ssl
import stat
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from email.message import EmailMessage

STATE_DIR = os.environ.get("BLOODCP_REPORT_STATE_DIR", "/var/lib/bloodcp/report")
STATE_FILE = os.path.join(STATE_DIR, "state.json")
SECRETS_FILE = os.path.join(STATE_DIR, "secrets.json")
FILES_DIR = os.path.join(STATE_DIR, "files")
LOG_DIR = os.path.join(STATE_DIR, "logs")
LOCK_DIR = os.path.join(STATE_DIR, "locks")
OPERATIONS_LOG = os.path.join(LOG_DIR, "operations.jsonl")
SCHEDULER_LOG = os.path.join(LOG_DIR, "scheduler.log")
SCHEDULER_PID = os.path.join(STATE_DIR, "scheduler.pid")
SCHEDULER_LOCK = os.path.join(LOCK_DIR, "scheduler.lock")
REPORT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{5,63}$")
EMAIL_RE = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$")
HOST_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,252}$")
TIME_RE = re.compile(r"^([01][0-9]|2[0-3]):([0-5][0-9])$")
SCHEDULE_KINDS = ("manual", "interval", "daily")
SCHEDULE_UNITS = ("minutes", "hours", "days")
SECURITY_MODES = ("starttls", "tls", "none")
AUTH_MODES = ("smtp", "oauth2")
OAUTH_PROVIDERS = ("m365", "google", "custom")
RESTORECON = shutil.which("restorecon") or "/usr/sbin/restorecon"
MAX_REPORTS_KEEP = 100

OAUTH_PRESETS = {
    "google": {
        "label": "Google Workspace / Gmail",
        "host": "smtp.gmail.com",
        "port": 587,
        "security": "starttls",
        "token_url": "https://oauth2.googleapis.com/token",
        "scope": "https://mail.google.com/",
    },
    "m365": {
        "label": "Microsoft 365 / Outlook",
        "host": "smtp.office365.com",
        "port": 587,
        "security": "starttls",
        "token_url": "https://login.microsoftonline.com/common/oauth2/v2.0/token",
        "scope": "https://outlook.office.com/SMTP.Send offline_access",
    },
    "custom": {
        "label": "Custom OAuth2 provider",
        "host": "",
        "port": 587,
        "security": "starttls",
        "token_url": "",
        "scope": "",
    },
}


class HelperError(Exception):
    pass


def fail(message: str) -> None:
    raise HelperError(message)


def decoded(data: bytes | str | None) -> str:
    if data is None:
        return ""
    if isinstance(data, bytes):
        return data.decode("utf-8", errors="replace")
    return data


def last_line(text: str, limit: int = 360) -> str:
    lines = [line.strip() for line in (text or "").replace("\r", "\n").splitlines() if line.strip()]
    if not lines:
        return ""
    value = lines[-1]
    return value[-limit:] if len(value) > limit else value


def now_local() -> datetime:
    return datetime.now().astimezone()


def now_iso() -> str:
    return now_local().replace(microsecond=0).isoformat()


def parse_iso(value) -> datetime | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.astimezone()
    return parsed


def parse_bool(value) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    return str(value or "").strip().lower() in ("1", "true", "yes", "on")


def parse_int(value, lo: int, hi: int, label: str) -> int:
    raw = str(value if value is not None else "").strip()
    if not re.fullmatch(r"[0-9]{1,6}", raw):
        fail(f"{label} must be a whole number")
    num = int(raw)
    if num < lo or num > hi:
        fail(f"{label} must be between {lo} and {hi}")
    return num


def restorecon_path(path: str, *, recursive: bool = False) -> None:
    if not path or not os.path.exists(path) or not os.path.exists(RESTORECON):
        return
    argv = [RESTORECON]
    if recursive:
        argv.append("-R")
    argv.append(path)
    try:
        subprocess.run(argv, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120, check=False)
    except (OSError, subprocess.TimeoutExpired):
        pass


def run(argv: list[str], *, timeout: float = 10.0) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(
            argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=timeout, check=False,
        )
    except FileNotFoundError:
        raise HelperError(f"{argv[0]} is not installed")
    except subprocess.TimeoutExpired:
        raise HelperError(f"{os.path.basename(argv[0])} timed out")


def run_best_effort(argv: list[str], *, timeout: float = 6.0) -> str:
    try:
        proc = subprocess.run(
            argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=timeout, check=False,
        )
    except (FileNotFoundError, OSError, subprocess.TimeoutExpired):
        return ""
    if proc.returncode != 0:
        return ""
    return decoded(proc.stdout)


def restore_label(path: str) -> None:
    restorecon_path(path)


def ensure_dirs() -> None:
    for path in (STATE_DIR, FILES_DIR, LOG_DIR, LOCK_DIR):
        os.makedirs(path, mode=0o700, exist_ok=True)
        try:
            os.chmod(path, 0o700)
        except OSError:
            pass
    restorecon_path(STATE_DIR, recursive=True)


@contextlib.contextmanager
def file_lock(name: str):
    ensure_dirs()
    fd = os.open(os.path.join(LOCK_DIR, name), os.O_RDWR | os.O_CREAT, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        finally:
            try:
                os.close(fd)
            except OSError:
                pass


@contextlib.contextmanager
def state_lock():
    with file_lock("state.lock"):
        yield


@contextlib.contextmanager
def operation_lock():
    with file_lock("operation.lock"):
        yield


@contextlib.contextmanager
def log_lock():
    with file_lock("logs.lock"):
        yield


def atomic_write(path: str, data: bytes, mode: int = 0o600) -> None:
    parent = os.path.dirname(path)
    os.makedirs(parent, mode=0o700, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", dir=parent)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, mode)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    restore_label(path)


def default_schedule(time_text: str) -> dict:
    return {"type": "manual", "every": 1, "unit": "days", "time": time_text}


def default_state() -> dict:
    return {
        "version": 1,
        "report": {
            "schedule": default_schedule("02:30"),
            "enabled": False,
            "keep": 20,
            "email_after": True,
            "last_run_at": "",
            "last_status": "",
            "last_message": "",
            "next_run_at": "",
        },
        "email": {
            "auth_mode": "smtp",
            "host": "",
            "port": 587,
            "security": "starttls",
            "username": "",
            "from_address": "",
            "from_name": "BloodCP",
            "recipients": [],
            "subject_prefix": "[BloodCP]",
            "insecure_tls": False,
            "oauth2": {
                "provider": "m365",
                "client_id": "",
                "token_url": OAUTH_PRESETS["m365"]["token_url"],
                "scope": OAUTH_PRESETS["m365"]["scope"],
            },
            "schedule": default_schedule("08:00"),
            "schedule_enabled": False,
            "attach_report": True,
            "last_sent_at": "",
            "last_status": "",
            "last_message": "",
            "next_run_at": "",
        },
        "reports": [],
    }


def default_secrets() -> dict:
    return {
        "smtp_password": "",
        "oauth2_client_secret": "",
        "oauth2_refresh_token": "",
        "oauth2_access_token": "",
        "oauth2_access_expires": 0,
    }


def normalize_schedule(raw, default_time: str) -> dict:
    if not isinstance(raw, dict):
        raw = {}
    kind = str(raw.get("type") or "manual").strip().lower()
    if kind not in SCHEDULE_KINDS:
        fail("schedule type must be manual, interval or daily")
    unit = str(raw.get("unit") or "days").strip().lower()
    if unit not in SCHEDULE_UNITS:
        fail("schedule unit must be minutes, hours or days")
    every_raw = raw.get("every", 1)
    try:
        every = int(str(every_raw).strip() or "1")
    except ValueError:
        fail("schedule interval must be a whole number")
    bounds = {"minutes": (1, 1440), "hours": (1, 720), "days": (1, 365)}
    if kind == "interval":
        lo, hi = bounds[unit]
        if every < lo or every > hi:
            fail(f"schedule interval must be between {lo} and {hi} {unit}")
    else:
        every = 1
        unit = "days"
    time_text = str(raw.get("time") or default_time).strip()
    if not TIME_RE.fullmatch(time_text):
        fail("schedule time must be HH:MM (24-hour)")
    return {"type": kind, "every": every, "unit": unit, "time": time_text}


def normalize_state(raw) -> dict:
    base = default_state()
    if not isinstance(raw, dict):
        return base
    report_raw = raw.get("report") if isinstance(raw.get("report"), dict) else {}
    email_raw = raw.get("email") if isinstance(raw.get("email"), dict) else {}
    try:
        report_sched = normalize_schedule(report_raw.get("schedule"), "02:30")
    except HelperError:
        report_sched = default_schedule("02:30")
    base["report"]["schedule"] = report_sched
    base["report"]["enabled"] = parse_bool(report_raw.get("enabled", False))
    keep = report_raw.get("keep", 20)
    try:
        keep = int(keep)
    except (TypeError, ValueError):
        keep = 20
    base["report"]["keep"] = max(1, min(MAX_REPORTS_KEEP, keep))
    base["report"]["email_after"] = parse_bool(report_raw.get("email_after", True))
    for key in ("last_run_at", "last_status", "last_message", "next_run_at"):
        base["report"][key] = str(report_raw.get(key) or "")[:1000]

    try:
        email_sched = normalize_schedule(email_raw.get("schedule"), "08:00")
    except HelperError:
        email_sched = default_schedule("08:00")
    base["email"]["schedule"] = email_sched
    base["email"]["schedule_enabled"] = parse_bool(email_raw.get("schedule_enabled", False))
    base["email"]["attach_report"] = parse_bool(email_raw.get("attach_report", True))
    base["email"]["auth_mode"] = str(email_raw.get("auth_mode") or "smtp") if str(email_raw.get("auth_mode") or "smtp") in AUTH_MODES else "smtp"
    base["email"]["host"] = str(email_raw.get("host") or "")[:253]
    try:
        base["email"]["port"] = max(1, min(65535, int(email_raw.get("port", 587))))
    except (TypeError, ValueError):
        base["email"]["port"] = 587
    sec = str(email_raw.get("security") or "starttls")
    base["email"]["security"] = sec if sec in SECURITY_MODES else "starttls"
    base["email"]["username"] = str(email_raw.get("username") or "")[:320]
    base["email"]["from_address"] = str(email_raw.get("from_address") or "")[:320]
    base["email"]["from_name"] = str(email_raw.get("from_name") or "BloodCP")[:128]
    recipients = email_raw.get("recipients") if isinstance(email_raw.get("recipients"), list) else []
    base["email"]["recipients"] = [str(x) for x in recipients if isinstance(x, str)][:20]
    base["email"]["subject_prefix"] = str(email_raw.get("subject_prefix") or "[BloodCP]")[:64]
    base["email"]["insecure_tls"] = parse_bool(email_raw.get("insecure_tls", False))
    oauth_raw = email_raw.get("oauth2") if isinstance(email_raw.get("oauth2"), dict) else {}
    provider = str(oauth_raw.get("provider") or "m365")
    if provider not in OAUTH_PROVIDERS:
        provider = "custom"
    base["email"]["oauth2"] = {
        "provider": provider,
        "client_id": str(oauth_raw.get("client_id") or "")[:512],
        "token_url": str(oauth_raw.get("token_url") or OAUTH_PRESETS[provider]["token_url"])[:512],
        "scope": str(oauth_raw.get("scope") or OAUTH_PRESETS[provider]["scope"])[:512],
    }
    for key in ("last_sent_at", "last_status", "last_message", "next_run_at"):
        base["email"][key] = str(email_raw.get(key) or "")[:1000]
    reports: list[dict] = []
    raw_reports = raw.get("reports") if isinstance(raw.get("reports"), list) else []
    for item in raw_reports:
        if not isinstance(item, dict):
            continue
        rid = str(item.get("id") or "")
        if not REPORT_ID_RE.fullmatch(rid):
            continue
        reports.append({
            "id": rid,
            "filename": str(item.get("filename") or f"{rid}.pdf"),
            "created_at": str(item.get("created_at") or ""),
            "trigger": str(item.get("trigger") or "manual"),
            "generated_by": str(item.get("generated_by") or ""),
            "size": int(item.get("size") or 0),
            "pages": int(item.get("pages") or 0),
            "sha256": str(item.get("sha256") or ""),
            "emailed_at": str(item.get("emailed_at") or ""),
            "email_status": str(item.get("email_status") or ""),
        })
    reports.sort(key=lambda x: (x.get("created_at", ""), x.get("id", "")), reverse=True)
    base["reports"] = reports
    return base


def load_state() -> dict:
    try:
        with open(STATE_FILE, "r", encoding="utf-8") as fh:
            raw = json.load(fh)
    except FileNotFoundError:
        return default_state()
    except Exception as exc:
        fail(f"cannot read report state: {exc}")
    return normalize_state(raw)


def save_state(state: dict) -> None:
    ensure_dirs()
    payload = (json.dumps(state, indent=2, sort_keys=True) + "\n").encode("utf-8")
    atomic_write(STATE_FILE, payload, 0o600)


def normalize_secrets(raw) -> dict:
    base = default_secrets()
    if isinstance(raw, dict):
        for key in ("smtp_password", "oauth2_client_secret", "oauth2_refresh_token", "oauth2_access_token"):
            base[key] = str(raw.get(key) or "")
        try:
            base["oauth2_access_expires"] = int(raw.get("oauth2_access_expires") or 0)
        except (TypeError, ValueError):
            base["oauth2_access_expires"] = 0
    return base


def load_secrets() -> dict:
    try:
        with open(SECRETS_FILE, "r", encoding="utf-8") as fh:
            raw = json.load(fh)
    except FileNotFoundError:
        return default_secrets()
    except Exception as exc:
        fail(f"cannot read report secrets: {exc}")
    return normalize_secrets(raw)


def save_secrets(secrets_data: dict) -> None:
    ensure_dirs()
    payload = (json.dumps(secrets_data, indent=2, sort_keys=True) + "\n").encode("utf-8")
    atomic_write(SECRETS_FILE, payload, 0o600)


def compute_next_run(schedule: dict, enabled: bool, now: datetime) -> str:
    if not enabled:
        return ""
    kind = str((schedule or {}).get("type") or "manual")
    if kind == "manual":
        return ""
    if kind == "interval":
        every = int(schedule.get("every", 1) or 1)
        unit = str(schedule.get("unit") or "days")
        if unit == "minutes":
            delta = timedelta(minutes=every)
        elif unit == "hours":
            delta = timedelta(hours=every)
        else:
            delta = timedelta(days=every)
        return (now + delta).replace(microsecond=0).isoformat()
    if kind == "daily":
        match = TIME_RE.fullmatch(str(schedule.get("time") or "02:30"))
        if not match:
            return ""
        hour, minute = int(match.group(1)), int(match.group(2))
        candidate = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if candidate <= now:
            candidate += timedelta(days=1)
        return candidate.isoformat()
    return ""


def schedule_is_active(schedule: dict, enabled: bool) -> bool:
    return bool(enabled) and str((schedule or {}).get("type") or "manual") != "manual"


def email_readiness(state: dict, secrets_data: dict) -> tuple[bool, str]:
    cfg = state.get("email") or {}
    if not str(cfg.get("host") or "").strip():
        return False, "SMTP host is not configured"
    if not cfg.get("port"):
        return False, "SMTP port is not configured"
    if not str(cfg.get("from_address") or "").strip():
        return False, "sender address is not configured"
    if not cfg.get("recipients"):
        return False, "email recipients are not configured"
    auth_mode = str(cfg.get("auth_mode") or "smtp")
    username = str(cfg.get("username") or "").strip()
    if auth_mode == "smtp":
        if username and not secrets_data.get("smtp_password"):
            return False, "SMTP password is not configured"
        return True, ""
    if not username:
        return False, "OAuth2 mailbox user name is not configured"
    oauth = cfg.get("oauth2") or {}
    if not str(oauth.get("client_id") or "").strip():
        return False, "OAuth2 client ID is not configured"
    if not str(oauth.get("token_url") or "").strip():
        return False, "OAuth2 token URL is not configured"
    if not secrets_data.get("oauth2_refresh_token") and not secrets_data.get("oauth2_access_token"):
        return False, "OAuth2 refresh token or access token is not configured"
    return True, ""


def public_config(state: dict, secrets_data: dict) -> dict:
    out = json.loads(json.dumps(state))
    reports = out.get("reports") or []
    out["reports"] = reports
    email_cfg = out.get("email") or {}
    oauth = email_cfg.get("oauth2") or {}
    oauth["has_client_secret"] = bool(secrets_data.get("oauth2_client_secret"))
    oauth["has_refresh_token"] = bool(secrets_data.get("oauth2_refresh_token"))
    oauth["has_access_token"] = bool(secrets_data.get("oauth2_access_token"))
    email_cfg["oauth2"] = oauth
    email_cfg["has_smtp_password"] = bool(secrets_data.get("smtp_password"))
    ready, reason = email_readiness(state, secrets_data)
    email_cfg["ready"] = ready
    email_cfg["not_ready_reason"] = reason
    out["email"] = email_cfg
    return out


def log_operation(action: str, status: str, *, message: str = "", duration_ms: int = 0, extra: dict | None = None) -> None:
    entry = {
        "ts": now_iso(),
        "action": str(action),
        "status": "ok" if status == "ok" else "error",
        "message": str(message or "")[:1000],
        "duration_ms": int(duration_ms or 0),
    }
    if extra:
        for key, value in extra.items():
            if key not in entry and value is not None:
                entry[str(key)] = value
    try:
        ensure_dirs()
        with log_lock():
            with open(OPERATIONS_LOG, "a", encoding="utf-8") as fh:
                fh.write(json.dumps(entry, separators=(",", ":"), sort_keys=True) + "\n")
            try:
                if os.path.getsize(OPERATIONS_LOG) > 4 * 1024 * 1024:
                    with open(OPERATIONS_LOG, "rb") as fh:
                        fh.seek(max(0, os.path.getsize(OPERATIONS_LOG) - 512 * 1024))
                        tail = fh.read().decode("utf-8", errors="replace").splitlines()
                    lines = [line for line in tail[1:] if line.strip()][-500:]
                    tmp_data = ("\n".join(lines) + ("\n" if lines else "")).encode("utf-8")
                    atomic_write(OPERATIONS_LOG, tmp_data, 0o600)
            except OSError:
                pass
            try:
                os.chmod(OPERATIONS_LOG, 0o600)
            except OSError:
                pass
            restore_label(OPERATIONS_LOG)
    except Exception:
        pass


def read_operations(limit: int = 100) -> list[dict]:
    lines: list[str] = []
    try:
        size = os.path.getsize(OPERATIONS_LOG)
        with open(OPERATIONS_LOG, "rb") as fh:
            fh.seek(max(0, size - 1024 * 1024))
            text = fh.read().decode("utf-8", errors="replace")
        lines = text.splitlines()
        if size > 1024 * 1024 and lines:
            lines = lines[1:]
    except FileNotFoundError:
        lines = []
    entries: list[dict] = []
    for line in lines[-limit:]:
        try:
            raw = json.loads(line)
        except ValueError:
            continue
        if isinstance(raw, dict):
            entries.append(raw)
    entries.reverse()
    return entries


# --------------------------------------------------------------------- PDF ---

class PdfBuilder:
    W = 595.28
    H = 841.89
    MARGIN_X = 42.0
    TOP = 46.0
    BOTTOM = 50.0
    CONTENT_W = W - 2 * MARGIN_X
    FONT_FACTORS = {"F1": 0.515, "F2": 0.535, "F3": 0.60}

    def __init__(self, title: str, subtitle: str):
        self.title = title
        self.subtitle = subtitle
        self.pages: list[dict] = []
        self.page = None
        self.y = self.TOP
        self.new_page(first=True)

    def new_page(self, first: bool = False) -> None:
        self.page = {"ops": [], "first": first}
        self.pages.append(self.page)
        self.y = 106.0 if first else self.TOP

    def ensure(self, needed: float) -> None:
        if self.y + needed > self.H - self.BOTTOM:
            self.new_page()
            self._header()

    def _header(self) -> None:
        if self.page and self.page.get("first"):
            return
        if self.page:
            self.text(self.MARGIN_X, 28.0, "BloodCP System Report", 8.0, "F2", (0.24, 0.26, 0.33))
            right = self.subtitle
            self.text(self.W - self.MARGIN_X - self.text_width(right, 7.5, "F1"), 28.0, right, 7.5, "F1", (0.45, 0.47, 0.55))
            self.line(self.MARGIN_X, 34.0, self.W - self.MARGIN_X, 34.0, (0.85, 0.87, 0.91), 0.5)
            self.y = max(self.y, 44.0)

    @staticmethod
    def sanitize(text) -> str:
        raw = str(text if text is not None else "")
        raw = raw.replace("\r", " ").replace("\n", " ").replace("\t", " ")
        out: list[str] = []
        for ch in raw:
            code = ord(ch)
            if code < 32:
                out.append(" ")
            elif code <= 255:
                out.append(ch)
            else:
                out.append("?")
        return "".join(out)

    @staticmethod
    def pdf_escape(text: str) -> str:
        return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    @classmethod
    def text_width(cls, text: str, size: float, font: str = "F1") -> float:
        return len(cls.sanitize(text)) * size * cls.FONT_FACTORS.get(font, 0.54)

    @classmethod
    def fit_text(cls, text: str, width: float, size: float, font: str = "F1") -> str:
        value = cls.sanitize(text)
        if cls.text_width(value, size, font) <= width:
            return value
        ellipsis = "..."
        avail = max(1, int(width / (size * cls.FONT_FACTORS.get(font, 0.54))) - len(ellipsis))
        return value[:avail].rstrip() + ellipsis

    @classmethod
    def wrap_text(cls, text, width: float, size: float, font: str = "F1") -> list[str]:
        value = cls.sanitize(text)
        if value == "":
            return [""]
        max_chars = max(4, int(width / (size * cls.FONT_FACTORS.get(font, 0.54))))
        lines: list[str] = []
        for para in value.split("\n") if "\n" in value else [value]:
            words = para.split(" ")
            current = ""
            for word in words:
                if not current:
                    current = word
                elif len(current) + 1 + len(word) <= max_chars:
                    current += " " + word
                else:
                    lines.append(current)
                    current = word
                while len(current) > max_chars:
                    lines.append(current[:max_chars])
                    current = current[max_chars:]
            lines.append(current)
        return lines or [""]

    def _y(self, y_top: float) -> float:
        return self.H - y_top

    def text(self, x: float, y_top: float, text, size: float = 9.0, font: str = "F1", color=(0.12, 0.13, 0.18)) -> None:
        value = self.sanitize(text)
        if not value or not self.page:
            return
        escaped = self.pdf_escape(value)
        r, g, b = color
        self.page["ops"].append(
            f"BT /{font} {size:.2f} Tf {r:.3f} {g:.3f} {b:.3f} rg 1 0 0 1 {x:.2f} {self._y(y_top):.2f} Tm ({escaped}) Tj ET"
        )

    def rect(self, x: float, y_top: float, w: float, h: float, fill=None, stroke=None, lw: float = 0.5) -> None:
        if not self.page:
            return
        ops = []
        if fill is not None:
            ops.append(f"{fill[0]:.3f} {fill[1]:.3f} {fill[2]:.3f} rg")
        if stroke is not None:
            ops.append(f"{stroke[0]:.3f} {stroke[1]:.3f} {stroke[2]:.3f} RG {lw:.2f} w")
        ops.append(f"{x:.2f} {self._y(y_top + h):.2f} {w:.2f} {h:.2f} re")
        if fill is not None and stroke is not None:
            ops.append("B")
        elif fill is not None:
            ops.append("f")
        else:
            ops.append("S")
        self.page["ops"].append(" ".join(ops))

    def line(self, x1: float, y1: float, x2: float, y2: float, color=(0.82, 0.84, 0.89), lw: float = 0.5) -> None:
        if not self.page:
            return
        self.page["ops"].append(
            f"{color[0]:.3f} {color[1]:.3f} {color[2]:.3f} RG {lw:.2f} w {x1:.2f} {self._y(y1):.2f} m {x2:.2f} {self._y(y2):.2f} l S"
        )

    def section(self, title: str, note: str = "") -> None:
        self.ensure(30.0)
        self.y += 6.0
        self.rect(self.MARGIN_X, self.y - 1.0, 3.2, 12.0, fill=(0.86, 0.23, 0.27))
        self.text(self.MARGIN_X + 9.0, self.y + 9.0, title, 12.0, "F2", (0.10, 0.11, 0.16))
        if note:
            note_x = self.MARGIN_X + self.CONTENT_W - self.text_width(note, 7.8, "F1")
            self.text(note_x, self.y + 8.5, note, 7.8, "F1", (0.42, 0.45, 0.52))
        self.y += 16.0
        self.line(self.MARGIN_X, self.y, self.MARGIN_X + self.CONTENT_W, self.y, (0.84, 0.86, 0.91), 0.6)
        self.y += 8.0

    def paragraph(self, text: str, size: float = 8.6, color=(0.22, 0.24, 0.30), leading: float = 12.0) -> None:
        for line in self.wrap_text(text, self.CONTENT_W, size, "F1"):
            self.ensure(leading)
            self.text(self.MARGIN_X, self.y + size, line, size, "F1", color)
            self.y += leading

    def table(self, headers: list[str], rows: list[list[str]], widths: list[float], *, size: float = 8.0,
              header_size: float = 7.8, pad: float = 4.0, line_h: float = 10.8) -> None:
        total = sum(widths)
        scale = self.CONTENT_W / total if total > 0 else 1.0
        widths = [w * scale for w in widths]
        line_h = max(9.5, line_h)

        def draw_header() -> None:
            h = 16.0
            self.rect(self.MARGIN_X, self.y, self.CONTENT_W, h, fill=(0.16, 0.18, 0.25))
            x = self.MARGIN_X
            for idx, head in enumerate(headers):
                label = self.fit_text(head, widths[idx] - 2 * pad, header_size, "F2")
                self.text(x + pad, self.y + 10.8, label, header_size, "F2", (1.0, 1.0, 1.0))
                x += widths[idx]
            self.y += h

        if not rows:
            rows = [["No data", "", "", "", "", ""][: len(headers)]]
        self.ensure(16.0 + 16.0)
        draw_header()
        for row_idx, row in enumerate(rows):
            wrapped: list[list[str]] = []
            max_lines = 1
            for idx, cell in enumerate(row[: len(headers)]):
                lines = self.wrap_text(cell, widths[idx] - 2 * pad, size, "F1")
                wrapped.append(lines)
                max_lines = max(max_lines, len(lines))
            row_h = max(15.0, max_lines * line_h + 2 * pad)
            if self.y + row_h > self.H - self.BOTTOM:
                self.new_page()
                self._header()
                draw_header()
            if row_idx % 2 == 1:
                self.rect(self.MARGIN_X, self.y, self.CONTENT_W, row_h, fill=(0.955, 0.96, 0.975))
            x = self.MARGIN_X
            for idx, lines in enumerate(wrapped):
                ty = self.y + pad + size
                for line in lines:
                    self.text(x + pad, ty, self.fit_text(line, widths[idx] - 2 * pad, size, "F1"), size, "F1", (0.15, 0.17, 0.22))
                    ty += line_h
                x += widths[idx]
            self.line(self.MARGIN_X, self.y + row_h, self.MARGIN_X + self.CONTENT_W, self.y + row_h, (0.87, 0.89, 0.93), 0.4)
            self.y += row_h

    def finalize(self, generated_at: datetime) -> bytes:
        total = len(self.pages)
        for idx, page in enumerate(self.pages):
            old_page = self.page
            self.page = page
            self.rect(self.MARGIN_X, self.H - 36.0, self.CONTENT_W, 0.5, fill=(0.85, 0.87, 0.91))
            self.text(self.MARGIN_X, self.H - 24.0, "BloodCP System Report", 7.2, "F1", (0.45, 0.47, 0.55))
            footer = f"Generated {generated_at.strftime('%Y-%m-%d %H:%M:%S %Z')} · Page {idx + 1} of {total}"
            self.text(self.W - self.MARGIN_X - self.text_width(footer, 7.2, "F1"), self.H - 24.0, footer, 7.2, "F1", (0.45, 0.47, 0.55))
            self.page = old_page
        # Build objects.
        page_count = len(self.pages)
        objects: dict[int, bytes] = {}
        objects[1] = b"<< /Type /Catalog /Pages 2 0 R >>"
        kids = " ".join(f"{7 + 2 * i} 0 R" for i in range(page_count))
        objects[2] = f"<< /Type /Pages /Kids [{kids}] /Count {page_count} >>".encode("ascii")
        date_text = generated_at.strftime("D:%Y%m%d%H%M%S")
        offset = generated_at.strftime("%z")
        if offset and len(offset) == 5:
            date_text += f"{offset[:3]}'{offset[3:]}'"
        title_escaped = self.pdf_escape(self.sanitize(self.title))
        objects[3] = (
            f"<< /Title ({title_escaped}) /Author (BloodCP) /Subject (BloodCP system report) "
            f"/Creator (BloodCP) /Producer (BloodCP report helper) /CreationDate ({date_text}) >>"
        ).encode("latin-1", "replace")
        objects[4] = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
        objects[5] = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
        objects[6] = b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>"
        for i, page in enumerate(self.pages):
            pno = 7 + 2 * i
            cno = 8 + 2 * i
            content = ("\n".join(page["ops"]) + "\n").encode("latin-1", "replace")
            objects[pno] = (
                f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {self.W:.2f} {self.H:.2f}] "
                f"/Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents {cno} 0 R >>"
            ).encode("ascii")
            objects[cno] = (
                f"<< /Length {len(content)} >>\nstream\n".encode("ascii") + content + b"\nendstream"
            )
        max_obj = max(objects)
        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets: dict[int, int] = {}
        for num in range(1, max_obj + 1):
            offsets[num] = len(out)
            out += f"{num} 0 obj\n".encode("ascii") + objects[num] + b"\nendobj\n"
        xref_pos = len(out)
        out += f"xref\n0 {max_obj + 1}\n".encode("ascii")
        out += b"0000000000 65535 f \n"
        for num in range(1, max_obj + 1):
            out += f"{offsets[num]:010d} 00000 n \n".encode("ascii")
        out += (
            f"trailer\n<< /Size {max_obj + 1} /Root 1 0 R /Info 3 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("ascii")
        return bytes(out)


# ----------------------------------------------------------- data collection ---

def human_bytes(num) -> str:
    try:
        value = float(num)
    except (TypeError, ValueError):
        return "0 B"
    units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"]
    idx = 0
    while value >= 1024.0 and idx < len(units) - 1:
        value /= 1024.0
        idx += 1
    if idx == 0:
        return f"{int(value)} B"
    return f"{value:.1f} {units[idx]}"


def format_uptime(seconds) -> str:
    try:
        sec = int(float(seconds))
    except (TypeError, ValueError):
        return "unknown"
    days, rem = divmod(max(0, sec), 86400)
    hours, rem = divmod(rem, 3600)
    minutes, secs = divmod(rem, 60)
    if days > 0:
        return f"{days}d {hours}h {minutes}m"
    if hours > 0:
        return f"{hours}h {minutes}m"
    return f"{minutes}m {secs}s"


def read_text_file(path: str, limit: int = 65536) -> str:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            return fh.read(limit)
    except OSError:
        return ""


def parse_os_release() -> str:
    text = read_text_file("/etc/os-release", 8192)
    for line in text.splitlines():
        if line.startswith("PRETTY_NAME="):
            value = line.split("=", 1)[1].strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            return value or "Linux"
    return platform.platform() or "Linux"


def memory_info() -> dict:
    info: dict[str, int] = {}
    for line in read_text_file("/proc/meminfo", 16384).splitlines():
        parts = line.split()
        if len(parts) >= 2 and parts[0].endswith(":"):
            key = parts[0][:-1]
            try:
                info[key] = int(parts[1]) * 1024
            except ValueError:
                pass
    total = info.get("MemTotal", 0)
    avail = info.get("MemAvailable", info.get("MemFree", 0))
    used = max(0, total - avail)
    pct = int(round((used / total) * 100)) if total else 0
    swap_total = info.get("SwapTotal", 0)
    swap_free = info.get("SwapFree", 0)
    swap_used = max(0, swap_total - swap_free)
    swap_pct = int(round((swap_used / swap_total) * 100)) if swap_total else 0
    return {
        "total": total, "used": used, "available": avail, "pct": pct,
        "swap_total": swap_total, "swap_used": swap_used, "swap_pct": swap_pct,
    }


def cpu_model() -> str:
    for line in read_text_file("/proc/cpuinfo", 65536).splitlines():
        if line.lower().startswith("model name") and ":" in line:
            return line.split(":", 1)[1].strip()
    return platform.processor() or "unknown"


def selinux_status() -> str:
    mode = run_best_effort(["getenforce"], timeout=3.0).strip()
    if not mode:
        try:
            mode = read_text_file("/sys/fs/selinux/enforce", 64).strip()
            mode = "Enforcing" if mode == "1" else ("Permissive" if mode == "0" else "")
        except Exception:
            mode = ""
    return mode or "unknown"


def firewall_status() -> str:
    out = run_best_effort(["firewall-cmd", "--state"], timeout=5.0).strip()
    return out or "unknown"


def collect_services() -> tuple[list[dict], list[str]]:
    units = [
        ("bloodcp-web.service", "BloodCP web console"),
        ("bloodcp-vm-ws.service", "BloodCP VM websocket proxy"),
        ("caddy.service", "Caddy TLS reverse proxy (:9443)"),
        ("firewalld.service", "Host firewall"),
        ("sshd.service", "OpenSSH server"),
        ("auditd.service", "Audit daemon"),
        ("virtqemud.service", "libvirt QEMU driver"),
        ("virtnetworkd.service", "libvirt network driver"),
        ("smb.service", "SMB/CIFS shares"),
        ("nfs-server.service", "NFS server"),
        ("target.service", "iSCSI target"),
        ("udisks2.service", "UDisks2 storage"),
    ]
    props = ["Id", "LoadState", "ActiveState", "SubState", "UnitFileState", "Description"]
    args = ["systemctl", "show"]
    args.extend(unit for unit, _ in units)
    for prop in props:
        args.extend(["-p", prop])
    raw = run_best_effort(args, timeout=10.0)
    parsed: dict[str, dict[str, str]] = {}
    current: dict[str, str] = {}
    for line in raw.splitlines():
        if not line.strip():
            if current.get("Id"):
                parsed[current["Id"]] = current
            current = {}
            continue
        if "=" in line:
            key, value = line.split("=", 1)
            current[key] = value
    if current.get("Id"):
        parsed[current["Id"]] = current
    rows: list[dict] = []
    for unit, fallback_desc in units:
        item = parsed.get(unit, {})
        load = item.get("LoadState", "unknown")
        active = item.get("ActiveState", "unknown")
        sub = item.get("SubState", "")
        enabled = item.get("UnitFileState", "") or "-"
        desc = item.get("Description", "") or ""
        if not desc or desc == unit:
            desc = fallback_desc
        if load == "not-found":
            state_text = "not installed"
            enabled = "-"
        elif active == "active":
            state_text = f"active ({sub})" if sub else "active"
        else:
            state_text = f"{active} ({sub})" if sub else active
        rows.append({
            "unit": unit, "state": state_text, "enabled": enabled,
            "desc": desc, "active": active, "load": load,
        })
    failed: list[str] = []
    failed_raw = run_best_effort(["systemctl", "list-units", "--state=failed", "--no-legend", "--plain", "--no-pager"], timeout=6.0)
    for line in failed_raw.splitlines():
        line = line.strip()
        if not line:
            continue
        name = line.split()[0]
        if name.endswith(".service") or "." in name:
            failed.append(name)
    done: set[str] = set()
    unique_failed: list[str] = []
    for name in failed:
        if name not in done:
            done.add(name)
            unique_failed.append(name)
    return rows, unique_failed[:10]


def collect_mounts() -> list[dict]:
    raw = run_best_effort(["df", "-P", "-B1", "-T"], timeout=6.0)
    skip_types = {
        "tmpfs", "devtmpfs", "devpts", "proc", "sysfs", "cgroup", "cgroup2", "overlay",
        "squashfs", "efivarfs", "securityfs", "pstore", "tracefs", "debugfs", "configfs",
        "fusectl", "mqueue", "hugetlbfs", "autofs", "bpf", "nsfs", "rpc_pipefs",
        "binfmt_misc", "ramfs", "selinuxfs", "devfs", "fuse.portal", "fuse.gvfsd-fuse",
    }
    rows: list[dict] = []
    seen_mounts: set[str] = set()
    for line in raw.splitlines()[1:]:
        line = line.strip()
        if not line:
            continue
        parts = line.split()
        if len(parts) < 7:
            continue
        fs, typ = parts[0], parts[1]
        if typ in skip_types or fs == "tmpfs" or fs == "devtmpfs":
            continue
        try:
            size = int(parts[2]); used = int(parts[3]); avail = int(parts[4])
        except ValueError:
            continue
        capacity = parts[5]
        mount = " ".join(parts[6:])
        if mount in seen_mounts:
            continue
        seen_mounts.add(mount)
        rows.append({
            "device": fs, "type": typ, "size": size, "used": used,
            "avail": avail, "capacity": capacity, "mount": mount,
        })
    def sort_key(item: dict):
        m = item.get("mount", "")
        if m == "/":
            return (0, m)
        return (1, m)
    rows.sort(key=sort_key)
    return rows[:8]


def collect_network() -> tuple[list[dict], str]:
    raw = run_best_effort(["ip", "-br", "addr"], timeout=5.0)
    rows: list[dict] = []
    for line in raw.splitlines():
        parts = line.split()
        if len(parts) < 3:
            continue
        iface = parts[0]
        state = parts[1]
        addrs = " ".join(parts[2:])
        rows.append({"iface": iface, "state": state, "addresses": addrs})
    default_route = run_best_effort(["ip", "route", "show", "default"], timeout=5.0).strip().splitlines()
    route = default_route[0] if default_route else "none"
    return rows, route


def path_info(label: str, path: str) -> dict:
    item = {
        "label": label, "path": path, "exists": False, "kind": "-",
        "mode": "-", "owner": "-", "size": "-", "mtime": "-",
    }
    try:
        st = os.lstat(path)
    except OSError:
        return item
    item["exists"] = True
    if stat.S_ISLNK(st.st_mode):
        item["kind"] = "symlink"
        try:
            item["size"] = os.readlink(path)[:60]
        except OSError:
            item["size"] = "-"
    elif stat.S_ISDIR(st.st_mode):
        item["kind"] = "dir"
        try:
            count = len(os.listdir(path))
            item["size"] = f"{count} entries"
        except OSError:
            item["size"] = "-"
    elif stat.S_ISREG(st.st_mode):
        item["kind"] = "file"
        item["size"] = human_bytes(st.st_size)
    else:
        item["kind"] = "other"
        item["size"] = "-"
    try:
        owner = pwd.getpwuid(st.st_uid).pw_name
    except KeyError:
        owner = str(st.st_uid)
    try:
        group = grp.getgrgid(st.st_gid).gr_name
    except KeyError:
        group = str(st.st_gid)
    item["mode"] = stat.filemode(st.st_mode)
    item["owner"] = f"{owner}:{group}"
    item["mtime"] = datetime.fromtimestamp(st.st_mtime).astimezone().strftime("%Y-%m-%d %H:%M")
    return item


def collect_paths() -> tuple[list[dict], list[dict]]:
    config_paths = [
        ("Server binary", "/usr/local/bin/bloodcp-web"),
        ("Web assets", "/usr/local/share/bloodcp/web"),
        ("Report helper", "/usr/local/libexec/bloodcp-report"),
        ("Report state", "/var/lib/bloodcp/report/state.json"),
        ("Report PDFs", "/var/lib/bloodcp/report/files"),
        ("Settings", "/var/lib/bloodcp/settings.json"),
        ("Node policy", "/etc/bloodcp/policy.json"),
        ("Storage config", "/etc/bloodcp/storage.json"),
        ("Audit log", "/var/log/bloodcp/audit.log"),
        ("Web service unit", "/etc/systemd/system/bloodcp-web.service"),
        ("Caddy TLS config", "/etc/caddy/Caddyfile"),
        ("TLS certificate", "/etc/pki/tls/certs/bloodcp.crt"),
        ("TLS private key", "/etc/pki/tls/private/bloodcp.key"),
    ]
    data_paths = [
        ("BloodCP data root", "/var/lib/bloodcp"),
        ("Branding data", "/var/lib/bloodcp/branding"),
        ("PAM/TOTP state", "/var/lib/bloodcp/pam.json"),
        ("Sandbox state", "/var/lib/bloodcp/sandbox/state.json"),
        ("Sandbox templates", "/var/lib/bloodcp/sandbox/templates"),
        ("Backup state", "/var/lib/bloodcp/backup/state.json"),
        ("Backup keys", "/var/lib/bloodcp/backup/keys"),
        ("Backup restore root", "/var/lib/bloodcp/restore"),
        ("Share state", "/var/lib/bloodcp/shares/state.json"),
        ("VM disk storage", "/var/lib/bloodcp-vm/vms"),
        ("VM ISO storage", "/var/lib/bloodcp-vm/isos"),
    ]
    return ([path_info(label, path) for label, path in config_paths],
            [path_info(label, path) for label, path in data_paths])


def collect_modules() -> list[dict]:
    out: list[dict] = []
    # Virtual machines
    if shutil.which("virsh"):
        all_vms = [x.strip() for x in run_best_effort(["virsh", "list", "--all", "--name"], timeout=6.0).splitlines() if x.strip()]
        running_vms = [x.strip() for x in run_best_effort(["virsh", "list", "--name"], timeout=6.0).splitlines() if x.strip()]
        names = ", ".join(all_vms[:4]) + (" ..." if len(all_vms) > 4 else "")
        detail = f"{len(all_vms)} defined, {len(running_vms)} running"
        if names:
            detail += f" ({names})"
    else:
        detail = "libvirt (virsh) is not installed"
    out.append({"module": "Virtual Machines", "summary": detail})

    # Containers
    if shutil.which("podman"):
        all_containers = [x.strip() for x in run_best_effort(["podman", "ps", "-a", "--format", "{{.Names}}"], timeout=8.0).splitlines() if x.strip()]
        running_containers = [x.strip() for x in run_best_effort(["podman", "ps", "--format", "{{.Names}}"], timeout=8.0).splitlines() if x.strip()]
        names = ", ".join(all_containers[:4]) + (" ..." if len(all_containers) > 4 else "")
        detail = f"{len(all_containers)} containers, {len(running_containers)} running"
        if names:
            detail += f" ({names})"
    else:
        detail = "Podman is not installed"
    out.append({"module": "Containers", "summary": detail})

    # Sandbox / MicroVM
    try:
        sandbox_state = json.loads(read_text_file("/var/lib/bloodcp/sandbox/state.json", 262144) or "{}")
        vms = sandbox_state.get("vms") if isinstance(sandbox_state, dict) else []
        vms = vms if isinstance(vms, list) else []
        running = sum(1 for vm in vms if isinstance(vm, dict) and (vm.get("running") or vm.get("state") in ("running", "Running")))
        templates = []
        try:
            templates = [name for name in os.listdir("/var/lib/bloodcp/sandbox/templates") if not name.startswith(".")]
        except OSError:
            templates = []
        detail = f"{len(vms)} microVMs ({running} running), {len(templates)} templates"
    except Exception:
        detail = "sandbox state is not readable"
    out.append({"module": "Sandbox / MicroVM", "summary": detail})

    # Backup & Recovery
    try:
        backup_state = json.loads(read_text_file("/var/lib/bloodcp/backup/state.json", 262144) or "{}")
        repos = backup_state.get("repos") if isinstance(backup_state, dict) else []
        rules = backup_state.get("rules") if isinstance(backup_state, dict) else []
        repos = repos if isinstance(repos, list) else []
        rules = rules if isinstance(rules, list) else []
        restic_line = run_best_effort([shutil.which("restic") or "/usr/local/bin/restic", "version"], timeout=4.0).strip().splitlines()
        restic_ver = " ".join(restic_line[0].split()[:2]) if restic_line else "restic not installed"
        detail = f"{restic_ver}; {len(repos)} repositories, {len(rules)} rules"
    except Exception:
        detail = "backup state is not readable"
    out.append({"module": "Backup & Recovery", "summary": detail})

    # Shares
    try:
        shares_state = json.loads(read_text_file("/var/lib/bloodcp/shares/state.json", 262144) or "{}")
        if not isinstance(shares_state, dict):
            shares_state = {}
        smb = shares_state.get("smb") if isinstance(shares_state.get("smb"), list) else []
        nfs = shares_state.get("nfs") if isinstance(shares_state.get("nfs"), list) else []
        iscsi = shares_state.get("iscsi") if isinstance(shares_state.get("iscsi"), list) else []
        detail = f"{len(smb)} SMB, {len(nfs)} NFS, {len(iscsi)} iSCSI managed exports"
    except Exception:
        detail = "share state is not readable"
    out.append({"module": "Files & Shares", "summary": detail})

    return out


def collect_recent_audit(limit: int = 8) -> list[str]:
    path = "/var/log/bloodcp/audit.log"
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as fh:
            fh.seek(max(0, size - 256 * 1024))
            raw = fh.read().decode("utf-8", errors="replace")
        lines = raw.splitlines()
        if size > 256 * 1024 and lines:
            lines = lines[1:]
    except OSError:
        lines = []
    out: list[str] = []
    for line in lines[-limit:]:
        try:
            item = json.loads(line)
        except ValueError:
            continue
        if not isinstance(item, dict):
            continue
        ts = item.get("ts")
        try:
            stamp = datetime.fromtimestamp(int(ts)).astimezone().strftime("%m-%d %H:%M:%S")
        except Exception:
            stamp = "-"
        event = str(item.get("event") or "event")
        if event == "action":
            user = str(item.get("user") or "-")
            unit = str(item.get("unit") or "-")
            action = str(item.get("action") or "-")
            decision = str(item.get("decision") or "-")
            ok_text = "ok" if item.get("ok") else "fail"
            out.append(f"{stamp}  {user}  {unit}  {action}  {decision}/{ok_text}")
        else:
            user = str(item.get("user") or "-")
            out.append(f"{stamp}  {user}  {event}")
    out.reverse()
    return out


def collect_report_data() -> dict:
    now = now_local()
    hostname = socket.gethostname() or "unknown"
    uptime_sec = 0.0
    try:
        uptime_sec = float(read_text_file("/proc/uptime", 128).split()[0])
    except Exception:
        pass
    loadavg = read_text_file("/proc/loadavg", 256).split()
    load1 = loadavg[0] if len(loadavg) > 0 else "0.00"
    load5 = loadavg[1] if len(loadavg) > 1 else "0.00"
    load15 = loadavg[2] if len(loadavg) > 2 else "0.00"
    mem = memory_info()
    try:
        root_usage = shutil.disk_usage("/")
        root_disk = {
            "total": root_usage.total, "used": root_usage.used, "free": root_usage.free,
            "pct": int(round((root_usage.used / root_usage.total) * 100)) if root_usage.total else 0,
        }
    except OSError:
        root_disk = {"total": 0, "used": 0, "free": 0, "pct": 0}
    services, failed = collect_services()
    mounts = collect_mounts()
    network, default_route = collect_network()
    config_paths, data_paths = collect_paths()
    modules = collect_modules()
    recent_audit = collect_recent_audit(8)
    return {
        "generated_at": now,
        "hostname": hostname,
        "os": parse_os_release(),
        "kernel": platform.release() or "unknown",
        "arch": platform.machine() or "unknown",
        "uptime": format_uptime(uptime_sec),
        "cpu": cpu_model(),
        "cores": os.cpu_count() or 0,
        "load": f"{load1} / {load5} / {load15}",
        "memory": mem,
        "root_disk": root_disk,
        "selinux": selinux_status(),
        "firewall": firewall_status(),
        "services": services,
        "failed_units": failed,
        "mounts": mounts,
        "network": network,
        "default_route": default_route,
        "config_paths": config_paths,
        "data_paths": data_paths,
        "modules": modules,
        "recent_audit": recent_audit,
    }


def build_report_pdf(data: dict, *, generated_by: str, trigger: str) -> tuple[bytes, int]:
    generated_at: datetime = data["generated_at"]
    hostname = data.get("hostname") or "unknown"
    subtitle = f"{hostname} · {generated_at.strftime('%Y-%m-%d %H:%M:%S %Z')} · {trigger} by {generated_by or 'system'}"
    pdf = PdfBuilder(f"BloodCP System Report - {hostname}", subtitle)

    # First page title band.
    header_page = pdf.pages[0]
    pdf.page = header_page
    pdf.rect(0.0, 0.0, pdf.W, 72.0, fill=(0.10, 0.12, 0.18))
    pdf.rect(0.0, 70.0, pdf.W, 2.0, fill=(0.86, 0.23, 0.27))
    pdf.text(pdf.MARGIN_X, 31.0, "BloodCP System Report", 21.0, "F2", (1.0, 1.0, 1.0))
    pdf.text(pdf.MARGIN_X, 51.0, f"{hostname}  ·  {data.get('os', 'Linux')}  ·  generated {generated_at.strftime('%Y-%m-%d %H:%M:%S %Z')}", 8.6, "F1", (0.82, 0.84, 0.90))
    trigger_label = trigger if trigger else "manual"
    pdf.text(pdf.W - pdf.MARGIN_X - pdf.text_width(f"{trigger_label} · {generated_by or 'system'}", 8.0, "F1"), 51.0, f"{trigger_label} · {generated_by or 'system'}", 8.0, "F1", (0.72, 0.75, 0.83))
    pdf.y = 92.0

    # Host summary.
    mem = data["memory"]
    root_disk = data["root_disk"]
    summary_rows = [
        ["Hostname", hostname],
        ["Operating system", f"{data.get('os', 'Linux')} (kernel {data.get('kernel', '?')}, {data.get('arch', '?')})"],
        ["Uptime / load", f"{data.get('uptime', '?')} · load {data.get('load', '?')}"],
        ["CPU", f"{data.get('cores', 0)} logical CPUs · {data.get('cpu', 'unknown')}"],
        ["Memory", f"{human_bytes(mem.get('used', 0))} used of {human_bytes(mem.get('total', 0))} ({mem.get('pct', 0)}%), {human_bytes(mem.get('available', 0))} available"],
        ["Swap", f"{human_bytes(mem.get('swap_used', 0))} used of {human_bytes(mem.get('swap_total', 0))} ({mem.get('swap_pct', 0)}%)" if mem.get("swap_total") else "not configured"],
        ["Root filesystem", f"{human_bytes(root_disk.get('used', 0))} used of {human_bytes(root_disk.get('total', 0))} ({root_disk.get('pct', 0)}%), {human_bytes(root_disk.get('free', 0))} free"],
        ["Security", f"SELinux: {data.get('selinux', 'unknown')} · firewalld: {data.get('firewall', 'unknown')}"],
    ]
    pdf.section("Host summary", "captured at generation time")
    pdf.table(["Item", "Value"], summary_rows, [118.0, 394.0], size=8.1, line_h=10.6)

    # Services around BloodCP.
    service_rows = []
    for item in data.get("services", []):
        service_rows.append([item.get("unit", ""), item.get("state", ""), item.get("enabled", "-"), item.get("desc", "")])
    failed = data.get("failed_units") or []
    pdf.section("Services around BloodCP", f"failed units: {len(failed)}")
    pdf.table(["Service", "State", "Startup", "Role"], service_rows, [150.0, 102.0, 65.0, 195.0], size=7.9, line_h=10.3)
    if failed:
        pdf.paragraph("Failed systemd units: " + ", ".join(failed[:8]), size=8.0, color=(0.70, 0.14, 0.18))

    # Module status.
    module_rows = [[item.get("module", ""), item.get("summary", "")] for item in data.get("modules", [])]
    pdf.section("BloodCP module status")
    pdf.table(["Module", "Current state"], module_rows, [135.0, 377.0], size=8.0, line_h=10.4)

    # Storage/mounts.
    mount_rows = []
    for item in data.get("mounts", []):
        mount_rows.append([
            item.get("mount", ""), item.get("device", ""), item.get("type", ""),
            human_bytes(item.get("size", 0)), human_bytes(item.get("used", 0)),
            f"{item.get('capacity', '')}",
        ])
    pdf.section("Storage & mounted filesystems")
    pdf.table(["Mount", "Device", "Type", "Size", "Used", "Use%"], mount_rows, [105.0, 158.0, 55.0, 70.0, 70.0, 54.0], size=7.9, line_h=10.3)

    # Network.
    network_rows = [[item.get("iface", ""), item.get("state", ""), item.get("addresses", "")] for item in data.get("network", [])]
    pdf.section("Network interfaces", "default: " + str(data.get("default_route", "none"))[:80])
    pdf.table(["Interface", "State", "Addresses"], network_rows, [105.0, 82.0, 325.0], size=7.9, line_h=10.3)
    pdf.paragraph("Default route: " + str(data.get("default_route", "none")), size=8.2, color=(0.25, 0.27, 0.34))

    # Paths tables.
    def path_rows(items: list[dict]) -> list[list[str]]:
        rows = []
        for item in items:
            if item.get("exists"):
                typ = item.get("kind", "-")
                mode = item.get("mode", "-")
                owner = item.get("owner", "-")
                size = item.get("size", "-")
            else:
                typ, mode, owner, size = "missing", "-", "-", "-"
            rows.append([item.get("path", ""), item.get("label", ""), typ, mode, owner, size])
        return rows

    pdf.section("BloodCP installation & configuration paths")
    pdf.table(["Path", "Role", "Type", "Mode", "Owner", "Size"], path_rows(data.get("config_paths", [])),
              [165.0, 105.0, 42.0, 54.0, 75.0, 72.0], size=7.4, header_size=7.5, line_h=9.8, pad=3.0)

    pdf.section("Managed data & module paths")
    pdf.table(["Path", "Role", "Type", "Mode", "Owner", "Size"], path_rows(data.get("data_paths", [])),
              [165.0, 105.0, 42.0, 54.0, 75.0, 72.0], size=7.4, header_size=7.5, line_h=9.8, pad=3.0)

    # Recent audit activity.
    recent = data.get("recent_audit") or []
    pdf.section("Recent BloodCP activity", "newest first")
    if recent:
        for line in recent:
            pdf.ensure(11.0)
            pdf.text(pdf.MARGIN_X, pdf.y + 7.2, pdf.fit_text(line, pdf.CONTENT_W, 7.6, "F1"), 7.6, "F1", (0.20, 0.22, 0.28))
            pdf.y += 10.2
    else:
        pdf.paragraph("No audit events recorded yet.", size=8.2)

    pdf.paragraph(
        "This report is a point-in-time snapshot of the BloodCP node: service state, storage, network, "
        "BloodCP installation and data paths, and module summaries. Paths listed as missing may be optional "
        "until the related feature is configured.",
        size=7.6, color=(0.42, 0.44, 0.52), leading=10.2,
    )
    content = pdf.finalize(generated_at)
    return content, len(pdf.pages)


def report_summary_text(data: dict) -> str:
    hostname = data.get("hostname") or "unknown"
    services = data.get("services") or []
    active = sum(1 for item in services if item.get("active") == "active")
    failed = data.get("failed_units") or []
    lines = [
        f"BloodCP system report for {hostname}",
        f"Generated: {data['generated_at'].strftime('%Y-%m-%d %H:%M:%S %Z')}",
        f"OS: {data.get('os', 'Linux')} · kernel {data.get('kernel', '?')} · {data.get('arch', '?')}",
        f"Uptime: {data.get('uptime', '?')} · load: {data.get('load', '?')}",
        f"Memory: {data['memory'].get('pct', 0)}% used · root filesystem: {data['root_disk'].get('pct', 0)}% used",
        f"Services: {active}/{len(services)} active; failed units: {len(failed)}",
        f"SELinux: {data.get('selinux', 'unknown')} · firewalld: {data.get('firewall', 'unknown')}",
        "",
        "Module summary:",
    ]
    for item in data.get("modules", []):
        lines.append(f"- {item.get('module')}: {item.get('summary')}")
    lines.extend(["", "The full 2-3 page PDF report is attached.", "Generated by BloodCP Report & Notification."])
    return "\n".join(lines)


# --------------------------------------------------------------- email send ---

def oauth_defaults(provider: str) -> dict:
    return OAUTH_PRESETS.get(provider, OAUTH_PRESETS["custom"])


def validate_oauth_url(url: str, *, insecure: bool) -> str:
    value = str(url or "").strip()
    if not value or len(value) > 512:
        fail("OAuth2 token URL is required")
    parsed = urllib.parse.urlparse(value)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        fail("OAuth2 token URL must be a valid HTTPS URL")
    if parsed.scheme == "http":
        host = (parsed.hostname or "").lower()
        if not insecure or host not in ("127.0.0.1", "localhost", "::1"):
            fail("OAuth2 token URL must use HTTPS (HTTP is only allowed for localhost when TLS verification is disabled)")
    return value


def oauth_access_token(state: dict, secrets_data: dict) -> str:
    cfg = state.get("email") or {}
    oauth = cfg.get("oauth2") or {}
    insecure = bool(cfg.get("insecure_tls"))
    token_url = validate_oauth_url(str(oauth.get("token_url") or ""), insecure=insecure)
    now = int(time.time())
    access = str(secrets_data.get("oauth2_access_token") or "")
    expires = int(secrets_data.get("oauth2_access_expires") or 0)
    if access and (expires <= 0 or expires > now + 30):
        return access
    refresh = str(secrets_data.get("oauth2_refresh_token") or "")
    client_id = str(oauth.get("client_id") or "").strip()
    if not refresh:
        if access:
            return access
        fail("OAuth2 refresh token is not configured")
    if not client_id:
        fail("OAuth2 client ID is not configured")
    form = {
        "grant_type": "refresh_token",
        "client_id": client_id,
        "refresh_token": refresh,
    }
    client_secret = str(secrets_data.get("oauth2_client_secret") or "")
    if client_secret:
        form["client_secret"] = client_secret
    scope = str(oauth.get("scope") or "").strip()
    if scope:
        form["scope"] = scope
    body = urllib.parse.urlencode(form).encode("utf-8")
    req = urllib.request.Request(
        token_url, data=body, method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
    )
    ctx = ssl._create_unverified_context() if insecure else ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=30, context=ctx) as resp:
            raw = resp.read(512 * 1024)
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            payload = json.loads(exc.read(16384).decode("utf-8", errors="replace"))
            if isinstance(payload, dict):
                detail = str(payload.get("error_description") or payload.get("error") or "")
        except Exception:
            detail = ""
        fail(f"OAuth2 token request failed (HTTP {exc.code})" + (f": {detail[:240]}" if detail else ""))
    except Exception as exc:
        fail(f"OAuth2 token request failed: {exc}")
    try:
        payload = json.loads(decoded(raw))
    except ValueError:
        fail("OAuth2 token endpoint returned invalid JSON")
    if not isinstance(payload, dict) or not payload.get("access_token"):
        detail = ""
        if isinstance(payload, dict):
            detail = str(payload.get("error_description") or payload.get("error") or "")
        fail("OAuth2 token endpoint did not return an access token" + (f": {detail[:240]}" if detail else ""))
    token = str(payload.get("access_token"))
    try:
        expires_in = int(payload.get("expires_in") or 3600)
    except (TypeError, ValueError):
        expires_in = 3600
    secrets_data["oauth2_access_token"] = token
    secrets_data["oauth2_access_expires"] = int(time.time()) + max(60, expires_in) - 30
    if payload.get("refresh_token"):
        secrets_data["oauth2_refresh_token"] = str(payload.get("refresh_token"))
    try:
        save_secrets(secrets_data)
    except Exception:
        pass
    return token


def _smtp_context(insecure: bool) -> ssl.SSLContext:
    if insecure:
        return ssl._create_unverified_context()
    return ssl.create_default_context()


def _smtp_connect(cfg: dict):
    host = str(cfg.get("host") or "").strip()
    port = int(cfg.get("port") or 0)
    security = str(cfg.get("security") or "starttls")
    insecure = bool(cfg.get("insecure_tls"))
    ctx = _smtp_context(insecure)
    if security == "tls":
        server = smtplib.SMTP_SSL(host, port, timeout=30, context=ctx)
        server.ehlo()
        return server
    server = smtplib.SMTP(host, port, timeout=30)
    server.ehlo()
    if security == "starttls":
        server.starttls(context=ctx)
        server.ehlo()
    return server


def _smtp_auth_xoauth2(server: smtplib.SMTP, username: str, token: str) -> None:
    auth_string = f"user={username}\x01auth=Bearer {token}\x01\x01"
    b64 = base64.b64encode(auth_string.encode("utf-8")).decode("ascii")
    code, resp = server.docmd("AUTH", "XOAUTH2 " + b64)
    if code == 334:
        # Server sent a base64 error challenge; acknowledge it so the command
        # completes and then report the failure.
        code, resp = server.docmd("")
    if code != 235:
        detail = decoded(resp)
        fail(f"SMTP OAuth2 authentication failed (code {code})" + (f": {last_line(detail)}" if detail else ""))


def send_email_message(state: dict, secrets_data: dict, *, subject: str, body: str,
                       attachment: tuple[str, bytes] | None = None) -> None:
    ready, reason = email_readiness(state, secrets_data)
    if not ready:
        fail(reason or "email is not configured")
    cfg = state.get("email") or {}
    auth_mode = str(cfg.get("auth_mode") or "smtp")
    host = str(cfg.get("host") or "").strip()
    port = int(cfg.get("port") or 0)
    username = str(cfg.get("username") or "").strip()
    from_address = str(cfg.get("from_address") or "").strip()
    from_name = str(cfg.get("from_name") or "BloodCP").strip()
    recipients = [str(x).strip() for x in (cfg.get("recipients") or []) if str(x).strip()]
    prefix = str(cfg.get("subject_prefix") or "").strip()
    full_subject = f"{prefix} {subject}".strip() if prefix else subject

    msg = EmailMessage()
    msg["From"] = email.utils.formataddr((from_name, from_address)) if from_name else from_address
    msg["To"] = ", ".join(recipients)
    msg["Subject"] = full_subject
    msg["Date"] = email.utils.formatdate(localtime=True)
    domain = from_address.split("@", 1)[1] if "@" in from_address else None
    msg["Message-ID"] = email.utils.make_msgid(domain=domain)
    msg.set_content(body)
    if attachment:
        filename, data = attachment
        mime = mimetypes.guess_type(filename)[0] or "application/pdf"
        maintype, subtype = mime.split("/", 1)
        msg.add_attachment(data, maintype=maintype, subtype=subtype, filename=filename)

    token = ""
    if auth_mode == "oauth2":
        token = oauth_access_token(state, secrets_data)

    server = None
    try:
        server = _smtp_connect(cfg)
        if auth_mode == "oauth2":
            _smtp_auth_xoauth2(server, username, token)
        elif username:
            password = str(secrets_data.get("smtp_password") or "")
            if not password:
                fail("SMTP password is not configured")
            try:
                server.login(username, password)
            except smtplib.SMTPException as exc:
                fail(f"SMTP authentication failed: {exc}")
        server.send_message(msg)
    except smtplib.SMTPException as exc:
        fail(f"SMTP error: {exc}")
    except (socket.timeout, TimeoutError):
        fail("SMTP connection timed out")
    except OSError as exc:
        fail(f"SMTP connection failed: {exc}")
    finally:
        if server is not None:
            try:
                server.quit()
            except Exception:
                try:
                    server.close()
                except Exception:
                    pass


# ----------------------------------------------------------- report helpers ---

def report_path(report_id: str) -> str:
    if not REPORT_ID_RE.fullmatch(report_id):
        fail("invalid report id")
    return os.path.join(FILES_DIR, f"{report_id}.pdf")


def find_report(state: dict, report_id: str) -> dict:
    for item in state.get("reports", []):
        if item.get("id") == report_id:
            return item
    fail(f"report not found: {report_id}")


def latest_report(state: dict) -> dict | None:
    reports = state.get("reports") or []
    return reports[0] if reports else None


def prune_reports(state: dict) -> None:
    keep = int((state.get("report") or {}).get("keep") or 20)
    keep = max(1, min(MAX_REPORTS_KEEP, keep))
    reports = sorted(state.get("reports") or [], key=lambda x: (x.get("created_at", ""), x.get("id", "")), reverse=True)
    kept = reports[:keep]
    dropped = reports[keep:]
    state["reports"] = kept
    for item in dropped:
        try:
            path = report_path(str(item.get("id") or ""))
            if os.path.exists(path):
                os.unlink(path)
        except Exception:
            pass


def generate_report(trigger: str = "manual", generated_by: str = "system") -> dict:
    started = time.time()
    ensure_dirs()
    with operation_lock():
        try:
            data = collect_report_data()
            pdf_bytes, pages = build_report_pdf(data, generated_by=generated_by, trigger=trigger)
            now = now_local()
            report_id = now.strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(2)
            for _ in range(5):
                if not os.path.exists(os.path.join(FILES_DIR, f"{report_id}.pdf")):
                    break
                report_id = now.strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(3)
            path = report_path(report_id)
            atomic_write(path, pdf_bytes, 0o600)
            entry = {
                "id": report_id,
                "filename": f"bloodcp-report-{report_id}.pdf",
                "created_at": now_iso(),
                "trigger": str(trigger or "manual"),
                "generated_by": str(generated_by or "system"),
                "size": len(pdf_bytes),
                "pages": pages,
                "sha256": hashlib.sha256(pdf_bytes).hexdigest(),
                "emailed_at": "",
                "email_status": "",
            }
            with state_lock():
                state = load_state()
                report_cfg = state["report"]
                report_cfg["last_run_at"] = entry["created_at"]
                report_cfg["last_status"] = "ok"
                report_cfg["last_message"] = f"report {report_id} generated ({pages} pages, {human_bytes(len(pdf_bytes))})"
                report_cfg["next_run_at"] = compute_next_run(report_cfg.get("schedule") or {}, bool(report_cfg.get("enabled")), now)
                state.setdefault("reports", []).insert(0, entry)
                prune_reports(state)
                save_state(state)
            duration = int((time.time() - started) * 1000)
            log_operation("report-generate", "ok", message=entry["message"] if "message" in entry else f"report {report_id} generated ({pages} pages, {human_bytes(len(pdf_bytes))})",
                          duration_ms=duration, extra={"trigger": trigger, "report_id": report_id, "pages": pages, "generated_by": generated_by})
            return entry
        except Exception as exc:
            duration = int((time.time() - started) * 1000)
            try:
                with state_lock():
                    state = load_state()
                    report_cfg = state["report"]
                    report_cfg["last_run_at"] = now_iso()
                    report_cfg["last_status"] = "error"
                    report_cfg["last_message"] = str(exc)[:1000]
                    report_cfg["next_run_at"] = compute_next_run(report_cfg.get("schedule") or {}, bool(report_cfg.get("enabled")), now_local())
                    save_state(state)
            except Exception:
                pass
            log_operation("report-generate", "error", message=str(exc), duration_ms=duration,
                          extra={"trigger": trigger, "generated_by": generated_by})
            raise


def send_report_email(report_id: str, *, trigger: str = "manual") -> tuple[str, dict]:
    started = time.time()
    target = str(report_id or "latest").strip()
    entry = None
    with state_lock():
        state = load_state()
        if target == "latest":
            entry = latest_report(state)
        else:
            entry = find_report(state, target)
    if entry is None:
        entry = generate_report(trigger=trigger, generated_by="email")
    rid = str(entry.get("id"))
    try:
        path = report_path(rid)
        try:
            with open(path, "rb") as fh:
                pdf_bytes = fh.read()
        except OSError as exc:
            fail(f"report file is not readable: {exc}")
        data = collect_report_data()
        body = report_summary_text(data)
        subject = f"System report - {data.get('hostname', 'node')} - {entry.get('created_at', '')}"
        filename = str(entry.get("filename") or f"bloodcp-report-{rid}.pdf")
        with operation_lock():
            send_email_message(
                load_state(), load_secrets(), subject=subject, body=body,
                attachment=(filename, pdf_bytes),
            )
        with state_lock():
            state = load_state()
            try:
                saved = find_report(state, rid)
            except HelperError:
                saved = None
            now_text = now_iso()
            if saved is not None:
                saved["emailed_at"] = now_text
                saved["email_status"] = "sent"
            email_cfg = state["email"]
            email_cfg["last_sent_at"] = now_text
            email_cfg["last_status"] = "ok"
            email_cfg["last_message"] = f"report {rid} emailed to {len(email_cfg.get('recipients') or [])} recipient(s)"
            save_state(state)
            rcpt_count = len(email_cfg.get("recipients") or [])
        message = f"report {rid} emailed to {rcpt_count} recipient(s)"
        log_operation("email-send", "ok", message=message, duration_ms=int((time.time() - started) * 1000),
                      extra={"trigger": trigger, "report_id": rid, "subject": subject})
        return message, entry
    except Exception as exc:
        try:
            with state_lock():
                state = load_state()
                email_cfg = state["email"]
                email_cfg["last_sent_at"] = now_iso()
                email_cfg["last_status"] = "error"
                email_cfg["last_message"] = str(exc)[:1000]
                try:
                    saved = find_report(state, rid)
                    saved["email_status"] = "error"
                except HelperError:
                    pass
                save_state(state)
        except Exception:
            pass
        log_operation("email-send", "error", message=str(exc), duration_ms=int((time.time() - started) * 1000),
                      extra={"trigger": trigger, "report_id": rid})
        raise

def send_test_email() -> str:
    started = time.time()
    try:
        state = load_state()
        secrets_data = load_secrets()
        hostname = socket.gethostname() or "node"
        subject = f"Test notification - {hostname}"
        body = (
            f"This is a test notification from BloodCP on {hostname}.\n\n"
            f"SMTP host: {state['email'].get('host')}:{state['email'].get('port')}\n"
            f"Authentication: {state['email'].get('auth_mode')}\n"
            f"Sent at: {now_iso()}\n"
            "If you received this message, report and notification email delivery is working."
        )
        send_email_message(state, secrets_data, subject=subject, body=body)
        with state_lock():
            state = load_state()
            email_cfg = state["email"]
            email_cfg["last_sent_at"] = now_iso()
            email_cfg["last_status"] = "ok"
            email_cfg["last_message"] = "test notification sent"
            save_state(state)
        message = f"test email sent to {len(state.get('email', {}).get('recipients') or [])} recipient(s)"
        log_operation("email-test", "ok", message=message, duration_ms=int((time.time() - started) * 1000))
        return message
    except Exception as exc:
        try:
            with state_lock():
                state = load_state()
                email_cfg = state["email"]
                email_cfg["last_sent_at"] = now_iso()
                email_cfg["last_status"] = "error"
                email_cfg["last_message"] = str(exc)[:1000]
                save_state(state)
        except Exception:
            pass
        log_operation("email-test", "error", message=str(exc), duration_ms=int((time.time() - started) * 1000))
        raise


def send_status_email_no_report(*, trigger: str = "manual") -> str:
    started = time.time()
    try:
        state = load_state()
        secrets_data = load_secrets()
        data = collect_report_data()
        subject = f"System status - {data.get('hostname', 'node')} - {data['generated_at'].strftime('%Y-%m-%d %H:%M')}"
        body = report_summary_text(data)
        send_email_message(state, secrets_data, subject=subject, body=body)
        with state_lock():
            state = load_state()
            email_cfg = state["email"]
            email_cfg["last_sent_at"] = now_iso()
            email_cfg["last_status"] = "ok"
            email_cfg["last_message"] = f"status notification emailed to {len(email_cfg.get('recipients') or [])} recipient(s)"
            save_state(state)
        message = f"status email sent to {len(state.get('email', {}).get('recipients') or [])} recipient(s)"
        log_operation("email-send", "ok", message=message, duration_ms=int((time.time() - started) * 1000),
                      extra={"trigger": trigger})
        return message
    except Exception as exc:
        try:
            with state_lock():
                state = load_state()
                email_cfg = state["email"]
                email_cfg["last_sent_at"] = now_iso()
                email_cfg["last_status"] = "error"
                email_cfg["last_message"] = str(exc)[:1000]
                save_state(state)
        except Exception:
            pass
        log_operation("email-send", "error", message=str(exc), duration_ms=int((time.time() - started) * 1000),
                      extra={"trigger": trigger})
        raise


# -------------------------------------------------------------- config save ---

def clean_text(payload: dict, key: str, max_len: int, allow_space: bool = True) -> str:
    value = str(payload.get(key) or "").strip()
    if len(value) > max_len:
        fail(f"{key.replace('_', ' ')} is too long")
    for ch in value:
        code = ord(ch)
        if code < 32 or code == 127:
            fail(f"{key.replace('_', ' ')} contains control characters")
        if not allow_space and ch.isspace():
            fail(f"{key.replace('_', ' ')} cannot contain spaces")
    return value


def parse_recipients(raw, field: str = "email_recipients") -> list[str]:
    if isinstance(raw, list):
        tokens = [str(x).strip() for x in raw]
    else:
        tokens = [part.strip() for part in re.split(r"[\s,;]+", str(raw or "")) if part.strip()]
    out: list[str] = []
    for token in tokens:
        if len(token) > 320 or not EMAIL_RE.fullmatch(token):
            fail(f"invalid email recipient: {token[:120]}")
        if token not in out:
            out.append(token)
    if len(out) > 20:
        fail("at most 20 email recipients are allowed")
    return out


def cmd_config_save(args: list[str]) -> None:
    if len(args) != 1:
        fail("usage: config-save")
    started = time.time()
    raw = sys.stdin.read(1024 * 1024)
    try:
        payload = json.loads(raw or "{}")
    except ValueError as exc:
        fail(f"invalid configuration JSON: {exc}")
    if not isinstance(payload, dict):
        fail("configuration payload must be a JSON object")
    try:
        with state_lock():
            state = load_state()
            secrets_data = load_secrets()

            # Report schedule settings.
            report_sched = normalize_schedule({
                "type": payload.get("report_schedule_kind", "manual"),
                "every": payload.get("report_schedule_every", 1),
                "unit": payload.get("report_schedule_unit", "days"),
                "time": payload.get("report_schedule_time", "02:30"),
            }, "02:30")
            keep = parse_int(payload.get("report_keep", 20), 1, MAX_REPORTS_KEEP, "reports to keep")
            report_enabled = parse_bool(payload.get("report_enabled")) and report_sched["type"] != "manual"
            email_after = parse_bool(payload.get("report_email_after"))
            report_cfg = state["report"]
            report_cfg["schedule"] = report_sched
            report_cfg["enabled"] = report_enabled
            report_cfg["keep"] = keep
            report_cfg["email_after"] = email_after
            report_cfg["next_run_at"] = compute_next_run(report_sched, report_enabled, now_local())
            prune_reports(state)

            # Email transport settings.
            auth_mode = str(payload.get("email_auth_mode") or "smtp").strip().lower()
            if auth_mode not in AUTH_MODES:
                fail("email auth mode must be smtp or oauth2")
            host = clean_text(payload, "email_host", 253, allow_space=False)
            if host and not HOST_RE.fullmatch(host):
                fail("SMTP host must be a valid hostname or IP address")
            port = parse_int(payload.get("email_port", 587), 1, 65535, "SMTP port")
            security = str(payload.get("email_security") or "starttls").strip().lower()
            if security not in SECURITY_MODES:
                fail("SMTP security must be starttls, tls or none")
            username = clean_text(payload, "email_username", 320, allow_space=False)
            from_address = clean_text(payload, "email_from_address", 320, allow_space=False)
            if from_address and not EMAIL_RE.fullmatch(from_address):
                fail("sender email address is invalid")
            from_name = clean_text(payload, "email_from_name", 128, allow_space=True)
            if not from_name:
                from_name = "BloodCP"
            subject_prefix = clean_text(payload, "email_subject_prefix", 64, allow_space=True)
            recipients = parse_recipients(payload.get("email_recipients", ""))
            insecure_tls = parse_bool(payload.get("email_insecure_tls"))

            provider = str(payload.get("email_oauth_provider") or "m365").strip().lower()
            if provider not in OAUTH_PROVIDERS:
                fail("OAuth2 provider must be m365, google or custom")
            defaults = oauth_defaults(provider)
            client_id = clean_text(payload, "email_oauth_client_id", 512, allow_space=False)
            token_url = clean_text(payload, "email_oauth_token_url", 512, allow_space=False)
            scope = clean_text(payload, "email_oauth_scope", 512, allow_space=True)
            if auth_mode == "oauth2":
                if not token_url:
                    token_url = str(defaults.get("token_url") or "")
                if not scope:
                    scope = str(defaults.get("scope") or "")
                if provider == "custom" and not token_url:
                    fail("OAuth2 token URL is required for a custom provider")
                if token_url:
                    validate_oauth_url(token_url, insecure=insecure_tls)
                if not host and defaults.get("host"):
                    host = str(defaults["host"])
                if not username:
                    fail("OAuth2 mailbox user name is required")
            else:
                if not token_url:
                    token_url = str(defaults.get("token_url") or "")
                if not scope:
                    scope = str(defaults.get("scope") or "")

            email_cfg = state["email"]
            email_cfg["auth_mode"] = auth_mode
            email_cfg["host"] = host
            email_cfg["port"] = port
            email_cfg["security"] = security
            email_cfg["username"] = username
            email_cfg["from_address"] = from_address
            email_cfg["from_name"] = from_name
            email_cfg["recipients"] = recipients
            email_cfg["subject_prefix"] = subject_prefix
            email_cfg["insecure_tls"] = insecure_tls
            email_cfg["oauth2"] = {
                "provider": provider,
                "client_id": client_id,
                "token_url": token_url,
                "scope": scope,
            }
            email_sched = normalize_schedule({
                "type": payload.get("email_schedule_kind", "manual"),
                "every": payload.get("email_schedule_every", 1),
                "unit": payload.get("email_schedule_unit", "days"),
                "time": payload.get("email_schedule_time", "08:00"),
            }, "08:00")
            email_schedule_enabled = parse_bool(payload.get("email_schedule_enabled")) and email_sched["type"] != "manual"
            attach_report = parse_bool(payload.get("email_attach_report"))
            email_cfg["schedule"] = email_sched
            email_cfg["schedule_enabled"] = email_schedule_enabled
            email_cfg["attach_report"] = attach_report

            # Secrets: blank input preserves the stored secret.
            secret_changed = False
            if parse_bool(payload.get("email_clear_password")):
                secrets_data["smtp_password"] = ""
                secret_changed = True
            new_password = payload.get("email_password")
            if new_password not in (None, ""):
                text = str(new_password)
                if len(text) > 4096 or any(ord(ch) < 32 or ord(ch) == 127 for ch in text):
                    fail("SMTP password is invalid")
                secrets_data["smtp_password"] = text
                secret_changed = True
            if parse_bool(payload.get("email_clear_oauth")):
                for key in ("oauth2_client_secret", "oauth2_refresh_token", "oauth2_access_token"):
                    secrets_data[key] = ""
                secrets_data["oauth2_access_expires"] = 0
                secret_changed = True
            for field, key in (
                ("email_oauth_client_secret", "oauth2_client_secret"),
                ("email_oauth_refresh_token", "oauth2_refresh_token"),
                ("email_oauth_access_token", "oauth2_access_token"),
            ):
                value = payload.get(field)
                if value not in (None, ""):
                    text = str(value)
                    if len(text) > 8192 or any(ord(ch) < 32 or ord(ch) == 127 for ch in text):
                        fail(f"{field.replace('_', ' ')} is invalid")
                    secrets_data[key] = text
                    secret_changed = True
                    if key == "oauth2_refresh_token":
                        # A new refresh token should force a fresh access token.
                        secrets_data["oauth2_access_token"] = ""
                        secrets_data["oauth2_access_expires"] = 0
                    if key == "oauth2_access_token":
                        secrets_data["oauth2_access_expires"] = int(time.time()) + 3000

            if email_schedule_enabled:
                ready, reason = email_readiness(state, secrets_data)
                if not ready:
                    fail(f"cannot enable scheduled email notifications: {reason}")
            email_cfg["next_run_at"] = compute_next_run(email_sched, email_schedule_enabled, now_local())

            save_state(state)
            if secret_changed:
                save_secrets(secrets_data)
            log_operation("config-save", "ok", message="report and notification settings saved",
                          duration_ms=int((time.time() - started) * 1000),
                          extra={"report_enabled": report_enabled, "email_schedule_enabled": email_schedule_enabled, "auth_mode": auth_mode})
        ensure_scheduler()
        json.dump({"ok": True, "message": "report and notification settings saved"}, sys.stdout, separators=(",", ":"))
        sys.stdout.write("\n")
    except Exception as exc:
        log_operation("config-save", "error", message=str(exc), duration_ms=int((time.time() - started) * 1000))
        raise


# --------------------------------------------------------------- scheduler ----

def pid_alive(pid: int) -> bool:
    if pid <= 1:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def scheduler_pid() -> int:
    try:
        with open(SCHEDULER_PID, "r", encoding="utf-8") as fh:
            pid = int(fh.read().strip())
    except (OSError, ValueError):
        return 0
    if not pid_alive(pid):
        return 0
    try:
        with open(f"/proc/{pid}/cmdline", "rb") as fh:
            cmd = fh.read().replace(b"\x00", b" ").decode("utf-8", errors="replace")
    except OSError:
        return 0
    if "bloodcp-report" in cmd and "scheduler" in cmd:
        return pid
    return 0


def scheduler_needed(state: dict) -> bool:
    report_cfg = state.get("report") or {}
    email_cfg = state.get("email") or {}
    return schedule_is_active(report_cfg.get("schedule") or {}, bool(report_cfg.get("enabled"))) or \
        schedule_is_active(email_cfg.get("schedule") or {}, bool(email_cfg.get("schedule_enabled")))


def ensure_scheduler() -> bool:
    try:
        state = load_state()
        if not scheduler_needed(state):
            return False
        if scheduler_pid():
            return True
        ensure_dirs()
        log_fd = os.open(SCHEDULER_LOG, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        try:
            proc = subprocess.Popen(
                [sys.executable, "-I", os.path.realpath(__file__), "scheduler"],
                stdin=subprocess.DEVNULL, stdout=log_fd, stderr=log_fd,
                start_new_session=True, close_fds=True,
            )
        finally:
            try:
                os.close(log_fd)
            except OSError:
                pass
        try:
            with open(SCHEDULER_PID, "w", encoding="utf-8") as fh:
                fh.write(f"{proc.pid}\n")
            os.chmod(SCHEDULER_PID, 0o600)
            restore_label(SCHEDULER_PID)
        except OSError:
            pass
        return True
    except Exception:
        return False


def update_schedule_result(kind: str, *, ok: bool, message: str, next_run: str) -> None:
    with state_lock():
        state = load_state()
        cfg = state.get(kind) or {}
        if kind == "report":
            cfg["last_run_at"] = now_iso()
            cfg["last_status"] = "ok" if ok else "error"
            cfg["last_message"] = str(message or "")[:1000]
            cfg["next_run_at"] = next_run
        else:
            cfg["last_sent_at"] = now_iso()
            cfg["last_status"] = "ok" if ok else "error"
            cfg["last_message"] = str(message or "")[:1000]
            cfg["next_run_at"] = next_run
        state[kind] = cfg
        save_state(state)


def scheduler_tick() -> None:
    now = now_local()
    due_report = False
    due_email = False
    report_cfg: dict = {}
    email_cfg: dict = {}
    changed = False
    with state_lock():
        state = load_state()
        report_cfg = dict(state.get("report") or {})
        email_cfg = dict(state.get("email") or {})
        r_sched = report_cfg.get("schedule") or {}
        if schedule_is_active(r_sched, bool(report_cfg.get("enabled"))):
            next_dt = parse_iso(report_cfg.get("next_run_at"))
            if next_dt is None:
                report_cfg["next_run_at"] = compute_next_run(r_sched, True, now)
                state["report"]["next_run_at"] = report_cfg["next_run_at"]
                changed = True
            elif next_dt <= now:
                due_report = True
        e_sched = email_cfg.get("schedule") or {}
        if schedule_is_active(e_sched, bool(email_cfg.get("schedule_enabled"))):
            next_dt = parse_iso(email_cfg.get("next_run_at"))
            if next_dt is None:
                email_cfg["next_run_at"] = compute_next_run(e_sched, True, now)
                state["email"]["next_run_at"] = email_cfg["next_run_at"]
                changed = True
            elif next_dt <= now:
                due_email = True
        if changed:
            save_state(state)

    if due_report:
        next_run = compute_next_run(report_cfg.get("schedule") or {}, True, now)
        try:
            entry = generate_report(trigger="schedule", generated_by="scheduler")
            message = f"scheduled report {entry['id']} generated"
            ok = True
            if report_cfg.get("email_after"):
                try:
                    with state_lock():
                        st = load_state()
                        ready, _ = email_readiness(st, load_secrets())
                    if ready:
                        send_report_email(entry["id"], trigger="schedule")
                        message += "; emailed"
                except Exception as exc:
                    log_operation("email-send", "error", message=str(exc), extra={"trigger": "schedule", "report_id": entry["id"]})
            update_schedule_result("report", ok=ok, message=message, next_run=next_run)
        except Exception as exc:
            update_schedule_result("report", ok=False, message=str(exc), next_run=next_run)

    if due_email:
        next_run = compute_next_run(email_cfg.get("schedule") or {}, True, now)
        try:
            with state_lock():
                st = load_state()
                ready, reason = email_readiness(st, load_secrets())
            if not ready:
                fail(reason or "email is not configured")
            if email_cfg.get("attach_report", True):
                # Reuse a just-generated report when available; otherwise generate a fresh one.
                state_now = load_state()
                existing = latest_report(state_now)
                reuse = None
                if existing:
                    created = parse_iso(existing.get("created_at"))
                    if created is not None and abs((now_local() - created).total_seconds()) <= 120:
                        reuse = existing
                if reuse is None:
                    reuse = generate_report(trigger="email-schedule", generated_by="scheduler")
                message, _ = send_report_email(str(reuse.get("id")), trigger="schedule")
            else:
                message = send_status_email_no_report(trigger="schedule")
            update_schedule_result("email", ok=True, message=message, next_run=next_run)
        except Exception as exc:
            update_schedule_result("email", ok=False, message=str(exc), next_run=next_run)


def scheduler_main() -> int:
    ensure_dirs()
    try:
        lock_fd = os.open(SCHEDULER_LOCK, os.O_RDWR | os.O_CREAT, 0o600)
        try:
            fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            try:
                os.close(lock_fd)
            except OSError:
                pass
            return 0
    except OSError as exc:
        print(f"scheduler lock failed: {exc}", file=sys.stderr)
        return 1
    try:
        with open(SCHEDULER_PID, "w", encoding="utf-8") as fh:
            fh.write(f"{os.getpid()}\n")
        os.chmod(SCHEDULER_PID, 0o600)
        restore_label(SCHEDULER_PID)
    except OSError:
        pass
    stop = False

    def on_signal(signum, _frame):
        nonlocal stop
        stop = True

    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        try:
            signal.signal(sig, on_signal)
        except (OSError, ValueError):
            pass
    try:
        while not stop:
            try:
                scheduler_tick()
            except Exception as exc:
                log_operation("scheduler", "error", message=str(exc)[:1000])
            deadline = time.time() + 5.0
            while not stop and time.time() < deadline:
                time.sleep(0.25)
    finally:
        try:
            if scheduler_pid() in (0, os.getpid()):
                with open(SCHEDULER_PID, "r", encoding="utf-8") as fh:
                    if int(fh.read().strip()) == os.getpid():
                        os.unlink(SCHEDULER_PID)
        except (OSError, ValueError):
            pass
        try:
            fcntl.flock(lock_fd, fcntl.LOCK_UN)
        finally:
            try:
                os.close(lock_fd)
            except OSError:
                pass
    return 0


# ----------------------------------------------------------------- commands ---

def cmd_overview(args: list[str]) -> None:
    if len(args) != 1:
        fail("usage: overview")
    state = load_state()
    secrets_data = load_secrets()
    if scheduler_needed(state):
        ensure_scheduler()
    info = public_config(state, secrets_data)
    info["logs"] = read_operations(100)
    info["scheduler"] = {"running": bool(scheduler_pid()), "pid": scheduler_pid()}
    info["paths"] = {"state_dir": STATE_DIR, "files_dir": FILES_DIR}
    info["now"] = now_iso()
    json.dump(info, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


def cmd_report_generate(args: list[str]) -> None:
    if len(args) not in (1, 2, 3):
        fail("usage: report-generate [trigger] [user]")
    trigger = args[1] if len(args) >= 2 else "manual"
    by = args[2] if len(args) >= 3 else "web"
    entry = generate_report(trigger=trigger, generated_by=by)
    message = f"report {entry['id']} generated ({entry['pages']} pages, {human_bytes(entry['size'])})"
    try:
        with state_lock():
            st = load_state()
            email_after = bool(st["report"].get("email_after"))
            ready, ready_reason = email_readiness(st, load_secrets())
        if email_after and ready:
            send_report_email(entry["id"], trigger="report")
            message += "; emailed"
        elif email_after:
            message += f"; email skipped ({ready_reason or 'not configured'})"
    except Exception as exc:
        message += f"; email failed: {exc}"
        log_operation("email-send", "error", message=str(exc), extra={"trigger": "report", "report_id": entry["id"]})
    json.dump({"ok": True, "message": message, "report": entry}, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


def cmd_email_send(args: list[str]) -> None:
    if len(args) != 2:
        fail("usage: email-send <latest|report-id>")
    target = args[1].strip()
    if target != "latest" and not REPORT_ID_RE.fullmatch(target):
        fail("invalid report id")
    report_id = target
    if target == "latest":
        with state_lock():
            st = load_state()
            latest = latest_report(st)
            if latest is not None:
                report_id = str(latest["id"])
        if not report_id:
            report_id = "latest"
    message, entry = send_report_email(report_id, trigger="manual")
    json.dump({"ok": True, "message": message, "report_id": entry["id"]}, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


def cmd_email_test(args: list[str]) -> None:
    if len(args) != 1:
        fail("usage: email-test")
    message = send_test_email()
    json.dump({"ok": True, "message": message}, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


def cmd_report_delete(args: list[str]) -> None:
    if len(args) != 2:
        fail("usage: report-delete <report-id>")
    started = time.time()
    report_id = args[1].strip()
    if not REPORT_ID_RE.fullmatch(report_id):
        fail("invalid report id")
    try:
        with state_lock():
            state = load_state()
            find_report(state, report_id)
            state["reports"] = [item for item in state["reports"] if item.get("id") != report_id]
            save_state(state)
            try:
                path = report_path(report_id)
                if os.path.exists(path):
                    os.unlink(path)
            except OSError as exc:
                fail(f"report removed from index but file cleanup failed: {exc}")
    except Exception as exc:
        log_operation("report-delete", "error", message=str(exc), duration_ms=int((time.time() - started) * 1000),
                      extra={"report_id": report_id})
        raise
    message = f"report {report_id} removed"
    log_operation("report-delete", "ok", message=message, duration_ms=int((time.time() - started) * 1000),
                  extra={"report_id": report_id})
    json.dump({"ok": True, "message": message}, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


def cmd_read(args: list[str]) -> None:
    if len(args) != 2:
        fail("usage: read <report-id>")
    report_id = args[1].strip()
    path = report_path(report_id)
    try:
        with open(path, "rb") as fh:
            data = fh.read()
    except FileNotFoundError:
        fail(f"report file not found: {report_id}")
    except OSError as exc:
        fail(f"cannot read report: {exc}")
    if not data.startswith(b"%PDF"):
        fail("stored report is not a PDF")
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


def cmd_scheduler_ensure(args: list[str]) -> None:
    if len(args) != 1:
        fail("usage: scheduler-ensure")
    started = ensure_scheduler()
    json.dump({"ok": True, "running": bool(scheduler_pid()), "started": started}, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


def cmd_scheduler_tick(args: list[str]) -> None:
    if len(args) != 1:
        fail("usage: scheduler-tick")
    scheduler_tick()
    json.dump({"ok": True}, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


def cmd_scheduler(args: list[str]) -> int:
    if len(args) != 1:
        fail("usage: scheduler")
    return scheduler_main()


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        fail("usage: bloodcp-report overview|config-save|report-generate|report-delete|email-test|email-send|read|scheduler-ensure|scheduler-tick|scheduler ...")
    args = argv[1:]
    cmd = args[0]
    try:
        if cmd == "overview":
            cmd_overview(args)
        elif cmd == "config-save":
            cmd_config_save(args)
        elif cmd == "report-generate":
            cmd_report_generate(args)
        elif cmd == "report-delete":
            cmd_report_delete(args)
        elif cmd == "email-test":
            cmd_email_test(args)
        elif cmd == "email-send":
            cmd_email_send(args)
        elif cmd == "read":
            cmd_read(args)
        elif cmd == "scheduler-ensure":
            cmd_scheduler_ensure(args)
        elif cmd == "scheduler-tick":
            cmd_scheduler_tick(args)
        elif cmd == "scheduler":
            return cmd_scheduler(args)
        else:
            fail(f"unknown command: {cmd}")
    except HelperError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except BrokenPipeError:
        return 0
    except KeyboardInterrupt:
        return 130
    except Exception as exc:
        print(f"report helper error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
