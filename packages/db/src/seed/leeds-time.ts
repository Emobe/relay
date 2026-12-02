// Dates in Leeds. A day is a "YYYY-MM-DD" string, as Postgres returns a date
// column; instants are Dates. Leeds is on GMT in winter and BST in summer.

const LEEDS = "Europe/London";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const wallClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: LEEDS,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function parts(at: Date) {
  const values = Object.fromEntries(wallClock.formatToParts(at).map((p) => [p.type, p.value]));
  const read = (type: string) => Number(values[type]);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second"),
  };
}

// How far Leeds' clocks are ahead of UTC at that instant, in milliseconds.
function offsetAt(at: Date): number {
  const p = parts(at);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(at.getTime() / 1000) * 1000;
}

const pad = (value: number) => String(value).padStart(2, "0");

// The date in Leeds at that instant.
export function leedsDay(at: Date): string {
  const p = parts(at);
  return `${String(p.year)}-${pad(p.month)}-${pad(p.day)}`;
}

function utcMidnight(day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  if (year === undefined || month === undefined || date === undefined) {
    throw new RangeError(`not a day: ${day}`);
  }
  return Date.UTC(year, month - 1, date);
}

// The instant the day starts in Leeds. The clocks change at 01:00 UTC, after
// Leeds' midnight, so the offset in force an hour before UTC midnight is the
// one at Leeds' midnight.
export function leedsMidnight(day: string): Date {
  const utc = utcMidnight(day);
  return new Date(utc - offsetAt(new Date(utc - 60 * MINUTE)));
}

// The day n days after (or before, when negative) the given one.
export function addDays(day: string, n: number): string {
  return new Date(utcMidnight(day) + n * DAY).toISOString().slice(0, 10);
}

export const minutesAfter = (at: Date, minutes: number) =>
  new Date(at.getTime() + minutes * MINUTE);
