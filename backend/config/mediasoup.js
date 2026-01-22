const os = require('os');

// Get number of CPU cores for workers
const numWorkers = Math.min(os.cpus().length, parseInt(process.env.NUM_WORKERS) || 4);

module.exports = {
  numWorkers,
  
  // mediasoup Worker settings
  worker: {
    rtcMinPort: 10000,
    rtcMaxPort: 10100,
    logLevel: 'warn',
    logTags: [
      'info',
      'ice',
      'dtls',
      'rtp',
      'srtp',
      'rtcp',
    ],
  },

  // mediasoup Router settings
  router: {
    mediaCodecs: [
      {
        kind: 'audio',
        mimeType: 'audio/opus',
        clockRate: 48000,
        channels: 2,
      },
      {
        kind: 'video',
        mimeType: 'video/VP8',
        clockRate: 90000,
        parameters: {
          'x-google-start-bitrate': 1000,
        },
      },
      {
        kind: 'video',
        mimeType: 'video/VP9',
        clockRate: 90000,
        parameters: {
          'profile-id': 2,
          'x-google-start-bitrate': 1000,
        },
      },
      {
        kind: 'video',
        mimeType: 'video/H264',
        clockRate: 90000,
        parameters: {
          'packetization-mode': 1,
          'profile-level-id': '4d0032',
          'level-asymmetry-allowed': 1,
          'x-google-start-bitrate': 1000,
        },
      },
    ],
  },

  // WebRTC Transport settings
  webRtcTransport: {
    listenIps: [
      {
        ip: '0.0.0.0',
        announcedIp: process.env.ANNOUNCED_IP || '127.0.0.1',
      },
    ],
    maxIncomingBitrate: 2000000,
    initialAvailableOutgoingBitrate: 1500000,
    minimumAvailableOutgoingBitrate: 800000,
    maxSctpMessageSize: 262144,
    enableUdp: true,
    enableTcp: true,
    preferUdp: true,
    preferTcp: false,
  },

  // Simulcast encodings for video
  simulcast: {
    encodings: [
      { rid: 'r0', scaleResolutionDownBy: 4, maxBitrate: 100000 },   // Low (180p)
      { rid: 'r1', scaleResolutionDownBy: 2, maxBitrate: 300000 },   // Medium (360p)
      { rid: 'r2', scaleResolutionDownBy: 1, maxBitrate: 5000000 },   // High (1080p)
    ],
    codecOptions: {
      videoGoogleStartBitrate: 1000,
    },
  },

  // Screen share settings (no simulcast, higher quality)
  screenShare: {
    encodings: [
      { maxBitrate: 3000000, scalabilityMode: 'L1T3' },
    ],
    codecOptions: {
      videoGoogleStartBitrate: 1000,
    },
  },
};
