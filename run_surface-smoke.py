#!/usr/bin/env python3
# owns: loopback COI/COEP server and evidence sink for the real-browser Surface smoke page
# edit for: port, browser launch, static MIME types and log/screenshot persistence
import argparse
import base64
import json
import re
import threading
import webbrowser
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
LOGS = ROOT / "experiments" / "logs"
MAX_BODY = 32 * 1024 * 1024


def stamp():
	return datetime.now().strftime("%Y%m%d-%H%M%S-%f")


def safe_label(value, fallback):
	cleaned = re.sub(r"[\\/:*?\"<>|\x00-\x1f]+", "-", str(value or ""))
	cleaned = cleaned.lstrip(".").strip()[:80]
	return cleaned or fallback


class SurfaceHandler(SimpleHTTPRequestHandler):
	def __init__(self, *args, **kwargs):
		super().__init__(*args, directory=str(ROOT), **kwargs)

	def end_headers(self):
		self.send_header("Cross-Origin-Opener-Policy", "same-origin")
		self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
		self.send_header("Cache-Control", "no-store")
		super().end_headers()

	def do_GET(self):
		if urlparse(self.path).path == "/__evidence":
			self.send_error(405, "POST required")
			return
		super().do_GET()

	def do_HEAD(self):
		if urlparse(self.path).path == "/__evidence":
			self.send_error(405, "POST required")
			return
		super().do_HEAD()

	def do_POST(self):
		if urlparse(self.path).path != "/__evidence":
			self.send_error(404)
			return
		try:
			length = int(self.headers.get("Content-Length", "0"))
			if length <= 0 or length > MAX_BODY:
				self.send_error(413, "Invalid evidence size")
				return
			payload = json.loads(self.rfile.read(length))
			text = str(payload.get("text", ""))
			if not text:
				raise ValueError("empty log")
			base = "surface-smoke-" + stamp()
			LOGS.mkdir(parents=True, exist_ok=True)
			log_file = LOGS / (base + ".log")
			log_file.write_text(text.rstrip() + "\n", encoding="utf-8")
			frame_count = 0
			frames = payload.get("frames", [])
			if isinstance(frames, list) and frames:
				frame_dir = LOGS / base
				frame_dir.mkdir()
				used = set()
				for index, item in enumerate(frames[:32]):
					match = re.fullmatch(r"data:image/(png|webp);base64,([A-Za-z0-9+/=\s]+)", str(item.get("dataUrl", "")))
					if not match:
						continue
					ext = "." + match.group(1)
					name = safe_label(item.get("label"), "frame-" + str(index)) + ext
					while name in used:
						name = name[:-len(ext)] + "-" + str(frame_count + 2) + ext
					used.add(name)
					(frame_dir / name).write_bytes(base64.b64decode(match.group(2)))
					frame_count += 1
			result = {"ok": True, "file": str(log_file.relative_to(ROOT))}
			if frame_count:
				result.update(framesDir=str((LOGS / base).relative_to(ROOT)), frameCount=frame_count)
			body = json.dumps(result).encode("utf-8")
			self.send_response(200)
			self.send_header("Content-Type", "application/json")
			self.send_header("Content-Length", str(len(body)))
			self.end_headers()
			self.wfile.write(body)
			print("[evidence] " + result["file"] + (f" · {frame_count} screenshots" if frame_count else ""), flush=True)
		except Exception as error:
			body = json.dumps({"ok": False, "error": str(error)}).encode("utf-8")
			self.send_response(400)
			self.send_header("Content-Type", "application/json")
			self.send_header("Content-Length", str(len(body)))
			self.end_headers()
			self.wfile.write(body)


def main():
	parser = argparse.ArgumentParser(description="Run the real-browser Surface smoke page and save logs/screenshots.")
	parser.add_argument("--port", type=int, default=8000)
	parser.add_argument("--no-open", action="store_true", help="serve without opening the default browser")
	args = parser.parse_args()
	server = ThreadingHTTPServer(("127.0.0.1", args.port), SurfaceHandler)
	server.daemon_threads = True
	url = f"http://127.0.0.1:{args.port}/surface-smoke.html?run=all"
	print(f"dir: {ROOT}")
	print(f"server: {url}")
	print(f"logs: {LOGS}")
	print("The page saves its log and screenshots automatically. Stop with Ctrl+C.")
	if not args.no_open:
		threading.Timer(0.5, lambda: webbrowser.open(url)).start()
	try:
		server.serve_forever()
	except KeyboardInterrupt:
		print("\nstop...")
	finally:
		server.server_close()


if __name__ == "__main__":
	main()
