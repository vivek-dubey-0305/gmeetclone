const config = require('../config/mediasoup');

class SignalingHandler {
  constructor(io, roomManager) {
    this.io = io;
    this.roomManager = roomManager;
    this.socketToRoom = new Map(); // socket.id -> roomId
    this.socketToPeer = new Map(); // socket.id -> peerId
  }

  setup() {
    this.io.on('connection', (socket) => {
      console.log(`Client connected: ${socket.id}`);

      this.handleCreateRoom(socket);
      this.handleJoinRoom(socket);
      this.handleGetRouterRtpCapabilities(socket);
      this.handleCreateTransport(socket);
      this.handleConnectTransport(socket);
      this.handleProduce(socket);
      this.handleConsume(socket);
      this.handleResumeConsumer(socket);
      this.handleMediaStateChange(socket);
      this.handleDisconnect(socket);
      this.handleLeaveRoom(socket);
      this.handleGetPeers(socket);
      this.handleCloseProducer(socket);
    });
  }

  handleCreateRoom(socket) {
    socket.on('createRoom', async ({ peerName }, callback) => {
      try {
        console.log(`Creating room for ${peerName}, socket: ${socket.id}`);
        const peerId = socket.id;
        const { room, roomId, token } = await this.roomManager.createRoom(peerId, peerName);
        
        // Add the host peer to the room
        room.addPeer(peerId, { name: peerName });
        
        this.socketToRoom.set(socket.id, roomId);
        this.socketToPeer.set(socket.id, peerId);
        socket.join(roomId);

        console.log(`Room ${roomId} created, mappings set for socket ${socket.id}`);

        const joinLink = this.roomManager.generateJoinLink(roomId);

        callback({
          success: true,
          roomId,
          token,
          joinLink,
          isHost: true,
        });
      } catch (error) {
        console.error('createRoom error:', error);
        callback({ success: false, error: error.message });
      }
    });
  }

  handleJoinRoom(socket) {
    socket.on('joinRoom', async ({ roomId, peerName, encodedRoomId }, callback) => {
      try {
        // Decode room ID if provided encoded
        if (encodedRoomId && !roomId) {
          roomId = this.roomManager.decodeJoinLink(encodedRoomId);
        }

        if (!roomId) {
          return callback({ success: false, error: 'Invalid room ID' });
        }

        const peerId = socket.id;
        const { room, peer, token } = await this.roomManager.joinRoom(roomId, peerId, peerName);

        this.socketToRoom.set(socket.id, roomId);
        this.socketToPeer.set(socket.id, peerId);
        socket.join(roomId);

        // Get existing peers and their producers
        const peers = room.getOtherPeers(peerId);
        const producers = room.getAllProducers(peerId);

        // Notify others
        socket.to(roomId).emit('peerJoined', {
          peerId,
          peerName,
          isHost: peer.isHost,
        });

        callback({
          success: true,
          roomId,
          token,
          isHost: peer.isHost,
          peers,
          existingProducers: producers,
        });
      } catch (error) {
        console.error('joinRoom error:', error);
        callback({ success: false, error: error.message });
      }
    });
  }

  handleGetRouterRtpCapabilities(socket) {
    socket.on('getRouterRtpCapabilities', async (data, callback) => {
      try {
        const roomId = this.socketToRoom.get(socket.id);
        const room = this.roomManager.getRoom(roomId);

        if (!room) {
          return callback({ success: false, error: 'Room not found' });
        }

        callback({
          success: true,
          rtpCapabilities: room.router.rtpCapabilities,
        });
      } catch (error) {
        console.error('getRouterRtpCapabilities error:', error);
        callback({ success: false, error: error.message });
      }
    });
  }

  handleCreateTransport(socket) {
    socket.on('createWebRtcTransport', async ({ direction }, callback) => {
      try {
        console.log(`createWebRtcTransport for socket ${socket.id}, direction: ${direction}`);
        const roomId = this.socketToRoom.get(socket.id);
        const peerId = this.socketToPeer.get(socket.id);
        console.log(`Room ID: ${roomId}, Peer ID: ${peerId}`);
        
        const room = this.roomManager.getRoom(roomId);

        if (!room) {
          console.error(`Room ${roomId} not found`);
          return callback({ success: false, error: 'Room not found' });
        }

        const peer = room.getPeer(peerId);
        if (!peer) {
          console.error(`Peer ${peerId} not found in room ${roomId}`);
          console.log('Available peers:', Array.from(room.peers.keys()));
          return callback({ success: false, error: 'Peer not found' });
        }

        const transport = await room.router.createWebRtcTransport(config.webRtcTransport);

        // Store transport
        peer.transports.set(transport.id, transport);

        transport.on('dtlsstatechange', (dtlsState) => {
          if (dtlsState === 'closed') {
            transport.close();
          }
        });

        callback({
          success: true,
          params: {
            id: transport.id,
            iceParameters: transport.iceParameters,
            iceCandidates: transport.iceCandidates,
            dtlsParameters: transport.dtlsParameters,
          },
        });
      } catch (error) {
        console.error('createWebRtcTransport error:', error);
        callback({ success: false, error: error.message });
      }
    });
  }

  handleConnectTransport(socket) {
    socket.on('connectTransport', async ({ transportId, dtlsParameters }, callback) => {
      try {
        const roomId = this.socketToRoom.get(socket.id);
        const peerId = this.socketToPeer.get(socket.id);
        const room = this.roomManager.getRoom(roomId);

        if (!room) {
          return callback({ success: false, error: 'Room not found' });
        }

        const peer = room.getPeer(peerId);
        if (!peer) {
          return callback({ success: false, error: 'Peer not found' });
        }

        const transport = peer.transports.get(transportId);
        if (!transport) {
          return callback({ success: false, error: 'Transport not found' });
        }

        await transport.connect({ dtlsParameters });

        callback({ success: true });
      } catch (error) {
        console.error('connectTransport error:', error);
        callback({ success: false, error: error.message });
      }
    });
  }

  handleProduce(socket) {
    socket.on('produce', async ({ transportId, kind, rtpParameters, appData }, callback) => {
      try {
        const roomId = this.socketToRoom.get(socket.id);
        const peerId = this.socketToPeer.get(socket.id);
        const room = this.roomManager.getRoom(roomId);

        if (!room) {
          return callback({ success: false, error: 'Room not found' });
        }

        const peer = room.getPeer(peerId);
        if (!peer) {
          return callback({ success: false, error: 'Peer not found' });
        }

        const transport = peer.transports.get(transportId);
        if (!transport) {
          return callback({ success: false, error: 'Transport not found' });
        }

        const producer = await transport.produce({
          kind,
          rtpParameters,
          appData: { ...appData, peerId, peerName: peer.name },
        });

        peer.producers.set(producer.id, producer);

        producer.on('transportclose', () => {
          peer.producers.delete(producer.id);
        });

        console.log(`Producer created: ${producer.id}, kind: ${kind}, peer: ${peerId} (${peer.name})`);
        console.log(`Notifying room ${roomId} about new producer`);

        // Notify others about new producer
        socket.to(roomId).emit('newProducer', {
          producerId: producer.id,
          peerId,
          kind,
          appData: producer.appData,
        });

        callback({
          success: true,
          producerId: producer.id,
        });
      } catch (error) {
        console.error('produce error:', error);
        callback({ success: false, error: error.message });
      }
    });
  }

  handleConsume(socket) {
    socket.on('consume', async ({ producerId, rtpCapabilities }, callback) => {
      try {
        const roomId = this.socketToRoom.get(socket.id);
        const peerId = this.socketToPeer.get(socket.id);
        const room = this.roomManager.getRoom(roomId);

        if (!room) {
          return callback({ success: false, error: 'Room not found' });
        }

        const peer = room.getPeer(peerId);
        if (!peer) {
          return callback({ success: false, error: 'Peer not found' });
        }

        // Check if can consume
        if (!room.router.canConsume({ producerId, rtpCapabilities })) {
          return callback({ success: false, error: 'Cannot consume' });
        }

        // Find the consumer transport (the first recv transport)
        let consumerTransport = null;
        for (const transport of peer.transports.values()) {
          // We'll use the last created transport for consuming
          consumerTransport = transport;
        }

        if (!consumerTransport) {
          return callback({ success: false, error: 'No transport for consuming' });
        }

        const consumer = await consumerTransport.consume({
          producerId,
          rtpCapabilities,
          paused: true, // Start paused, resume after client is ready
        });

        peer.consumers.set(consumer.id, consumer);

        consumer.on('transportclose', () => {
          peer.consumers.delete(consumer.id);
        });

        consumer.on('producerclose', () => {
          peer.consumers.delete(consumer.id);
          socket.emit('consumerClosed', { consumerId: consumer.id });
        });

        callback({
          success: true,
          params: {
            id: consumer.id,
            producerId,
            kind: consumer.kind,
            rtpParameters: consumer.rtpParameters,
            appData: consumer.appData,
          },
        });
      } catch (error) {
        console.error('consume error:', error);
        callback({ success: false, error: error.message });
      }
    });
  }

  handleResumeConsumer(socket) {
    socket.on('resumeConsumer', async ({ consumerId }, callback) => {
      try {
        const roomId = this.socketToRoom.get(socket.id);
        const peerId = this.socketToPeer.get(socket.id);
        const room = this.roomManager.getRoom(roomId);

        if (!room) {
          return callback({ success: false, error: 'Room not found' });
        }

        const peer = room.getPeer(peerId);
        if (!peer) {
          return callback({ success: false, error: 'Peer not found' });
        }

        const consumer = peer.consumers.get(consumerId);
        if (!consumer) {
          return callback({ success: false, error: 'Consumer not found' });
        }

        await consumer.resume();

        callback({ success: true });
      } catch (error) {
        console.error('resumeConsumer error:', error);
        callback({ success: false, error: error.message });
      }
    });
  }

  handleMediaStateChange(socket) {
    socket.on('mediaStateChange', ({ kind, enabled }) => {
      const roomId = this.socketToRoom.get(socket.id);
      const peerId = this.socketToPeer.get(socket.id);
      const room = this.roomManager.getRoom(roomId);

      if (!room) return;

      const peer = room.getPeer(peerId);
      if (!peer) return;

      if (kind === 'audio') {
        peer.audioEnabled = enabled;
      } else if (kind === 'video') {
        peer.videoEnabled = enabled;
      }

      // Notify others
      socket.to(roomId).emit('peerMediaStateChanged', {
        peerId,
        kind,
        enabled,
      });
    });
  }

  handleCloseProducer(socket) {
    socket.on('closeProducer', async ({ producerId }, callback) => {
      try {
        const roomId = this.socketToRoom.get(socket.id);
        const peerId = this.socketToPeer.get(socket.id);
        const room = this.roomManager.getRoom(roomId);

        if (!room) {
          return callback?.({ success: false, error: 'Room not found' });
        }

        const peer = room.getPeer(peerId);
        if (!peer) {
          return callback?.({ success: false, error: 'Peer not found' });
        }

        const producer = peer.producers.get(producerId);
        if (producer) {
          producer.close();
          peer.producers.delete(producerId);
        }

        // Notify others
        socket.to(roomId).emit('producerClosed', { producerId, peerId });

        callback?.({ success: true });
      } catch (error) {
        console.error('closeProducer error:', error);
        callback?.({ success: false, error: error.message });
      }
    });
  }

  handleGetPeers(socket) {
    socket.on('getPeers', (data, callback) => {
      try {
        const roomId = this.socketToRoom.get(socket.id);
        const peerId = this.socketToPeer.get(socket.id);
        const room = this.roomManager.getRoom(roomId);

        if (!room) {
          return callback({ success: false, error: 'Room not found' });
        }

        const peers = room.getOtherPeers(peerId);
        const producers = room.getAllProducers(peerId);

        callback({
          success: true,
          peers,
          producers,
        });
      } catch (error) {
        console.error('getPeers error:', error);
        callback({ success: false, error: error.message });
      }
    });
  }

  handleLeaveRoom(socket) {
    socket.on('leaveRoom', () => {
      this.cleanupSocket(socket);
    });
  }

  handleDisconnect(socket) {
    socket.on('disconnect', () => {
      console.log(`Client disconnected: ${socket.id}`);
      this.cleanupSocket(socket);
    });
  }

  cleanupSocket(socket) {
    const roomId = this.socketToRoom.get(socket.id);
    const peerId = this.socketToPeer.get(socket.id);

    if (roomId && peerId) {
      const room = this.roomManager.getRoom(roomId);
      if (room) {
        const peer = room.removePeer(peerId);
        if (peer) {
          socket.to(roomId).emit('peerLeft', { peerId, peerName: peer.name });
        }
      }
    }

    this.socketToRoom.delete(socket.id);
    this.socketToPeer.delete(socket.id);
  }
}

module.exports = SignalingHandler;
