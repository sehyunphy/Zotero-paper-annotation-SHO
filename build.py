#!/usr/bin/env python3
"""Build the Zotero installer.

    python3 build.py   ->  dist/Zotero-paper-annotation-SHO-<version>.xpi
                           dist/Zotero-paper-annotation-SHO.xpi (same file, stable name)
"""
import hashlib, json, pathlib, shutil, zipfile

root = pathlib.Path(__file__).resolve().parent
version = json.loads((root / 'manifest.json').read_text())['version']
files = ['manifest.json', 'bootstrap.js', 'src/core.js', 'src/app.js']
out = root / 'dist' / f'Zotero-paper-annotation-SHO-{version}.xpi'
out.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in files:
        info = zipfile.ZipInfo(f, date_time=(2026, 1, 1, 0, 0, 0))  # fixed time: reproducible output
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o644 << 16
        z.writestr(info, (root / f).read_bytes())
shutil.copyfile(out, root / 'dist' / 'Zotero-paper-annotation-SHO.xpi')
print(out)
print('sha256:' + hashlib.sha256(out.read_bytes()).hexdigest())
