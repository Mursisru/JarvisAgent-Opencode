#!/usr/bin/env python3
"""Jarvis wake-word daemon: local Vosk keyword spotting + command recording + global hotkeys.

Runs while OpenCode Desktop is open (managed by the Jarvis server plugin). Audio is processed
only in memory (ffmpeg dshow -> 16 kHz PCM -> Vosk); before a trigger nothing leaves the machine
and nothing is written to disk. Events are JSON lines on stdout:

  {"type":"status","seq":N,"state":"loading|ready|capturing|capture-restart|error|..."}
  {"type":"wake","seq":N,"text":"...","via":"word|ptt"}       wake word heard / PTT pressed
  {"type":"stop","seq":N,"word":"стоп","text":"...","via":"word|wake|hotkey"}
  {"type":"command","seq":N,"audio":"<base64 wav>","durationMs":N,"via":"word|ptt"}
  {"type":"hotkey","seq":N,"action":"ptt|stop"}

Flow: wake word -> wake event (GUI ticks/stops speech) -> daemon keeps recording from a 1.5 s
pre-roll ring buffer until 600 ms of silence (VAD by RMS) -> command event with WAV -> server
transcribes with whisper. Stop words ("Джарвис, стоп", "стоп", "хватит", ...) are recognized by
Vosk and emitted as stop events immediately, aborting the command capture.

Free Vosk recognition is used instead of grammar mode: grammar produced false "джарвис" hits on
ordinary Russian speech (e.g. "какая сегодня погода"). Benchmarks: model load ~0.9 s, ~4.8% of
one core while decoding speech, 0 false positives on 15 negative test phrases.
"""
import argparse
import base64
import ctypes
import io
import json
import os
import re
import socket
import struct
import subprocess
import sys
import threading
import time
import wave
from collections import deque

SINGLETON_PORT = 47831
BOOT_ID = "%d-%d" % (os.getpid(), int(time.time() * 1000))
CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
PREROLL_SECONDS = 1.5
SILENCE_SECONDS = 0.6
MAX_COMMAND_SECONDS = 14.0
NO_VOICE_ABORT_SECONDS = 8.0

DEFAULT_WAKE_PHRASES = [["джарвис"], ["джарвиз"], ["джарвисс"], ["jarvis"]]
WAKE_PHRASES = [list(p) for p in DEFAULT_WAKE_PHRASES]
WAKE_WORD_FILE = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Jarvis", "wake", "wake-word")
STOP_WORDS = {
    "стоп",
    "остановись",
    "останови",
    "остановить",
    "хватит",
    "отмена",
    "отмени",
    "прекрати",
    "перестань",
    "замолчи",
    "помолчи",
    "прерви",
    "прервись",
}


def norm_words(text):
    """Lowercase, ё -> е, split into letter/digit words."""
    value = str(text or "").lower().replace("ё", "е")
    value = re.sub(r"[^\w]+", " ", value, flags=re.UNICODE)
    return [w for w in value.split() if w]


def set_wake_phrases(text):
    """Custom wake phrase (1-2 words); empty/«джарвис» keeps the built-in variants."""
    global WAKE_PHRASES
    words = norm_words(text)[:2]
    if not words or words == ["джарвис"]:
        WAKE_PHRASES = [list(p) for p in DEFAULT_WAKE_PHRASES]
        return
    WAKE_PHRASES = [words]


def rms_int16(chunk):
    count = len(chunk) // 2
    if count <= 0:
        return 0.0
    samples = struct.unpack("<%dh" % count, chunk[: count * 2])
    total = 0
    for s in samples:
        total += s * s
    return (total / count) ** 0.5


def wav_base64(pcm):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(pcm)
    return base64.b64encode(buf.getvalue()).decode("ascii")


class Detector:
    """Per-utterance keyword detector with debounce: one event per phrase (or per 2.2 s of
    continuous speech) and wake->stop promotion when the tail gets a stop word ("джарвис стоп")."""

    def __init__(self):
        self.emitted = None
        self.stop_sent = False
        self.emitted_at = 0.0
        self.word_mtime = None
        self.word_checked = 0.0

    def reset(self):
        self.emitted = None
        self.stop_sent = False

    def refresh_wake_word(self, now=None):
        """Re-read the custom wake phrase file at most every 1.5 s (hot reload, no restart)."""
        now = time.time() if now is None else now
        if now - self.word_checked < 1.5:
            return
        self.word_checked = now
        try:
            mtime = os.path.getmtime(WAKE_WORD_FILE) if WAKE_WORD_FILE else 0.0
        except OSError:
            mtime = 0.0
        if mtime == self.word_mtime:
            return
        self.word_mtime = mtime
        text = ""
        if mtime:
            try:
                with open(WAKE_WORD_FILE, "r", encoding="utf-8") as fh:
                    text = fh.read(80)
            except OSError:
                text = ""
        set_wake_phrases(text)

    def feed(self, text, now=None):
        now = time.time() if now is None else now
        self.refresh_wake_word(now)
        words = norm_words(text)
        if not words:
            return None
        if self.emitted and now - self.emitted_at > 2.2:
            self.emitted = None
            self.stop_sent = False
        # The wake phrase only counts at the start of a phrase (allow a leading "эй"/"окей"),
        # otherwise mentions like "это проверка джарвиса" would retrigger Jarvis mid-speech.
        wake_idx = None
        wake_len = 0
        for i in range(min(2, len(words))):
            for phrase in WAKE_PHRASES:
                if phrase and words[i : i + len(phrase)] == phrase:
                    wake_idx = i
                    wake_len = len(phrase)
                    break
            if wake_idx is not None:
                break
        tail = words[wake_idx + wake_len :] if wake_idx is not None else []
        stop_word = next((w for w in (tail if wake_idx is not None else words) if w in STOP_WORDS), None)
        if wake_idx is not None:
            if self.emitted == "stop":
                return None
            if self.emitted == "wake":
                # The same phrase grew to "джарвис ... стоп": promote to a stop event once.
                if stop_word and not self.stop_sent:
                    self.emitted = "stop"
                    self.stop_sent = True
                    self.emitted_at = now
                    return {"type": "stop", "word": stop_word, "text": " ".join(words), "via": "wake"}
                return None
            self.emitted = "wake"
            self.stop_sent = False
            self.emitted_at = now
            if stop_word:
                self.emitted = "stop"
                self.stop_sent = True
                return {"type": "stop", "word": stop_word, "text": " ".join(words), "via": "wake"}
            return {"type": "wake", "text": " ".join(words), "via": "word"}
        if self.emitted:
            return None
        if stop_word:
            self.emitted = "stop"
            self.stop_sent = True
            self.emitted_at = now
            return {"type": "stop", "word": stop_word, "text": " ".join(words), "via": "word"}
        return None


class Processor:
    """Deterministic audio processor (audio time, not wall clock) for one Vosk recognizer.
    feed(chunk) returns a list of event dicts (without seq, added by the emitter)."""

    def __init__(self, recognizer, recognizer_factory):
        self.recognizer_factory = recognizer_factory
        self.recognizer = recognizer_factory()
        self.detector = Detector()
        self.preroll = deque()
        self.preroll_bytes = 0
        self.audio_time = 0.0
        self.noise = 40.0
        self.capture = None

    def reset_recognizer(self):
        self.recognizer = self.recognizer_factory()
        self.detector = Detector()

    def _push_preroll(self, chunk):
        self.preroll.append(chunk)
        self.preroll_bytes += len(chunk)
        limit = int(16000 * 2 * PREROLL_SECONDS)
        while self.preroll_bytes > limit and len(self.preroll) > 1:
            removed = self.preroll.popleft()
            self.preroll_bytes -= len(removed)

    def _start_capture(self, via):
        buf = bytearray()
        for part in self.preroll:
            buf.extend(part)
        self.capture = {
            "buf": buf,
            "t": len(buf) / 32000.0,
            "voiced": False,
            "last_voice": 0.0,
            "via": via,
        }
        # The pre-roll may contain speech: treat its loudness for the VAD start state.
        # (Voiced detection continues on the live chunks below.)

    def _vosk_step(self, chunk):
        if self.recognizer.AcceptWaveform(chunk):
            text = json.loads(self.recognizer.Result()).get("text", "")
            event = self.detector.feed(text)
            self.detector.reset()
            return event
        text = json.loads(self.recognizer.PartialResult()).get("partial", "")
        return self.detector.feed(text)

    def feed(self, chunk):
        events = []
        if len(chunk) % 2:
            chunk = chunk[:-1]
        if len(chunk) < 2:
            return events
        dt = len(chunk) / 32000.0
        self.audio_time += dt
        rms = rms_int16(chunk)

        if self.capture is None:
            self._push_preroll(chunk)
            if rms < max(180.0, self.noise * 4.0):
                self.noise = 0.97 * self.noise + 0.03 * max(rms, 20.0)
            event = self._vosk_step(chunk)
            if not event:
                return events
            if event["type"] == "wake":
                self._start_capture("ptt" if event.get("via") == "ptt" else "word")
                events.append({"type": "wake", "text": event.get("text", ""), "via": event.get("via", "word")})
            elif event["type"] == "stop":
                events.append(event)
            return events

        # Recording a command.
        cap = self.capture
        cap["buf"].extend(chunk)
        cap["t"] += dt
        threshold = max(180.0, self.noise * 4.0)
        if rms > threshold:
            cap["voiced"] = True
            cap["last_voice"] = cap["t"]
        event = self._vosk_step(chunk)
        if event and event["type"] == "stop":
            self.capture = None
            self.reset_recognizer()
            events.append(event)
            return events
        if event and event["type"] == "wake":
            # Re-triggering the wake word while recording: ignore (keep capturing the command).
            pass
        if cap["voiced"] and cap["t"] - cap["last_voice"] >= SILENCE_SECONDS:
            events.append(
                {
                    "type": "command",
                    "audio": self._command_wav(cap["buf"]),
                    "durationMs": int(cap["t"] * 1000),
                    "via": cap["via"],
                }
            )
            self.capture = None
            self.reset_recognizer()
        elif cap["t"] >= MAX_COMMAND_SECONDS or (not cap["voiced"] and cap["t"] >= NO_VOICE_ABORT_SECONDS):
            events.append({"type": "status", "state": "command-aborted"})
            self.capture = None
            self.reset_recognizer()
        return events

    def _command_wav(self, pcm):
        """Trims leading/trailing silence from a recorded command before whisper (faster STT),
        keeping ~0.4 s before the first voiced chunk and ~0.25 s after the last one."""
        chunk = 4000
        threshold = max(180.0, self.noise * 4.0)
        chunks = [pcm[i : i + chunk] for i in range(0, len(pcm), chunk)]
        voiced_idx = [i for i, c in enumerate(chunks) if rms_int16(c) > threshold]
        if not voiced_idx:
            return wav_base64(bytes(pcm))
        first = max(0, voiced_idx[0] - 3)
        last = min(len(chunks) - 1, voiced_idx[-1] + 2)
        trimmed = b"".join(chunks[first : last + 1])
        return wav_base64(trimmed)

    def ptt_toggle(self):
        """Global PTT hotkey: start recording (from pre-roll) or finish the command right away."""
        if self.capture is None:
            self.detector.reset()
            self._push_preroll(b"")
            self._start_capture("ptt")
            return [{"type": "wake", "text": "", "via": "ptt"}]
        cap = self.capture
        self.capture = None
        audio = self._command_wav(cap["buf"])
        self.reset_recognizer()
        return [
            {
                "type": "command",
                "audio": audio,
                "durationMs": int(cap["t"] * 1000),
                "via": cap["via"],
            }
        ]


class EventHub:
    """TCP event bus on the singleton port: plugin instances (including reloaded ones that did
    not spawn this process) connect as clients and receive every event line."""

    def __init__(self, sock):
        self.sock = sock
        self.clients = []
        self.lock = threading.Lock()
        self.last_status = None
        threading.Thread(target=self._accept_loop, name="jarvis-events", daemon=True).start()

    def _accept_loop(self):
        while True:
            try:
                conn, _addr = self.sock.accept()
            except OSError:
                break
            conn.settimeout(5.0)
            with self.lock:
                self.clients.append(conn)
                cached = self.last_status
                if cached:
                    try:
                        conn.sendall((cached + "\n").encode("utf-8"))
                    except Exception:
                        pass

    def broadcast(self, line, is_status=False):
        data = (line + "\n").encode("utf-8")
        with self.lock:
            if is_status:
                self.last_status = line
            alive = []
            for conn in self.clients:
                try:
                    conn.sendall(data)
                    alive.append(conn)
                except Exception:
                    try:
                        conn.close()
                    except Exception:
                        pass
            self.clients = alive

    def close(self):
        with self.lock:
            for conn in self.clients:
                try:
                    conn.close()
                except Exception:
                    pass
            self.clients = []
        try:
            self.sock.close()
        except Exception:
            pass


class Emitter:
    def __init__(self, hub=None):
        self.lock = threading.Lock()
        self.seq = 0
        self.hub = hub

    def emit(self, event):
        with self.lock:
            self.seq += 1
            payload = dict(event)
            payload["seq"] = self.seq
            payload["instance"] = BOOT_ID
            line = json.dumps(payload, ensure_ascii=False)
            if self.hub is not None:
                self.hub.broadcast(line, is_status=payload.get("type") == "status")
            try:
                sys.stdout.write(line + "\n")
                sys.stdout.flush()
            except Exception:
                pass


def acquire_singleton():
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.bind(("127.0.0.1", SINGLETON_PORT))
        sock.listen(8)
        return sock
    except OSError:
        try:
            sock.close()
        except Exception:
            pass
        return None


def detect_audio_device():
    try:
        proc = subprocess.run(
            ["ffmpeg", "-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"],
            capture_output=True,
            timeout=15,
            creationflags=CREATE_NO_WINDOW,
        )
        text = (proc.stderr or b"").decode("utf-8", errors="replace")
        for line in text.splitlines():
            match = re.search(r'"(.+?)"\s*\(audio\)', line)
            if match:
                return match.group(1)
    except Exception:
        pass
    return None


def parent_alive(pid):
    """Windows: checks that the parent process (the OpenCode server) is still running."""
    if not pid or pid <= 0 or sys.platform != "win32":
        return True
    try:
        kernel32 = ctypes.windll.kernel32
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
        if not handle:
            return False
        try:
            code = ctypes.c_ulong(0)
            if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return True
            return code.value == STILL_ACTIVE
        finally:
            kernel32.CloseHandle(handle)
    except Exception:
        return True


def start_hotkeys(emitter, processor_ref):
    if sys.platform != "win32":
        return

    def run():
        try:
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            MOD_ALT, MOD_CONTROL, MOD_NOREPEAT = 0x0001, 0x0002, 0x4000
            VK_SPACE, VK_S = 0x20, 0x53
            ok_ptt = user32.RegisterHotKey(None, 1, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_SPACE)
            ok_stop = user32.RegisterHotKey(None, 2, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_S)
            if not ok_ptt:
                emitter.emit({"type": "status", "state": "hotkey-error", "hotkey": "ctrl+alt+space"})
            if not ok_stop:
                emitter.emit({"type": "status", "state": "hotkey-error", "hotkey": "ctrl+alt+s"})
            if not ok_ptt and not ok_stop:
                return
            msg = wintypes.MSG()
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                if msg.message == 0x0312:
                    if msg.wParam == 1:
                        processor = processor_ref.get("proc")
                        if processor is not None:
                            with processor_ref["lock"]:
                                events = processor.ptt_toggle()
                            for event in events:
                                emitter.emit(event)
                        else:
                            emitter.emit({"type": "hotkey", "action": "ptt"})
                    elif msg.wParam == 2:
                        processor = processor_ref.get("proc")
                        if processor is not None:
                            with processor_ref["lock"]:
                                if processor.capture is not None:
                                    processor.capture = None
                                    processor.reset_recognizer()
                        emitter.emit({"type": "stop", "word": "hotkey", "text": "", "via": "hotkey"})
            user32.UnregisterHotKey(None, 1)
            user32.UnregisterHotKey(None, 2)
        except Exception as error:
            emitter.emit({"type": "status", "state": "hotkey-error", "error": str(error)})

    threading.Thread(target=run, name="jarvis-hotkeys", daemon=True).start()


def shutdown_all(stop_event, ffmpeg_ref):
    stop_event.set()
    proc = ffmpeg_ref.get("proc")
    if proc is not None:
        try:
            proc.kill()
        except Exception:
            pass


def run_capture(args, model, emitter, stop_event, ffmpeg_ref, processor_ref):
    from vosk import KaldiRecognizer, SetLogLevel

    SetLogLevel(-1)
    device = args.device or detect_audio_device()
    if not device:
        emitter.emit({"type": "status", "state": "error", "error": "no audio input device found (ffmpeg dshow)"})
        return
    delay = 2.0
    while not stop_event.is_set():
        processor_ref.pop("proc", None)
        cmd = [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-f",
            "dshow",
            "-i",
            "audio=" + device,
            "-ar",
            "16000",
            "-ac",
            "1",
            "-f",
            "s16le",
            "-acodec",
            "pcm_s16le",
            "-",
        ]
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            creationflags=CREATE_NO_WINDOW,
        )
        ffmpeg_ref["proc"] = proc
        processor = Processor(None, lambda: KaldiRecognizer(model, 16000))
        processor_ref["proc"] = processor
        errors = []

        def read_err(stream=proc.stderr, sink=errors):
            try:
                for raw_line in iter(stream.readline, b""):
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if line:
                        sink.append(line)
                        del sink[:-6]
            except Exception:
                pass

        threading.Thread(target=read_err, daemon=True).start()
        started = time.time()
        last_parent_check = time.time()
        emitter.emit({"type": "status", "state": "capturing", "device": device})
        try:
            while not stop_event.is_set():
                data = proc.stdout.read(4000)
                if not data:
                    break
                with processor_ref["lock"]:
                    events = processor.feed(data)
                for event in events:
                    emitter.emit(event)
                if args.parent_pid and time.time() - last_parent_check >= 1.0:
                    last_parent_check = time.time()
                    if not parent_alive(args.parent_pid):
                        emitter.emit({"type": "status", "state": "parent-exit"})
                        shutdown_all(stop_event, ffmpeg_ref)
                        break
        except Exception as error:
            errors.append(str(error))
        finally:
            processor_ref.pop("proc", None)
            try:
                proc.kill()
            except Exception:
                pass
            try:
                proc.wait(timeout=3)
            except Exception:
                pass
            ffmpeg_ref.pop("proc", None)
        if stop_event.is_set():
            break
        if time.time() - started < 3.0:
            delay = min(15.0, delay * 1.6)
        else:
            delay = 2.0
        emitter.emit({"type": "status", "state": "capture-restart", "error": (errors[-1] if errors else "ffmpeg stream ended")[:300], "delay": delay})
        stop_event.wait(delay)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default=os.path.join(os.environ.get("LOCALAPPDATA", ""), "Jarvis", "vosk", "vosk-model-small-ru-0.22"))
    parser.add_argument("--device", default=os.environ.get("JARVIS_WAKE_DEVICE", ""))
    parser.add_argument("--wake-word", default="")
    parser.add_argument("--no-hotkeys", action="store_true")
    parser.add_argument("--parent-pid", type=int, default=0)
    args = parser.parse_args()
    if args.wake_word:
        set_wake_phrases(args.wake_word)

    sock = acquire_singleton()
    if sock is None:
        print(json.dumps({"type": "status", "state": "already-running"}), flush=True)
        return 0
    hub = EventHub(sock)
    emitter = Emitter(hub)
    if not os.path.isdir(args.model):
        emitter.emit({"type": "status", "state": "error", "error": "model not found: " + args.model})
        return 1
    emitter.emit({"type": "status", "state": "loading"})
    try:
        from vosk import Model, SetLogLevel

        SetLogLevel(-1)
        started = time.time()
        model = Model(args.model)
        emitter.emit({"type": "status", "state": "ready", "modelMs": int((time.time() - started) * 1000)})
    except Exception as error:
        emitter.emit({"type": "status", "state": "error", "error": str(error)})
        return 1

    stop_event = threading.Event()
    ffmpeg_ref = {}
    processor_ref = {"lock": threading.Lock()}
    if not args.no_hotkeys:
        start_hotkeys(emitter, processor_ref)

    def shutdown(*_):
        shutdown_all(stop_event, ffmpeg_ref)

    try:
        import signal

        signal.signal(signal.SIGTERM, shutdown)
        signal.signal(signal.SIGINT, shutdown)
    except Exception:
        pass

    try:
        run_capture(args, model, emitter, stop_event, ffmpeg_ref, processor_ref)
    finally:
        hub.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
