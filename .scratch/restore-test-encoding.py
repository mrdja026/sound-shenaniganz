import pathlib
import subprocess

names = ['tempo-match', 'song-names', 'mix', 'key-matching', 'beat-alignment', 'analysis', 'export', 'alignment']
for name in names:
    path = f'tests/{name}.spec.ts'
    original = subprocess.check_output(['git', 'show', f'HEAD:{path}'])
    pathlib.Path(path).write_bytes(original.replace(b"page.locator('input[multiple]')", b"page.getByLabel('Add timeline stem files')"))
