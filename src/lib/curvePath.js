const slopesOf = (points) =>
  points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0] || 1));

function tangentsOf(points) {
  const slopes = slopesOf(points);
  return points.map((_, i) => {
    if (i === 0) return slopes[0];
    if (i === points.length - 1) return slopes[i - 1];
    const before = slopes[i - 1];
    const after = slopes[i];
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
}

export function curvePath(points) {
  if (!points.length) return "";
  const [[startX, startY]] = points;
  if (points.length === 1) return `M${startX},${startY}`;
  const tangents = tangentsOf(points);
  const curves = points.slice(1).map(([x, y], i) => {
    const [fromX, fromY] = points[i];
    const third = (x - fromX) / 3;
    return `C${fromX + third},${fromY + tangents[i] * third} ${x - third},${
      y - tangents[i + 1] * third
    } ${x},${y}`;
  });
  return `M${startX},${startY}${curves.join("")}`;
}

export const curveArea = (points, baseline) =>
  points.length
    ? `${curvePath(points)}L${points[points.length - 1][0]},${baseline}L${points[0][0]},${baseline}Z`
    : "";
