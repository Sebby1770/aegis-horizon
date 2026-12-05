"""Serve the static studio with enough connection backlog for parallel module loads."""

import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class StudioServer(ThreadingHTTPServer):
    request_queue_size = 128


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int, nargs="?", default=4173)
    parser.add_argument("--bind", default="127.0.0.1")
    args = parser.parse_args()
    with StudioServer((args.bind, args.port), SimpleHTTPRequestHandler) as server:
        print(f"Serving Aegis Horizon at http://{args.bind}:{args.port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
