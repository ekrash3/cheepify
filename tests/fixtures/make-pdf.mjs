// Writes tests/fixtures/two-column.pdf: a small synthetic page (no real reading) with a
// full-width title, two columns whose text is written row by row across the page (so stream
// order is wrong), a table, a figure caption, a footnote and a sideways margin line.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'two-column.pdf');
const esc = s => s.replace(/[\\()]/g, c => '\\' + c);
const ops = [];
const text = (s, x, y, size = 10, rot = false) => ops.push(`BT /F1 ${size} Tf ${rot ? `0 1 -1 0 ${x} ${y}` : `1 0 0 1 ${x} ${y}`} Tm (${esc(s)}) Tj ET`);

text('A Synthetic Two Column Test Page', 120, 740, 18);
const left = ['Left column sentence one begins here and', 'continues onto this line before it ends.', 'Left column sentence two is also here', 'and it finishes on the following line.', 'A third left sentence wraps around too', 'and closes the left column neatly now.', 'The fourth left sentence keeps on going', 'until the column bottom where it ends.'];
const right = ['Right column sentence one starts here and', 'it carries on to the next line as well.', 'Right column sentence two follows next', 'and ends after this second line of text.', 'A third right sentence is written here', 'and it closes on this line of the page.', 'The fourth right sentence is the last', 'one of the right column on this page.'];
for (let k = 0; k < left.length; k++) { text(left[k], 60, 690 - k * 13); text(right[k], 320, 690 - k * 13); }
text('Table 1: Revenue by year', 60, 560);
const rows = [['Year', '2019', '2020', '2021'], ['Revenue', '10.5', '12.25', '14.0'], ['Costs', '8.1', '9.3', '10.2']];
rows.forEach((r, k) => r.forEach((c, j) => text(c, 60 + j * 110, 540 - k * 14)));
text('The paragraph after the table is ordinary body text across the page.', 60, 480);
text('It has a second sentence that should be read aloud as well.', 60, 467);
text('1 A footnote at the foot of the page, set in a smaller size than the body text.', 60, 90, 7);
text('and continuing on a second small line for good measure here.', 60, 81, 7);
text('COPYRIGHT SYNTHETIC FIXTURE', 30, 300, 6, true);

const content = ops.join('\n');
const objs = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
  `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
];
let pdf = '%PDF-1.4\n';
const offs = [];
objs.forEach((o, i) => { offs.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
const xref = Buffer.byteLength(pdf);
pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
fs.writeFileSync(out, pdf);
console.log('wrote', out, pdf.length, 'bytes');
