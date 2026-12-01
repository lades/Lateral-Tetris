"""Packs the app without Node.js: dist/<id>.tgz holding the <id>/ folder (appmeta, scripts, sounds).

    python3 tools/pack.py            # dist/com.canett.lateral.tgz (English settings) and -fr.tgz (French settings)

`busy-cli build` makes the same package from src/ (the catalog builds it that way); this script is for a quick
install, and for the French settings. A gzipped tar of the folder named after the manifest's id, plain ustar
entries with ASCII names; src/main.js becomes scripts/main.js, as busy-cli does.
"""
import io, json, os, tarfile, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'src')
DIST = os.path.join(ROOT, 'dist')


def files():
    for top in ('appmeta', 'sounds'):
        for dirpath, _, names in sorted(os.walk(os.path.join(SRC, top))):
            for name in sorted(names):
                path = os.path.join(dirpath, name)
                yield os.path.relpath(path, SRC).replace(os.sep, '/'), open(path, 'rb').read()
    yield 'scripts/main.js', open(os.path.join(SRC, 'main.js'), 'rb').read()


def pack(suffix='', locale=None):
    manifest = json.load(open(os.path.join(SRC, 'appmeta/manifest.json')))
    app_id = manifest['id']
    replace = {}
    if locale:
        loc = json.load(open(os.path.join(ROOT, 'locales', f'{locale}.json'), encoding='utf-8'))
        manifest['description'] = loc['description']
        replace['appmeta/manifest.json'] = json.dumps(manifest, indent=2, ensure_ascii=False).encode() + b'\n'
        replace['appmeta/settings.json'] = json.dumps(loc['settings'], indent=2, ensure_ascii=False).encode() + b'\n'
    os.makedirs(DIST, exist_ok=True)
    out = os.path.join(DIST, f'{app_id}{suffix}.tgz')
    mtime = int(time.time())
    with tarfile.open(out, 'w:gz', format=tarfile.USTAR_FORMAT) as tar:
        made = set()
        for rel, data in files():
            data = replace.get(rel, data)
            parts = f'{app_id}/{rel}'.split('/')
            for i in range(1, len(parts)):
                d = '/'.join(parts[:i])
                if d not in made:
                    info = tarfile.TarInfo(d)
                    info.type, info.mode, info.mtime = tarfile.DIRTYPE, 0o755, mtime
                    tar.addfile(info)
                    made.add(d)
            info = tarfile.TarInfo('/'.join(parts))
            info.size, info.mode, info.mtime = len(data), 0o644, mtime
            tar.addfile(info, io.BytesIO(data))
    print(f'{os.path.relpath(out, ROOT)}: {os.path.getsize(out) / 1024:.0f} KiB')
    return out


if __name__ == '__main__':
    pack()
    pack('-fr', 'fr')
