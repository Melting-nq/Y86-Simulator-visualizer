"""Run with python3 visualizer/server.py from the repository."""
import argparse
from ipaddress import IPv4Address
from socket import INADDR_LOOPBACK
import json
import mimetypes
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from collector import collect, sources
from examples import catalog

STATIC = Path(__file__).resolve().parent / "static"
PROGRAMS = catalog()
MAX_UPLOAD = 128 * 1024


class Handler(BaseHTTPRequestHandler):
    def send_data(self, status, data, mime):
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def respond(self, status, value):
        self.send_data(status, json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode(), "application/json")

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/catalog":
            self.respond(200, {"programs": [{k:v for k,v in p.items() if k != "yo"}
                                           for p in PROGRAMS.values()], "source": sources()})
            return
        name = "index.html" if path == "/" else path[1:]
        if "/" in name or name.startswith(".") or not (STATIC / name).is_file():
            self.send_error(404)
            return
        self.send_data(200, (STATIC / name).read_bytes(), mimetypes.guess_type(name)[0] or "text/plain")

    def do_POST(self):
        if self.path != "/api/trace":
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_UPLOAD * 8:
                raise ValueError("请求大小无效，请选择 128 KiB 以内的 .yo 文件。")
            request = json.loads(self.rfile.read(length))
            if not isinstance(request, dict):
                raise ValueError("请求需要包含程序或示例编号。")
            if "id" in request:
                program = PROGRAMS[request["id"]]["yo"]
            else:
                program = request.get("yo")
                if not isinstance(program, str) or len(program.encode()) > MAX_UPLOAD:
                    raise ValueError("请选择 128 KiB 以内的 .yo 文件。")
            self.respond(200, collect(program))
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            self.respond(400, {"error": "载入失败，请检查 .yo 地址和机器码。" + str(exc)})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    with HTTPServer((str(IPv4Address(INADDR_LOOPBACK)), args.port), Handler) as server:
        print(f"Y86-64 数据通路实验室  http://{server.server_address[0]}:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
