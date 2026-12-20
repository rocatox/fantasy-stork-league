// Encoded polyline deltas in the source's [longitude, latitude] order.
// The display map has six decimal places. Reject new precision rather than
// silently rounding. The race boundary is a separate dataset.
export function encodeRing(ring) {
  const previous = [0, 0];
  let result = '';
  for (const point of ring) {
    for (let axis = 0; axis < 2; axis++) {
      const value = Math.round(point[axis] * 1e6);
      if (value / 1e6 !== point[axis] || Math.abs(value) > 180e6)
        throw new Error('Unsupported display coordinate');
      const delta = value - previous[axis];
      previous[axis] = value;
      let bits = (delta << 1) ^ (delta >> 31);
      while (bits >= 32) {
        result += String.fromCharCode(63 + (32 | (bits & 31)));
        bits >>>= 5;
      }
      result += String.fromCharCode(63 + bits);
    }
  }
  return result;
}

export function decodeRing(encoded) {
  let cursor = 0, x = 0, y = 0;
  const points = [];
  function delta() {
    let bits = 0, shift = 0, group;
    do {
      group = encoded.charCodeAt(cursor++) - 63;
      if (!(group >= 0 && group <= 63) || shift > 25)
        throw new Error('Invalid display ring');
      bits |= (group & 31) << shift;
      shift += 5;
    } while (group >= 32);
    return (bits >>> 1) ^ -(bits & 1);
  }
  while (cursor < encoded.length) {
    x += delta();
    y += delta();
    points.push([x / 1e6, y / 1e6]);
  }
  return points;
}
