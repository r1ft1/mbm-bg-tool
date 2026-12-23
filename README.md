# Background tool

A static web page that removes photo backgrounds and makes spin-video frames with a white background. Everything runs in the visitor's browser (BiRefNet-lite via Transformers.js). No files leave the machine, and there is no server.

## Run it

Needs a modern browser (Chrome, Edge, Firefox or Safari). Opening `index.html` directly from disk can block module loading in some browsers, so serve the folder:

- macOS: `cd mbm-bg-tool && python3 -m http.server 8000`, then open http://localhost:8000
- Windows: `cd mbm-bg-tool` then `python -m http.server 8000`, then open http://localhost:8000

The first run downloads the model (about 224 MB) and the browser caches it.

## Publish on GitHub Pages (free)

Push this folder to a GitHub repository, then in the repository settings choose Pages, deploy from the `main` branch, root folder. The page then lives at `https://<user>.github.io/<repo>/`.

## Outputs

- **Photos:** PNG with a white background. Optional crop to the subject with a 5% margin.
- **Spin videos:** a zip of PNG frames (default 36, 10° apart by design) and a looping webm preview (12 fps, 3 loops). One fixed square crop is used for the whole spin, so the object does not jump between frames.

## Settings in `app.js`

Constants at the top of `app.js` set the model, preview frame rate and loop count, sample count, work size and crop margin. Those are my choices for this tool, not values taken from the earlier manual process, so check them against the old outputs before publishing.

## Known limits

- Spin videos must be readable by the browser. H.264 mp4 works in most browsers. HEVC/HEIC phone clips may fail, especially in Chrome.
- The webm preview is not an mp4. The shop's video uploads expect mp4, so convert the preview with ffmpeg if you need mp4.
- Large spin videos take a while: each frame runs the model once.
- The model loads from Hugging Face and the zip library from jsDelivr, so the page needs internet access on first use.
