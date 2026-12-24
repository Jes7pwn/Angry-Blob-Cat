// Reading text out of a PDF (pdf.js). Catches a pdfjs-dist update that breaks attachments.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
require('./stub-electron');
const { extractText } = require('../src/attachments');

// A tiny PDF, one page per item in `pages`; '' makes a page with no text.
function makePdf(pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  pages.forEach((lines, i) => {
    const body = lines ? `BT /F1 12 Tf 14 TL 20 150 Td ${lines.split('\n').map((l) => `(${l}) Tj T*`).join(' ')} ET` : '';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  return `${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

test('PDF text comes out page by page, and a scan says it has no words', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'abc-pdf-'));
  try {
    const file = path.join(dir, 'a.pdf');
    fs.writeFileSync(file, makePdf(['Hello cat\nSecond line', 'Page two']), 'latin1');
    const r = await extractText(file);
    assert.strictEqual(r.pages, 2);
    assert.strictEqual(r.text, '--- page 1 ---\nHello cat\nSecond line\n\n--- page 2 ---\nPage two');

    const scan = path.join(dir, 'scan.pdf');
    fs.writeFileSync(scan, makePdf(['']), 'latin1');
    assert.match((await extractText(scan)).note, /no text layer/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
