import http from "http";
import app from "./app.js";
import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
import { initSocket } from "./socket/socket.js";

const server = http.createServer(app);
initSocket(server);

async function start() {
    await connectDB();
    server.listen(env.PORT, "0.0.0.0", () => {
        console.log(`Server running on http://0.0.0.0:${env.PORT}`);
        console.log("Allowed CORS origins:", env.allowedOrigins);
    });
}

start().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
});