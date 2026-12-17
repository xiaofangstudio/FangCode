#!/bin/sh
# Install the live renderer dependencies. Image generation uses FangCode's image models (image_generate) or IMAGE_API_* env vars.
set -eu
skill="$(cd "$(dirname "$0")" && pwd -P)"
rt="$skill/.runtime"
mkdir -p "$rt"
py="$rt/venv/bin/python"
if command -v uv >/dev/null 2>&1; then
    [ -x "$py" ] || uv venv --python '>=3.10' "$rt/venv"
    install_packages() { uv pip install --python "$py" "$@"; }
else
    [ -x "$py" ] || python3 -m venv "$rt/venv"
    install_packages() { "$py" -m pip install "$@"; }
fi
"$py" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else "Python 3.10+ required")'
install_packages numpy pillow opencv-python-headless
if ! command -v ffmpeg >/dev/null || ! ffmpeg -hide_banner -encoders 2>/dev/null | grep -q ' libx264 '; then
    echo "Install FFmpeg with libx264 for MP4 encoding." >&2
    exit 1
fi
echo "Ready. Python: $py"
echo "Image generation: configure a transparent-image model in FangCode (Models -> 生图模型), or set IMAGE_API_PROTOCOL / IMAGE_API_BASE_URL / IMAGE_API_KEY / IMAGE_API_MODEL."