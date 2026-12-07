// Calendar maths in a named timezone, DST-safe. No dependencies: Intl does the zone rules.
// Inlined into the workflow's Code nodes by scripts/build-workflow.mjs and imported by the tests.

const DAY_MS = 86_400_000;
const partsFormatters = new Map();

function formatterFor(tz) {
  let f = partsFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    partsFormatters.set(tz, f);
  }
  return f;
}

const WEEKDAYS = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** Wall-clock parts of an instant in `tz`. weekday: 1 = Monday ... 7 = Sunday. */
export function zonedParts(instant, tz) {
  const p = {};
  for (const { type, value } of formatterFor(tz).formatToParts(new Date(instant))) p[type] = value;
  return {
    year: +p.year, month: +p.month, day: +p.day,
    hour: +p.hour, minute: +p.minute, second: +p.second,
    weekday: WEEKDAYS[p.weekday],
  };
}

/** Offset of `tz` from UTC at `instant`, in minutes (New York in winter: -300). */
export function offsetMinutes(instant, tz) {
  const p = zonedParts(instant, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(instant / 1000) * 1000) / 60_000);
}

/**
 * The UTC instant of a wall-clock time in `tz`. A time skipped by a spring-forward gap resolves to the
 * instant just after the gap; a time that happens twice in the autumn resolves to the first one.
 */
export function zonedToUtc({ year, month, day, hour = 0, minute = 0 }, tz) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // Try the offsets in force a day either side; keep the candidates that read back as the same wall time.
  const offsets = [...new Set([offsetMinutes(wall - DAY_MS, tz), offsetMinutes(wall + DAY_MS, tz)])];
  const exact = offsets
    .map(o => wall - o * 60_000)
    .filter(t => {
      const p = zonedParts(t, tz);
      return p.year === year && p.month === month && p.day === day && p.hour === hour && p.minute === minute;
    })
    .sort((a, b) => a - b);
  if (exact.length) return exact[0];
  return wall - Math.min(...offsets) * 60_000; // inside a gap: the clock jumped past it
}

/** "2026-09-14" -> { year, month, day } */
export function parseDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new Error(`Expected a date like 2026-09-14, got ${JSON.stringify(iso)}`);
  return { year: +m[1], month: +m[2], day: +m[3] };
}

/** Calendar arithmetic on plain dates (no zone involved). */
export function addDays(iso, n) {
  const { year, month, day } = parseDate(iso);
  return new Date(Date.UTC(year, month - 1, day + n)).toISOString().slice(0, 10);
}

export function weekdayOf(iso) {
  const { year, month, day } = parseDate(iso);
  return ((new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7) + 1;
}

/** The local calendar date of an instant in `tz`. */
export function localDate(instant, tz) {
  const p = zonedParts(instant, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * A reporting week: Monday 00:00 to the next Monday 00:00 in the business timezone, as UTC instants.
 * A week that contains a DST change is 167 or 169 hours long, which is correct.
 */
export function weekWindow(weekStart, tz) {
  if (weekdayOf(weekStart) !== 1) throw new Error(`A reporting week starts on a Monday; ${weekStart} is not one`);
  const weekEnd = addDays(weekStart, 6);
  return {
    week_start: weekStart,
    week_end: weekEnd,
    start: zonedToUtc(parseDate(weekStart), tz),
    end: zonedToUtc(parseDate(addDays(weekStart, 7)), tz),
  };
}

/** The Monday that starts the last complete week before `instant`, in `tz`. */
export function lastCompleteWeekStart(instant, tz) {
  const today = localDate(instant, tz);
  return addDays(today, -(weekdayOf(today) - 1) - 7);
}

/**
 * Which recipients are due at `instant`: those for whom it is Monday, at or after the send hour, local time, and
 * who have not had their week's brief yet. The workflow's Schedule Trigger fires at minute 0 of every hour, so a
 * reader is normally due once, at 07:00 their time, across DST changes; if that firing is missed (n8n was down)
 * the next one catches up, and `delivered` ([{week_start, email}] from the delivery log) stops repeats.
 *
 * A reader's week is the business's last complete week as of their own Monday 07:00. A reader far east of the
 * business (Auckland for a New York shop) reaches Monday while the business is still in Sunday, so they get the
 * week before; fixing it at their 07:00 keeps a catch-up later that day on the same week.
 */
export function dueRecipients(instant, recipients, { businessTz, weekday = 1, hour = 7, delivered = [] }) {
  const done = new Set(delivered.map(d => `${d.week_start} ${String(d.email).toLowerCase()}`));
  return recipients.flatMap(r => {
    const p = zonedParts(instant, r.timezone);
    if (p.weekday !== weekday || p.hour < hour) return [];
    const today = localDate(instant, r.timezone);
    const weekStart = lastCompleteWeekStart(zonedToUtc({ ...parseDate(today), hour }, r.timezone), businessTz);
    if (done.has(`${weekStart} ${String(r.email).toLowerCase()}`)) return [];
    return [{ ...r, local_time: `${today} ${String(p.hour).padStart(2, '0')}:00`, week_start: weekStart }];
  });
}

/** The UTC instant a recipient's Monday send falls on, for the week starting `weekStart` (sent the Monday after). */
export function sendInstant(weekStart, recipient, { hour = 7 } = {}) {
  return zonedToUtc({ ...parseDate(addDays(weekStart, 7)), hour }, recipient.timezone);
}
