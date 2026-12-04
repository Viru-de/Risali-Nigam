import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { initDatabase, testDatabaseConnection, closeDatabase } from './server/db.ts';
import { ensureUploadDirs, UPLOAD_ROOT } from './server/media.ts';
import { createApiRouter } from './server/routes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer(): Promise<void> {
  ensureUploadDirs();
  await initDatabase();
  const dbCheck = await testDatabaseConnection();
  console.log(
    `[server] Database check: ${dbCheck.ok ? 'OK' : 'FAILED'} (${dbCheck.dialect}, ${dbCheck.latencyMs}ms)`
  );

  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  const trustProxyEnv = (process.env.TRUST_PROXY || '').trim().toLowerCase();
  if (trustProxyEnv !== 'false' && trustProxyEnv !== '0') {
    const hops = /^\d+$/.test(trustProxyEnv) ? Math.max(1, Number.parseInt(trustProxyEnv, 10)) : 1;
    app.set('trust proxy', hops);
  }

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  // Serve uploaded photos & videos with strict root confinement and byte-range support for mobile video
  app.use(
    '/uploads',
    express.static(UPLOAD_ROOT, {
      maxAge: '7d',
      acceptRanges: true,
    })
  );

  app.get('/health', async (_req, res) => {
    const check = await testDatabaseConnection();
    res.status(check.ok ? 200 : 503).json({
      status: check.ok ? 'ok' : 'degraded',
      service: 'Klyia Scan & Connect',
      database: {
        connected: check.ok,
        dialect: check.dialect,
        latencyMs: check.latencyMs,
      },
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/health/db', async (_req, res) => {
    const check = await testDatabaseConnection();
    res.status(check.ok ? 200 : 503).json({
      status: check.ok ? 'connected' : 'disconnected',
      dialect: check.dialect,
      connected: check.ok,
      latencyMs: check.latencyMs,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', createApiRouter());

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const appRoot = __dirname;
    const cwd = process.cwd();
    const envFrontendDist = (process.env.FRONTEND_DIST_DIR || '').trim();

    let distDir = '';
    if (envFrontendDist) {
      distDir = path.resolve(envFrontendDist);
      console.log(`[server] FRONTEND_DIST_DIR is configured: "${envFrontendDist}" -> using exact absolute path: "${distDir}"`);
    } else {
      console.log('[server] WARNING: FRONTEND_DIST_DIR environment variable is not configured.');
      const candidates = [
        path.resolve(appRoot, '../public_html'),
        path.resolve(cwd, '../public_html'),
        path.resolve(appRoot, '../../public_html'),
        path.join(appRoot, 'dist'),
        path.resolve(appRoot, 'dist'),
        path.resolve(cwd, 'dist'),
      ];
      distDir = candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) || path.join(appRoot, 'dist');
    }

    const indexHtmlPath = path.join(distDir, 'index.html');
    const indexExists = fs.existsSync(indexHtmlPath);

    console.log('[server] Production Startup Diagnostics:');
    console.log(`  - process.env.FRONTEND_DIST_DIR: ${envFrontendDist || '(not configured)'}`);
    console.log(`  - process.cwd(): ${cwd}`);
    console.log(`  - __dirname: ${appRoot}`);
    console.log(`  - selected frontend directory: ${distDir}`);
    console.log(`  - index.html existence: ${indexExists}`);

    app.use(express.static(distDir, { maxAge: '1d' }));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/health')) {
        return res.status(404).json({ error: 'API route not found' });
      }
      if (fs.existsSync(indexHtmlPath)) {
        res.sendFile(indexHtmlPath);
      } else {
        res.status(503).json({
          error: 'Production build not found. Run npm run build first.',
          path: req.path,
          resolvedDistDir: distDir,
          indexExists: false,
        });
      }
    });
  }

  const parsedPort = Number.parseInt(process.env.PORT || '', 10);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  const httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(`[server] Klyia Scan & Connect running on http://0.0.0.0:${port}`);
  });

  const shutdown = async (signal: string) => {
    console.log(`[server] Received ${signal}, shutting down gracefully...`);
    httpServer.close(async () => {
      await closeDatabase();
      console.log('[server] Server closed.');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
