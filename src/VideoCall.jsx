
import { useEffect, useRef, useState } from "react";
import Peer from "simple-peer";
import { Video, VideoOff, Mic, MicOff, Phone, PhoneOff } from "lucide-react";

export default function VideoCall({ socket, room, username }) {
  const [incomingCall, setIncomingCall] = useState(null);
  const [calling, setCalling] = useState(false);
  const [connected, setConnected] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [error, setError] = useState("");

  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const peerRef = useRef(null);
  const streamRef = useRef(null);
  const pendingCallRef = useRef(null);
  const firstSignalRef = useRef(true);
  const targetRef = useRef(null);

  const members = room?.users || room?.members || [];
  const roomCode = room?.code || room?.roomCode;

  const getMemberId = (member) =>
    member.socketId || member.id || member.socketID;

  const getMemberName = (member) =>
    member.username || member.name || "Participant";

  const cleanupCall = () => {
    const peer = peerRef.current;
    peerRef.current = null;

    if (peer && !peer.destroyed) peer.destroy();

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;

    targetRef.current = null;
    pendingCallRef.current = null;
    firstSignalRef.current = true;

    setIncomingCall(null);
    setCalling(false);
    setConnected(false);
    setMuted(false);
    setCameraOff(false);
  };

  const getMedia = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      });

      streamRef.current = stream;

      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }

      return stream;
    } catch (err) {
      setError("Camera or microphone permission denied. Please allow access.");
      throw err;
    }
  };

  const createPeer = (initiator, stream, targetId) => {
    const peer = new Peer({
      initiator,
      trickle: true,
      stream,
      config: {
        iceServers: [
          { urls: "stun:stun.l.google.com:19302" },
          { urls: "stun:stun1.l.google.com:19302" },
        ],
      },
    });

    peerRef.current = peer;
    firstSignalRef.current = true;

    peer.on("signal", (signal) => {
      if (firstSignalRef.current) {
        firstSignalRef.current = false;

        if (initiator) {
          socket.emit("call-user", {
            roomCode,
            targetId,
            username,
            signal,
          });
        } else {
          socket.emit("answer-call", {
            roomCode,
            callerId: targetId,
            signal,
          });
        }
      } else {
        socket.emit("webrtc-signal", {
          roomCode,
          targetId,
          signal,
        });
      }
    });

    peer.on("stream", (remoteStream) => {
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = remoteStream;
      }
      setConnected(true);
      setCalling(false);
    });

    peer.on("error", (err) => {
      console.error("WebRTC error:", err);
      setError("Call connection failed. Please try again.");
    });

    peer.on("close", () => {
      peerRef.current = null;
      setConnected(false);
      setCalling(false);
    });

    return peer;
  };

  const startCall = async (targetId) => {
    if (!socket || !roomCode) return;

    try {
      setError("");
      setCalling(true);
      targetRef.current = targetId;

      const stream = await getMedia();
      const peer = createPeer(true, stream, targetId);

      // The first signal event sends the call offer.
      if (!peer) throw new Error("Could not create call.");
    } catch (err) {
      console.error(err);
      cleanupCall();
    }
  };

  const acceptCall = async () => {
    if (!pendingCallRef.current) return;

    try {
      setError("");
      const call = pendingCallRef.current;
      targetRef.current = call.callerId;

      const stream = await getMedia();
      const peer = createPeer(false, stream, call.callerId);

      peer.signal(call.signal);
      setIncomingCall(null);
      setCalling(true);
    } catch (err) {
      console.error(err);
      cleanupCall();
    }
  };

  const declineCall = () => {
    if (pendingCallRef.current) {
      socket.emit("end-call", {
        roomCode,
        targetId: pendingCallRef.current.callerId,
      });
    }
    cleanupCall();
  };

  const endCall = () => {
    if (targetRef.current) {
      socket.emit("end-call", {
        roomCode,
        targetId: targetRef.current,
      });
    }
    cleanupCall();
  };

  const toggleMic = () => {
    const stream = streamRef.current;
    if (!stream) return;

    const next = !muted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !next;
    });
    setMuted(next);
  };

  const toggleCamera = () => {
    const stream = streamRef.current;
    if (!stream) return;

    const next = !cameraOff;
    stream.getVideoTracks().forEach((track) => {
      track.enabled = !next;
    });
    setCameraOff(next);
  };

  useEffect(() => {
    if (!socket || !roomCode) return;

    const handleIncomingCall = (data) => {
      pendingCallRef.current = data;
      setIncomingCall(data);
    };

    const handleCallAnswered = (data) => {
      if (peerRef.current && data.signal) {
        peerRef.current.signal(data.signal);
      }
    };

    const handleWebrtcSignal = (data) => {
      if (peerRef.current && data.signal) {
        peerRef.current.signal(data.signal);
      }
    };

    const handleCallEnded = () => cleanupCall();
    const handleParticipantDisconnected = () => cleanupCall();

    socket.on("incoming-call", handleIncomingCall);
    socket.on("call-answered", handleCallAnswered);
    socket.on("webrtc-signal", handleWebrtcSignal);
    socket.on("call-ended", handleCallEnded);
    socket.on("participant-disconnected", handleParticipantDisconnected);

    return () => {
      socket.off("incoming-call", handleIncomingCall);
      socket.off("call-answered", handleCallAnswered);
      socket.off("webrtc-signal", handleWebrtcSignal);
      socket.off("call-ended", handleCallEnded);
      socket.off("participant-disconnected", handleParticipantDisconnected);
      cleanupCall();
    };
  }, [socket, roomCode]);

  useEffect(() => {
    if (localVideoRef.current && streamRef.current) {
      localVideoRef.current.srcObject = streamRef.current;
    }
  }, [calling, connected]);

  const otherMembers = members.filter(
    (member) => getMemberId(member) && getMemberId(member) !== socket?.id
  );

  return (
    <div style={{
      marginTop: 28,
      padding: 20,
      borderRadius: 16,
      background: "#171724",
      color: "white",
      border: "1px solid #34344a"
    }}>
      <h2 style={{ marginTop: 0 }}>Video & Voice Call</h2>
      <p style={{ color: "#aaa", fontSize: 13 }}>
        Call people in your watch party room.
      </p>

      {error && (
        <p style={{ color: "#ff7777", fontSize: 13 }}>{error}</p>
      )}

      {incomingCall && (
        <div style={{
          padding: 14,
          marginBottom: 16,
          background: "#292943",
          borderRadius: 12
        }}>
          <p>{incomingCall.username || "Someone"} is calling you...</p>
          <button onClick={acceptCall} style={buttonStyle("#22a06b")}>
            <Phone size={15} /> Accept
          </button>
          <button onClick={declineCall} style={buttonStyle("#c34455")}>
            Decline
          </button>
        </div>
      )}

      <div style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
        gap: 12,
        marginBottom: 16
      }}>
        <div>
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            style={videoStyle}
          />
          <p style={{ fontSize: 12, color: "#bbb" }}>You ({username})</p>
        </div>

        <div>
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            style={videoStyle}
          />
          <p style={{ fontSize: 12, color: "#bbb" }}>
            {connected ? "Connected participant" : "Waiting for participant"}
          </p>
        </div>
      </div>

      <div style={{
        display: "flex",
        gap: 10,
        flexWrap: "wrap",
        marginBottom: 18
      }}>
        <button onClick={toggleMic} disabled={!streamRef.current}
          style={buttonStyle("#34344a")}>
          {muted ? <MicOff size={16} /> : <Mic size={16} />}
          {muted ? "Unmute" : "Mute"}
        </button>

        <button onClick={toggleCamera} disabled={!streamRef.current}
          style={buttonStyle("#34344a")}>
          {cameraOff ? <VideoOff size={16} /> : <Video size={16} />}
          {cameraOff ? "Camera On" : "Camera Off"}
        </button>

        {(calling || connected) && (
          <button onClick={endCall} style={buttonStyle("#c34455")}>
            <PhoneOff size={16} /> End Call
          </button>
        )}
      </div>

      <h3 style={{ fontSize: 15 }}>Room Participants</h3>

      {otherMembers.length === 0 && (
        <p style={{ color: "#aaa", fontSize: 13 }}>
          No other participants found. Ask someone to join this room.
        </p>
      )}

      {otherMembers.map((member, index) => (
        <div key={getMemberId(member) || index} style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          padding: "10px 0",
          borderBottom: "1px solid #34344a"
        }}>
          <span>{getMemberName(member)}</span>
          <button
            onClick={() => startCall(getMemberId(member))}
            disabled={calling || connected || !!incomingCall}
            style={buttonStyle("#7652d8")}
          >
            <Video size={15} /> Call
          </button>
        </div>
      ))}
    </div>
  );
}

function buttonStyle(background) {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: 7,
    padding: "9px 13px",
    marginRight: 7,
    border: "none",
    borderRadius: 8,
    background,
    color: "white",
    cursor: "pointer",
    fontSize: 13
  };
}

const videoStyle = {
  width: "100%",
  minHeight: 150,
  background: "#080810",
  borderRadius: 12,
  objectFit: "cover"
};

