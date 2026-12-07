import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { initDatabase } from './server/db';
import { createApiRouter } from './server/routes';
import { startScheduler } from './server/scheduler';

async function main() {
  initDatabase();
  startScheduler();

  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', true);
  app.use(express.json({ limit: '1mb' }));
  app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Ungültiges JSON-Format in der Anfrage.' });
      return;
    }
    next(err);
  });

  app.use('/api', createApiRouter());

  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*all', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  } else {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    if (disableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(`
          const sheetsMap = new Map();
          export function updateStyle(id, content) {
            let style = sheetsMap.get(id);
            if (!style) {
              style = document.createElement('style');
              style.setAttribute('type', 'text/css');
              style.setAttribute('data-vite-dev-id', id);
              style.textContent = content;
              document.head.appendChild(style);
              sheetsMap.set(id, style);
            } else if (style.textContent !== content) {
              style.textContent = content;
            }
          }
          export function removeStyle(id) {
            const style = sheetsMap.get(id);
            if (style) {
              style.remove();
              sheetsMap.delete(id);
            }
          }
          export function createHotContext() {
            return {
              accept() {}, dispose() {}, prune() {}, invalidate() {}, decline() {}, on() {}, off() {}, send() {}, data: {}
            };
          }
          export function injectQuery(url) { return url; }
          export class ErrorOverlay extends HTMLElement {}
        `);
      });
    }

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Fleet Control server listening on http://0.0.0.0:${port}`);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
