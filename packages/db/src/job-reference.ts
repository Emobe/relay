// A job's reference: its day, then its number that day, such as
// NL-20261208-0001. Unique in its organisation. No database.

// The most four digits can count.
export const MAX_JOBS_PER_DAY = 9999;

// What every reference of the day starts with. day is "YYYY-MM-DD".
export const referencePrefix = (day: string) => `NL-${day.replaceAll("-", "")}-`;

// number counts from 1.
export const referenceOf = (day: string, number: number) =>
  `${referencePrefix(day)}${String(number).padStart(4, "0")}`;
