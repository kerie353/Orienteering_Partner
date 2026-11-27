import { Anchor, XY } from './model';

export type Fix = { latitude: number; longitude: number; accuracy: number; timestamp: number };

export function calibration(anchors: Anchor[]) {
  if (anchors.length < 3 || anchors.some((anchor) => anchor.accuracy > 35)) return null;
  const reference = anchors[0];
  const longitudeScale = 111320 * Math.cos(reference.latitude * Math.PI / 180);
  const row = (fix: { latitude: number; longitude: number }) => [
    1, (fix.longitude - reference.longitude) * longitudeScale, (fix.latitude - reference.latitude) * 111320,
  ];
  const input = anchors.map(row);
  const matrix = Array.from({ length: 3 }, (_, i) => [
    ...Array.from({ length: 3 }, (_, j) => input.reduce((sum, r) => sum + r[i] * r[j], 0)),
    ...[0, 1].map((axis) => input.reduce((sum, r, k) => sum + r[i] * anchors[k].xy[axis], 0)),
  ]);
  for (let i = 0; i < 3; i++) {
    let pivot = i;
    for (let j = i + 1; j < 3; j++) {
      if (Math.abs(matrix[j][i]) > Math.abs(matrix[pivot][i])) pivot = j;
    }
    if (Math.abs(matrix[pivot][i]) < 1e-8) return null;
    [matrix[i], matrix[pivot]] = [matrix[pivot], matrix[i]];
    const denominator = matrix[i][i];
    matrix[i] = matrix[i].map((value) => value / denominator);
    for (let j = 0; j < 3; j++) {
      if (i === j) continue;
      const factor = matrix[j][i];
      matrix[j] = matrix[j].map((value, k) => value - factor * matrix[i][k]);
    }
  }
  const project = (fix: { latitude: number; longitude: number }): XY => {
    const vector = row(fix);
    return [3, 4].map((column) => matrix.reduce((sum, r, i) => sum + r[column] * vector[i], 0)) as XY;
  };
  const pivot = matrix[1][3] * matrix[2][4] - matrix[1][4] * matrix[2][3];
  if (Math.abs(pivot) < 1e-6) return null;
  function locate([x, y]: XY) {
    const dx = x - matrix[0][3];
    const dy = y - matrix[0][4];
    const east = (dx * matrix[2][4] - dy * matrix[2][3]) / pivot;
    const north = (dy * matrix[1][3] - dx * matrix[1][4]) / pivot;
    return { latitude: reference.latitude + north / 111320, longitude: reference.longitude + east / longitudeScale };
  }
  return { project, locate };
}
