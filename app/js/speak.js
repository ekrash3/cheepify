// Text normalization before speaking (issue #6). The reader shows the text as written; voices
// get `speakable(text)`: numbers, years, ranges, money, percentages, units, dates, times,
// common abbreviations and Roman numerals written out the way a person would read them.
// Used for every voice (device, web Kokoro, the iPhone's native player, MP3 export).

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON_RE = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?';
const monthName = m => MONTHS.find(x => x.toLowerCase().startsWith(m.replace('.', '').toLowerCase().slice(0, 3)));

function under100(n) { return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : ''); }
function under1000(n) {
  const h = Math.floor(n / 100), r = n % 100;
  return [h ? ONES[h] + ' hundred' : '', r || !h ? under100(r) : ''].filter(Boolean).join(' ');
}

// 1234567 -> "one million two hundred thirty-four thousand five hundred sixty-seven"
export function cardinal(n) {
  n = Math.round(Number(n));
  if (!Number.isFinite(n)) return String(n);
  if (n < 0) return 'minus ' + cardinal(-n);
  if (n >= 1e15) return String(n).split('').map(d => ONES[+d]).join(' ');
  const out = [];
  for (const [v, w] of SCALES) if (n >= v) { out.push(under1000(Math.floor(n / v)) + ' ' + w); n %= v; }
  if (n || !out.length) out.push(under1000(n));
  return out.join(' ');
}

const ORD = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
export function ordinal(n) {
  const w = cardinal(n);
  return w.replace(/(\w+)$/, last => ORD[last] || (last.endsWith('y') ? last.slice(0, -1) + 'ieth' : last + 'th'));
}

// 1985 -> "nineteen eighty-five", 1905 -> "nineteen oh five", 1900 -> "nineteen hundred",
// 2005 -> "two thousand five", 2021 -> "twenty twenty-one".
export function year(n) {
  n = +n;
  if (n >= 2000 && n < 2010) return cardinal(n);
  if (n < 1100 || n > 2099) return cardinal(n);
  const a = Math.floor(n / 100), b = n % 100;
  return under100(a) + ' ' + (b === 0 ? 'hundred' : b < 10 ? 'oh ' + ONES[b] : under100(b));
}

// "12.05" -> "twelve point oh five"; "0.5" -> "zero point five"
function decimal(s) {
  let [i, f] = s.replace(/,/g, '').split('.');
  f = (f || '').replace(/0+$/, ''); // "2.0 million" is "two million"
  const whole = cardinal(i || 0);
  return f ? `${whole} point ${f.split('').map(d => d === '0' ? 'oh' : ONES[+d]).join(' ')}` : whole;
}
const num = s => (s.includes('.') ? decimal(s) : cardinal(s.replace(/,/g, '')));

const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
export function roman(s) {
  if (!/^[IVXLCDM]+$/.test(s)) return null;
  let n = 0;
  for (let i = 0; i < s.length; i++) { const v = ROMAN[s[i]], w = ROMAN[s[i + 1]] || 0; n += v < w ? -v : v; }
  // Only well-formed numerals (round trip).
  const back = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]
    .reduce((acc, [v, r]) => { while (acc.n >= v) { acc.s += r; acc.n -= v; } return acc; }, { n, s: '' }).s;
  return back === s && n > 0 && n < 4000 ? n : null;
}

const ABBR = [
  [/\bet al\.,?/g, 'et al'],
  [/\be\.g\.,?/gi, 'for example,'],
  [/\bi\.e\.,?/gi, 'that is,'],
  [/\bcf\./gi, 'compare'],
  [/\betc\./g, 'et cetera'],
  [/\bapprox\./gi, 'approximately'],
  [/\bFigs\.\s*(?=\d)/g, 'Figures '],
  [/\bFig\.\s*(?=\d)/g, 'Figure '],
  [/\bfig\.\s*(?=\d)/g, 'figure '],
  [/\bCh\.\s*(?=\d|[IVXLC]+\b)/g, 'Chapter '],
  [/\bch\.\s*(?=\d)/g, 'chapter '],
  [/\bChs?\.\s*(?=\d)/g, 'Chapters '],
  [/\bpp\.\s*(?=\d)/g, 'pages '],
  [/\bp\.\s*(?=\d)/g, 'page '],
  [/\bvol\.\s*(?=\d|[IVXLC]+\b)/gi, 'volume '],
  [/\bNo\.\s*(?=\d)/g, 'number '],
  [/\bvs\.?(?=\s)/gi, 'versus'],
  [/\bDr\.(?=\s+[A-Z])/g, 'Doctor'],
  [/\bProf\.(?=\s+[A-Z])/g, 'Professor'],
  [/\bSt\.(?=\s+[A-Z])/g, 'Saint'],
  [/(?<=[A-Z][a-z]+\s)St\.(?!\s+[A-Z])/g, 'Street'],
  [/\bAve\.(?=[\s,.]|$)/g, 'Avenue'],
  [/\bMt\.(?=\s+[A-Z])/g, 'Mount'],
  [/\bJan\.(?=\s)/g, 'January'], [/\bFeb\.(?=\s)/g, 'February'], [/\bAug\.(?=\s)/g, 'August'], [/\bSept?\.(?=\s)/g, 'September'],
  [/\bOct\.(?=\s)/g, 'October'], [/\bNov\.(?=\s)/g, 'November'], [/\bDec\.(?=\s)/g, 'December'],
];

const CURRENCY = { $: ['dollar', 'dollars', 'cent', 'cents'], '€': ['euro', 'euros', 'cent', 'cents'], '£': ['pound', 'pounds', 'penny', 'pence'], '¥': ['yen', 'yen', '', ''] };
const SCALE_WORD = '(thousand|million|billion|trillion|k|m|mn|bn|b|tn)\\b';
const SCALE_NAME = { thousand: 'thousand', k: 'thousand', million: 'million', m: 'million', mn: 'million', billion: 'billion', bn: 'billion', b: 'billion', trillion: 'trillion', tn: 'trillion' };
const UNITS = { km: 'kilometers', kg: 'kilograms', mg: 'milligrams', g: 'grams', cm: 'centimeters', mm: 'millimeters', m: 'meters', mi: 'miles', ft: 'feet', lb: 'pounds', lbs: 'pounds', oz: 'ounces', mph: 'miles per hour', kph: 'kilometers per hour', 'km/h': 'kilometers per hour', GB: 'gigabytes', MB: 'megabytes', TB: 'terabytes', KB: 'kilobytes', GHz: 'gigahertz', MHz: 'megahertz', '°F': 'degrees Fahrenheit', '°C': 'degrees Celsius', '°': 'degrees' };
const UNIT_RE = '(km/h|km|kg|mg|cm|mm|mph|kph|lbs|lb|oz|ft|mi|GB|MB|TB|KB|GHz|MHz|°F|°C|°|g|m)(?![\\p{L}\\d])';

function money(sym, amount, scale) {
  const [one, many, sub1, subN] = CURRENCY[sym];
  if (scale) return `${num(amount)} ${SCALE_NAME[scale.toLowerCase()]} ${many}`;
  const [i, f] = amount.replace(/,/g, '').split('.');
  const whole = +i;
  let out = `${cardinal(whole)} ${whole === 1 ? one : many}`;
  if (f && +f && sub1) { const c = +(f + '0').slice(0, 2); out += ` and ${cardinal(c)} ${c === 1 ? sub1 : subN}`; }
  return out;
}

function date(m, d, y) {
  const parts = [monthName(m) || m];
  if (d) parts.push(ordinal(+d));
  let s = parts.join(' ');
  if (y) s += (d ? ', ' : ' ') + year(+y);
  return s;
}

// Your pronunciation list (#7): whole words or phrases, any case, said as written in `to`
// (a respelling such as "boor-DYUH"). Applied before the rest of normalization, for every voice.
export function applyPronunciations(t, list) {
  if (!list || !list.length) return t;
  for (const { from, to } of list) {
    const f = String(from || '').trim();
    if (!f) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu');
    t = t.replace(re, to);
  }
  return t;
}

export function speakable(t) {
  if (!t) return t;
  let s = String(t);
  // Editors' markup left in a manuscript: "[body]", "[Figure Title]", "[Sidebar:]", "[Subhead]".
  s = s.replace(/\[(?:body|body text|text|head|headline|subhead|sub-?head(?:ing)?|dek|byline|sidebar|figure(?: title| caption)?|caption|pull ?quote|callout|box)\s*:?\]\s*/gi, '');
  for (const [re, w] of ABBR) s = s.replace(re, w);

  // Dates: "July 15, 2014", "15 July 2014", "4/15/2004", "2014-12-31".
  s = s.replace(new RegExp(`\\b${MON_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'g'), (m, mo, d, y) => date(mo, d, y));
  s = s.replace(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON_RE}\\s+(\\d{4})\\b`, 'g'), (m, d, mo, y) => `the ${ordinal(+d)} of ${monthName(mo) || mo}, ${year(+y)}`);
  s = s.replace(new RegExp(`\\b${MON_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?![,.]?\\d)`, 'g'), (m, mo, d) => +d >= 1 && +d <= 31 ? date(mo, d) : m);
  s = s.replace(new RegExp(`\\b${MON_RE}\\s+(\\d{4})\\b`, 'g'), (m, mo, y) => `${monthName(mo) || mo} ${year(+y)}`);
  s = s.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/g, (m, mo, d, y) => +mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31 ? date(MONTHS[+mo - 1], d, y.length === 2 ? (+y < 50 ? 2000 : 1900) + +y : y) : m);
  s = s.replace(/\b(1[89]\d\d|20\d\d)-(\d{2})-(\d{2})\b/g, (m, y, mo, d) => +mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31 ? date(MONTHS[+mo - 1], d, y) : m);

  // Times: "10:30 am", "9:05", "3 pm", "12:00".
  s = s.replace(/\b(\d{1,2}):(\d{2})(?:\s*([ap])\.?m\.?\b)?/gi, (m, h, mi, ap) => {
    if (+h > 24 || +mi > 59) return m;
    const words = +mi === 0 ? (ap ? cardinal(+h) : `${cardinal(+h)} o'clock`) : `${cardinal(+h)} ${+mi < 10 ? 'oh ' + ONES[+mi] : under100(+mi)}`;
    return ap ? `${words} ${ap.toLowerCase()} m` : words;
  });
  s = s.replace(/\b(\d{1,2})\s*([ap])\.?m\.?(?=[\s,;.!?)]|$)/gi, (m, h, ap) => +h <= 12 ? `${cardinal(+h)} ${ap.toLowerCase()} m` : m);

  // Money: "$4.2 billion", "$11,000,000", "$19.99", "€5", "£1.50", "$5-10".
  s = s.replace(new RegExp(`([$€£¥])\\s?(\\d[\\d,]*(?:\\.\\d+)?)\\s*[-–]\\s*[$€£¥]?(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s?${SCALE_WORD})?`, 'gi'), (m, c, a, b, sc) => `${num(a)} to ${money(c, b, sc)}`);
  s = s.replace(new RegExp(`([$€£¥])\\s?(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s?${SCALE_WORD})?`, 'gi'), (m, c, a, sc) => money(c, a, sc));

  // Percentages and ranges of them: "12.5%", "5-10%".
  s = s.replace(/(\d[\d,]*(?:\.\d+)?)\s*[-–]\s*(\d[\d,]*(?:\.\d+)?)\s?%/g, (m, a, b) => `${num(a)} to ${num(b)} percent`);
  s = s.replace(/(\d[\d,]*(?:\.\d+)?)\s?%/g, (m, a) => `${num(a)} percent`);

  // Units after a number: "5 km", "3.2kg", "70°F".
  s = s.replace(new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s?${UNIT_RE}`, 'gu'), (m, a, u) => `${num(a)} ${UNITS[u] || u}`);

  // Decades: "1990s", "the '90s".
  s = s.replace(/\b(1[1-9]|20)(\d)0['’]?s\b/g, (m, c, d) => (+d === 0 ? (c === '20' ? 'two thousands' : under100(+c) + ' hundreds') : under100(+c) + ' ' + TENS[+d].replace(/y$/, 'ies')));
  s = s.replace(/['’](\d)0s\b/g, (m, d) => TENS[+d].replace(/y$/, 'ies'));

  // Section and version numbers: "2.1.1", "1.13.8".
  s = s.replace(/(?<![\d.])\b\d+(?:\.\d+){2,}\b(?!\.\d)/g, m => m.split('.').map(g => cardinal(+g)).join(' point '));

  // Reprint, order, product and case numbers are codes, not amounts: digit by digit.
  s = s.replace(/\b(reprint|order|product|item|case|catalog|catalogue|stock|part|ISBN|No\.|Nos?\.|#)(\s*(?:no\.|number|#)?\s*)(\d{4,})\b/gi, (m, w, mid, n) => (w === '#' ? 'number ' : w) + mid.replace('#', 'number ') + n.split('').map(d => ONES[+d]).join(' '));
  // Codes and phone numbers (three or more hyphenated groups, 7+ digits): digit by digit.
  s = s.replace(/\b\d+(?:[-–]\d+){2,}\b/g, m => m.replace(/\D/g, '').length >= 7 ? m.split(/[-–]/).map(g => g.split('').map(d => ONES[+d]).join(' ')).join(', ') : m);

  // Ranges: years "1990-1995" / "1990–95", other numbers "220–248".
  s = s.replace(/\b(1[1-9]\d\d|20\d\d)\s?[-–]\s?(\d{2}|\d{4})\b(?![.,]\d)/g, (m, a, b) => {
    const end = b.length === 2 ? +(a.slice(0, 2) + b) : +b;
    return end > +a ? `${year(+a)} to ${year(end)}` : m;
  });
  // Not chains like "1-2-3" or codes like "978-0-14".
  s = s.replace(/(?<![\d.,]|\d[-–])(\d[\d,]*(?:\.\d+)?)\s?[–-]\s?(\d[\d,]*(?:\.\d+)?)(?![\d.,]*\d|[-–]\d)/g, (m, a, b) => `${num(a)} to ${num(b)}`);

  // Ordinals: "1st", "22nd", "103rd".
  s = s.replace(/\b(\d[\d,]*)(st|nd|rd|th)\b/gi, (m, n) => ordinal(+n.replace(/,/g, '')));

  // Multipliers: "3x", "2.5x".
  s = s.replace(/\b(\d+(?:\.\d+)?)[x×](?![\p{L}\d])/gu, (m, a) => `${num(a)} times`);

  // Years: four digits from 1100 to 2099 with no comma.
  s = s.replace(/(?<![\d.,$€£¥])\b(1[1-9]\d\d|20\d\d)\b(?![.,]\d)/g, (m, y) => year(+y));

  // Other numbers: "1,234", "3.14", "42". Leading zeros are read digit by digit.
  s = s.replace(/(?<![\p{L}\d])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?![\p{L}\d])/gu, (m, i, f) => {
    if (/^0\d/.test(i) && !f) return i.split('').map(d => ONES[+d]).join(' ');
    return num(i + (f || ''));
  });

  // Roman numerals after words that number things, and "World War II".
  s = s.replace(/\b(Chapter|Part|Book|Volume|Section|Appendix|Act|Scene|Phase|Stage|Unit|Lecture|Module|Article|Title|War|Class|Type|Level|Round|Super Bowl)\s+([IVXLCDM]+)\b/g, (m, w, r) => {
    // A lone C, L, D or M is a letter ("Appendix C"), not a numeral.
    const n = r.length === 1 && !/[IVX]/.test(r) ? null : roman(r);
    return n ? `${w} ${cardinal(n)}` : m;
  });
  // Regnal numbers: "Henry VIII", "Louis XIV", "Pope John XXIII".
  s = s.replace(/\b(Henry|Edward|George|William|Richard|Charles|James|Louis|Elizabeth|Mary|Philip|Frederick|John|Paul|Pius|Benedict|Leo|Gregory|Napoleon|Peter|Catherine|Alexander|Nicholas|Ivan)\s+([IVXL]{2,}|[VX])\b/g, (m, w, r) => {
    const n = roman(r);
    return n ? `${w} the ${ordinal(n).replace(/^./, c => c.toUpperCase())}` : m;
  });
  // A heading that starts with a numeral and a period: "IV. Results".
  s = s.replace(/^([IVX]{1,6})\.(?=\s+[A-Z])/, (m, r) => { const n = roman(r); return n ? cardinal(n) + '.' : m; });

  return s.replace(/\s{2,}/g, ' ');
}
