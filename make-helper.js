const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, 'gas');
const dsJson = fs.readFileSync(path.join(__dirname, 'data', 'haui-dataset.json'), 'utf8').replace(/<\/script>/gi, '<\\/script>');
const files = ['Code.gs', 'Index.html', 'Styles.html', 'App.html'];
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const blocks = files.map((f, i) => {
  let txt = fs.readFileSync(path.join(dir, f), 'utf8');
  if (f === 'App.html') {
    txt = `<script>\nwindow.__HAUI_DATASET__ = ${dsJson};\n</script>\n` + txt;
  }
  return `<div style="margin-bottom:16px;">
    <h3>${f} (${txt.length} chars) <button id="btn-${i}" onclick="copyTa(${i}, '${f}')">Copy ${f}</button></h3>
    <textarea id="ta-${i}" rows="5" style="width:100%;font-family:monospace;">${esc(txt)}</textarea>
  </div>`;
}).join('\n');

const html = `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><title>GAS Copy Helper</title></head>
<body style="font-family:sans-serif;padding:20px;">
  <h2>LotFlow HAUI GAS Source Files</h2>
  ${blocks}
  <script>
    function copyTa(i, name) {
      var ta = document.getElementById('ta-' + i);
      ta.select();
      navigator.clipboard.writeText(ta.value).then(function() {
        document.getElementById('btn-' + i).textContent = 'Copied ' + name + '!';
      });
    }
  </script>
</body>
</html>`;

fs.writeFileSync(path.join(__dirname, 'gas-deployer-helper.html'), html, 'utf8');
console.log('Created gas-deployer-helper.html successfully.');
