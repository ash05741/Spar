import { fuzzCoordinates } from "../../core/privacy/fuzzer.js";

export interface ActiveFighter {
    userId: string;
    callSign: string;
    avatarUrl: string;
    heightCm: number;
    weightKg: number;
    fightingStyle: string;
    rank: number;
    wins: number;
    losses: number;
    city: string;
    // Exact coords stay server-side; fuzzed coords go to the map
    exactCoords: { lat: number; lng: number };
    fuzzedCoords: { lat: number; lng: number };
}

// Map<city, Map<userId, ActiveFighter>>
const cityRadar = new Map<string, Map<string, ActiveFighter>>();

export function upsertFighterOnRadar(
    fighter: Omit<ActiveFighter, "fuzzedCoords">
) {
    if (!cityRadar.has(fighter.city)) {
        cityRadar.set(fighter.city, new Map());
    }

    const fuzzedCoords = fuzzCoordinates(
        fighter.exactCoords.lat,
        fighter.exactCoords.lng
    );

    cityRadar.get(fighter.city)!.set(fighter.userId, {
        ...fighter,
        fuzzedCoords,
    });
}

export function removeFighterFromRadar(city: string, userId: string) {
    cityRadar.get(city)?.delete(userId);
}

export function getFighterExactCoords(
    city: string,
    userId: string
): { lat: number; lng: number } | null {
    return cityRadar.get(city)?.get(userId)?.exactCoords ?? null;
}

// Strips exactCoords before sending to clients
export function getPublicCityRadar(city: string) {
    const fighters = cityRadar.get(city);
    if (!fighters) return [];

    return Array.from(fighters.values()).map(({ exactCoords: _, ...publicCard }) => publicCard);
}