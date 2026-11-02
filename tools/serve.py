"""Serves the web/ folder for local testing: python3 tools/serve.py [port]

Python's built-in `http.server` queues only five pending connections, and the
page loads its studios' modules and engines in parallel, so it can reset some of
them. This is the same server with a deeper queue.
"""
import functools
import http.server
import pathlib
import sys


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
web = pathlib.Path(__file__).resolve().parent.parent / "web"
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(web))
print(f"Darkroom at http://localhost:{port}")
Server(("127.0.0.1", port), handler).serve_forever()
