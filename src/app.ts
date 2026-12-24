import express from "express";
import cors from "cors";
import helmet from "helmet";
import { allowedOrigins, isOriginAllowed } from "./config/env.js";
import authRoutes from "./modules/auth/auth.routes.js";
import leaderboardRoutes from "./modules/leaderboard/leaderboard.routes.js";
import userRoutes from "./modules/users/user.routes.js";
import matchRoutes from "./modules/matches/match.routes.js";

const app = express();

export { allowedOrigins };

app.set("trust proxy", 1);
app.use(
    helmet({
        crossOriginResourcePolicy: { policy: "cross-origin" },
    })
);
app.use(
    cors({
        origin: (origin, callback) => {
            if (isOriginAllowed(origin)) {
                callback(null, true);
                return;
            }
            callback(null, false);
        },
        credentials: true,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization"],
    })
);
app.use(express.json());

app.get("/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/matches", matchRoutes);
app.use("/api/leaderboard", leaderboardRoutes);

export default app;
