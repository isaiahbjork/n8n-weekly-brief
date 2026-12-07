// How each unit of fact is written in the brief. The checker and the renderer both use these, so a number in
// the email is always exactly the string this file produced from the facts table.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const int = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const two = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const one = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const UNITS = ['usd', 'usd_cents', 'usd_change', 'count', 'pct', 'pct_change', 'days', 'date', 'text'];

/** Units written as a size only; the sentence says which way, and the checker holds it to the sign. */
export const CHANGE_UNITS = ['pct_change', 'usd_change'];

/** "2026-11-02" -> "Nov 2" */
export function shortDate(iso) {
  const [, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

export function formatValue(value, unit) {
  switch (unit) {
    case 'usd': return (value < 0 ? '-$' : '$') + int.format(Math.abs(Math.round(value)));
    case 'usd_cents': return (value < 0 ? '-$' : '$') + two.format(Math.abs(value));
    case 'usd_change': return '$' + int.format(Math.abs(Math.round(value)));
    case 'count': return int.format(value);
    case 'pct': return one.format(value * 100) + '%';
    // A change is written as a size; the sentence says which way. The checker makes sure it says the right way.
    case 'pct_change': {
      const p = Math.abs(value * 100);
      return (p >= 10 ? int.format(p) : one.format(p)) + '%';
    }
    case 'days': return `${int.format(value)} day${value === 1 ? '' : 's'}`;
    case 'date': return shortDate(value);
    case 'text': return String(value);
    default: throw new Error(`Unknown unit ${JSON.stringify(unit)}; expected one of ${UNITS.join(', ')}`);
  }
}
