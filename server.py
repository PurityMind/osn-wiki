import mimetypes
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/json", ".json")


class WikiHandler(SimpleHTTPRequestHandler):
    def guess_type(self, path):
        ctype = super().guess_type(path)

        # файлы без расширения (логи) — отдаём как текст
        if ctype == "application/octet-stream":
            return "text/plain; charset=utf-8"

        # любой текстовый файл — с явной кодировкой
        if ctype.startswith("text/") and "charset" not in ctype:
            return ctype + "; charset=utf-8"

        return ctype


class WikiServer(ThreadingHTTPServer):
    allow_reuse_address = True


if __name__ == "__main__":
    try:
        import build_data
        build_data.generate()
    except Exception as e:
        print(f"Notice: build_data skipped ({e})")

    print("Serving OMG SAMSA NOTE Wiki on http://localhost:1711 ...")
    WikiServer(("", 1711), WikiHandler).serve_forever()
