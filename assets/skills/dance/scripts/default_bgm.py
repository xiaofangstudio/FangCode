#!/usr/bin/env python3
"""Print the absolute path to the bundled music, fetching a missing copy from GitHub."""
import argparse
import hashlib
from pathlib import Path
import sys
from urllib.request import urlopen

NAME = "fearless-funk-slowed.mp3"
SIZE = 1_807_332
SHA256 = "0509fd78827724a0595fd99431038d023d9b72588f35fc571b78fce87e0e33b3"
REVISION = "3dd985bbd4295b258a067b39f4ca80ab6def46f7"
URL = f"https://raw.githubusercontent.com/vibe-motion/dance/{REVISION}/assets/{NAME}"


def verified(data):
    return len(data) == SIZE and hashlib.sha256(data).hexdigest() == SHA256


def resolve(project):
    bundled = Path(__file__).resolve().parents[1] / "assets" / NAME
    cached = project.resolve() / ".dance" / NAME
    for path in (bundled, cached):
        if path.is_file() and path.stat().st_size == SIZE and verified(path.read_bytes()):
            return path
    if cached.exists():
        raise ValueError(f"Unexpected file at {cached}. Choose a different working directory.")
    print("Fetching the default music from GitHub...", file=sys.stderr)
    with urlopen(URL, timeout=30) as response:
        data = response.read(SIZE + 1)
    if not verified(data):
        raise ValueError("The downloaded music failed its SHA-256 check.")
    cached.parent.mkdir(parents=True, exist_ok=True)
    with cached.open("xb") as out:
        out.write(data)
    return cached


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path, help="Film project directory for the fallback cache")
    try:
        print(resolve(parser.parse_args().project))
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
