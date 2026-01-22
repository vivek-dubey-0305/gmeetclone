import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import MediasoupClient from '../lib/MediasoupClient';

function Room() {
  const { roomId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const peerName = searchParams.get('name') || 'Guest';

  const [status, setStatus] = useState('connecting');
  const [error, setError] = useState('');
  const [currentRoomId, setCurrentRoomId] = useState('');
  const [joinLink, setJoinLink] = useState('');
  const [copied, setCopied] = useState(false);
  
  // Media state
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  
  // Peers state
  const [peers, setPeers] = useState(new Map());
  const [remoteStreams, setRemoteStreams] = useState(new Map());

  // Refs
  const clientRef = useRef(null);
  const localVideoRef = useRef(null);
  const screenVideoRef = useRef(null);
  const audioProducerRef = useRef(null);
  const videoProducerRef = useRef(null);
  const screenProducerRef = useRef(null);

  // Initialize client and join room
  useEffect(() => {
    let mounted = true;

    async function init() {
      try {
        const client = new MediasoupClient();
        clientRef.current = client;

        // Setup callbacks
        client.onPeerJoined = ({ peerId, peerName, isHost }) => {
          if (!mounted) return;
          setPeers(prev => new Map(prev).set(peerId, { 
            id: peerId, 
            name: peerName, 
            isHost,
            audioEnabled: true,
            videoEnabled: true,
          }));
        };

        client.onPeerLeft = ({ peerId }) => {
          if (!mounted) return;
          setPeers(prev => {
            const next = new Map(prev);
            next.delete(peerId);
            return next;
          });
          setRemoteStreams(prev => {
            const next = new Map(prev);
            next.delete(peerId);
            return next;
          });
        };

        client.onNewConsumer = (consumer, peerId, appData) => {
          if (!mounted) return;
          console.log('New consumer received:', consumer.kind, 'from', peerId, 'appData:', appData);
          
          setRemoteStreams(prev => {
            const next = new Map(prev);
            const existing = next.get(peerId) || { audio: null, video: null, screen: null };
            
            if (consumer.kind === 'audio') {
              existing.audio = consumer;
              console.log('Set audio consumer for', peerId);
            } else if (consumer.kind === 'video') {
              if (appData?.isScreenShare || appData?.mediaType === 'screen' || consumer.appData?.mediaType === 'screen') {
                existing.screen = consumer;
                console.log('Set screen consumer for', peerId);
              } else {
                existing.video = consumer;
                console.log('Set video consumer for', peerId);
              }
            }
            
            next.set(peerId, existing);
            console.log('Updated remote streams for', peerId, existing);
            return next;
          });
        };

        client.onConsumerClosed = (consumerId, peerId) => {
          if (!mounted) return;
          // Consumer cleanup handled by onPeerLeft or stream update
        };

        client.onPeerMediaStateChanged = ({ peerId, kind, enabled }) => {
          if (!mounted) return;
          setPeers(prev => {
            const next = new Map(prev);
            const peer = next.get(peerId);
            if (peer) {
              if (kind === 'audio') peer.audioEnabled = enabled;
              if (kind === 'video') peer.videoEnabled = enabled;
              next.set(peerId, { ...peer });
            }
            return next;
          });
        };

        // Connect to server
        await client.connect();

        // Create or join room
        if (roomId === 'new') {
          const result = await client.createRoom(peerName);
          setCurrentRoomId(result.roomId);
          const fullLink = `${window.location.origin}/room/${result.joinLink}`;
          setJoinLink(fullLink);
          // Update URL without navigation
          window.history.replaceState({}, '', `/room/${result.roomId}?name=${encodeURIComponent(peerName)}`);
        } else {
          // Try as encoded link first, then as direct room ID
          let result;
          try {
            result = await client.joinRoom(null, peerName, roomId);
          } catch {
            result = await client.joinRoom(roomId, peerName);
          }
          setCurrentRoomId(client.roomId);
          const encoded = btoa(client.roomId).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
          setJoinLink(`${window.location.origin}/room/${encoded}`);
          
          // Initialize peers from existing participants
          if (result.peers && result.peers.length > 0) {
            const peersMap = new Map();
            result.peers.forEach(peer => {
              peersMap.set(peer.id, {
                id: peer.id,
                name: peer.name,
                isHost: peer.isHost,
                audioEnabled: true,
                videoEnabled: true,
              });
            });
            setPeers(peersMap);
          }
        }

        // Get user media
        const stream = await client.getUserMedia({ 
          audio: true, 
          video: { width: { ideal: 1920 }, height: { ideal: 1080 } } 
        });
        
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
          localVideoRef.current.muted = true; // Must be muted for local video
          await localVideoRef.current.play().catch(e => console.log('Local video play:', e));
        }

        // Produce audio and video
        const audioTrack = stream.getAudioTracks()[0];
        const videoTrack = stream.getVideoTracks()[0];

        if (audioTrack) {
          audioProducerRef.current = await client.produceAudio(audioTrack);
        }
        if (videoTrack) {
          videoProducerRef.current = await client.produceVideo(videoTrack);
        }

        setStatus('connected');
      } catch (err) {
        console.error('Room init error:', err);
        if (mounted) {
          setError(err.message);
          setStatus('error');
        }
      }
    }

    init();

    return () => {
      mounted = false;
      clientRef.current?.disconnect();
    };
  }, [roomId, peerName]);

  // Toggle audio
  const toggleAudio = useCallback(() => {
    const newState = !audioEnabled;
    setAudioEnabled(newState);
    clientRef.current?.toggleAudio(newState);
    
    // Also mute/unmute the actual track
    if (clientRef.current?.localStream) {
      clientRef.current.localStream.getAudioTracks().forEach(track => {
        track.enabled = newState;
      });
    }
  }, [audioEnabled]);

  // Toggle video
  const toggleVideo = useCallback(() => {
    const newState = !videoEnabled;
    setVideoEnabled(newState);
    clientRef.current?.toggleVideo(newState);
    
    // Also enable/disable the actual track
    if (clientRef.current?.localStream) {
      clientRef.current.localStream.getVideoTracks().forEach(track => {
        track.enabled = newState;
      });
    }
  }, [videoEnabled]);

  // Toggle screen share
  const toggleScreenShare = useCallback(async () => {
    try {
      if (isScreenSharing) {
        clientRef.current?.stopScreenShare();
        setIsScreenSharing(false);
        if (screenVideoRef.current) {
          screenVideoRef.current.srcObject = null;
        }
      } else {
        const result = await clientRef.current?.startScreenShare();
        if (result) {
          setIsScreenSharing(true);
          screenProducerRef.current = result.producer;
          if (screenVideoRef.current) {
            screenVideoRef.current.srcObject = result.stream;
            await screenVideoRef.current.play().catch(e => console.log('Screen play:', e));
          }
          
          // Listen for screen share stop
          result.stream.getVideoTracks()[0].onended = () => {
            setIsScreenSharing(false);
            if (screenVideoRef.current) {
              screenVideoRef.current.srcObject = null;
            }
          };
        }
      }
    } catch (err) {
      console.error('Screen share error:', err);
    }
  }, [isScreenSharing]);

  // Copy link
  const copyLink = useCallback(() => {
    navigator.clipboard.writeText(joinLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [joinLink]);

  // Leave room
  const leaveRoom = useCallback(() => {
    clientRef.current?.disconnect();
    navigate('/');
  }, [navigate]);

  // Render loading state
  if (status === 'connecting') {
    return (
      <div className="room-loading">
        <div className="spinner"></div>
        <p>Connecting to room...</p>
      </div>
    );
  }

  // Render error state
  if (status === 'error') {
    return (
      <div className="room-error">
        <h2>❌ Connection Error</h2>
        <p>{error}</p>
        <button className="btn btn-primary" onClick={() => navigate('/')}>
          Back to Home
        </button>
      </div>
    );
  }

  // Calculate grid class
  const totalVideos = 1 + peers.size + (isScreenSharing ? 1 : 0);
  const gridClass = totalVideos <= 1 ? 'grid-1' 
    : totalVideos <= 2 ? 'grid-2'
    : totalVideos <= 4 ? 'grid-4'
    : totalVideos <= 6 ? 'grid-6'
    : 'grid-2';

  return (
    <div className="room-container">
      {/* Header */}
      <header className="room-header">
        <div className="room-info">
          <h2>Room: {currentRoomId}</h2>
          <span className="participant-count">
            👥 {peers.size + 1} participant{peers.size !== 0 ? 's' : ''}
          </span>
        </div>
        <div className="room-actions">
          <button className="btn btn-link" onClick={copyLink}>
            {copied ? '✓ Copied!' : '🔗 Copy Link'}
          </button>
        </div>
      </header>

      {/* Video Grid */}
      <main className={`video-grid ${gridClass}`}>
        {/* Local Video */}
        <div className={`video-tile local ${!videoEnabled ? 'video-off' : ''}`}>
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
          />
          {!videoEnabled && (
            <div className="video-placeholder">
              <div className="avatar">{peerName[0]?.toUpperCase()}</div>
            </div>
          )}
          <div className="video-label">
            <span className="name">{peerName} (You)</span>
            <div className="status-icons">
              {!audioEnabled && <span className="muted">🔇</span>}
              {!videoEnabled && <span className="cam-off">📷</span>}
            </div>
          </div>
        </div>

        {/* Screen Share (local) */}
        {isScreenSharing && (
          <div className="video-tile screen-share local-screen">
            <video
              ref={screenVideoRef}
              autoPlay
              muted
              playsInline
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
            <div className="video-label">
              <span className="name">Your Screen</span>
            </div>
          </div>
        )}

        {/* Remote Peers */}
        {Array.from(peers.values()).map(peer => (
          <RemotePeerVideo
            key={peer.id}
            peer={peer}
            streams={remoteStreams.get(peer.id)}
          />
        ))}
      </main>

      {/* Controls */}
      <footer className="controls-bar">
        <button
          className={`control-btn ${audioEnabled ? 'active' : 'inactive'}`}
          onClick={toggleAudio}
          title={audioEnabled ? 'Mute' : 'Unmute'}
        >
          {audioEnabled ? '🎤' : '🔇'}
        </button>

        <button
          className={`control-btn ${videoEnabled ? 'active' : 'inactive'}`}
          onClick={toggleVideo}
          title={videoEnabled ? 'Turn off camera' : 'Turn on camera'}
        >
          {videoEnabled ? '📹' : '📷'}
        </button>

        <button
          className={`control-btn screen ${isScreenSharing ? 'sharing' : ''}`}
          onClick={toggleScreenShare}
          title={isScreenSharing ? 'Stop sharing' : 'Share screen'}
        >
          📺
        </button>

        <button
          className="control-btn leave"
          onClick={leaveRoom}
          title="Leave meeting"
        >
          ✕ Leave
        </button>
      </footer>
    </div>
  );
}

// Remote Peer Video Component
function RemotePeerVideo({ peer, streams }) {
  const videoRef = useRef(null);
  const audioRef = useRef(null);
  const screenRef = useRef(null);

  useEffect(() => {
    if (streams?.video && videoRef.current) {
      const stream = new MediaStream([streams.video.track]);
      videoRef.current.srcObject = stream;
      videoRef.current.play().catch(e => console.log('Video play error:', e));
    }
  }, [streams?.video]);

  useEffect(() => {
    if (streams?.audio && audioRef.current) {
      const stream = new MediaStream([streams.audio.track]);
      audioRef.current.srcObject = stream;
      audioRef.current.play().catch(e => console.log('Audio play error:', e));
    }
  }, [streams?.audio]);

  useEffect(() => {
    if (streams?.screen && screenRef.current) {
      const stream = new MediaStream([streams.screen.track]);
      screenRef.current.srcObject = stream;
      screenRef.current.play().catch(e => console.log('Screen play error:', e));
    }
  }, [streams?.screen]);

  return (
    <>
      <div className={`video-tile remote ${!peer.videoEnabled ? 'video-off' : ''}`}>
        <video ref={videoRef} autoPlay playsInline />
        <audio ref={audioRef} autoPlay />
        {!peer.videoEnabled && (
          <div className="video-placeholder">
            <div className="avatar">{peer.name[0]?.toUpperCase()}</div>
          </div>
        )}
        <div className="video-label">
          <span className="name">{peer.name}</span>
          <div className="status-icons">
            {!peer.audioEnabled && <span className="muted">🔇</span>}
            {!peer.videoEnabled && <span className="cam-off">📷</span>}
          </div>
        </div>
      </div>
      
      {streams?.screen && (
        <div className="video-tile screen-share remote-screen">
          <video ref={screenRef} autoPlay playsInline />
          <div className="video-label">
            <span className="name">{peer.name}'s Screen</span>
          </div>
        </div>
      )}
    </>
  );
}

export default Room;
