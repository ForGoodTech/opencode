#!/opt/speech/bin/python3
"""Local CPU speech synthesis, accepting a text file or stdin and writing a WAV."""
import argparse
import os
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np
import onnxruntime as ort
from kokoro_onnx import Kokoro


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--input", type=Path)
    parser.add_argument("--voice", default="af_heart")
    parser.add_argument("--lang", default="en-us")
    parser.add_argument("--speed", type=float, default=1.0)
    args = parser.parse_args()
    text = (args.input.read_text(encoding="utf-8") if args.input else sys.stdin.read()).strip()
    if not text or not 0.5 <= args.speed <= 2:
        parser.error("Supply text and a speed between 0.5 and 2")
    models = Path(__file__).resolve().parent
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    session = ort.InferenceSession(str(models / "kokoro-v1.0.int8.onnx"), opts,
                                   providers=["CPUExecutionProvider"])
    # Phonemizer loads a private copy of libespeak-ng. Docker mounts
    # /tmp noexec, so let it create its temporary directory on the
    # project's writable home volume. Only this helper changes temp roots.
    if os.statvfs(tempfile.gettempdir()).f_flag & os.ST_NOEXEC:
        tempfile.tempdir = str(Path.home())
    engine = Kokoro.from_session(session, str(models / "voices-v1.0.bin"))
    samples, rate = engine.create(text, voice=args.voice, lang=args.lang, speed=args.speed)
    if rate != 24000 or not samples.size or not np.isfinite(samples).all() or np.max(abs(samples)) < 0.01:
        raise ValueError("Invalid speech output")
    with wave.open(str(args.output), "wb") as output:
        output.setparams((1, 2, rate, 0, "NONE", ""))
        output.writeframes((samples.clip(-1, 1) * 32767).astype("<i2").tobytes())


if __name__ == "__main__":
    main()
