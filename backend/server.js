require('dotenv').config();

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const WorkerManager = require('./lib/WorkerManager');
const RoomManager = require('./lib/RoomManager');
const SignalingHandler = require('./lib/SignalingHandler');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
  transports: ['websocket', 'polling'],
});

// Initialize managers
const workerManager = new WorkerManager();
let roomManager;
let signalingHandler;

// REST API endpoints
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    workers: workerManager.getStats(),
    rooms: roomManager?.getRoomStats(),
  });
});

app.get('/api/room/:roomId', (req, res) => {
  const { roomId } = req.params;
  const room = roomManager?.getRoom(roomId);
  
  if (!room) {
    return res.json({ exists: false });
  }

  res.json({
    exists: true,
    peerCount: room.peerCount,
  });
});

app.get('/api/decode/:encoded', (req, res) => {
  const { encoded } = req.params;
  const roomId = roomManager?.decodeJoinLink(encoded);
  
  res.json({ roomId });
});

// Start server
async function start() {
  try {
    // Create mediasoup workers
    await workerManager.createWorkers();

    // Initialize room manager with worker manager
    roomManager = new RoomManager(workerManager);

    // Setup signaling
    signalingHandler = new SignalingHandler(io, roomManager);
    signalingHandler.setup();

    const PORT = process.env.PORT || 5000;
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`\n🚀 Server running on port ${PORT}`);
      console.log(`📡 WebSocket ready for connections`);
      console.log(`🔧 Workers: ${workerManager.getStats().workerCount}`);
      console.log(`\n🌐 Access from other devices:`);
      console.log(`   http://192.168.1.12:${PORT}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down...');
  workerManager.close();
  server.close();
  process.exit(0);
});

start();
