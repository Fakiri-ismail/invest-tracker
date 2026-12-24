export function makeFormatters(currency) {
  const locale = navigator.language || 'en-US';
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const moneyInt = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const moneySigned = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2, signDisplay: 'always' });
  const pct = new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const pctSigned = new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: 'always' });
  const compact = new Intl.NumberFormat(locale, { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 });
  const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 });
  const dateShort = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const monthLong = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });
  const monthNarrow = new Intl.DateTimeFormat(locale, { month: 'narrow' });
  const monthShort = new Intl.DateTimeFormat(locale, { month: 'short' });
  const parse = (iso) => new Date(iso + 'T12:00:00');
  return {
    money: (v) => money.format(v),
    moneyInt: (v) => moneyInt.format(v),
    signed: (v) => moneySigned.format(Math.abs(v) < 0.005 ? 0 : v),
    pct: (v) => pct.format(v),
    pctSigned: (v) => pctSigned.format(Math.abs(v) < 0.00005 ? 0 : v),
    compact: (v) => compact.format(v),
    num: (v) => num.format(v),
    date: (d) => dateShort.format(typeof d === 'string' ? parse(d) : d),
    month: (d) => monthLong.format(d),
    monthNarrow: (d) => monthNarrow.format(d),
    monthShort: (d) => monthShort.format(d),
  };
}

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const gainClass = (v) => (v > 0.000001 ? 'pos' : v < -0.000001 ? 'neg' : '');
