/** Format map coordinates as whole degrees, minutes and seconds. */
export function formatCoordinate(value: number, axis: "latitude" | "longitude"): string {
  let coordinate = value;
  if (axis === "longitude") {
    coordinate = ((value + 180) % 360 + 360) % 360 - 180;
    if (coordinate === -180 && value > 0) coordinate = 180;
  }
  // Round before splitting so 59.9 seconds carries into the next minute/degree.
  const totalSeconds = Math.round(Math.abs(coordinate) * 3600);
  const degrees = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  const negative = coordinate < 0 || Object.is(coordinate, -0);
  const hemisphere = axis === "latitude" ? (negative ? "S" : "N") : (negative ? "W" : "E");
  return `${degrees}°${String(minutes).padStart(2, "0")}′${String(seconds).padStart(2, "0")}″ ${hemisphere}`;
}
