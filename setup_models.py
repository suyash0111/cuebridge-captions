"""Fetch the public speech and translation models needed for offline use."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen
import shutil

ROOT = Path(__file__).resolve().parent / "models"
SPEECH_FILES = ("model.bin", "tokenizer.json", "vocabulary.txt", "config.json")


def download(url, path):
    with urlopen(url, timeout=90) as response, path.open("wb") as output:
        shutil.copyfileobj(response, output)


def prepare(name):
    destination = ROOT / name
    if (destination / "ready").exists():
        return
    print("Preparing", name, flush=True)
    ROOT.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=ROOT) as scratch:
        scratch = Path(scratch)
        staged = scratch / "staged"
        staged.mkdir()
        if name == "speech":
            repo = "Systran/faster-whisper-base/resolve/ebe41f7"
            files = SPEECH_FILES
        else:
            revision = {"en_de": "e0735be", "de_en": "2208937"}[name]
            repo = f"Sams200/opus-mt-{name.replace('_', '-')}/resolve/{revision}"
            files = ("model.bin", "source.spm", "target.spm", "shared_vocabulary.json", "config.json", "README.md")
        for filename in files:
            download(f"https://huggingface.co/{repo}/{filename}", staged / filename)
        (staged / "ready").touch()
        if not destination.exists():
            staged.rename(destination)
        elif not (destination / "ready").exists():
            raise RuntimeError(f"Model folder needs repair: {destination}")


if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(prepare, ("speech", "en_de", "de_en")))
