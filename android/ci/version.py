"""Emit the only accepted Android release number from the manifest."""
from pathlib import Path
from xml.etree import ElementTree
import re

root = Path(__file__).resolve().parents[1]
manifest = ElementTree.parse(root / "AndroidManifest.xml").getroot()
code = manifest.attrib["{http://schemas.android.com/apk/res/android}versionCode"]
if not re.fullmatch("[1-9][0-9]{0,9}", code) or not 50109 < int(code) <= 2100000000:
    raise SystemExit("Invalid Android code")
notes = (root / "releases" / (code + ".md")).read_text(encoding="utf8").strip()
if not 1 <= len(notes.encode("utf-16-le")) // 2 <= 450:
    raise SystemExit("Release notes must fit the in-app 450-character limit")
if '["' + code + '","本次更新"' not in (root / "assets/app.js").read_text(encoding="utf8"):
    raise SystemExit("Update the offline changelog")
print(code)
