import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Optional, Tuple
from urllib.parse import urlsplit

from mitmproxy import http


REDACTED_HEADERS = {
    "authorization",
    "cookie",
    "set-cookie",
    "proxy-authorization",
}


def _bool_env(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    if value is None:
        return default
    return value not in {"0", "false", "False", ""}


def _int_env(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if raw is None:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _redact_headers(headers) -> dict:
    normalized = {}
    for key, value in headers.items():
        normalized[key.lower()] = "REDACTED" if key.lower() in REDACTED_HEADERS else value
    return normalized


def _bucket_status(status_code: int) -> str:
    family = max(1, min(5, status_code // 100))
    return f"{family}xx"


def _truncate_message_body(message, enabled: bool, limit_bytes: int) -> Tuple[Optional[str], bool]:
    if not enabled:
        return None, False

    raw_content = message.raw_content
    if raw_content is None:
        return None, False

    body_text = message.get_text(strict=False)
    if body_text is None:
        return None, False

    truncated = len(raw_content) > limit_bytes
    if truncated:
        clipped = raw_content[:limit_bytes]
        return clipped.decode("utf-8", "replace"), True

    return body_text, False


def _normalize_timestamp(value) -> Optional[str]:
    if not value:
        return None
    return datetime.fromtimestamp(value, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def _coerce_port(parsed_url, scheme: str) -> Optional[int]:
    if parsed_url.port:
        return parsed_url.port
    if scheme == "https":
        return 443
    if scheme == "http":
        return 80
    return None


def _safe_len(value) -> int:
    if value in (None, ""):
        return 0
    if isinstance(value, bytes):
        return len(value)
    return len(str(value).encode("utf-8", "replace"))


class OpenReverseMitmAddon:
    def __init__(self) -> None:
        self.session_id = os.environ.get("OPENREVERSE_SESSION_ID", "unknown-session")
        self.capture_id = os.environ.get("OPENREVERSE_CAPTURE_ID", "cap-0001")
        self.artifacts_root = Path(os.environ.get("OPENREVERSE_ARTIFACTS_ROOT", ".")).resolve()
        self.capture_http_bodies = _bool_env("OPENREVERSE_CAPTURE_HTTP_BODIES", False)
        self.capture_websockets = _bool_env("OPENREVERSE_CAPTURE_WEBSOCKETS", True)
        self.body_limit_bytes = _int_env("OPENREVERSE_BODY_SIZE_LIMIT_BYTES", 32768)
        self.capture_lane = os.environ.get("OPENREVERSE_CAPTURE_LANE", "proxy")
        self.proxy_host = os.environ.get("OPENREVERSE_PROXY_HOST") or None
        proxy_port_raw = os.environ.get("OPENREVERSE_PROXY_PORT")
        try:
            self.proxy_port = int(proxy_port_raw) if proxy_port_raw else None
        except ValueError:
            self.proxy_port = None
        self.capture_root = self.artifacts_root / self.session_id / "evidence" / "network" / self.capture_id
        self.spool_root = self.capture_root / "spool"
        self.requests_index = []
        self.request_details = []
        self.request_seq = 0
        self.flows_index = []
        self.flow_details: Dict[str, dict] = {}
        self.flow_seq = 0
        self.flow_identity_to_id = {}
        self.flow_first_seen_at = None
        self.flow_last_seen_at = None
        self.protocol_buckets = {}
        self.direction_buckets = {}
        self.first_seen_at = None
        self.last_seen_at = None
        self.hosts = {}
        self.methods = {}
        self.status_buckets = {}
        self.content_types = {}
        self.websocket_count = 0
        self.spool_root.mkdir(parents=True, exist_ok=True)

    def _build_summary(self) -> dict:
        return {
            "request_count": len(self.requests_index),
            "hosts": self.hosts,
            "methods": self.methods,
            "status_buckets": self.status_buckets,
            "content_types": self.content_types,
            "websocket_count": self.websocket_count,
            "first_seen_at": self.first_seen_at,
            "last_seen_at": self.last_seen_at,
        }

    def _build_report(self, state_label: str) -> dict:
        return {
            "capture_id": self.capture_id,
            "capture_mode": self.capture_lane,
            "capture_lane": self.capture_lane,
            "proxy_endpoint": {
                "scheme": "http",
                "host": self.proxy_host,
                "port": self.proxy_port,
            }
            if self.proxy_host and self.proxy_port
            else None,
            "state_label": state_label,
            "request_count": len(self.requests_index),
            "summary": {
                "request_count": len(self.requests_index),
                "websocket_count": self.websocket_count,
            },
        }

    def _build_flow_summary(self) -> dict:
        return {
            "flow_count": len(self.flows_index),
            "protocol_buckets": self.protocol_buckets,
            "direction_buckets": self.direction_buckets,
            "first_seen_at": self.flow_first_seen_at,
            "last_seen_at": self.flow_last_seen_at,
        }

    def _build_flow_report(self, state_label: str) -> dict:
        return {
            "capture_id": self.capture_id,
            "capture_mode": self.capture_lane,
            "capture_lane": self.capture_lane,
            "proxy_endpoint": {
                "scheme": "http",
                "host": self.proxy_host,
                "port": self.proxy_port,
            }
            if self.proxy_host and self.proxy_port
            else None,
            "state_label": state_label,
            "flow_count": len(self.flows_index),
            "flow_summary": self._build_flow_summary(),
        }

    def _update_request_window(self, captured_at: Optional[str]) -> None:
        if captured_at and (self.first_seen_at is None or captured_at < self.first_seen_at):
            self.first_seen_at = captured_at
        if captured_at and (self.last_seen_at is None or captured_at > self.last_seen_at):
            self.last_seen_at = captured_at

    def _update_flow_window(self, captured_at: Optional[str]) -> None:
        if captured_at and (self.flow_first_seen_at is None or captured_at < self.flow_first_seen_at):
            self.flow_first_seen_at = captured_at
        if captured_at and (self.flow_last_seen_at is None or captured_at > self.flow_last_seen_at):
            self.flow_last_seen_at = captured_at

    def _next_flow_id(self) -> str:
        self.flow_seq += 1
        return f"flow-{self.flow_seq:06d}"

    def _register_flow_identity(self, flow_identity) -> str:
        flow_key = str(flow_identity)
        flow_id = self.flow_identity_to_id.get(flow_key)
        if flow_id:
            return flow_id
        flow_id = self._next_flow_id()
        self.flow_identity_to_id[flow_key] = flow_id
        return flow_id

    def _write_payload_file(self, flow_id: str, index: int, payload) -> dict:
        payload_dir = self.spool_root / "payloads" / flow_id
        payload_dir.mkdir(parents=True, exist_ok=True)
        payload_bytes = payload if isinstance(payload, bytes) else str(payload).encode("utf-8", "replace")
        payload_path = payload_dir / f"message-{index:06d}.bin"
        payload_path.write_bytes(payload_bytes)
        return {
            "path": payload_path.relative_to(self.spool_root).as_posix(),
            "size_bytes": len(payload_bytes),
            "encoding": "binary",
        }

    def _write_artifacts(self, state_label: str) -> None:
        # This addon writes raw spool fragments that preserve runtime/worker
        # compatibility fields. Provider/resource layers later project them into
        # the canonical public flow contract.
        summary = self._build_summary()
        report = self._build_report(state_label)
        flow_summary = self._build_flow_summary()
        flow_report = self._build_flow_report(state_label)

        (self.spool_root / "summary.json").write_text(f"{json.dumps(summary, indent=2)}\n", encoding="utf-8")
        (self.spool_root / "report.json").write_text(f"{json.dumps(report, indent=2)}\n", encoding="utf-8")
        (self.spool_root / "requests.index.json").write_text(f"{json.dumps(self.requests_index, indent=2)}\n", encoding="utf-8")
        (self.spool_root / "flow-summary.json").write_text(f"{json.dumps(flow_summary, indent=2)}\n", encoding="utf-8")
        (self.spool_root / "flow-report.json").write_text(f"{json.dumps(flow_report, indent=2)}\n", encoding="utf-8")
        (self.spool_root / "flows.index.json").write_text(f"{json.dumps(self.flows_index, indent=2)}\n", encoding="utf-8")
        with (self.spool_root / "requests.jsonl").open("w", encoding="utf-8") as handle:
            for entry in self.requests_index:
                handle.write(json.dumps(entry))
                handle.write("\n")
        with (self.spool_root / "flows.jsonl").open("w", encoding="utf-8") as handle:
            for entry in self.flows_index:
                handle.write(json.dumps(entry))
                handle.write("\n")

        for entry in self.request_details:
            request_id = entry["request_id"]
            (self.spool_root / f"request-{request_id}.json").write_text(
                f"{json.dumps(entry, indent=2)}\n",
                encoding="utf-8",
            )
        for flow_id, entry in self.flow_details.items():
            (self.spool_root / f"flow-{flow_id}.json").write_text(
                f"{json.dumps(entry, indent=2)}\n",
                encoding="utf-8",
            )

    def response(self, flow: http.HTTPFlow) -> None:
        self.request_seq += 1
        request_id = f"req-{self.request_seq:06d}"
        request = flow.request
        response = flow.response
        if request is None or response is None:
            return

        captured_at = _normalize_timestamp(getattr(response, "timestamp_start", None) or getattr(request, "timestamp_start", None))

        parsed_url = urlsplit(request.pretty_url)
        request_body_text, request_body_truncated = _truncate_message_body(
            request,
            self.capture_http_bodies,
            self.body_limit_bytes,
        )
        response_body_text, response_body_truncated = _truncate_message_body(
            response,
            self.capture_http_bodies,
            self.body_limit_bytes,
        )
        content_type = response.headers.get("content-type", "")

        self._update_request_window(captured_at)

        host = request.pretty_host
        method = request.method.upper()
        self.hosts[host] = self.hosts.get(host, 0) + 1
        self.methods[method] = self.methods.get(method, 0) + 1
        self.status_buckets[_bucket_status(response.status_code)] = self.status_buckets.get(_bucket_status(response.status_code), 0) + 1
        if content_type:
            self.content_types[content_type] = self.content_types.get(content_type, 0) + 1

        if getattr(flow, "websocket", None) and self.capture_websockets:
            messages = getattr(flow.websocket, "messages", []) or []
            self.websocket_count += len(messages)
            websocket_messages = [
                {
                    "from_client": getattr(message, "from_client", None),
                    "content": message.content.decode("utf-8", "replace")
                    if isinstance(message.content, bytes)
                    else str(message.content),
                }
                for message in messages
            ]
        else:
            websocket_messages = []

        summary = {
            "request_id": request_id,
            "capture_id": self.capture_id,
            "captured_at": captured_at,
            "host": host,
            "scheme": request.scheme,
            "method": method,
            "path": parsed_url.path or "/",
            "query": parsed_url.query or None,
            "status_code": response.status_code,
            "content_type": content_type or None,
            "has_request_body": request.raw_content not in (None, b""),
            "has_response_body": response.raw_content not in (None, b""),
            "tags": ["api"],
        }

        detail = {
            "request_id": request_id,
            "capture_id": self.capture_id,
            "request": {
                "url": request.pretty_url,
                "headers": _redact_headers(request.headers),
                "body_text": request_body_text,
                "body_truncated": request_body_truncated,
            },
            "response": {
                "status": response.status_code,
                "headers": _redact_headers(response.headers),
                "body_text": response_body_text,
                "body_truncated": response_body_truncated,
            },
            "timing": {
                "total_ms": max(
                    0,
                    int(
                        round(
                            (
                                (getattr(response, "timestamp_end", None) or getattr(response, "timestamp_start", None) or 0)
                                - (getattr(request, "timestamp_start", None) or 0)
                            )
                            * 1000
                        )
                    ),
                ),
            },
            "tls": {
                "mitm_enabled": True,
                "alpn": getattr(getattr(flow, "server_conn", None), "alpn", None),
                "sni": getattr(getattr(flow, "server_conn", None), "sni", None),
            },
            "websocket_messages": websocket_messages,
            "raw_refs": [],
        }

        self.requests_index.append(summary)
        self.request_details.append(detail)
        flow_id = self._next_flow_id()
        self.protocol_buckets["http"] = self.protocol_buckets.get("http", 0) + 1
        self.direction_buckets["outbound"] = self.direction_buckets.get("outbound", 0) + 1
        self._update_flow_window(captured_at)
        # Keep the spool index/detail shape compatible with older flow readers.
        # Canonical transport/protocol_family/timing fields are derived later.
        self.flows_index.append({
            "flow_id": flow_id,
            "capture_id": self.capture_id,
            "protocol": "http",
            "direction": "outbound",
            "host": host,
            "port": _coerce_port(parsed_url, request.scheme),
            "first_seen_at": captured_at,
            "last_seen_at": captured_at,
            "message_count": 2,
            "byte_count": _safe_len(request.raw_content) + _safe_len(response.raw_content),
            "request_id": request_id,
            "tags": ["http"],
        })
        self.flow_details[flow_id] = {
            "flow_id": flow_id,
            "capture_id": self.capture_id,
            "protocol": "http",
            "direction": "outbound",
            "endpoint": {
                "host": host,
                "port": _coerce_port(parsed_url, request.scheme),
            },
            "first_seen_at": captured_at,
            "last_seen_at": captured_at,
            "message_count": 2,
            "byte_count": _safe_len(request.raw_content) + _safe_len(response.raw_content),
            "messages": [
                {
                    "kind": "request",
                    "method": method,
                    "path": parsed_url.path or "/",
                },
                {
                    "kind": "response",
                    "status_code": response.status_code,
                },
            ],
            "payload_refs": [],
            "request_ref": f"openreverse://session/{self.session_id}/network/request/{self.capture_id}/{request_id}",
            "request_id": request_id,
            "raw_refs": [],
        }
        self._write_artifacts("running")

    def tcp_message(self, flow) -> None:
        messages = getattr(flow, "messages", []) or []
        if not messages:
            return

        latest_message = messages[-1]
        flow_id = self._register_flow_identity(id(flow))
        captured_at = _normalize_timestamp(
            getattr(latest_message, "timestamp", None)
            or getattr(flow, "timestamp_end", None)
            or getattr(flow, "timestamp_start", None)
        )
        host = None
        port = None
        server_address = getattr(getattr(flow, "server_conn", None), "address", None)
        if isinstance(server_address, tuple) and len(server_address) >= 2:
            host = server_address[0]
            port = server_address[1]
        elif isinstance(server_address, list) and len(server_address) >= 2:
            host = server_address[0]
            port = server_address[1]
        if host is None:
            host = getattr(getattr(flow, "server_conn", None), "sni", None)

        payload_ref = self._write_payload_file(flow_id, len(messages), getattr(latest_message, "content", b""))
        direction = "outbound" if getattr(latest_message, "from_client", False) else "inbound"
        existing_index = next((entry for entry in self.flows_index if entry["flow_id"] == flow_id), None)
        if existing_index is None:
            self.protocol_buckets["tcp"] = self.protocol_buckets.get("tcp", 0) + 1
            self.direction_buckets["outbound"] = self.direction_buckets.get("outbound", 0) + 1
            # Raw TCP evidence is persisted in the spool compatibility shape on
            # purpose so the worker transport can stay stable while canonical
            # flow normalization remains provider-owned.
            existing_index = {
                "flow_id": flow_id,
                "capture_id": self.capture_id,
                "protocol": "tcp",
                "direction": "outbound",
                "host": host,
                "port": port,
                "first_seen_at": captured_at,
                "last_seen_at": captured_at,
                "message_count": 0,
                "byte_count": 0,
                "tags": ["tcp"],
            }
            self.flows_index.append(existing_index)
            self.flow_details[flow_id] = {
                "flow_id": flow_id,
                "capture_id": self.capture_id,
                "protocol": "tcp",
                "direction": "outbound",
                "endpoint": {
                    "host": host,
                    "port": port,
                },
                "first_seen_at": captured_at,
                "last_seen_at": captured_at,
                "message_count": 0,
                "byte_count": 0,
                "messages": [],
                "payload_refs": [],
                "request_ref": None,
                "request_id": None,
                "raw_refs": [],
                "tls": {
                    "sni": getattr(getattr(flow, "server_conn", None), "sni", None),
                },
            }

        existing_index["last_seen_at"] = captured_at or existing_index["last_seen_at"]
        existing_index["message_count"] += 1
        existing_index["byte_count"] += payload_ref["size_bytes"]
        self._update_flow_window(captured_at)

        detail = self.flow_details[flow_id]
        detail["last_seen_at"] = captured_at or detail["last_seen_at"]
        detail["message_count"] += 1
        detail["byte_count"] += payload_ref["size_bytes"]
        detail["messages"].append({
            "direction": direction,
            "payload_ref": payload_ref["path"],
            "size_bytes": payload_ref["size_bytes"],
        })
        detail["payload_refs"].append(payload_ref)
        self._write_artifacts("running")

    def done(self) -> None:
        self._write_artifacts("completed")


addons = [OpenReverseMitmAddon()]
