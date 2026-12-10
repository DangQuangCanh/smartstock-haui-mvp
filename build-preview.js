const fs = require('fs');
const path = require('path');

const gasDir = path.join(__dirname, 'gas');
const indexHtml = fs.readFileSync(path.join(gasDir, 'Index.html'), 'utf8');
const stylesHtml = fs.readFileSync(path.join(gasDir, 'Styles.html'), 'utf8');
const appHtml = fs.readFileSync(path.join(gasDir, 'App.html'), 'utf8');
const datasetJson = fs.readFileSync(path.join(__dirname, 'data', 'haui-dataset.json'), 'utf8');

const injectedData = `<script>window.__HAUI_DATASET__ = ${datasetJson};</script>\n`;
const bundled = indexHtml
  .replace("<?!= include('Styles'); ?>", stylesHtml)
  .replace("<?!= include('App'); ?>", injectedData + appHtml);

const outPath = path.join(__dirname, 'preview.html');
fs.writeFileSync(outPath, bundled, 'utf8');
const ghIndexPath = path.join(__dirname, 'index.html');
fs.writeFileSync(ghIndexPath, bundled, 'utf8');
console.log('Generated SmartStock preview & GitHub Pages entry:', outPath, 'and', ghIndexPath);
