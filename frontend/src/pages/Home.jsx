import { useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:5000';

function Home() {
  const [name, setName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  const handleCreateRoom = useCallback(async () => {
    if (!name.trim()) {
      setError('Please enter your name');
      return;
    }

    setLoading(true);
    setError('');

    try {
      // Navigate to room, it will create the room
      navigate(`/room/new?name=${encodeURIComponent(name.trim())}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [name, navigate]);

  const handleJoinRoom = useCallback(async () => {
    if (!name.trim()) {
      setError('Please enter your name');
      return;
    }
    if (!roomCode.trim()) {
      setError('Please enter a room code');
      return;
    }

    setLoading(true);
    setError('');

    try {
      // Try to decode if it's an encoded link
      let roomId = roomCode.trim();
      
      // Check if it's a full URL
      if (roomCode.includes('/room/')) {
        const match = roomCode.match(/\/room\/([^?]+)/);
        if (match) {
          roomId = match[1];
        }
      }

      // Navigate to room
      navigate(`/room/${roomId}?name=${encodeURIComponent(name.trim())}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [name, roomCode, navigate]);

  return (
    <div className="home-container">
      <h1>📹 Video Meet</h1>
      <p>Secure, high-quality video conferencing</p>

      <div className="home-card">
        <div className="input-group">
          <label>Your Name</label>
          <input
            type="text"
            placeholder="Enter your name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleCreateRoom()}
          />
        </div>

        {error && <div className="error-message">{error}</div>}

        <div className="actions">
          <button
            className="btn btn-primary"
            onClick={handleCreateRoom}
            disabled={loading}
          >
            {loading ? 'Creating...' : '+ New Meeting'}
          </button>

          <div className="divider">
            <span>or join existing</span>
          </div>

          <div className="join-group">
            <input
              type="text"
              placeholder="Enter room code or link"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleJoinRoom()}
            />
            <button
              className="btn btn-secondary"
              onClick={handleJoinRoom}
              disabled={loading || !roomCode.trim()}
            >
              Join
            </button>
          </div>
        </div>
      </div>

      <div className="features">
        <div className="feature">
          <span>🎥</span>
          <p>HD Video</p>
        </div>
        <div className="feature">
          <span>🔒</span>
          <p>Encrypted</p>
        </div>
        <div className="feature">
          <span>📺</span>
          <p>Screen Share</p>
        </div>
        <div className="feature">
          <span>👥</span>
          <p>Multi-user</p>
        </div>
      </div>
    </div>
  );
}

export default Home;
