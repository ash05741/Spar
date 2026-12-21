/**
 * Great-circle distance between two GPS coordinates using the Haversine formula.
 * Returns distance in kilometers rounded to 2 decimal places.
 */
export function getDistanceKm(
    lat1: number,
    lng1: number,
    lat2: number,
    lng2: number
): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const EARTH_RADIUS_KM = 6371;

    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const sinLat = Math.sin(dLat / 2);
    const sinLng = Math.sin(dLng / 2);

    const a =
        sinLat * sinLat +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * sinLng * sinLng;
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return Number((EARTH_RADIUS_KM * c).toFixed(2));
}
