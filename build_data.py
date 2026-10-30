#!/usr/bin/env python3
"""
Скрипт сборки данных для OMG SAMSA NOTE Wiki:
- Читает articles.json и articles/*.md
- Извлекает реальную историю коммитов из git log
- Генерирует history.json и data.js для мгновенной загрузки
"""

import glob
import json
import os
import subprocess


def generate():
    # 1. История из Git
    commits = []
    current = None
    try:
        output = subprocess.check_output(
            ["git", "log", "--name-only", "--pretty=format:COMMIT:%H|%an|%ad|%s", "--date=iso"],
            encoding='utf-8', errors='replace'
        )
        for line in output.splitlines():
            line = line.strip()
            if not line:
                continue
            if line.startswith("COMMIT:"):
                parts = line[len("COMMIT:"):].split("|", 3)
                current = {
                    "hash": parts[0][:7],
                    "author": parts[1],
                    "date": parts[2],
                    "message": parts[3].strip(),
                    "files": []
                }
                commits.append(current)
            elif current:
                current["files"].append(line)
    except Exception as e:
        print(f"Warning: git log failed ({e}), keeping existing history")

    # 2. Статьи
    with open("articles.json", "r", encoding="utf-8") as f:
        articles = json.load(f)

    history = {}
    for a in articles:
        aid = a["id"]
        afile = "articles/" + a["file"]
        a_commits = []
        for c in commits:
            if afile in c["files"]:
                a_commits.append({
                    "hash": c["hash"],
                    "author": c["author"],
                    "date": c["date"],
                    "message": c["message"]
                })
        if not a_commits:
            for c in commits:
                if "articles.json" in c["files"]:
                    a_commits.append({
                        "hash": c["hash"],
                        "author": c["author"],
                        "date": c["date"],
                        "message": c["message"]
                    })
        history[aid] = a_commits

    with open("history.json", "w", encoding="utf-8") as f:
        json.dump(history, f, ensure_ascii=False, indent=2)

    # 3. Тексты статей
    texts = {}
    for a in articles:
        path = os.path.join("articles", a["file"])
        if os.path.exists(path):
            with open(path, "r", encoding="utf-8") as f:
                texts[a["id"]] = f.read()

    # 4. Сборка data.js
    data_js = f"""/* Auto-generated initial data for instant zero-latency loading */
window.INITIAL_ARTICLES = {json.dumps(articles, ensure_ascii=False, indent=2)};
window.INITIAL_HISTORY = {json.dumps(history, ensure_ascii=False, indent=2)};
window.INITIAL_TEXTS = {json.dumps(texts, ensure_ascii=False, indent=2)};
"""

    with open("data.js", "w", encoding="utf-8") as f:
        f.write(data_js)

    print(f"Успешно сгенерированы data.js и history.json ({len(articles)} статей, {len(commits)} коммитов).")


if __name__ == "__main__":
    generate()
