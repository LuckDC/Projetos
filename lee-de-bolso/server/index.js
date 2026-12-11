import { createApp } from './app.js';
import { readConfig } from './config.js';

process.umask(0o077);
const config = readConfig();
const { app, close } = createApp(config);
const server = app.listen(config.port, config.host, () => {
  console.log('Lee de Bolso disponível em ' + config.origin);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(close));
}
