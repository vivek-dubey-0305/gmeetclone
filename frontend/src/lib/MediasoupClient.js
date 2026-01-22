import { io } from 'socket.io-client';
import * as mediasoupClient from 'mediasoup-client';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:5000';

class MediasoupClient {
  constructor() {
    this.socket = null;
    this.device = null;
    this.sendTransport = null;
    this.recvTransport = null;
    this.producers = new Map();
    this.consumers = new Map();
    this.roomId = null;
    this.peerId = null;
    this.peerName = null;
    this.isHost = false;
    this.localStream = null;
    this.screenStream = null;
    
    // Callbacks
    this.onPeerJoined = null;
    this.onPeerLeft = null;
    this.onNewConsumer = null;
    this.onConsumerClosed = null;
    this.onPeerMediaStateChanged = null;
    this.onConnectionStateChange = null;
  }

  async connect() {
    return new Promise((resolve, reject) => {
      console.log('Connecting to server:', SERVER_URL);
      this.socket = io(SERVER_URL, {
        transports: ['websocket', 'polling'],
        timeout: 5000,
        forceNew: true,
      });

      this.socket.on('connect', () => {
        console.log('Connected to server');
        this.peerId = this.socket.id;
        this.setupSocketListeners();
        resolve();
      });

      this.socket.on('connect_error', (error) => {
        console.error('Connection error:', error);
        reject(error);
      });

      this.socket.on('disconnect', (reason) => {
        console.log('Disconnected:', reason);
      });
    });
  }

  setupSocketListeners() {
    this.socket.on('peerJoined', async ({ peerId, peerName, isHost }) => {
      console.log(`Peer joined: ${peerName}`);
      this.onPeerJoined?.({ peerId, peerName, isHost });
    });

    this.socket.on('peerLeft', ({ peerId, peerName }) => {
      console.log(`Peer left: ${peerName}`);
      // Close consumers for this peer
      for (const [consumerId, consumer] of this.consumers) {
        if (consumer.appData?.peerId === peerId) {
          consumer.close();
          this.consumers.delete(consumerId);
        }
      }
      this.onPeerLeft?.({ peerId, peerName });
    });

    this.socket.on('newProducer', async ({ producerId, peerId, kind, appData }) => {
      console.log(`New producer: ${kind} from ${peerId}`);
      await this.consume(producerId, peerId, kind, appData);
    });

    this.socket.on('consumerClosed', ({ consumerId }) => {
      const consumer = this.consumers.get(consumerId);
      if (consumer) {
        consumer.close();
        this.consumers.delete(consumerId);
        this.onConsumerClosed?.(consumerId);
      }
    });

    this.socket.on('producerClosed', ({ producerId, peerId }) => {
      // Find and close consumer for this producer
      for (const [consumerId, consumer] of this.consumers) {
        if (consumer.producerId === producerId) {
          consumer.close();
          this.consumers.delete(consumerId);
          this.onConsumerClosed?.(consumerId, peerId);
        }
      }
    });

    this.socket.on('peerMediaStateChanged', ({ peerId, kind, enabled }) => {
      this.onPeerMediaStateChanged?.({ peerId, kind, enabled });
    });
  }

  async createRoom(peerName) {
    this.peerName = peerName;
    console.log('Creating room for:', peerName);

    return new Promise((resolve, reject) => {
      this.socket.emit('createRoom', { peerName }, async (response) => {
        console.log('createRoom response:', response);
        if (!response.success) {
          return reject(new Error(response.error));
        }

        this.roomId = response.roomId;
        this.isHost = response.isHost;

        try {
          console.log('Initializing device...');
          await this.initializeDevice();
          console.log('Creating transports...');
          await this.createTransports();
          console.log('Room created successfully');
          resolve({
            roomId: response.roomId,
            joinLink: response.joinLink,
            token: response.token,
          });
        } catch (error) {
          console.error('Error in createRoom:', error);
          reject(error);
        }
      });
    });
  }

  async joinRoom(roomId, peerName, encodedRoomId = null) {
    this.peerName = peerName;

    return new Promise((resolve, reject) => {
      this.socket.emit('joinRoom', { roomId, peerName, encodedRoomId }, async (response) => {
        if (!response.success) {
          return reject(new Error(response.error));
        }

        this.roomId = response.roomId;
        this.isHost = response.isHost;

        try {
          await this.initializeDevice();
          await this.createTransports();

          // Consume existing producers
          for (const producer of response.existingProducers) {
            await this.consume(producer.producerId, producer.peerId, producer.kind, producer.appData);
          }

          resolve({
            roomId: response.roomId,
            peers: response.peers,
            isHost: response.isHost,
          });
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  async initializeDevice() {
    return new Promise((resolve, reject) => {
      this.socket.emit('getRouterRtpCapabilities', {}, async (response) => {
        if (!response.success) {
          return reject(new Error(response.error));
        }

        try {
          this.device = new mediasoupClient.Device();
          await this.device.load({ routerRtpCapabilities: response.rtpCapabilities });
          console.log('Device loaded');
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  async createTransports() {
    // Create send transport
    this.sendTransport = await this.createTransport('send');
    // Create receive transport
    this.recvTransport = await this.createTransport('recv');
  }

  async createTransport(direction) {
    console.log('Creating transport:', direction);
    return new Promise((resolve, reject) => {
      this.socket.emit('createWebRtcTransport', { direction }, async (response) => {
        console.log('createWebRtcTransport response:', response);
        if (!response.success) {
          console.error('createWebRtcTransport failed:', response.error);
          return reject(new Error(response.error));
        }

        const transport = direction === 'send'
          ? this.device.createSendTransport(response.params)
          : this.device.createRecvTransport(response.params);

        transport.on('connect', async ({ dtlsParameters }, callback, errback) => {
          try {
            console.log('Transport connect:', transport.id);
            this.socket.emit('connectTransport', {
              transportId: transport.id,
              dtlsParameters,
            }, (response) => {
              if (response.success) {
                console.log('Transport connected successfully');
                callback();
              } else {
                console.error('Transport connect failed:', response.error);
                errback(new Error(response.error));
              }
            });
          } catch (error) {
            console.error('Transport connect error:', error);
            errback(error);
          }
        });

        if (direction === 'send') {
          transport.on('produce', async ({ kind, rtpParameters, appData }, callback, errback) => {
            try {
              console.log('Producing:', kind);
              this.socket.emit('produce', {
                transportId: transport.id,
                kind,
                rtpParameters,
                appData,
              }, (response) => {
                if (response.success) {
                  console.log('Produce successful, producerId:', response.producerId);
                  callback({ id: response.producerId });
                } else {
                  console.error('Produce failed:', response.error);
                  errback(new Error(response.error));
                }
              });
            } catch (error) {
              console.error('Produce error:', error);
              errback(error);
            }
          });
        }

        transport.on('connectionstatechange', (state) => {
          console.log(`Transport ${direction} state: ${state}`);
          this.onConnectionStateChange?.(direction, state);
        });

        console.log('Transport created successfully:', transport.id);
        resolve(transport);
      });
    });
  }

  async getUserMedia(constraints = { audio: true, video: true }) {
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia(constraints);
      return this.localStream;
    } catch (error) {
      console.error('getUserMedia error:', error);
      throw error;
    }
  }

  async produceAudio(track) {
    if (!this.sendTransport) throw new Error('Send transport not created');

    const producer = await this.sendTransport.produce({
      track,
      codecOptions: {
        opusStereo: true,
        opusDtx: true,
      },
      appData: { mediaType: 'audio' },
    });

    this.producers.set(producer.id, producer);
    return producer;
  }

  async produceVideo(track, isScreenShare = false) {
    if (!this.sendTransport) throw new Error('Send transport not created');

    const encodings = isScreenShare
      ? [{ maxBitrate: 3000000, scalabilityMode: 'L1T3' }]
      : [
          { rid: 'r0', scaleResolutionDownBy: 4, maxBitrate: 100000 },
          { rid: 'r1', scaleResolutionDownBy: 2, maxBitrate: 300000 },
          { rid: 'r2', scaleResolutionDownBy: 1, maxBitrate: 5000000 },
        ];

    const producer = await this.sendTransport.produce({
      track,
      encodings,
      codecOptions: {
        videoGoogleStartBitrate: 1000,
      },
      appData: { 
        mediaType: isScreenShare ? 'screen' : 'video',
        isScreenShare,
      },
    });

    this.producers.set(producer.id, producer);
    return producer;
  }

  async consume(producerId, peerId, kind, appData) {
    if (!this.recvTransport) {
      console.error('Receive transport not created');
      return null;
    }

    return new Promise((resolve, reject) => {
      this.socket.emit('consume', {
        producerId,
        rtpCapabilities: this.device.rtpCapabilities,
      }, async (response) => {
        if (!response.success) {
          console.error('Consume error:', response.error);
          return resolve(null);
        }

        try {
          const consumer = await this.recvTransport.consume({
            id: response.params.id,
            producerId: response.params.producerId,
            kind: response.params.kind,
            rtpParameters: response.params.rtpParameters,
            appData: { ...response.params.appData, peerId },
          });

          this.consumers.set(consumer.id, consumer);

          // Resume consumer
          this.socket.emit('resumeConsumer', { consumerId: consumer.id }, () => {});

          this.onNewConsumer?.(consumer, peerId, appData);
          resolve(consumer);
        } catch (error) {
          console.error('Consumer creation error:', error);
          resolve(null);
        }
      });
    });
  }

  async startScreenShare() {
    try {
      this.screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          cursor: 'always',
          displaySurface: 'monitor',
          width: { ideal: 1920, max: 1920 },
          height: { ideal: 1080, max: 1080 },
          frameRate: { ideal: 30, max: 60 },
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });

      const videoTrack = this.screenStream.getVideoTracks()[0];
      const audioTrack = this.screenStream.getAudioTracks()[0];
      
      const videoProducer = await this.produceVideo(videoTrack, true);
      let audioProducer = null;
      
      if (audioTrack) {
        audioProducer = await this.produceAudio(audioTrack);
      }

      videoTrack.onended = () => {
        this.stopScreenShare();
      };

      return { 
        stream: this.screenStream, 
        producer: videoProducer,
        audioProducer 
      };
    } catch (error) {
      console.error('Screen share error:', error);
      throw error;
    }
  }

  stopScreenShare() {
    if (this.screenStream) {
      this.screenStream.getTracks().forEach(track => track.stop());
      this.screenStream = null;
    }

    // Close screen share producer
    for (const [producerId, producer] of this.producers) {
      if (producer.appData?.isScreenShare) {
        this.closeProducer(producerId);
        break;
      }
    }
  }

  closeProducer(producerId) {
    const producer = this.producers.get(producerId);
    if (producer) {
      producer.close();
      this.producers.delete(producerId);
      this.socket.emit('closeProducer', { producerId });
    }
  }

  toggleAudio(enabled) {
    for (const producer of this.producers.values()) {
      if (producer.kind === 'audio' && !producer.appData?.isScreenShare) {
        if (enabled) {
          producer.resume();
        } else {
          producer.pause();
        }
      }
    }
    this.socket.emit('mediaStateChange', { kind: 'audio', enabled });
  }

  toggleVideo(enabled) {
    for (const producer of this.producers.values()) {
      if (producer.kind === 'video' && !producer.appData?.isScreenShare) {
        if (enabled) {
          producer.resume();
        } else {
          producer.pause();
        }
      }
    }
    this.socket.emit('mediaStateChange', { kind: 'video', enabled });
  }

  leaveRoom() {
    // Close all producers
    for (const producer of this.producers.values()) {
      producer.close();
    }
    this.producers.clear();

    // Close all consumers
    for (const consumer of this.consumers.values()) {
      consumer.close();
    }
    this.consumers.clear();

    // Close transports
    this.sendTransport?.close();
    this.recvTransport?.close();

    // Stop local streams
    this.localStream?.getTracks().forEach(track => track.stop());
    this.screenStream?.getTracks().forEach(track => track.stop());

    // Notify server
    this.socket.emit('leaveRoom');

    // Reset state
    this.roomId = null;
    this.device = null;
    this.sendTransport = null;
    this.recvTransport = null;
  }

  disconnect() {
    this.leaveRoom();
    this.socket?.disconnect();
    this.socket = null;
  }
}

export default MediasoupClient;
