import { Schema, model, Types, type Document } from "mongoose";

export type MatchStatus =
    | "CHALLENGED"
    | "AGREED"
    | "SEARCHING_WATCHER"
    | "LOCKED"
    | "LIVE"
    | "COMPLETED"
    | "CANCELLED";

export type MatchOutcome =
    | "FIGHTER_A_WIN"
    | "FIGHTER_B_WIN"
    | "DRAW"
    | "NO_CONTEST";

export interface IMatch extends Document {
    fighterA: Types.ObjectId;
    fighterB: Types.ObjectId;
    watcher?: Types.ObjectId;
    city: string;
    status: MatchStatus;

    // Both fighters must confirm after seeing faces
    fighterAConfirmed: boolean;
    fighterBConfirmed: boolean;

    // Set only by the assigned Watcher
    locationPin?: {
        lat: number;
        lng: number;
        label?: string;
    };

    // Watcher's mandatory pre-fight checklist
    checklist: {
        identityVerified: boolean;
        noWeapons: boolean;
        soloConfirmed: boolean;
    };

    outcome?: MatchOutcome;
    cancelledBy?: Types.ObjectId;
}

const matchSchema = new Schema<IMatch>(
    {
        fighterA: { type: Schema.Types.ObjectId, ref: "User", required: true },
        fighterB: { type: Schema.Types.ObjectId, ref: "User", required: true },
        watcher: { type: Schema.Types.ObjectId, ref: "User" },
        city: { type: String, required: true, lowercase: true, trim: true },

        status: {
            type: String,
            enum: [
                "CHALLENGED",
                "AGREED",
                "SEARCHING_WATCHER",
                "LOCKED",
                "LIVE",
                "COMPLETED",
                "CANCELLED",
            ],
            default: "CHALLENGED",
        },

        fighterAConfirmed: { type: Boolean, default: false },
        fighterBConfirmed: { type: Boolean, default: false },

        locationPin: {
            lat: Number,
            lng: Number,
            label: String,
        },

        checklist: {
            identityVerified: { type: Boolean, default: false },
            noWeapons: { type: Boolean, default: false },
            soloConfirmed: { type: Boolean, default: false },
        },

        outcome: {
            type: String,
            enum: ["FIGHTER_A_WIN", "FIGHTER_B_WIN", "DRAW", "NO_CONTEST"],
        },
        cancelledBy: { type: Schema.Types.ObjectId, ref: "User" },
    },
    { timestamps: true }
);

export const Match = model<IMatch>("Match", matchSchema);