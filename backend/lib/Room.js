const EventEmitter = require('events');

class Room extends EventEmitter {
  constructor(roomId, router, hostId) {
    super();
    this.id = roomId;
    this.router = router;
    this.hostId = hostId;
    this.peers = new Map();
    this.activeSpeakerId = null;
    this.createdAt = Date.now();
    this.closed = false;
  }

  get peerCount() {
    return this.peers.size;
  }

  addPeer(peerId, peerData) {
    if (this.closed) throw new Error('Room is closed');
    
    this.peers.set(peerId, {
      id: peerId,
      name: peerData.name,
      isHost: peerId === this.hostId,
      joinedAt: Date.now(),
      transports: new Map(),
      producers: new Map(),
      consumers: new Map(),
      audioEnabled: true,
      videoEnabled: true,
    });

    return this.peers.get(peerId);
  }

  getPeer(peerId) {
    return this.peers.get(peerId);
  }

  hasPeer(peerId) {
    return this.peers.has(peerId);
  }

  removePeer(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return;

    // Close all transports (this also closes producers/consumers)
    for (const transport of peer.transports.values()) {
      try {
        transport.close();
      } catch (e) {}
    }

    this.peers.delete(peerId);

    // If room is empty, emit close event
    if (this.peers.size === 0) {
      this.close();
    }

    return peer;
  }

  getOtherPeers(excludePeerId) {
    const others = [];
    for (const [id, peer] of this.peers) {
      if (id !== excludePeerId) {
        others.push({
          id: peer.id,
          name: peer.name,
          isHost: peer.isHost,
          audioEnabled: peer.audioEnabled,
          videoEnabled: peer.videoEnabled,
          producers: Array.from(peer.producers.keys()),
        });
      }
    }
    return others;
  }

  getAllProducers(excludePeerId) {
    const producers = [];
    for (const [peerId, peer] of this.peers) {
      if (peerId !== excludePeerId) {
        for (const [producerId, producer] of peer.producers) {
          producers.push({
            producerId,
            peerId,
            kind: producer.kind,
            appData: producer.appData,
          });
        }
      }
    }
    return producers;
  }

  setActiveSpeaker(peerId) {
    if (this.activeSpeakerId !== peerId) {
      this.activeSpeakerId = peerId;
      this.emit('activeSpeakerChange', peerId);
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;

    // Close all peer transports
    for (const peer of this.peers.values()) {
      for (const transport of peer.transports.values()) {
        try {
          transport.close();
        } catch (e) {}
      }
    }

    this.peers.clear();
    this.emit('close');
  }

  toJSON() {
    return {
      id: this.id,
      peerCount: this.peerCount,
      hostId: this.hostId,
      activeSpeakerId: this.activeSpeakerId,
      createdAt: this.createdAt,
      peers: Array.from(this.peers.values()).map(p => ({
        id: p.id,
        name: p.name,
        isHost: p.isHost,
        audioEnabled: p.audioEnabled,
        videoEnabled: p.videoEnabled,
      })),
    };
  }
}

module.exports = Room;
