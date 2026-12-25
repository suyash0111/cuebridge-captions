# CueBridge

CueBridge is a Windows app and browser extension for learning with synchronized English and German subtitles. It uses timed subtitles when the player provides them and can transcribe browser-tab audio locally when the browser makes that audio available.

![CueBridge player showing a German train announcement and its English translation](docs/bilingual-player.png)

<details>
<summary>Dashboard screenshot</summary>

![CueBridge dashboard with file input, subtitle settings, and the local media library](docs/dashboard.png)

</details>

## What it does

- Displays two subtitle lines on supported video pages. Saved cues follow the video clock when you seek or change playback speed.
- Transcribes local video or audio and translates SRT and WebVTT files. Export bilingual SRT subtitles from the dashboard or desktop app.
- Shows recognized speech during the first playthrough. Choose **Listen to audio** to caption the spoken dialogue independently of the player’s subtitle wording. In the **Audio language** field, choose German or English for a known dub. CueBridge saves speech cues at their estimated positions for replay.
- Keeps episode and file history in a local SQLite library. The dashboard includes word lookup and Anki sentence decks with optional media clips.

## Run on Windows

You’ll need **64-bit Python 3.13** available as `python` in your terminal and several gigabytes of free space for the Python environment and models. Chrome, Edge, or Brave is required for the extension.

1. Clone the repository and run `Setup.cmd` from that folder. It creates the Python environment, downloads about 750 MB of speech and translation models, and registers the caption engine for your Windows user.
2. For the dashboard, double-click **Open Private Website.cmd**. Choose **Try the sample video** to see bilingual captions, or select a local file and start the player.
3. For other video tabs, open your browser’s extensions page (`chrome://extensions`, `edge://extensions`, or `brave://extensions`). Enable **Developer mode**, choose **Load unpacked**, and select **Player Extension**. Play a video and click **CueBridge** in the toolbar. In the dashboard, the **Sample video** link opens a practice page you can use to test the extension.
4. For the desktop app, double-click **Start Private Captions.cmd**. VLC is optional and used by the **Play with subtitles in VLC** button.

Run setup again if you move the checkout. After updating the source, reload the extension and refresh the video tab.

## How it works

| Component | Role |
| --- | --- |
| `website/` and `web_server.py` | Local dashboard, file processing, playback, and study decks |
| `Player Extension/` | Reads timed cues or captures audio from the active video tab after you activate it |
| `native_engine.py` and `engine.py` | Browser native messaging, faster-whisper speech recognition, and English↔German OPUS-MT translation |
| `library_store.py` and `episode_archive.py` | SQLite preferences, caption history, and timed cue storage |
| `app.py` and `live.py` | Tkinter desktop controls, local files, and Windows WASAPI live audio |

The dashboard binds to localhost and starts when you run its launcher. The extension launches the caption engine on demand and works with the dashboard closed. Speech recognition and translation run on your PC after setup. Saved subtitles and processing history are stored in the checkout’s `library/` folder.

## Playback limits

On the first pass, captions appear after CueBridge has enough audio to recognize a phrase. Short live clips use a faster recognition pass and retry with the full recognition window if confidence is low. Playback continues while both lines are prepared. Use a matching timed subtitle file for synchronized captions from the start. Quiet dialogue can be picked up more readily, but voices under a soundtrack or talking over each other can still be missed. Music and sound-effect labels come from available closed-caption tracks. Some streaming players restrict access to audio or timed subtitles. On those pages, availability depends on the player and browser. A matching subtitle file is another way to load timed captions.

## Credits

The bundled sample uses an original train illustration and a synthetic German announcement. Setup downloads [faster-whisper base](https://huggingface.co/Systran/faster-whisper-base), [English→German OPUS-MT](https://huggingface.co/Sams200/opus-mt-en-de), and [German→English OPUS-MT](https://huggingface.co/Sams200/opus-mt-de-en). The models and Python dependencies retain their respective licenses.
