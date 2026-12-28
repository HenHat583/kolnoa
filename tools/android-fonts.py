"""Static Google Sans TTFs for the Android app (Compose needs TTF/OTF; the desktop uses the same family from @fontsource-variable/google-sans).

Instantiates the variable font's Latin, Latin-ext and Hebrew subsets at the weights the app uses and merges them into one file
per weight, so Hebrew titles render in it too. Needs fontTools + brotli:  python tools/android-fonts.py
"""
import os
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.merge import Merger

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'node_modules', '@fontsource-variable', 'google-sans', 'files')
OUT = os.path.join(ROOT, 'android-native', 'app', 'src', 'main', 'res', 'font')
TMP = os.path.join(ROOT, 'build', 'fonts')
os.makedirs(OUT, exist_ok=True)
os.makedirs(TMP, exist_ok=True)

for name, wght in [('regular', 400), ('medium', 500), ('semibold', 600), ('bold', 700)]:
    parts = []
    for subset in ['latin', 'latin-ext', 'hebrew']:
        f = TTFont(os.path.join(SRC, f'google-sans-{subset}-wght-normal.woff2'))
        f = instancer.instantiateVariableFont(f, {'wght': wght})
        f.flavor = None
        p = os.path.join(TMP, f'{subset}-{wght}.ttf')
        f.save(p)
        parts.append(p)
    merged = Merger().merge(parts)
    dest = os.path.join(OUT, f'google_sans_{name}.ttf')
    merged.save(dest)
    print(dest, os.path.getsize(dest) // 1024, 'KB')
