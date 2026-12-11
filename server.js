
import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import { createServer } from "http";
import { Server } from "socket.io";

dotenv.config();

const app = express();
const httpServer = createServer(app);

const PORT = 5000;
const API_KEY = process.env.TMDB_API_KEY;
const BASE_URL = "https://api.themoviedb.org/3";

app.use(cors({
  origin: "http://localhost:5173"
}));

app.use(express.json());

const io = new Server(httpServer, {
  cors: {
    origin: "http://localhost:5173",
    methods: ["GET", "POST"]
  }
});

const rooms = new Map();

// Check whether a socket belongs to a room
function isRoomMember(socket, roomCode) {
  const room = rooms.get(roomCode);
  return room && socket.rooms.has(roomCode);
}

// Popular movies
app.get("/api/movies", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({
        message: "TMDB API key is missing"
      });
    }

    const response = await fetch(
      `${BASE_URL}/movie/popular?api_key=${API_KEY}&language=en-US&page=1`
    );

    if (!response.ok) {
      return res.status(response.status).json({
        message: "TMDB request failed"
      });
    }

    const data = await response.json();
    res.json(data.results || []);
  } catch (error) {
    console.error("Movies error:", error);
    res.status(500).json({ message: "Backend server error" });
  }
});

// Search movies
app.get("/api/search", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({
        message: "TMDB API key is missing"
      });
    }

    const query = req.query.query;

    if (!query) {
      return res.status(400).json({
        message: "Search query is required"
      });
    }

    const response = await fetch(
      `${BASE_URL}/search/movie?api_key=${API_KEY}&query=${encodeURIComponent(query)}`
    );

    if (!response.ok) {
      return res.status(response.status).json({
        message: "TMDB search failed"
      });
    }

    const data = await response.json();
    res.json(data.results || []);
  } catch (error) {
    console.error("Search error:", error);
    res.status(500).json({ message: "Backend server error" });
  }
});

// Get movie trailer
app.get("/api/movies/:id/videos", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({
        message: "TMDB API key is missing"
      });
    }

    const response = await fetch(
      `${BASE_URL}/movie/${req.params.id}/videos?api_key=${API_KEY}&language=en-US`
    );

    if (!response.ok) {
      return res.status(response.status).json({
        message: "Could not fetch movie videos"
      });
    }

    const data = await response.json();

    const trailer = (data.results || []).find(
      video =>
        video.site === "YouTube" &&
        video.type === "Trailer" &&
        video.official === true
    ) || (data.results || []).find(
      video =>
        video.site === "YouTube" &&
        video.type === "Trailer"
    );

    res.json({
      trailer: trailer || null,
      videos: data.results || []
    });
  } catch (error) {
    console.error("Trailer error:", error);
    res.status(500).json({
      message: "Could not fetch trailer"
    });
  }
});

// Generate room code
function generateRoomCode() {
  let code;

  do {
    code = Math.random().toString(36).substring(2, 8).toUpperCase();
  } while (rooms.has(code));

  return code;
}

// Socket.IO
io.on("connection", socket => {
  console.log("User connected:", socket.id);

  // Create room
  socket.on("create-room", ({ username }, callback) => {
    const roomCode = generateRoomCode();

    const room = {
      code: roomCode,
      host: socket.id,
      users: [{
        id: socket.id,
        username: username || "Host"
      }],
      messages: [],
      selectedMovie: null,
      trailer: null,
      playback: {
        isPlaying: false,
        currentTime: 0
      }
    };

    rooms.set(roomCode, room);
    socket.join(roomCode);

    callback?.({
      success: true,
      room
    });

    console.log("Room created:", roomCode);
  });

  // Join room
  socket.on("join-room", ({ roomCode, username }, callback) => {
    const code = roomCode?.trim().toUpperCase();
    const room = rooms.get(code);

    if (!room) {
      return callback?.({
        success: false,
        message: "Room not found. Check the room code."
      });
    }

    const alreadyJoined = room.users.some(
      user => user.id === socket.id
    );

    if (!alreadyJoined) {
      room.users.push({
        id: socket.id,
        username: username || "Guest"
      });
    }

    socket.join(code);

    callback?.({
      success: true,
      room
    });

    io.to(code).emit("room-updated", room);
    console.log("User joined room:", code);
  });

  // Chat
  socket.on("send-message", ({ roomCode, username, message }) => {
    const code = roomCode?.trim().toUpperCase();
    const room = rooms.get(code);

    if (!room || !socket.rooms.has(code) || !message?.trim()) return;

    const chatMessage = {
      id: `${Date.now()}-${socket.id}`,
      username: username || "Guest",
      message: message.trim(),
      time: new Date().toISOString()
    };

    room.messages.push(chatMessage);
    io.to(code).emit("new-message", chatMessage);
  });

  // Select movie
  socket.on("select-movie", ({ roomCode, movie }) => {
    const code = roomCode?.trim().toUpperCase();
    const room = rooms.get(code);

    if (!room || !socket.rooms.has(code) || !movie) return;

    room.selectedMovie = movie;
    room.trailer = null;

    room.playback = {
      isPlaying: false,
      currentTime: 0
    };

    io.to(code).emit("movie-selected", {
      movie,
      playback: room.playback
    });

    io.to(code).emit("room-updated", room);
  });

  // Playback update
  socket.on("playback-change", ({ roomCode, isPlaying, currentTime }) => {
    const code = roomCode?.trim().toUpperCase();
    const room = rooms.get(code);

    if (!room || !socket.rooms.has(code)) return;

    room.playback = {
      isPlaying: Boolean(isPlaying),
      currentTime: Math.max(0, Number(currentTime) || 0)
    };

    io.to(code).emit("playback-updated", room.playback);
  });

  // Video seek
  socket.on("seek-video", ({ roomCode, currentTime }) => {
    const code = roomCode?.trim().toUpperCase();
    const room = rooms.get(code);

    if (!room || !socket.rooms.has(code)) return;

    room.playback.currentTime = Math.max(
      0,
      Number(currentTime) || 0
    );

    io.to(code).emit("video-seeked", {
      currentTime: room.playback.currentTime
    });
  });

  // ==============================
  // WEBRTC VIDEO / VOICE CALL EVENTS
  // ==============================

  // Caller sends the initial WebRTC offer
  socket.on("call-user", ({ roomCode, targetId, signal, username }) => {
    const code = roomCode?.trim().toUpperCase();
    const room = rooms.get(code);

    if (
      !room ||
      !socket.rooms.has(code) ||
      !targetId ||
      !room.users.some(user => user.id === targetId)
    ) {
      return;
    }

    io.to(targetId).emit("incoming-call", {
      from: socket.id,
      username: username || "Guest",
      signal,
      roomCode: code
    });

    console.log("Call request:", socket.id, "to", targetId);
  });

  // Receiver sends the WebRTC answer
  socket.on("answer-call", ({ roomCode, callerId, signal }) => {
    const code = roomCode?.trim().toUpperCase();
    const room = rooms.get(code);

    if (
      !room ||
      !socket.rooms.has(code) ||
      !callerId ||
      !room.users.some(user => user.id === callerId)
    ) {
      return;
    }

    io.to(callerId).emit("call-answered", {
      from: socket.id,
      signal,
      roomCode: code
    });

    console.log("Call answered:", socket.id);
  });

  // Relay additional WebRTC signaling data (ICE candidates)
  socket.on("webrtc-signal", ({ roomCode, targetId, signal }) => {
    const code = roomCode?.trim().toUpperCase();
    const room = rooms.get(code);

    if (
      !room ||
      !socket.rooms.has(code) ||
      !targetId ||
      !room.users.some(user => user.id === targetId)
    ) {
      return;
    }

    io.to(targetId).emit("webrtc-signal", {
      from: socket.id,
      signal,
      roomCode: code
    });
  });

  // End a call
  socket.on("end-call", ({ roomCode, targetId }) => {
    const code = roomCode?.trim().toUpperCase();

    if (!isRoomMember(socket, code) || !targetId) return;

    io.to(targetId).emit("call-ended", {
      from: socket.id,
      roomCode: code
    });

    console.log("Call ended:", socket.id);
  });

  // Disconnect
  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id);

    for (const [roomCode, room] of rooms.entries()) {
      const wasHost = room.host === socket.id;

      room.users = room.users.filter(
        user => user.id !== socket.id
      );

      // Tell other room members this user disconnected
      socket.to(roomCode).emit("participant-disconnected", {
        userId: socket.id
      });

      if (room.users.length === 0) {
        rooms.delete(roomCode);
        console.log("Room deleted:", roomCode);
        continue;
      }

      if (wasHost) {
        room.host = room.users[0].id;
      }

      io.to(roomCode).emit("room-updated", room);
    }
  });
});

// Start server
httpServer.listen(PORT, () => {
  console.log(`Backend running at http://localhost:${PORT}`);
  console.log("Socket.IO real-time server is ready!");
  console.log("WebRTC signaling is ready!");
});
