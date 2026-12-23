// Background tool page: picks photos and spin videos, makes white-background
// images and previews. The model runs in the Electron main process; nothing is uploaded.

const PREVIEW_FPS = 12;            // looping preview frame rate
const PREVIEW_LOOPS = 3;           // how many times the preview plays
const SAMPLE_COUNT = 120;          // timestamps sampled to measure visible change
const WORK_MAX_SIDE = 1024;        // segmentation work size (model input is 1024)
const CROP_MARGIN = 1.1;           // square crop = subject size x 1.1

const $ = (id) => document.getElementById(id);
const statusEl = $('model-status');
const spinStatus = $('spin-status');

// ---------- tabs ----------
document.querySelectorAll('.tabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
    $('panel-photo').hidden = btn.dataset.tab !== 'photo';
    $('panel-spin').hidden = btn.dataset.tab !== 'spin';
  });
});

// ---------- model ----------
// The model runs in the Electron main process (see electron/main.js).
// segment() sends one frame as PNG and gets back an alpha mask.
window.bgTool.onStatus((text) => { statusEl.textContent = text; });

// Returns a Uint8ClampedArray alpha mask (0-255) with one value per pixel of canvas.
async function segment(canvas) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const alpha = await window.bgTool.segment(bytes, canvas.width, canvas.height);
  return new Uint8ClampedArray(alpha.buffer, alpha.byteOffset, alpha.byteLength);
}

// Draws the canvas onto white using the alpha mask. Returns a new canvas.
function whiteBackground(source, alpha) {
  const w = source.width;
  const h = source.height;
  const ctx = source.getContext('2d');
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i] / 255;
    const j = i * 4;
    d[j] = d[j] * a + 255 * (1 - a);
    d[j + 1] = d[j + 1] * a + 255 * (1 - a);
    d[j + 2] = d[j + 2] * a + 255 * (1 - a);
    d[j + 3] = 255;
  }
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  out.getContext('2d').putImageData(img, 0, 0);
  return out;
}

// Bounding box of pixels with alpha >= 128, or null if nothing found.
function alphaBox(alpha, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (alpha[y * w + x] >= 128) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

function canvasToBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

function fileFromBlob(blob, name) {
  return new File([blob], name, { type: blob.type });
}

// ---------- photos ----------
$('photo-input').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  const results = $('photo-results');
  results.innerHTML = '';
  for (const file of files) {
    const card = document.createElement('div');
    card.className = 'item';
    card.textContent = `${file.name}: working...`;
    results.appendChild(card);
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0);

      const alpha = await segment(canvas);
      let out = whiteBackground(canvas, alpha);

      if ($('photo-crop').checked) {
        const box = alphaBox(alpha, canvas.width, canvas.height);
        if (box) {
          const bw = box.x1 - box.x0 + 1;
          const bh = box.y1 - box.y0 + 1;
          const pad = Math.round(Math.max(bw, bh) * 0.05);
          const sx = Math.max(0, box.x0 - pad);
          const sy = Math.max(0, box.y0 - pad);
          const sw = Math.min(canvas.width - sx, bw + 2 * pad);
          const sh = Math.min(canvas.height - sy, bh + 2 * pad);
          const cropped = document.createElement('canvas');
          cropped.width = sw;
          cropped.height = sh;
          cropped.getContext('2d').drawImage(out, sx, sy, sw, sh, 0, 0, sw, sh);
          out = cropped;
        }
      }

      const blob = await canvasToBlob(out);
      const base = file.name.replace(/\.[^.]+$/, '');
      card.innerHTML = '';
      const img = document.createElement('img');
      img.src = URL.createObjectURL(blob);
      img.alt = `${base} with white background`;
      const link = document.createElement('a');
      link.href = img.src;
      link.download = `${base}-white.png`;
      link.textContent = 'Download PNG';
      card.append(img, document.createElement('br'), link);
    } catch (err) {
      card.textContent = `${file.name}: failed (${err.message})`;
    }
  }
});

// ---------- spin videos ----------
function seekTo(video, t) {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      resolve();
    };
    const onError = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      reject(new Error('video could not be read (is it HEVC/HEIC? Try an H.264 mp4)'));
    };
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    video.currentTime = Math.min(Math.max(t, 0), video.duration - 0.01);
  });
}

function drawFrame(video, canvas) {
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
}

function grayscaleSmall(video) {
  const small = document.createElement('canvas');
  small.width = 64;
  small.height = 64;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, 64, 64);
  const d = ctx.getImageData(0, 0, 64, 64).data;
  const g = new Float32Array(64 * 64);
  for (let i = 0; i < g.length; i++) {
    g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  }
  return g;
}

// Picks `count` timestamps so that the visible change between them is even.
// Change = sum of absolute grayscale differences between consecutive samples.
async function pickFrameTimes(video, count) {
  const times = [];
  const grays = [];
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const t = (video.duration * i) / SAMPLE_COUNT;
    await seekTo(video, t);
    times.push(t);
    grays.push(grayscaleSmall(video));
  }
  const cumulative = [0];
  for (let i = 1; i < SAMPLE_COUNT; i++) {
    let diff = 0;
    const a = grays[i - 1];
    const b = grays[i];
    for (let p = 0; p < a.length; p++) diff += Math.abs(a[p] - b[p]);
    cumulative.push(cumulative[i - 1] + diff);
  }
  const total = cumulative[SAMPLE_COUNT - 1] || 1;
  const picked = [];
  for (let k = 0; k < count; k++) {
    const target = (total * k) / count;
    let best = 0;
    for (let i = 1; i < SAMPLE_COUNT; i++) {
      if (Math.abs(cumulative[i] - target) < Math.abs(cumulative[best] - target)) best = i;
    }
    picked.push(times[best]);
  }
  return picked;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function makePreview(bitmaps, size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(PREVIEW_FPS);
  const mime = ['video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((resolve) => (recorder.onstop = resolve));
  recorder.start();
  for (let loop = 0; loop < PREVIEW_LOOPS; loop++) {
    for (const bmp of bitmaps) {
      ctx.drawImage(bmp, 0, 0, size, size);
      await sleep(1000 / PREVIEW_FPS);
    }
  }
  recorder.stop();
  await done;
  return new Blob(chunks, { type: mime || 'video/webm' });
}

$('spin-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  const results = $('spin-results');
  results.innerHTML = '';
  if (!file) return;
  const frameCount = Math.max(8, Math.min(72, Number($('spin-frames').value) || 36));
  const outSize = Math.max(200, Math.min(1600, Number($('spin-size').value) || 800));
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    spinStatus.textContent = 'Reading video...';
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = () => reject(new Error('the browser cannot open this video'));
    });
    const scale = Math.min(1, WORK_MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const W = Math.round(video.videoWidth * scale);
    const H = Math.round(video.videoHeight * scale);

    spinStatus.textContent = 'Choosing frames...';
    const times = await pickFrameTimes(video, frameCount);

    // Pass 1: segment each chosen frame and keep its alpha mask.
    const work = document.createElement('canvas');
    work.width = W;
    work.height = H;
    const alphas = [];
    for (let k = 0; k < times.length; k++) {
      spinStatus.textContent = `Removing background: frame ${k + 1} of ${times.length}`;
      await seekTo(video, times[k]);
      drawFrame(video, work);
      alphas.push(await segment(work));
    }

    // One fixed square crop for the whole spin: union of every frame's subject.
    let ux0 = W, uy0 = H, ux1 = -1, uy1 = -1;
    for (const alpha of alphas) {
      const b = alphaBox(alpha, W, H);
      if (!b) continue;
      ux0 = Math.min(ux0, b.x0);
      uy0 = Math.min(uy0, b.y0);
      ux1 = Math.max(ux1, b.x1);
      uy1 = Math.max(uy1, b.y1);
    }
    if (ux1 < 0) throw new Error('no subject found in the video');
    const side = Math.min(Math.min(W, H), Math.round(Math.max(ux1 - ux0, uy1 - uy0) * CROP_MARGIN));
    const cx = (ux0 + ux1) / 2;
    const cy = (uy0 + uy1) / 2;
    const sx = Math.max(0, Math.min(W - side, Math.round(cx - side / 2)));
    const sy = Math.max(0, Math.min(H - side, Math.round(cy - side / 2)));

    // Pass 2: re-draw each frame, apply its mask on white, crop to the fixed square.
    const frameBlobs = [];
    const bitmaps = [];
    const tmp = document.createElement('canvas');
    tmp.width = W;
    tmp.height = H;
    const tctx = tmp.getContext('2d');
    for (let k = 0; k < times.length; k++) {
      spinStatus.textContent = `Writing frame ${k + 1} of ${times.length}`;
      await seekTo(video, times[k]);
      drawFrame(video, work);
      const white = whiteBackground(work, alphas[k]);
      tctx.drawImage(white, 0, 0);
      const outCanvas = document.createElement('canvas');
      outCanvas.width = outSize;
      outCanvas.height = outSize;
      const octx = outCanvas.getContext('2d');
      octx.imageSmoothingQuality = 'high';
      octx.fillStyle = '#fff';
      octx.fillRect(0, 0, outSize, outSize);
      octx.drawImage(tmp, sx, sy, side, side, 0, 0, outSize, outSize);
      frameBlobs.push(await canvasToBlob(outCanvas));
      bitmaps.push(await createImageBitmap(outCanvas));
    }

    spinStatus.textContent = 'Making preview...';
    const previewBlob = await makePreview(bitmaps, outSize);

    const base = file.name.replace(/\.[^.]+$/, '');
    const zip = new JSZip();
    const folder = zip.folder(`${base}-frames`);
    frameBlobs.forEach((b, i) => folder.file(`frame_${String(i + 1).padStart(2, '0')}.png`, b));
    const zipBlob = await zip.generateAsync({ type: 'blob' });

    const card = document.createElement('div');
    card.className = 'item';
    const preview = document.createElement('video');
    preview.src = URL.createObjectURL(previewBlob);
    preview.loop = true;
    preview.muted = true;
    preview.autoplay = true;
    preview.playsInline = true;
    preview.controls = true;
    const zipLink = document.createElement('a');
    zipLink.href = URL.createObjectURL(zipBlob);
    zipLink.download = `${base}-frames.zip`;
    zipLink.textContent = `Download ${times.length} frames (zip)`;
    const webmLink = document.createElement('a');
    webmLink.href = preview.src;
    webmLink.download = `${base}-preview.webm`;
    webmLink.textContent = 'Download preview (webm)';
    card.append(preview, document.createElement('br'), zipLink, document.createElement('br'), webmLink);
    results.appendChild(card);
    spinStatus.textContent = `Done: ${times.length} frames, ${outSize} px square.`;
  } catch (err) {
    spinStatus.textContent = `Failed: ${err.message}`;
  } finally {
    URL.revokeObjectURL(url);
  }
});

