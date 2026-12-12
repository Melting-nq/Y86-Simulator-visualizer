"""Loopback service shared by the browser and desktop editions."""
import argparse
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import IPv4Address
import json
import mimetypes
from pathlib import Path
import re
import secrets
from socket import INADDR_LOOPBACK
import sys
from threading import Event, Lock, Thread
from time import monotonic
from urllib.parse import urlsplit

from collector import collect, sources
from examples import catalog

STATIC = Path(__file__).resolve().parent / "static"
PROGRAMS = catalog()
MAX_UPLOAD = 128 * 1024
HOST = str(IPv4Address(INADDR_LOOPBACK))
STYLES = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"


def validate_listing(program):
    """Validate the machine-code column. Keep parsing and execution in cpu.py."""
    if not isinstance(program, str) or len(program.encode("utf-8")) > MAX_UPLOAD:
        raise ValueError("请选择 128 KiB 以内的 UTF-8 .yo 文件。")
    found = False
    for line_number, line in enumerate(program.splitlines(), start=1):
        code = line.partition("|")[0].strip()
        if not code or code.startswith("#"):
            continue
        address, separator, data = code.partition(":")
        if not separator:
            continue
        if data.strip():
            # Restrict the address before calling the original loader, which
            # accepts Python's negative indexing.
            if not re.fullmatch(r"(?:0[xX])?[0-9a-fA-F]{1,16}", address.strip()):
                raise ValueError(f"第 {line_number} 行的装载地址无效。")
            try:
                bytes.fromhex(data)
            except ValueError:
                raise ValueError(f"第 {line_number} 行的机器码不是完整的十六进制字节。") from None
            found = True
    if not found:
        raise ValueError("找不到机器码。请打开包含地址和机器码的 .yo 文件。")


class LocalServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def __init__(self, port, desktop):
        super().__init__((HOST, port), Handler)
        self.desktop = desktop
        self.prefix = "/" + secrets.token_urlsafe(24) if desktop else ""
        self.authority = f"{HOST}:{self.server_port}"
        self.origin = "http://" + self.authority
        self.capture_lock = Lock()
        self.capture = None
        self.closing = Event()


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(5)
        super().setup()

    def log_message(self, _format, *_args):
        # Neither upload filenames nor the desktop session path enter logs.
        pass

    def send_data(self, status, data, mime):
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", STYLES)
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    def respond(self, status, value):
        self.send_data(status, json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode(), "application/json")

    def route(self):
        host = self.headers.get("Host", "")
        if host not in (self.server.authority, f"localhost:{self.server.server_port}"):
            return None
        origin = self.headers.get("Origin")
        if origin is not None and origin != "http://" + host:
            return None
        if self.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site"):
            return None
        path = urlsplit(self.path).path
        prefix = self.server.prefix
        if prefix:
            first, separator, rest = path[1:].partition("/")
            if not separator or not first.isascii() or not hmac.compare_digest("/" + first, prefix):
                return None
            return "/" + rest
        return path

    def do_GET(self):
        path = self.route()
        if path is None:
            self.respond(403, {"error": "请求不属于当前本机应用。"})
        elif path == "/api/catalog":
            self.respond(200, {"programs": [{k: v for k, v in p.items() if k != "yo"}
                                            for p in PROGRAMS.values()], "source": sources()})
        else:
            name = "index.html" if path == "/" else path[1:]
            if "/" in name or name.startswith(".") or not (STATIC / name).is_file():
                self.send_error(404)
                return
            mime = mimetypes.guess_type(name)[0] or "text/plain"
            self.send_data(200, (STATIC / name).read_bytes(), "text/javascript" if name.endswith(".js") else mime)

    def do_POST(self):
        path = self.route()
        if path is None:
            self.respond(403, {"error": "请求不属于当前本机应用。"})
            return
        if path not in ("/api/trace", "/api/cancel"):
            self.send_error(404)
            return
        try:
            if self.headers.get_content_type() != "application/json" or self.headers.get("Transfer-Encoding"):
                raise ValueError("请求必须提供本地 JSON 数据。")
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_UPLOAD * 6 + 1024:
                raise ValueError("请求大小无效，请选择 128 KiB 以内的 .yo 文件。")
            request = json.loads(self.rfile.read(length))
            if not isinstance(request, dict):
                raise ValueError("请求需要包含程序或示例编号。")
            capture_id = request.get("capture", "")
            if not isinstance(capture_id, str) or len(capture_id) > 64:
                raise ValueError("采集编号无效。")
            if path == "/api/cancel":
                self.cancel(capture_id)
                return
            if "id" in request:
                program = PROGRAMS[request["id"]]["yo"]
            else:
                program = request.get("yo")
                validate_listing(program)
        except KeyError:
            self.respond(404, {"error": "没有找到该示例。"})
            return
        except (ValueError, TypeError, UnicodeError, OSError) as error:
            message = str(error) if type(error) is ValueError else "无法读取请求中的 .yo 数据。"
            self.respond(400, {"error": message})
            return
        self.trace(program, capture_id)

    def cancel(self, capture_id):
        with self.server.capture_lock:
            current = self.server.capture
            if current and current[0] == capture_id:
                current[1].set()
            else:
                current = None
        if current:
            current[2].wait(timeout=4)
        self.respond(200, {"cancelled": current is not None})

    def trace(self, program, capture_id):
        capture = (capture_id, Event(), Event())
        with self.server.capture_lock:
            occupied = self.server.capture is not None
            if not occupied:
                self.server.capture = capture
        if occupied:
            self.respond(409, {"error": "已有采集正在进行，请先停止该次采集。"})
            return
        try:
            result = collect(program, deadline=monotonic() + 3,
                             cancelled=lambda: capture[1].is_set() or self.server.closing.is_set())
            self.respond(200, result)
        except (ValueError, IndexError, TypeError, OverflowError, KeyError):
            self.respond(422, {"error": "模拟器无法处理该机器码，请检查地址或指令编码。"})
        finally:
            with self.server.capture_lock:
                self.server.capture = None
            capture[2].set()


def serve(port, desktop=False):
    with LocalServer(port, desktop) as server:
        if desktop:
            def watch_parent():
                try:
                    sys.stdin.buffer.read()
                finally:
                    server.closing.set()
                    server.shutdown()

            print(json.dumps({"url": server.origin + server.prefix + "/"}), flush=True)
            Thread(target=watch_parent, daemon=True).start()
        else:
            print("Y86-64 数据通路实验室  " + server.origin, flush=True)
        try:
            server.serve_forever(poll_interval=0.15)
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int)
    parser.add_argument("--desktop", action="store_true")
    args = parser.parse_args()
    serve(args.port if args.port is not None else 0 if args.desktop else 8765, args.desktop)
