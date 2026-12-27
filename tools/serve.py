"""Serve the static studio with enough connection backlog for parallel module loads."""

import argparse
from pathlib import Path
import re
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


ROOT = Path(__file__).resolve().parents[1]
PUBLIC_FILES = {"/index.html", "/studio.html", "/review.html", "/examples/release-brief.pdf",
                "/examples/walkthrough.mp4", "/examples/briefing.mp4", "/examples/command-center.html",
                "/examples/decision-report.html", "/examples/review-agenda.html", "/examples/review-meeting.pdf",
                "/examples/portfolio-brief.pdf", "/examples/command-tour.mp4", "/examples/decision-meeting.pdf",
                "/examples/aegis-horizon.html", "/managed/client.css", "/managed/client.js"}
PUBLIC_TYPES = {"src": {".css", ".js"}, "assets": {".svg", ".png", ".woff2"}, "examples": {".json"}}


def public_file(path):
    """Both servers publish the same application files, without exposing private server state."""
    if path == "/":
        path = "/index.html"
    if path not in PUBLIC_FILES:
        match = re.fullmatch(r"/([a-z]+)/([a-zA-Z0-9_][a-zA-Z0-9_.-]*)", path)
        if not match or Path(match[2]).suffix not in PUBLIC_TYPES.get(match[1], ()):
            return None
    target = ROOT / path[1:]
    if target.resolve() != target or not target.is_file():
        return None
    return target


class StudioFiles(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_head(self):
        if not public_file(self.path.split("?", 1)[0]):
            self.send_error(404)
            return None
        return super().send_head()


class StudioServer(ThreadingHTTPServer):
    request_queue_size = 128


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int, nargs="?", default=4173)
    parser.add_argument("--bind", default="127.0.0.1")
    args = parser.parse_args()
    with StudioServer((args.bind, args.port), StudioFiles) as server:
        print(f"Serving Aegis Horizon at http://{args.bind}:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
