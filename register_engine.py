"""Register the local caption engine for this unpacked extension and Windows user."""
import hashlib
import io
import json
from pathlib import Path
import winreg
import zipfile

from pip._vendor.distlib.resources import finder

root = Path(__file__).resolve().parent
folder = root / "Player Extension"
digest = hashlib.sha256(str(folder).encode("utf-16-le")).hexdigest()[:32]
extension_id = "".join(chr(97 + int(n, 16)) for n in digest)
name = "local.cuebridge.caption_engine"
manifest = root / "native-engine.json"
launcher = root / "Caption Engine.exe"
python = root / "runtime" / "Scripts" / "python.exe"

# Use the same Windows console launcher used by Python package entry points.
script = """from pathlib import Path
import runpy, sys
folder = Path(sys.argv[0]).resolve().parent
sys.path.insert(0, str(folder))
runpy.run_path(str(folder / 'native_engine.py'), run_name='__main__')
"""
archive = io.BytesIO()
with zipfile.ZipFile(archive, "w") as bundle:
    bundle.writestr("__main__.py", script)
binary = finder("pip._vendor.distlib").find("t64.exe").bytes
launcher.write_bytes(binary + f'#!"{python}"\n'.encode("utf-8") + archive.getvalue())
manifest.write_text(json.dumps({
    "name": name,
    "description": "Private CueBridge subtitle processing",
    "path": str(launcher),
    "type": "stdio",
    "allowed_origins": [f"chrome-extension://{extension_id}/"],
}, indent=2), "utf-8")
for browser in (r"Google\Chrome", r"Microsoft\Edge", r"BraveSoftware\Brave-Browser"):
    key = fr"Software\{browser}\NativeMessagingHosts\{name}"
    with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, key, 0, winreg.KEY_SET_VALUE) as handle:
        winreg.SetValueEx(handle, "", 0, winreg.REG_SZ, str(manifest))
print("Registered the caption engine for extension", extension_id)
