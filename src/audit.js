// An independent pass over what was actually sent: take the email's text, blank out every value the facts
// table can render, every name and the report's own window, and report any number left. Used by
// scripts/eval.mjs and the n8n evaluation workflow.
import { findNumbers, literalText, METHOD_PHRASES } from './checker.js';
import { formatValue } from './format.js';

export function untracedNumbers(text, facts) {
  // The first line is the date line ("Week of Sep 14–20"), written from the week facts by code.
  const body = String(text).split('WHERE EVERY NUMBER COMES FROM')[0].split('\n').slice(1).join('\n');
  const shown = facts.filter(f => f.unit !== 'text').map(f => formatValue(f.value, f.unit));
  const names = [...facts.filter(f => f.unit === 'text').map(f => String(f.value)), ...facts.map(f => f.source.split(' ')[0])];
  const allowed = [...new Set([...shown, ...names, ...METHOD_PHRASES])].sort((a, b) => b.length - a.length);
  return findNumbers(literalText(body, allowed)).map(n => n.found);
}
