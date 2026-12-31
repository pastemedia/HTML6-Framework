export const DEFAULT_FILMBACK_MM = 36;

/**
 * Horizontal FOV in radians from sensor width (default 36mm) and focal length (mm):
 *   hfov = 2 * atan(sensorWidth / (2 * focalLength))
 */
export function computeHorizontalFovRad(focalLengthMm: number, sensorWidthMm = DEFAULT_FILMBACK_MM): number {
  if (focalLengthMm <= 0 || sensorWidthMm <= 0) {
    throw new RangeError(`Focal length (${focalLengthMm}) and sensor width (${sensorWidthMm}) must be positive.`);
  }
  return 2 * Math.atan(sensorWidthMm / (2 * focalLengthMm));
}

export function computeHorizontalFovDeg(focalLengthMm: number, sensorWidthMm = DEFAULT_FILMBACK_MM): number {
  return (computeHorizontalFovRad(focalLengthMm, sensorWidthMm) * 180) / Math.PI;
}

/**
 * Vertical FOV in degrees for Three.js PerspectiveCamera from exact 36mm horizontal filmback & aspect ratio.
 */
export function computeVerticalFovDeg(
  focalLengthMm: number,
  aspect: number,
  sensorWidthMm = DEFAULT_FILMBACK_MM
): number {
  const hfovRad = computeHorizontalFovRad(focalLengthMm, sensorWidthMm);
  const vfovRad = 2 * Math.atan(Math.tan(hfovRad / 2) / aspect);
  return (vfovRad * 180) / Math.PI;
}
