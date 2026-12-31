"""Ensure the APK contains exactly the local web assets and the intended launcher."""
from pathlib import Path
import subprocess
import sys
from zipfile import ZipFile

from xml.etree import ElementTree
apk, aapt = sys.argv[1:3]
application_id = sys.argv[3] if len(sys.argv)>3 else "cn.dsh.gallery.preview"
manifest = ElementTree.parse("AndroidManifest.xml").getroot()
code,version_name = [manifest.attrib["{http://schemas.android.com/apk/res/android}version"+key] for key in ["Code","Name"]]
with ZipFile(apk) as archive:
    assert archive.testzip() is None
    assert "classes.dex" in archive.namelist()
    for name in archive.namelist():
        assert not name.startswith(("test/", "build/"))
        assert not name.endswith((".jks", ".key", ".pem", ".java", ".mjs"))
    for asset in Path("assets").iterdir():
        assert archive.read(str(asset)) == asset.read_bytes(), asset
    assert archive.read("assets/gallery.LICENSE") == Path("../LICENSE").read_bytes()
text = subprocess.check_output([aapt,"dump","badging",apk],text=True)
assert "launchable-activity: name='cn.dsh.gallery.MainActivity'" in text
assert f"versionCode='{code}'" in text and f"versionName='{version_name}'" in text
assert f"package: name='{application_id}'" in text
assert "application-label:'Dshgallery'" in text
assert "sdkVersion:'29'" in text and "targetSdkVersion:'35'" in text
assert [x for x in text.splitlines() if x.startswith("uses-permission:")] == [
    "uses-permission: name='android.permission.INTERNET'",
    "uses-permission: name='android.permission.ACCESS_NETWORK_STATE'",
    "uses-permission: name='android.permission.RECEIVE_BOOT_COMPLETED'",
    "uses-permission: name='android.permission.POST_NOTIFICATIONS'",
    "uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'",
    "uses-permission: name='android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION'"
]
print("PASS APK archive, launcher, SDK, permission, bundled assets and license")
