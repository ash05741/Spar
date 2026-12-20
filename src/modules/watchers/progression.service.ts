import { User } from "../users/user.model.js";
import type { MatchOutcome } from "../matches/match.model.js";

function calculateWatcherTier(totalMatches: number, conductScore: number): 0 | 1 | 2 | 3 {
    if (conductScore < 80) return 0;
    if (totalMatches >= 30) return 3;
    if (totalMatches >= 15) return 2;
    if (totalMatches >= 5) return 1;
    return 0;
}

export async function applyMatchResult(
    fighterAId: string,
    fighterBId: string,
    watcherId: string,
    outcome: MatchOutcome
) {
    const [fighterA, fighterB, watcher] = await Promise.all([
        User.findById(fighterAId),
        User.findById(fighterBId),
        User.findById(watcherId),
    ]);

    if (!fighterA || !fighterB) return;

    if (outcome !== "NO_CONTEST") {
        fighterA.totalMatches += 1;
        fighterB.totalMatches += 1;

        // Both earn XP for stepping up; winner gets rank boost
        fighterA.xp += 50;
        fighterB.xp += 50;

        if (outcome === "FIGHTER_A_WIN") {
            fighterA.wins += 1;
            fighterB.losses += 1;
            fighterA.rank += 25;
            fighterB.rank = Math.max(0, fighterB.rank - 15);
        } else if (outcome === "FIGHTER_B_WIN") {
            fighterB.wins += 1;
            fighterA.losses += 1;
            fighterB.rank += 25;
            fighterA.rank = Math.max(0, fighterA.rank - 15);
        }

        fighterA.watcherTier = calculateWatcherTier(fighterA.totalMatches, fighterA.conductScore);
        fighterB.watcherTier = calculateWatcherTier(fighterB.totalMatches, fighterB.conductScore);

        await Promise.all([fighterA.save(), fighterB.save()]);
    }

    // Reward Watcher with XP for overseeing the match
    if (watcher) {
        watcher.xp += 30;
        await watcher.save();
    }
}