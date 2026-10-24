import mimetypes
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")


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


ThreadingHTTPServer(("", 1711), WikiHandler).serve_forever()