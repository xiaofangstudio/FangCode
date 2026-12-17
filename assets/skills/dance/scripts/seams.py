#!/usr/bin/env python3
"""Review cuts or build a chronological contact sheet.

Supply each incoming frame for seam checks, or use --board with any sample frames.
Frame indices start at zero. Requires FFmpeg and Pillow.
"""
import argparse
from pathlib import Path
import subprocess
import tempfile

from PIL import Image, ImageDraw


def extract(video, numbers, directory):
    select = "+".join(f"eq(n,{n})" for n in numbers)
    filters = f"select='{select}',scale=420:420:force_original_aspect_ratio=decrease"
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-i", str(video),
        "-map", "0:V:0", "-vf", filters, "-fps_mode", "passthrough",
        "-frames:v", str(len(numbers)), str(directory / "%06d.png")
    ], check=True)
    paths = sorted(directory.glob("*.png"))
    if len(paths) != len(numbers):
        raise ValueError(f"Could not read frame {numbers[len(paths)]}. Check the cut list.")
    frames = {}
    for number, path in zip(numbers, paths):
        with Image.open(path) as image:
            frames[number] = image.convert("RGB")
    return frames


def sheet(frames, cuts, overview=False):
    width, height = frames[cuts[0]].size
    gap, title = 8, 25
    columns = min(4, len(cuts)) if overview else 3
    rows = (len(cuts) + columns - 1) // columns if overview else len(cuts)
    board = Image.new("RGB", (columns * (width + gap) + gap, rows * (height + title) + gap),
                      "#141519")
    draw = ImageDraw.Draw(board)

    def place(index, label, image):
        row, col = divmod(index, columns)
        x, y = gap + col * (gap + width), row * (height + title)
        draw.text((x, y + 6), label, fill="#E4E5EC")
        board.paste(image, (x, y + title))

    for index, k in enumerate(cuts):
        if overview:
            place(index, f"FRAME   {k}", frames[k])
        else:
            before, after = frames[k - 1], frames[k]
            place(index * 3, f"OUT   {k - 1}", before)
            place(index * 3 + 1, "OVERLAY   50%", Image.blend(before, after, .5))
            place(index * 3 + 2, f"IN   {k}", after)
    return board


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("cuts", type=int, metavar="FRAME", nargs="+")
    parser.add_argument("-o", "--output", type=Path, required=True, metavar="SHEET.png")
    parser.add_argument("--board", action="store_true",
                        help="Show selected frames in a grid for a scene variety check")
    args = parser.parse_args()
    cuts = sorted(set(args.cuts))
    if cuts[0] < 0:
        parser.error("Frame numbers must be nonnegative.")
    if not args.board and cuts[0] < 1:
        parser.error("Each incoming frame must have a preceding frame.")
    if args.output.suffix.lower() != ".png" or args.output.resolve() == args.video.resolve():
        parser.error("Provide a separate PNG output path.")
    numbers = cuts if args.board else sorted({n for k in cuts for n in (k - 1, k)})
    try:
        with tempfile.TemporaryDirectory() as tmp:
            frames = extract(args.video, numbers, Path(tmp))
        sheet(frames, cuts, args.board).save(args.output)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
