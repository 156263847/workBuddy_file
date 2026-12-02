/**
 * Convert a relative trajectory ([horizontal metres, altitude metres]) into
 * Cesium's flat [longitude, latitude, height] array format.
 *
 * The longitude conversion accounts for the latitude of the launch point;
 * this keeps east/west distances stable away from the equator while retaining
 * the legacy spherical-earth approximation used by the module.
 */
export function projectTracePoint(tracePoint, latitude, longitude, height, direction, earthRadius = 6378137) {
    const distance = Number(tracePoint?.[0]);
    const altitude = Number(tracePoint?.[1]);
    const lat = Number(latitude);
    const lon = Number(longitude);
    const baseHeight = Number(height);
    const heading = Number(direction) * Math.PI / 180;

    if (![distance, altitude, lat, lon, baseHeight, heading].every(Number.isFinite)) {
        throw new TypeError("Trajectory coordinates must be finite numbers");
    }

    const latitudeRadians = lat * Math.PI / 180;
    const northOffset = Math.cos(heading) * distance;
    const eastOffset = Math.sin(heading) * distance;
    const latitudeDegrees = northOffset * 180 / (earthRadius * Math.PI);
    const longitudeScale = Math.max(Math.cos(latitudeRadians), 1e-12);
    const longitudeDegrees = eastOffset * 180 / (earthRadius * longitudeScale * Math.PI);

    return [
        lon + longitudeDegrees,
        lat + latitudeDegrees,
        baseHeight + altitude
    ];
}

/**
 * Build one or more path segments. Segment ranges are inclusive so a shared
 * endpoint can be intentionally retained for backwards-compatible coloring.
 */
export function buildTraceSegments(traceValue, options) {
    const { latitude, longitude, height, direction, segments } = options;
    if (!Array.isArray(traceValue) || !Array.isArray(segments) || segments.length === 0) {
        throw new TypeError("traceValue and segments are required");
    }

    return segments.map(([start, end]) => {
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end >= traceValue.length) {
            throw new RangeError(`Invalid trajectory segment [${start}, ${end}]`);
        }
        return traceValue
            .slice(start, end + 1)
            .flatMap((point) => projectTracePoint(point, latitude, longitude, height, direction));
    });
}
