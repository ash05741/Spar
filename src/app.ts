import express from "express";
import cors from "cors";
import authRoutes from "./modules/auth/auth.routes.js";
import leaderboardRoutes from "./modules/leaderboard/leaderboard.routes.js";
import userRoutes from "./modules/users/user.routes.js";
import matchRoutes from "./modules/matches/match.routes.js";

const app = express();

app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/matches", matchRoutes);
app.use("/api/leaderboard", leaderboardRoutes);

export default app;