
import { useState, useEffect, useRef } from "react";
import {
  Film, Search, Heart, Users, Play, Star, Plus,
  Clapperboard, Sparkles, Copy, Send, MessageCircle,
  Video, Pause, ExternalLink
} from "lucide-react";
import { io } from "socket.io-client";
import VideoCall from "./VideoCall";
import "./App.css";

const IMAGE_URL = "https://image.tmdb.org/t/p/w500";
const API_URL = "http://localhost:5000/api";

function App() {
  const [activeTab, setActiveTab] = useState("Discover");
  const [search, setSearch] = useState("");
  const [movies, setMovies] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [activeRoom, setActiveRoom] = useState(null);
  const [roomCode, setRoomCode] = useState("");
  const [username, setUsername] = useState("Guest");
  const [message, setMessage] = useState("");
  const [chatMessages, setChatMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [socketConnected, setSocketConnected] = useState(false);
  const [trailer, setTrailer] = useState(null);
  const [trailerLoading, setTrailerLoading] = useState(false);
  const [playerReady, setPlayerReady] = useState(false);
  const [playerError, setPlayerError] = useState("");

  const socketRef = useRef(null);
  const chatEndRef = useRef(null);
  const playerRef = useRef(null);
  const applyingRemoteRef = useRef(false);
  const lastTimeRef = useRef(0);

  // Socket connection
  useEffect(() => {
    const socket = io("http://localhost:5000");
    socketRef.current = socket;

    socket.on("connect", () => setSocketConnected(true));
    socket.on("disconnect", () => setSocketConnected(false));

    socket.on("room-updated", (updatedRoom) => {
      setActiveRoom((previous) => {
        if (!previous || previous.code !== updatedRoom.code) {
          return previous;
        }
        return { ...updatedRoom, name: previous.name };
      });

      setRooms((previous) =>
        previous.map((room) =>
          room.code === updatedRoom.code
            ? { ...updatedRoom, name: room.name }
            : room
        )
      );
    });

    socket.on("new-message", (newMessage) => {
      setChatMessages((previous) => [...previous, newMessage]);
    });

    // Backend sends { movie, playback }
    socket.on("movie-selected", (data) => {
      const movie = data?.movie || data;
      setActiveRoom((previous) =>
        previous ? {
          ...previous,
          selectedMovie: movie,
          playback: data?.playback || {
            isPlaying: false,
            currentTime: 0
          }
        } : previous
      );
      setTrailer(null);
      setPlayerReady(false);
    });

    // Synchronize playback from other members
    socket.on("playback-updated", (playback) => {
      applyRemotePlayback(playback);
    });

    socket.on("video-seeked", ({ currentTime }) => {
      if (!playerRef.current) return;

      applyingRemoteRef.current = true;
      playerRef.current.seekTo(currentTime, true);
      lastTimeRef.current = currentTime;

      setTimeout(() => {
        applyingRemoteRef.current = false;
      }, 1000);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  // Apply remote play/pause and position
  const applyRemotePlayback = (playback) => {
    if (!playerRef.current || !playback) return;

    applyingRemoteRef.current = true;

    const player = playerRef.current;
    const current = player.getCurrentTime?.() || 0;

    if (Math.abs(current - playback.currentTime) > 2) {
      player.seekTo(playback.currentTime, true);
      lastTimeRef.current = playback.currentTime;
    }

    if (playback.isPlaying) {
      player.playVideo();
    } else {
      player.pauseVideo();
    }

    setTimeout(() => {
      applyingRemoteRef.current = false;
    }, 1200);
  };

  // Fetch movies
  useEffect(() => {
    const fetchMovies = async () => {
      try {
        setLoading(true);
        setError("");

        const response = await fetch(`${API_URL}/movies`);
        if (!response.ok) throw new Error("Unable to load movies.");

        const data = await response.json();
        setMovies(data);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    fetchMovies();
  }, []);

  // Search movies
  const handleSearch = async (query) => {
    setSearch(query);

    try {
      setLoading(true);
      setError("");

      const url = query.trim()
        ? `${API_URL}/search?query=${encodeURIComponent(query)}`
        : `${API_URL}/movies`;

      const response = await fetch(url);
      if (!response.ok) throw new Error("Movie search failed.");

      const data = await response.json();
      setMovies(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Fetch trailer for selected movie
  useEffect(() => {
    const movie = activeRoom?.selectedMovie;

    if (!movie?.id) {
      setTrailer(null);
      return;
    }

    let cancelled = false;

    const fetchTrailer = async () => {
      try {
        setTrailerLoading(true);
        setTrailer(null);
        setPlayerError("");
        setPlayerReady(false);

        const response = await fetch(
          `${API_URL}/movies/${movie.id}/videos`
        );

        if (!response.ok) {
          throw new Error("Unable to load trailer.");
        }

        const data = await response.json();

        if (!cancelled) {
          setTrailer(data.trailer || null);

          if (!data.trailer) {
            setPlayerError("No YouTube trailer is available for this movie.");
          }
        }
      } catch (err) {
        if (!cancelled) setPlayerError(err.message);
      } finally {
        if (!cancelled) setTrailerLoading(false);
      }
    };

    fetchTrailer();

    return () => {
      cancelled = true;
    };
  }, [activeRoom?.selectedMovie?.id]);

  // Load YouTube IFrame Player API
  useEffect(() => {
    if (!trailer?.key) return;

    let cancelled = false;
    let playerInstance = null;
    let waitInterval;

    const createPlayer = () => {
      if (cancelled || !window.YT?.Player) return;

      if (playerRef.current?.destroy) {
        playerRef.current.destroy();
        playerRef.current = null;
      }

      playerInstance = new window.YT.Player("movie-player", {
        height: "100%",
        width: "100%",
        videoId: trailer.key,
        playerVars: {
          autoplay: 0,
          controls: 1,
          rel: 0,
          playsinline: 1,
          origin: window.location.origin
        },
        events: {
          onReady: (event) => {
            if (cancelled) return;

            playerRef.current = event.target;
            setPlayerReady(true);

            const playback = activeRoom?.playback;
            if (playback) {
              applyRemotePlayback(playback);
            }
          },

          onStateChange: (event) => {
            if (applyingRemoteRef.current) return;

            const YT = window.YT;
            if (
              event.data === YT.PlayerState.PLAYING ||
              event.data === YT.PlayerState.PAUSED
            ) {
              const isPlaying =
                event.data === YT.PlayerState.PLAYING;

              const currentTime =
                event.target.getCurrentTime() || 0;

              lastTimeRef.current = currentTime;

              socketRef.current?.emit("playback-change", {
                roomCode: activeRoom?.code,
                isPlaying,
                currentTime
              });
            }
          },

          onError: () => {
            setPlayerError(
              "This YouTube video cannot be played here. Try another movie."
            );
          }
        }
      });

      playerRef.current = playerInstance;
    };

    const loadYouTubeAPI = () => {
      if (window.YT?.Player) {
        createPlayer();
        return;
      }

      if (!document.getElementById("youtube-iframe-api")) {
        const script = document.createElement("script");
        script.id = "youtube-iframe-api";
        script.src = "https://www.youtube.com/iframe_api";
        document.body.appendChild(script);
      }

      waitInterval = setInterval(() => {
        if (window.YT?.Player) {
          clearInterval(waitInterval);
          createPlayer();
        }
      }, 300);
    };

    loadYouTubeAPI();

    return () => {
      cancelled = true;
      clearInterval(waitInterval);

      if (playerInstance?.destroy) {
        playerInstance.destroy();
      }

      playerRef.current = null;
      setPlayerReady(false);
    };
  }, [trailer?.key]);

  // Detect manual seeking and synchronize it
  useEffect(() => {
    if (!trailer || !activeRoom) return;

    const interval = setInterval(() => {
      if (!playerRef.current || !playerReady) return;
      if (applyingRemoteRef.current) return;

      try {
        const currentTime = playerRef.current.getCurrentTime();
        const playerState = playerRef.current.getPlayerState();
        const isPlaying =
          playerState === window.YT?.PlayerState?.PLAYING;

        const difference = Math.abs(
          currentTime - lastTimeRef.current
        );

        // A large jump usually means someone manually sought.
        if (difference > 2.5 && isPlaying) {
          socketRef.current?.emit("seek-video", {
            roomCode: activeRoom.code,
            currentTime
          });
        }

        lastTimeRef.current = currentTime;
      } catch {
        // Player may still be initializing.
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [trailer, activeRoom?.code, playerReady]);

  // Scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages]);

  // Favorites
  const toggleFavorite = (id) => {
    setFavorites((previous) =>
      previous.includes(id)
        ? previous.filter((item) => item !== id)
        : [...previous, id]
    );
  };

  // Create room
  const createRoom = () => {
    const roomName = window.prompt("Enter your movie room name:");
    if (!roomName?.trim()) return;

    const name = window.prompt("Enter your name:") || "Host";

    if (!socketRef.current?.connected) {
      alert("Server connection is not ready. Please try again.");
      return;
    }

    socketRef.current.emit(
      "create-room",
      { username: name.trim() },
      (result) => {
        if (!result?.success) {
          alert(result?.message || "Could not create room.");
          return;
        }

        const newRoom = {
          ...result.room,
          name: roomName.trim()
        };

        setUsername(name.trim());
        setActiveRoom(newRoom);
        setChatMessages(result.room.messages || []);
        setRooms((previous) => [newRoom, ...previous]);
        setActiveTab("My Rooms");
      }
    );
  };

  // Join room
  const joinRoom = () => {
    const code = roomCode.trim().toUpperCase();

    if (!code) {
      alert("Please enter a room code.");
      return;
    }

    const name = window.prompt("Enter your name:") || "Guest";

    if (!socketRef.current?.connected) {
      alert("Server connection is not ready.");
      return;
    }

    socketRef.current.emit(
      "join-room",
      { roomCode: code, username: name.trim() },
      (result) => {
        if (!result?.success) {
          alert(result?.message || "Unable to join room.");
          return;
        }

        const joinedRoom = {
          ...result.room,
          name: `Room ${result.room.code}`
        };

        setUsername(name.trim());
        setActiveRoom(joinedRoom);
        setChatMessages(result.room.messages || []);
        setRooms((previous) => [
          joinedRoom,
          ...previous.filter((room) => room.code !== code)
        ]);
        setRoomCode("");
        setActiveTab("My Rooms");
      }
    );
  };

  // Open a room
  const openRoom = (room) => {
    if (socketRef.current?.connected) {
      socketRef.current.emit(
        "join-room",
        { roomCode: room.code, username },
        (result) => {
          if (result?.success) {
            setActiveRoom({
              ...result.room,
              name: room.name
            });
            setChatMessages(result.room.messages || []);
            setActiveTab("My Rooms");
          } else {
            alert(result?.message || "Could not open room.");
          }
        }
      );
    } else {
      setActiveRoom(room);
      setChatMessages(room.messages || []);
      setActiveTab("My Rooms");
    }
  };

  // Copy invite
  const copyRoomCode = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      alert("Invite code copied successfully!");
    } catch {
      window.prompt("Copy your invite code:", code);
    }
  };

  // Send chat
  const sendMessage = (event) => {
    event.preventDefault();

    if (!message.trim() || !activeRoom) return;

    socketRef.current?.emit("send-message", {
      roomCode: activeRoom.code,
      username,
      message: message.trim()
    });

    setMessage("");
  };

  // Select movie
  const selectMovieForRoom = (movie) => {
    if (!activeRoom) {
      alert("Create or join a room first.");
      return;
    }

    socketRef.current?.emit("select-movie", {
      roomCode: activeRoom.code,
      movie
    });

    setActiveRoom((previous) => ({
      ...previous,
      selectedMovie: movie,
      playback: {
        isPlaying: false,
        currentTime: 0
      }
    }));

    setTrailer(null);
    setActiveTab("My Rooms");
  };

  const displayedMovies =
    activeTab === "My Watchlist"
      ? movies.filter((movie) => favorites.includes(movie.id))
      : movies;

  return (
    <div className="app">
      <nav className="navbar">
        <div
          className="logo"
          onClick={() => setActiveTab("Discover")}
          style={{ cursor: "pointer" }}
        >
          <Film size={30} />
          <span>
            Movie<span className="highlight">Match</span>
          </span>
        </div>

        <div className="nav-links">
          {["Discover", "My Watchlist", "My Rooms"].map((tab) => (
            <button
              key={tab}
              className={activeTab === tab ? "nav-link active" : "nav-link"}
              onClick={() => setActiveTab(tab)}
            >
              {tab}
            </button>
          ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            title={socketConnected ? "Connected" : "Disconnected"}
            style={{
              width: 9,
              height: 9,
              borderRadius: "50%",
              background: socketConnected ? "#22c55e" : "#ef4444"
            }}
          />
          <button className="profile-button">{username}</button>
        </div>
      </nav>

      <main>
        {activeTab === "Discover" && (
          <section className="hero">
            <div className="hero-content">
              <div className="tag">
                <Sparkles size={15} />
                YOUR NEXT MOVIE NIGHT STARTS HERE
              </div>

              <h1>
                One Room.
                <br />
                <span>One Perfect Movie.</span>
              </h1>

              <p>
                Stop scrolling. Start matching.
                Discover movies your entire group will love.
              </p>

              <div className="hero-actions">
                <button className="primary-button" onClick={createRoom}>
                  <Plus size={19} /> Create a Room
                </button>

                <button
                  className="secondary-button"
                  onClick={() =>
                    document.getElementById("movies")
                      ?.scrollIntoView({ behavior: "smooth" })
                  }
                >
                  <Play size={18} /> Explore Movies
                </button>
              </div>

              <div className="hero-stats">
                <div><strong>1K+</strong><span>Movies</span></div>
                <div><strong>500+</strong><span>Movie Nights</span></div>
                <div><strong>100%</strong><span>Fun Together</span></div>
              </div>
            </div>
          </section>
        )}

        {activeTab === "My Rooms" && (
          <section className="movie-section">
            <div className="section-heading">
              <div>
                <span className="eyebrow">YOUR MOVIE COMMUNITY</span>
                <h2>My Rooms</h2>
                <p>Create a room or join your friends.</p>
              </div>

              <button className="primary-button" onClick={createRoom}>
                <Plus size={18} /> Create New Room
              </button>
            </div>

            <div className="movie-card" style={{ padding: 24, marginBottom: 28 }}>
              <h3 style={{ marginTop: 0 }}>Join a Watch Party</h3>
              <p>Enter the invite code shared by your friend.</p>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <input
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value)}
                  placeholder="Enter room code"
                  style={{
                    flex: "1 1 200px",
                    padding: 13,
                    borderRadius: 8,
                    border: "1px solid #ccc",
                    minWidth: 0
                  }}
                />

                <button className="primary-button" onClick={joinRoom}>
                  <Users size={17} /> Join Room
                </button>
              </div>
            </div>

            {activeRoom && (
              <div className="movie-card" style={{ padding: 24, marginBottom: 28 }}>
                <div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 12,
                  flexWrap: "wrap"
                }}>
                  <div>
                    <span className="eyebrow">LIVE WATCH PARTY</span>
                    <h2 style={{ margin: "8px 0" }}>{activeRoom.name}</h2>
                    <p>Room code: <strong>{activeRoom.code}</strong></p>
                  </div>

                  <button
                    className="secondary-button"
                    onClick={() => copyRoomCode(activeRoom.code)}
                  >
                    <Copy size={17} /> Copy Invite Code
                  </button>
                </div>

                <div style={{ marginTop: 20 }}>
                  <h3>
                    <Users size={18} style={{ verticalAlign: "middle" }} />{" "}
                    Members ({activeRoom.users?.length || 0})
                  </h3>

                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                    {(activeRoom.users || []).map((user) => (
                      <span
                        key={user.id}
                        style={{
                          background: "#25213a",
                          color: "white",
                          padding: "9px 14px",
                          borderRadius: 20
                        }}
                      >
                        {user.username}
                      </span>
                    ))}
                  </div>
                </div>

                <div style={{ marginTop: 24 }}>
                  <h3>Movie selected for this room</h3>

                  {activeRoom.selectedMovie ? (
                    <div style={{
                      display: "flex",
                      gap: 16,
                      alignItems: "center",
                      marginBottom: 20
                    }}>
                      {activeRoom.selectedMovie.poster_path && (
                        <img
                          src={`${IMAGE_URL}${activeRoom.selectedMovie.poster_path}`}
                          alt={activeRoom.selectedMovie.title}
                          style={{ width: 85, borderRadius: 8 }}
                        />
                      )}

                      <div>
                        <strong>{activeRoom.selectedMovie.title}</strong>
                        <p>Selected for your movie night.</p>
                      </div>
                    </div>
                  ) : (
                    <p>No movie selected yet. Choose one from Discover.</p>
                  )}
                </div>

                {/* Movie trailer player */}
                {activeRoom.selectedMovie && (
                  <div style={{ marginTop: 28 }}>
                    <h3>
                      <Video size={20} style={{ verticalAlign: "middle" }} />{" "}
                      Watch Together
                    </h3>

                    <div style={{
                      width: "100%",
                      maxWidth: 900,
                      aspectRatio: "16 / 9",
                      background: "#080711",
                      borderRadius: 14,
                      overflow: "hidden",
                      marginTop: 12,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center"
                    }}>
                      {trailerLoading ? (
                        <p style={{ color: "white" }}>Loading movie trailer...</p>
                      ) : trailer?.key ? (
                        <div
                          id="movie-player"
                          style={{ width: "100%", height: "100%" }}
                        />
                      ) : (
                        <div style={{
                          color: "white",
                          textAlign: "center",
                          padding: 20
                        }}>
                          <Film size={42} />
                          <p>{playerError || "Select a movie to load its trailer."}</p>
                        </div>
                      )}
                    </div>

                    {trailer?.key && (
                      <div style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 12,
                        flexWrap: "wrap",
                        marginTop: 12
                      }}>
                        <span style={{ color: "#a99bc7" }}>
                          {playerReady
                            ? "Player ready â€“ playback sync enabled"
                            : "Preparing video player..."}
                        </span>

                        <a
                          href={`https://www.youtube.com/watch?v=${trailer.key}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: "#b99aff" }}
                        >
                          Open on YouTube <ExternalLink size={14} />
                        </a>
                      </div>
                    )}
                  </div>
                )}

                <VideoCall
                  socket={socketRef.current}
                  room={activeRoom}
                  username={username}
                />
                {/* Live chat */}
                <div style={{ marginTop: 28 }}>
                  <h3>
                    <MessageCircle
                      size={18}
                      style={{ verticalAlign: "middle" }}
                    />{" "}
                    Live Chat
                  </h3>

                  <div style={{
                    height: 260,
                    overflowY: "auto",
                    padding: 14,
                    borderRadius: 10,
                    background: "#171525",
                    color: "white",
                    marginBottom: 12
                  }}>
                    {chatMessages.length === 0 && (
                      <p style={{ color: "#aaa", textAlign: "center" }}>
                        No messages yet. Say hello! ðŸ‘‹
                      </p>
                    )}

                    {chatMessages.map((item) => (
                      <div key={item.id} style={{ marginBottom: 14 }}>
                        <strong style={{ color: "#c4a5ff" }}>
                          {item.username}
                        </strong>
                        <p style={{ margin: "4px 0" }}>{item.message}</p>
                        <small style={{ color: "#999" }}>
                          {new Date(item.time).toLocaleTimeString()}
                        </small>
                      </div>
                    ))}

                    <div ref={chatEndRef} />
                  </div>

                  <form
                    onSubmit={sendMessage}
                    style={{ display: "flex", gap: 10 }}
                  >
                    <input
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      placeholder="Type a message..."
                      style={{
                        flex: 1,
                        minWidth: 0,
                        padding: 13,
                        borderRadius: 8,
                        border: "1px solid #ccc"
                      }}
                    />

                    <button
                      type="submit"
                      className="primary-button"
                      disabled={!message.trim()}
                    >
                      <Send size={17} /> Send
                    </button>
                  </form>
                </div>
              </div>
            )}

            <h3>Your rooms</h3>

            {rooms.length === 0 ? (
              <div className="empty">
                <Users size={42} />
                <h3>No rooms created or joined yet!</h3>
                <p>Create a room or join one using an invite code.</p>
                <button className="primary-button" onClick={createRoom}>
                  <Plus size={18} /> Create Your First Room
                </button>
              </div>
            ) : (
              <div className="movie-grid">
                {rooms.map((room) => (
                  <div
                    className="movie-card"
                    key={room.code}
                    style={{ padding: 24 }}
                  >
                    <div className="room-icon"><Users size={30} /></div>

                    <div className="movie-info">
                      <h3>{room.name}</h3>
                      <p>Room Code: {room.code}</p>
                    </div>

                    <button
                      className="primary-button"
                      onClick={() => openRoom(room)}
                    >
                      Open Room
                    </button>

                    <button
                      className="secondary-button"
                      onClick={() => copyRoomCode(room.code)}
                    >
                      <Copy size={17} /> Copy Invite Code
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {activeTab !== "My Rooms" && (
          <section className="movie-section" id="movies">
            <div className="section-heading">
              <div>
                <span className="eyebrow">
                  {activeTab === "My Watchlist"
                    ? "YOUR SAVED MOVIES"
                    : "FIND YOUR NEXT FAVORITE"}
                </span>

                <h2>
                  {activeTab === "My Watchlist"
                    ? "My Watchlist"
                    : "Trending Movies"}
                </h2>
              </div>

              <div className="search-box">
                <Search size={18} />
                <input
                  placeholder="Search movies..."
                  value={search}
                  onChange={(e) => handleSearch(e.target.value)}
                />
              </div>
            </div>

            {loading && <p className="empty">Loading movies...</p>}
            {error && <p className="empty">{error}</p>}

            {!loading && !error && (
              <>
                <div className="movie-grid">
                  {displayedMovies.map((movie) => (
                    <div className="movie-card" key={movie.id}>
                      <div className="poster">
                        {movie.poster_path ? (
                          <img
                            src={`${IMAGE_URL}${movie.poster_path}`}
                            alt={movie.title}
                          />
                        ) : (
                          <div className="empty">No poster available</div>
                        )}

                        <div className="rating">
                          <Star size={14} fill="currentColor" />
                          {movie.vote_average?.toFixed(1)}
                        </div>

                        <button
                          className="like-button"
                          aria-label={`Favorite ${movie.title}`}
                          onClick={() => toggleFavorite(movie.id)}
                        >
                          <Heart
                            size={19}
                            fill={
                              favorites.includes(movie.id)
                                ? "currentColor"
                                : "none"
                            }
                          />
                        </button>
                      </div>

                      <div className="movie-info">
                        <h3>{movie.title}</h3>
                        <p>
                          {movie.release_date?.slice(0, 4) ||
                            "Release date unavailable"}
                        </p>

                        {activeRoom && (
                          <button
                            className="primary-button"
                            style={{ marginTop: 10 }}
                            onClick={() => selectMovieForRoom(movie)}
                          >
                            <Plus size={16} /> Select for Room
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {displayedMovies.length === 0 && (
                  <div className="empty">
                    {activeTab === "My Watchlist"
                      ? "Your watchlist is empty. Add movies using the heart button!"
                      : "No movies found. Try another title."}
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {activeTab === "Discover" && (
          <section className="room-banner">
            <div className="room-icon"><Users size={30} /></div>
            <div>
              <h2>Can't decide what to watch?</h2>
              <p>
                Invite your friends, chat together and find your perfect match.
              </p>
            </div>
            <button className="primary-button" onClick={createRoom}>
              Start Matching <Sparkles size={17} />
            </button>
          </section>
        )}
      </main>

      <footer>
        <div className="logo">
          <Clapperboard size={22} />
          Movie<span className="highlight">Match</span>
        </div>
        <p>Made for movie lovers. ðŸ¿</p>
      </footer>
    </div>
  );
}

export default App;


