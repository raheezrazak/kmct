// PM2 process file:  pm2 start deploy/ecosystem.config.js && pm2 save
module.exports = {
  apps: [{
    name: 'tuition',
    script: 'server.js',
    cwd: __dirname + '/..',
    node_args: '--disable-warning=ExperimentalWarning',
    instances: 1,            // SQLite: keep a single process
    exec_mode: 'fork',
    max_memory_restart: '250M',
    env: {
      NODE_ENV: 'production',
      PORT: 3000,
      HOST: '127.0.0.1',
      TZ: 'Asia/Kolkata',    // dates, months and "today" follow this timezone
    },
  }],
};
