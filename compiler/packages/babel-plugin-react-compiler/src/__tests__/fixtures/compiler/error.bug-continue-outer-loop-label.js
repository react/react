// Both labels target the outer loop, even from inside the inner loop.
function useFilteredRows(rows) {
  const result = [];
  outer: nextRow: for (const row of rows) {
    for (const value of row) {
      if (value === null) {
        continue outer;
      }
      if (value === false) {
        continue nextRow;
      }
    }
    result.push(row);
  }
  return result;
}

export const FIXTURE_ENTRYPOINT = {
  fn: useFilteredRows,
  params: [[[null, 1], [2], [false, 3], [4]]],
};
