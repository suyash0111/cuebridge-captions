import queue
import threading

import av
import numpy as np
import pyaudiowpatch as pa


def devices():
    with pa.PyAudio() as audio:
        return {d["name"]: d["index"] for d in audio.get_loopback_device_info_generator()}


def listen(engine, device, language, stop, publish):
    """Capture the selected output, group speech on pauses, and keep latency bounded."""
    batches = queue.Queue(maxsize=2)
    failures = queue.Queue()

    def capture():
        try:
            with pa.PyAudio() as audio:
                info = audio.get_device_info_by_index(device)
                rate = int(info["defaultSampleRate"])
                channels = info["maxInputChannels"]
                resample = av.AudioResampler(format="flt", layout="mono", rate=16000)
                frames = max(1, rate // 10)
                with audio.open(format=pa.paFloat32, channels=channels, rate=rate,
                                input=True, input_device_index=device, frames_per_buffer=frames) as stream:
                    chunks = []
                    quiet = 0
                    samples = 0
                    publish("status", "Listening to the selected output")
                    while not stop.is_set():
                        raw = stream.read(frames, exception_on_overflow=False)
                        mono = np.frombuffer(raw, np.float32).reshape(-1, channels).mean(axis=1)
                        frame = av.AudioFrame.from_ndarray(mono[None, :], format="flt", layout="mono")
                        frame.sample_rate = rate
                        for part in resample.resample(frame):
                            chunk = part.to_ndarray().ravel()
                            silent = np.max(np.abs(chunk)) < 0.004
                            if silent and not chunks:
                                continue
                            chunks.append(chunk)
                            samples += len(chunk)
                            quiet = quiet + len(chunk) if silent else 0
                            if quiet >= 8000 or samples >= 96000:
                                if samples - quiet >= 3000:
                                    if batches.full():
                                        try:
                                            batches.get_nowait()
                                        except queue.Empty:
                                            pass
                                        publish("status", "Captioning fell behind. Resuming at the current audio.")
                                    batches.put_nowait(np.concatenate(chunks))
                                chunks, samples, quiet = [], 0, 0
        except Exception as error:
            failures.put(error)
            stop.set()

    thread = threading.Thread(target=capture, daemon=True)
    thread.start()
    try:
        while not stop.is_set():
            try:
                samples = batches.get(timeout=0.2)
            except queue.Empty:
                continue
            rows = list(engine.captions(samples, language, live=True))
            if rows and not stop.is_set():
                publish("caption", (" ".join(r[2] for r in rows), " ".join(r[3] for r in rows)))
    finally:
        stop.set()
        thread.join(timeout=3)
    if not failures.empty():
        raise failures.get()
