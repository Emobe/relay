// The single row an insert returned, or an error naming what was not made.
export function one<T>(rows: T[], what: string): T {
  const [row] = rows;
  if (row === undefined) throw new Error(`${what} not created`);
  return row;
}
