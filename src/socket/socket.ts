import type { Server as HttpServer } from "http";
import { Server, type Socket } from "socket.io";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { registerRadarHandlers } from "../modules/radar/radar.socket.js";
import { registerMatchHandlers } from "../modules/matches/match.socket.js";
import { registerWatcherHandlers } from "../modules/watchers/watcher.socket.js";

export interface AuthedSocket extends Socket {
    data: {
        userId: string;
        city: string;
    };
}

export function initSocket(httpServer: HttpServer) {
    const io = new Server(httpServer, {
        cors: { origin: "*" },
    });

    // Verify JWT on every socket connection
    io.use((socket, next) => {
        const token = socket.handshake.auth?.token as string | undefined;
        if (!token) {
            return next(new Error("Missing auth token"));
        }

        try {
            const payload = jwt.verify(token, env.JWT_SECRET) as {
                userId: string;
                city: string;
            };
            socket.data.userId = payload.userId;
            socket.data.city = payload.city;
            next();
        } catch {
            next(new Error("Invalid or expired token"));
        }
    });

    io.on("connection", (socket: AuthedSocket) => {
        const { userId, city } = socket.data;

        // Join personal room (for challenges) and city room (for radar)
        socket.join(`user:${userId}`);
        socket.join(`city:${city}`);

        registerRadarHandlers(io, socket);
        registerMatchHandlers(io, socket);
        registerWatcherHandlers(io, socket);

        console.log(`Socket connected: ${userId} (${city})`);

        socket.on("disconnect", () => {
            console.log(`Socket disconnected: ${userId}`);
        });
    });

    return io;
}