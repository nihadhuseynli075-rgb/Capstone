/** Which of these points lies closest to (x, y)? */
export function nearestIndex(points: { x: number; y: number }[], x: number, y: number): number {
  let best = 0;
  for (let index = 1; index < points.length; index += 1) {
    if (Math.hypot(points[index].x - x, points[index].y - y) < Math.hypot(points[best].x - x, points[best].y - y)) {
      best = index;
    }
  }
  return best;
}
