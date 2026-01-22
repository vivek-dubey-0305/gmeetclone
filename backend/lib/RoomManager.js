const Room = require('./Room');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

class RoomManager {
  constructor(workerManager) {
    this.workerManager = workerManager;
    this.rooms = new Map();
    this.jwtSecret = process.env.JWT_SECRET || 'default-secret-change-me';
  }

  generateRoomId() {
    // Generate a unique, URL-safe room ID (similar to Google Meet)
    const chars = 'abcdefghijklmnopqrstuvwxyz';
    const segments = [];
    for (let i = 0; i < 3; i++) {
      let segment = '';
      for (let j = 0; j < 3 + (i === 1 ? 1 : 0); j++) {
        segment += chars[Math.floor(Math.random() * chars.length)];
      }
      segments.push(segment);
    }
    return segments.join('-'); // e.g., "abc-defg-hij"
  }

  generateRoomToken(roomId, peerId, peerName, isHost = false) {
    const payload = {
      roomId,
      peerId,
      peerName,
      isHost,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + (24 * 60 * 60), // 24 hours
    };

    return jwt.sign(payload, this.jwtSecret);
  }

  verifyRoomToken(token) {
    try {
      return jwt.verify(token, this.jwtSecret);
    } catch (error) {
      return null;
    }
  }

  async createRoom(hostId, hostName) {
    const roomId = this.generateRoomId();
    const router = await this.workerManager.createRouter();
    
    const room = new Room(roomId, router, hostId);
    
    room.on('close', () => {
      this.rooms.delete(roomId);
      router.close();
      console.log(`Room ${roomId} closed and cleaned up`);
    });

    this.rooms.set(roomId, room);
    
    const token = this.generateRoomToken(roomId, hostId, hostName, true);
    
    console.log(`Room ${roomId} created by ${hostName}`);
    
    return { room, roomId, token };
  }

  getRoom(roomId) {
    return this.rooms.get(roomId);
  }

  hasRoom(roomId) {
    return this.rooms.has(roomId);
  }

  async joinRoom(roomId, peerId, peerName) {
    let room = this.rooms.get(roomId);
    
    // If room doesn't exist, create it (for direct link joining)
    if (!room) {
      const router = await this.workerManager.createRouter();
      room = new Room(roomId, router, peerId);
      
      room.on('close', () => {
        this.rooms.delete(roomId);
        router.close();
        console.log(`Room ${roomId} closed and cleaned up`);
      });

      this.rooms.set(roomId, room);
    }

    const peer = room.addPeer(peerId, { name: peerName });
    const token = this.generateRoomToken(roomId, peerId, peerName, peer.isHost);

    return { room, peer, token };
  }

  generateJoinLink(roomId) {
    // Encode the room ID for sharing
    const encoded = Buffer.from(roomId).toString('base64url');
    return encoded;
  }

  decodeJoinLink(encoded) {
    try {
      return Buffer.from(encoded, 'base64url').toString();
    } catch {
      return null;
    }
  }

  getRoomStats() {
    const stats = {
      totalRooms: this.rooms.size,
      totalPeers: 0,
      rooms: [],
    };

    for (const [roomId, room] of this.rooms) {
      stats.totalPeers += room.peerCount;
      stats.rooms.push({
        roomId,
        peerCount: room.peerCount,
        createdAt: room.createdAt,
      });
    }

    return stats;
  }

  closeRoom(roomId) {
    const room = this.rooms.get(roomId);
    if (room) {
      room.close();
      return true;
    }
    return false;
  }
}

module.exports = RoomManager;
