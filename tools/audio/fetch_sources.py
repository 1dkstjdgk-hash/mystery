"""Downloads the source recordings listed in sources.txt.    python fetch_sources.py SOURCE_DIR"""
import sys
import urllib.request
from pathlib import Path

target = Path(sys.argv[1])
lines = (Path(__file__).parent / 'sources.txt').read_text(encoding='utf-8').splitlines()
for line in filter(None, lines):
    name, url = line.split()
    path = target / name
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(url) as reply:
            path.write_bytes(reply.read())
print(len(lines), 'sources in', target)
