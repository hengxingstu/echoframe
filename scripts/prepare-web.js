const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const outDir = path.join(root, "www");
const webFiles = [
  "index.html",
  "styles.css",
  "dict-core.js",
  "lexicon.js",
  "demo-data.js",
  "jensen-demo.mp4",
  "jensen-audio.mp3",
  "app.js"
];

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const file of webFiles) {
  fs.copyFileSync(path.join(root, file), path.join(outDir, file));
}

console.log(`Prepared www/ with ${webFiles.length} web assets for Capacitor Android.`);
