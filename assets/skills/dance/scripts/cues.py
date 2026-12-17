#!/usr/bin/env python3
"""Find candidate animation accents in a clip. Requires NumPy and ffmpeg.

Event seconds and zero-based frames start at the trim. Strength is measured
above a local baseline, relative to the strongest attack. Band describes
the attack spectrum. Energy values are RMS dBFS in consecutive bins.
Grid regularity is normalized correlation across four beat lags. Higher
values indicate a steadier pulse. Phase estimates a pulse offset in seconds.
A null grid or phase indicates weak or ambiguous evidence.
"""
import argparse
import json
import math
from pathlib import Path
import subprocess
import sys

import numpy as np

RATE, HOP, SIZE = 24000, 120, 1024
HZ = RATE // HOP  # 5 ms steps


def decode(args):
    cmd = ["ffmpeg", "-v", "error", "-nostdin", "-i", args.input,
           "-map", "0:a:0", "-ss", str(args.start)]
    if args.duration is not None:
        cmd += ["-t", str(args.duration)]
    cmd += ["-ac", "1", "-ar", str(RATE), "-f", "f32le", "pipe:1"]
    samples = np.frombuffer(subprocess.check_output(cmd), dtype="<f4")
    if not len(samples) or not np.isfinite(samples).all():
        raise ValueError("No usable audio in the selected interval.")
    return samples


def windows(x, width):
    return np.lib.stride_tricks.sliding_window_view(x, width)


def attacks(x):
    # Preserve attacks at time zero. Reflect at the end to reduce edge effects.
    half = SIZE // 2
    padded = np.pad(x, (0, half - 1), mode="reflect")
    blocks = windows(np.pad(padded, (half + 2 * HOP, 0)), SIZE)[::HOP]
    taper = np.hanning(SIZE).astype(np.float32)
    edges = np.searchsorted(np.fft.rfftfreq(SIZE, 1 / RATE), [180, 2000])
    flux = np.zeros((len(blocks) - 2, 3))
    for i in range(0, len(blocks) - 2, 1024):
        mag = np.abs(np.fft.rfft(blocks[i:i + 1026] * taper, axis=1))
        rise = np.maximum(mag[2:] - mag[:-2], 0)
        for k, band in enumerate(np.split(rise, edges, axis=1)):
            flux[i:i + len(band), k] = np.linalg.norm(band, axis=1)
    # Give sharp high-frequency attacks a little more weight than bass motion.
    flux *= [0.9, 1, 1.5]
    score = np.linalg.norm(flux, axis=1)
    padded_score = np.pad(score, 32, constant_values=(0, score[-1]))
    baseline = np.median(windows(padded_score, 65), axis=1)
    novelty = np.maximum(score - baseline, 0)
    # Suppress weak fluctuations and duplicate peaks within 90 ms.
    floor = max(1e-5, 12 * np.sqrt(np.mean(x**2)),
                .24 * np.percentile(novelty, 99.95), .12 * novelty.max(),
                5 * np.median(np.abs(score - baseline)))
    local_max = windows(np.pad(novelty, 18), 37).max(axis=1)
    peaks = np.flatnonzero((novelty > floor) & (novelty == local_max))
    return novelty, flux, peaks


def estimate_grid(novelty, peaks):
    if len(peaks) < 6 or len(novelty) < 3 * HZ:
        return None
    # Favor a repeating pulse over a single strong syncopated interval.
    curve = np.convolve(novelty, np.hanning(13), "same")
    spectrum = np.fft.rfft(curve - curve.mean(), n=2 * len(curve))
    corr = np.fft.irfft(abs(spectrum)**2)[:len(curve)]
    corr /= max(corr[0], 1e-12)
    lags = np.arange(math.ceil(60 * HZ / 180), 60 * HZ / 70, .05)
    score = np.mean([np.interp(lags * m, np.arange(len(corr)), corr, right=0)
                     for m in range(1, 5)], axis=0)
    best = score.argmax()
    if score[best] < .15:
        return None
    period = lags[best] / HZ
    # Fold attack energy over one pulse. Omit phase when competing offsets tie.
    bins = round(period * HZ)
    ix = np.rint(peaks / HZ / period * bins).astype(int) % bins
    hist = np.bincount(ix, weights=novelty[peaks]**2, minlength=bins)
    votes = np.convolve(np.pad(hist, 10, mode="wrap"), np.hanning(21), "valid")
    top = int(votes.argmax())
    rival = np.roll(votes, -top)[12:-12].max()
    phase = round(top * period / bins, 4) if rival < .7 * votes[top] else None
    return {"bpm": round(60 / period, 2), "regularity": round(float(score[best]), 2),
            "phase_s": phase}


def analyze(x, args):
    duration = len(x) / RATE
    count = math.ceil(len(x) * args.fps / RATE)
    novelty, flux, peaks = attacks(x)
    events = {}
    strongest = novelty.max()
    for i in peaks:
        t = int(i) / HZ
        frame = min(count - 1, math.floor(int(i) * args.fps / HZ + .5))
        band = flux[i]
        label = ("full" if band.min() > .5 * band.max()
                 else ("bass", "mid", "high")[band.argmax()])
        strength = round(float(novelty[i] / strongest), 3)
        if frame not in events or strength > events[frame]["strength"]:
            events[frame] = dict(s=t, frame=frame, strength=strength, band=label)
    energy = []
    for start in range(0, len(x), RATE // 2):
        block = x[start:start + RATE // 2]
        energy.append(round(10 * math.log10(max(1e-10, float(np.mean(block**2)))), 1))
    return dict(start_s=args.start, duration_s=round(duration, 6), fps=args.fps,
                frames=count, grid=estimate_grid(novelty, peaks),
                energy_step_s=.5, rms_dbfs=energy, events=list(events.values()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", metavar="INPUT")
    parser.add_argument("--start", type=float, default=0, metavar="SECONDS")
    parser.add_argument("--duration", type=float, metavar="SECONDS")
    parser.add_argument("--fps", type=float, default=60, help="Output frame rate (default 60)")
    parser.add_argument("-o", "--output", type=Path, metavar="FILE")
    args = parser.parse_args()
    if not math.isfinite(args.start) or args.start < 0:
        parser.error("--start must be finite and nonnegative.")
    for key in ("duration", "fps"):
        val = getattr(args, key)
        if val is not None and (not math.isfinite(val) or val <= 0):
            parser.error(f"--{key} must be finite and positive.")
    try:
        if args.output and args.output.resolve() == Path(args.input).resolve():
            parser.error("Input and output must be different files.")
        data = analyze(decode(args), args)
        result = json.dumps(data, allow_nan=False, separators=(",", ":")) + "\n"
        if args.output:
            args.output.write_text(result, encoding="utf-8")
        else:
            sys.stdout.write(result)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
