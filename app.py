import os
from pathlib import Path
import queue
import subprocess
import threading
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

from engine import CaptionEngine, save_srt, stamp, subtitle_rows
from live import devices, listen

LANGUAGES = {"English": "en", "German": "de", "Auto-detect": None}


class Window:
    def __init__(self, root):
        self.root = root
        root.title("CueBridge")
        root.minsize(560, 350)
        self.engine = CaptionEngine()
        self.events = queue.Queue()
        self.stop = threading.Event()
        self.overlay = None
        self.playback = None
        self.inputs = {}
        self.active = False
        body = ttk.Frame(root, padding=20)
        body.pack(fill="both", expand=True)
        ttk.Label(body, text="English & German captions", font=("Segoe UI", 18, "bold")).pack(anchor="w")
        options = ttk.Frame(body)
        options.pack(fill="x", pady=(14, 10))
        ttk.Label(options, text="Spoken language").pack(side="left")
        self.language = ttk.Combobox(options, values=list(LANGUAGES), width=13, state="readonly")
        self.language.set("Auto-detect")
        self.language.pack(side="left", padx=8)
        book = ttk.Notebook(body)
        book.pack(fill="both", expand=True)
        local = ttk.Frame(book, padding=16)
        stream = ttk.Frame(book, padding=16)
        book.add(local, text="Local files")
        book.add(stream, text="Streaming audio")
        ttk.Label(local, text="Create a timed English–German SRT from a video, audio file,\nor an English or German SRT / WebVTT file.").pack(anchor="w")
        self.file_button = ttk.Button(local, text="Choose a file…", command=self.file)
        self.file_button.pack(anchor="w", pady=(12, 5))
        self.play_button = ttk.Button(local, text="Play with subtitles in VLC", command=self.play, state="disabled")
        self.play_button.pack(anchor="w")
        ttk.Label(stream, text="Select the speakers or headphones playing your stream.\nOther sounds on that output are also captioned.").pack(anchor="w")
        line = ttk.Frame(stream)
        line.pack(fill="x", pady=7)
        self.device = ttk.Combobox(line, state="readonly", width=45)
        self.device.pack(side="left", fill="x", expand=True)
        ttk.Button(line, text="Refresh", command=self.refresh).pack(side="left", padx=4)
        self.live_button = ttk.Button(stream, text="Start floating captions", command=self.start_live)
        self.live_button.pack(anchor="w")
        bottom = ttk.Frame(body)
        bottom.pack(fill="x", pady=(12, 0))
        self.status = tk.StringVar(value="Ready")
        ttk.Label(bottom, textvariable=self.status, wraplength=440).pack(side="left", fill="x", expand=True)
        self.cancel = ttk.Button(bottom, text="Stop", state="disabled", command=self.request_stop)
        self.cancel.pack(side="right")
        self.refresh()
        root.after(100, self.poll)
        root.protocol("WM_DELETE_WINDOW", self.close)

    def refresh(self):
        try:
            self.inputs = devices()
            self.device.configure(values=list(self.inputs))
            if self.device.get() not in self.inputs:
                self.device.set(next(iter(self.inputs), ""))
        except Exception as error:
            self.status.set(f"Audio outputs unavailable. {error}")

    def send(self, kind, value):
        self.events.put((kind, value))

    def run(self, work):
        self.stop = threading.Event()
        self.active = True
        self.file_button.configure(state="disabled")
        self.live_button.configure(state="disabled")
        self.cancel.configure(state="normal")
        self.status.set("Loading local models…")
        def worker():
            try:
                result = work()
                self.send("status", result or "Stopped")
            except Exception as error:
                self.send("error", str(error))
            finally:
                self.send("done", None)
        threading.Thread(target=worker, daemon=True).start()

    def request_stop(self):
        self.stop.set()
        self.status.set("Stopping…")

    def file(self):
        source = filedialog.askopenfilename(title="Choose media or subtitles")
        if not source:
            return
        path = Path(source)
        is_subtitle = path.suffix.lower() in {".srt", ".vtt"}
        language = LANGUAGES[self.language.get()]
        if is_subtitle and language is None:
            messagebox.showinfo("Subtitle language", "Choose English or German as the spoken language, then select the subtitle file again.")
            return
        target = filedialog.asksaveasfilename(title="Save bilingual subtitles", defaultextension=".srt",
                   initialdir=str(path.parent), initialfile=path.stem + ".en-de.srt", filetypes=[("SubRip subtitles", "*.srt")])
        if not target:
            return
        if Path(target).resolve() == path.resolve():
            messagebox.showerror("Choose another filename", "Save the bilingual subtitles to a separate file.")
            return
        def process():
            rows = subtitle_rows(path, self.engine, language) if is_subtitle else self.engine.captions(source, language)
            saved = save_srt(rows, target, self.stop, lambda t: self.send("status", f"Processed through {stamp(t)}"))
            if saved:
                self.send("saved", None if is_subtitle else (source, target))
                return f"Saved {Path(target).name}"
        self.run(process)

    def play(self):
        if not self.playback:
            return
        vlc = Path(os.environ["ProgramFiles"]) / "VideoLAN" / "VLC" / "vlc.exe"
        if vlc.exists():
            media, subtitle = self.playback
            subprocess.Popen([str(vlc), "--no-one-instance", "--sub-file", subtitle, media])
        else:
            messagebox.showinfo("Play with subtitles", "Open the media in your player and select the saved SRT as its subtitle track.")

    def start_live(self):
        index = self.inputs.get(self.device.get())
        if index is None:
            messagebox.showinfo("Choose an output", "Connect speakers or headphones, then choose Refresh.")
            return
        language = LANGUAGES[self.language.get()]
        self.overlay = tk.Toplevel(self.root)
        self.overlay.title("Live captions · English / Deutsch")
        self.overlay.attributes("-topmost", True)
        self.overlay.configure(bg="#17212a")
        self.overlay.protocol("WM_DELETE_WINDOW", self.request_stop)
        self.lines = []
        for text, color in [("Listening for speech…", "white"), ("", "#9bdac8")]:
            label = tk.Label(self.overlay, text=text, fg=color, bg="#17212a", font=("Segoe UI", 15),
                             wraplength=620, justify="left", anchor="w", padx=15, pady=4)
            label.pack(fill="x")
            self.lines.append(label)
        self.overlay.geometry("660x180")
        self.overlay.bind("<Configure>", self.resize_overlay)
        self.run(lambda: listen(self.engine, index, language, self.stop, self.send))

    def resize_overlay(self, event):
        if event.widget is self.overlay:
            for line in self.lines:
                line.configure(wraplength=max(160, event.width - 36))

    def poll(self):
        while not self.events.empty():
            kind, value = self.events.get_nowait()
            if kind == "caption" and self.overlay:
                for line, text in zip(self.lines, value):
                    line.configure(text=text)
            elif kind == "status":
                self.status.set(value)
            elif kind == "saved":
                self.playback = value
                self.play_button.configure(state="normal" if value else "disabled")
            elif kind == "error":
                self.status.set("Captioning stopped")
                messagebox.showerror("CueBridge", value)
            elif kind == "done":
                self.active = False
                if self.overlay:
                    self.overlay.destroy()
                    self.overlay = None
                self.file_button.configure(state="normal")
                self.live_button.configure(state="normal")
                self.cancel.configure(state="disabled")
        self.root.after(100, self.poll)

    def close(self):
        if self.active:
            self.request_stop()
            self.root.after(200, self.close)
        else:
            self.root.destroy()


if __name__ == "__main__":
    root = tk.Tk()
    root.withdraw()
    Window(root)
    root.deiconify()
    root.mainloop()
