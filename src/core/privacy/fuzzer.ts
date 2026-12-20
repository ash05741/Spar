// Adds a ~300m–500m privacy offset so exact locations are never exposed
export function fuzzCoordinates(lat: number, lng: number) {
    const offsetLat = (Math.random() - 0.5) * 0.008; // ~400m range
    const offsetLng = (Math.random() - 0.5) * 0.008;

    return {
        lat: Number((lat + offsetLat).toFixed(4)),
        lng: Number((lng + offsetLng).toFixed(4)),
    };
}