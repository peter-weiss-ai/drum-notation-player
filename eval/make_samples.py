#!/usr/bin/env python3
"""Writes eval/samples.json: the snare and hi-hat recordings from sounds/ that the evaluation mixes,
as 16-bit mono PCM at 22,050 Hz in base64.

Each recording is trimmed to start at its attack and keep 0.2 s, with a 40 ms fade at the end, and
scaled to a peak of 1 (the page's kit scales every recording by its peak too). Decoding the .m4a
files needs macOS's afconvert; the JSON it writes is committed, so the tests need nothing but JS.

    python3 eval/make_samples.py      (from the repository root)
"""
import base64
import json
import os
import struct
import subprocess
import tempfile

NAMES = ["sn_v3_rr1", "sn_v5_rr1", "sn_v7_rr1", "sn_v9_rr1", "hh_v2_rr1", "hh_v3_rr1", "hh_v4_rr1"]
RATE = 22050
KEEP = 0.2      # seconds kept after the attack
FADE = 0.04     # seconds of fade-out at the end


def read_wav(path):
    data = open(path, "rb").read()
    i = 12
    while i + 8 <= len(data):
        cid = data[i:i + 4]
        size = struct.unpack("<I", data[i + 4:i + 8])[0]
        if cid == b"data":
            n = size // 2
            return list(struct.unpack("<%dh" % n, data[i + 8:i + 8 + 2 * n]))
        i += 8 + size + (size & 1)
    raise ValueError("no data chunk in " + path)


def main():
    out = {"rate": RATE, "samples": {}}
    with tempfile.TemporaryDirectory() as tmp:
        for name in NAMES:
            wav = os.path.join(tmp, name + ".wav")
            subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@%d" % RATE, "-c", "1",
                            os.path.join("sounds", name + ".m4a"), wav], check=True)
            pcm = read_wav(wav)
            peak = max(abs(x) for x in pcm) or 1
            start = next(i for i, x in enumerate(pcm) if abs(x) > 0.03 * peak)
            start = max(0, start - int(0.001 * RATE))
            keep = pcm[start:start + int(KEEP * RATE)]
            fade = int(FADE * RATE)
            scaled = []
            for i, x in enumerate(keep):
                g = min(1.0, (len(keep) - i) / fade)
                scaled.append(max(-32767, min(32767, int(round(x / peak * 32767 * g)))))
            raw = struct.pack("<%dh" % len(scaled), *scaled)
            out["samples"][name] = base64.b64encode(raw).decode("ascii")
    with open(os.path.join("eval", "samples.json"), "w") as f:
        json.dump(out, f, separators=(",", ":"))
        f.write("\n")
    print("wrote eval/samples.json (%d bytes)" % os.path.getsize(os.path.join("eval", "samples.json")))


if __name__ == "__main__":
    main()
