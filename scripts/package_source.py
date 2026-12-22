#!/usr/bin/env python3
"""Package readable release sources without build output or local state."""
import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output-dir', type=Path, default=ROOT / 'dist')
args = parser.parse_args()
version = json.loads((ROOT / 'firefox/manifest.json').read_text())['version']
files = {Path(name) for name in ['.gitignore', 'LICENSE', 'README.md', 'SOURCE_BUILD.md', 'package.json', 'package-lock.json']}
for directory in ['firefox', 'docs', 'scripts']:
    for path in (ROOT / directory).rglob('*'):
        if path.is_file() and '__pycache__' not in path.parts and path.suffix not in {'.pyc', '.swp'}:
            files.add(path.relative_to(ROOT))
output = args.output_dir / f'openkylin-browser-ai-{version}-source.zip'
output.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(output, 'w', ZIP_DEFLATED) as archive:
    for name in sorted(files):
        archive.write(ROOT / name, name.as_posix())
digest = hashlib.sha256(output.read_bytes()).hexdigest()
output.with_suffix('.zip.sha256').write_text(f'{digest}  {output.name}\n')
print(f'{output}\n{len(files)} files; SHA256 {digest}')
