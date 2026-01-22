const mediasoup = require('mediasoup');
const config = require('../config/mediasoup');

class WorkerManager {
  constructor() {
    this.workers = [];
    this.nextWorkerIndex = 0;
  }

  async createWorkers() {
    console.log(`Creating ${config.numWorkers} mediasoup workers...`);

    for (let i = 0; i < config.numWorkers; i++) {
      const worker = await mediasoup.createWorker({
        logLevel: config.worker.logLevel,
        logTags: config.worker.logTags,
        rtcMinPort: config.worker.rtcMinPort,
        rtcMaxPort: config.worker.rtcMaxPort,
      });

      worker.on('died', (error) => {
        console.error(`mediasoup worker ${worker.pid} died:`, error);
        // Remove dead worker
        const index = this.workers.indexOf(worker);
        if (index !== -1) {
          this.workers.splice(index, 1);
        }
        // Optionally: restart worker
        this.createWorker().catch(console.error);
      });

      this.workers.push(worker);
      console.log(`Worker ${i + 1} created with PID ${worker.pid}`);
    }

    console.log(`All ${config.numWorkers} workers created successfully`);
  }

  async createWorker() {
    const worker = await mediasoup.createWorker({
      logLevel: config.worker.logLevel,
      logTags: config.worker.logTags,
      rtcMinPort: config.worker.rtcMinPort,
      rtcMaxPort: config.worker.rtcMaxPort,
    });

    worker.on('died', (error) => {
      console.error(`mediasoup worker ${worker.pid} died:`, error);
      const index = this.workers.indexOf(worker);
      if (index !== -1) {
        this.workers.splice(index, 1);
      }
    });

    this.workers.push(worker);
    console.log(`New worker created with PID ${worker.pid}`);
    return worker;
  }

  // Round-robin worker selection for load balancing
  getNextWorker() {
    if (this.workers.length === 0) {
      throw new Error('No workers available');
    }

    const worker = this.workers[this.nextWorkerIndex];
    this.nextWorkerIndex = (this.nextWorkerIndex + 1) % this.workers.length;
    return worker;
  }

  async createRouter() {
    const worker = this.getNextWorker();
    const router = await worker.createRouter({
      mediaCodecs: config.router.mediaCodecs,
    });
    return router;
  }

  getStats() {
    return {
      workerCount: this.workers.length,
      workers: this.workers.map((w, i) => ({
        index: i,
        pid: w.pid,
      })),
    };
  }

  close() {
    for (const worker of this.workers) {
      worker.close();
    }
    this.workers = [];
  }
}

module.exports = WorkerManager;
