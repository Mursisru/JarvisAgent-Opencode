# Silero TTS v5_ru worker: loads the official model once, then synthesizes JSON-line requests.
# Usage: python silero_tts.py <model.pt>   (requests: {"id","text","speaker","outDir"}; replies on stdout)
import sys, os, json, time, wave, uuid, warnings

warnings.filterwarnings("ignore")
import numpy as np
import torch


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    model_path = sys.argv[1]
    torch.set_num_threads(max(1, min(12, (os.cpu_count() or 4))))
    model = torch.package.PackageImporter(model_path).load_pickle("tts_models", "model")
    model.to(torch.device("cpu"))
    emit({"ready": True})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = {}
        try:
            req = json.loads(line)
            text = str(req.get("text") or "").strip()
            speaker = str(req.get("speaker") or "aidar")
            out_dir = str(req.get("outDir") or ".")
            os.makedirs(out_dir, exist_ok=True)
            started = time.time()
            audio = model.apply_tts(text=text, speaker=speaker, sample_rate=48000)
            data = (audio.numpy() * 32767).astype(np.int16)
            path = os.path.join(out_dir, "tts-%d-%s.wav" % (int(time.time() * 1000), uuid.uuid4().hex[:6]))
            with wave.open(path, "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(48000)
                w.writeframes(data.tobytes())
            emit({"id": req.get("id"), "ok": True, "path": path, "ms": int((time.time() - started) * 1000)})
        except Exception as error:  # keep the worker alive on bad requests
            emit({"id": req.get("id"), "ok": False, "error": str(error)})


if __name__ == "__main__":
    main()
