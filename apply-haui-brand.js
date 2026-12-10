const fs = require('fs');
const path = require('path');

const base = __dirname;
let svg = fs.readFileSync(path.join(base, 'logo-dark.svg'), 'utf8')
  .replace(/cls-/g, 'hl-')
  .replace('id="Layer_1"', 'class="haui-svg-logo"');

const indexPath = path.join(base, 'gas', 'Index.html');
let idx = fs.readFileSync(indexPath, 'utf8');

const brandRegex = /<div class="brand">[\s\S]*?<\/div>\s*<div class="role-box">/;
if (!brandRegex.test(idx)) throw new Error('Brand block not found');
idx = idx.replace(
  brandRegex,
  `<div class="brand">
        <div class="brand-haui-logo">${svg}</div>
        <div class="brand-sub"><span>LotFlow • Quản trị Kho theo Lô</span><span>v2.0</span></div>
      </div>

      <div class="role-box">`
);

if (!idx.includes('class="mobile-header"')) {
  idx = idx.replace(
    '<main class="main">',
    `<main class="main">
      <div class="mobile-header">
        ${svg}
        <span>LotFlow Kho HAUI</span>
      </div>`
  );
}

fs.writeFileSync(indexPath, idx, 'utf8');
console.log('Successfully updated Index.html with official HaUI logo.');
