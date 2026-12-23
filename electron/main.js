// Electron main process: owns the window and runs BiRefNet-lite with native
// onnxruntime (CPU), bundled model files, no network needed at run time.

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

const MODEL_ID = 'onnx-community/BiRefNet_lite';

// Models are bundled in resources/models (packaged) or ./models (development).
const modelsDir = app.isPackaged
  ? path.join(process.resourcesPath, 'models')
  : path.join(__dirname, '..', 'models');

let transformers = null;
let modelPromise = null;

function sendStatus(text) {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('model-status', text);
  }
}

async function loadModel() {
  if (!modelPromise) {
    modelPromise = (async () => {
      transformers = await import('@huggingface/transformers');
      transformers.env.allowRemoteModels = false;
      transformers.env.localModelPath = modelsDir + path.sep;
      sendStatus('Loading model...');
      const model = await transformers.AutoModel.from_pretrained(MODEL_ID, {
        dtype: 'fp32',
        device: 'cpu',
      });
      const processor = await transformers.AutoProcessor.from_pretrained(MODEL_ID);
      sendStatus('Model ready.');
      return { model, processor };
    })().catch((err) => {
      modelPromise = null;
      sendStatus(`Model failed to load: ${err.message}`);
      throw err;
    });
  }
  return modelPromise;
}

// Input: PNG bytes of one frame or photo. Output: alpha mask, one byte per pixel.
ipcMain.handle('segment', async (_event, pngBytes, width, height) => {
  const { model, processor } = await loadModel();
  const blob = new Blob([pngBytes], { type: 'image/png' });
  const image = await transformers.RawImage.fromBlob(blob);
  const { pixel_values } = await processor(image);
  const { output_image } = await model({ input_image: pixel_values });
  const mask = await transformers.RawImage.fromTensor(
    output_image[0].sigmoid().mul(255).to('uint8')
  ).resize(width, height);
  const alpha = new Uint8Array(width * height);
  const c = mask.channels;
  for (let i = 0; i < alpha.length; i++) alpha[i] = mask.data[i * c];
  return alpha;
});

function createWindow() {
  const win = new BrowserWindow({
    width: 900,
    height: 800,
    title: 'Mabul Background Tool',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'app', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  // Start loading the model in the background.
  loadModel().catch(() => {});
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});
