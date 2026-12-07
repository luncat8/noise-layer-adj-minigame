#!/usr/bin/env python3
# owns: Surface evidence server isolation headers and cross-origin write protection
# edit for: runner request validation
import base64
import importlib.util
import json
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path

spec = importlib.util.spec_from_file_location("surface_runner", Path(__file__).resolve().parents[1] / "run_surface-smoke.py")
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class RunnerTest(unittest.TestCase):
	@classmethod
	def setUpClass(cls):
		cls.server = ThreadingHTTPServer(("127.0.0.1", 0), runner.SurfaceHandler)
		cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
		cls.thread.start()

	@classmethod
	def tearDownClass(cls):
		cls.server.shutdown()
		cls.server.server_close()
		cls.thread.join()

	def request(self, method, path, body=None, headers=None):
		conn = HTTPConnection("127.0.0.1", self.server.server_port)
		conn.request(method, path, body, headers or {})
		response = conn.getresponse()
		status, fields, data = response.status, dict(response.getheaders()), response.read()
		conn.close()
		return status, fields, data

	def test_isolation_headers(self):
		status, headers, _ = self.request("GET", "/surface-smoke.html")
		self.assertEqual(status, 200)
		self.assertEqual(headers["Cross-Origin-Opener-Policy"], "same-origin")
		self.assertEqual(headers["Cross-Origin-Embedder-Policy"], "require-corp")

	def test_cross_origin_and_form_submissions_rejected(self):
		status, _, _ = self.request("POST", "/__evidence", "{}", {"Content-Type": "application/json", "Origin": "http://other.invalid"})
		self.assertEqual(status, 403)
		status, _, _ = self.request("POST", "/__evidence", "{}", {"Content-Type": "text/plain"})
		self.assertEqual(status, 415)

	def test_saved_log_matches_response_and_repeated_saves_are_unique(self):
		with tempfile.TemporaryDirectory(dir=runner.ROOT) as directory:
			previous = runner.LOGS
			runner.LOGS = Path(directory)
			try:
				image = base64.b64encode(b"image bytes").decode("ascii")
				body = json.dumps({"text": "env adapter=nvidia/ampere\nevidence file=old.log frames=3\n", "frames": [{"label": "bounce-on", "dataUrl": "data:image/png;base64," + image}]})
				status, _, data = self.request("POST", "/__evidence", body, {"Content-Type": "application/json"})
				self.assertEqual(status, 200)
				result = json.loads(data)
				log = runner.ROOT / result["file"]
				self.assertEqual(log.read_text(), result["text"])
				self.assertEqual(result["text"].count("evidence file="), 1)
				self.assertIn("evidence file=" + result["file"] + " frames=1\n", result["text"])
				self.assertEqual((log.parent / "bounce-on.png").read_bytes(), b"image bytes")
				status, _, data = self.request("POST", "/__evidence", body, {"Content-Type": "application/json"})
				self.assertEqual(status, 200)
				self.assertNotEqual(json.loads(data)["file"], result["file"])
			finally:
				runner.LOGS = previous


if __name__ == "__main__":
	unittest.main()
