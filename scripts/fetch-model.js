// Downloads the pinned BiRefNet-lite files and checks each SHA-256 before use.
// Run: node scripts-fetch-model.js   (run from the project root)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'models.sha256.json'), 'utf8'));
const dir = path.join(__dirname, '..', 'models', 'onnx-community', 'BiRefNet_lite');

(async () => {
  for (const [file, expected] of Object.entries(manifest.files)) {
    const dest = path.join(dir, file);
    if (!fs.existsSync(path.dirname(dest))) fs.mkdirSync(path.dirname(dest), { recursive: true });
    const url = `https://huggingface.co/onnx-community/BiRefNet_lite/resolve/${manifest.commit}/${file}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`download failed for ${file}: HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const actual = crypto.createHash('sha256').update(bytes).digest('hex');
    if (actual !== expected) throw new Error(`checksum mismatch for ${file}: got ${actual}`);
    fs.writeFileSync(dest, bytes);
    console.log(`ok  ${file}`);
  }
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
