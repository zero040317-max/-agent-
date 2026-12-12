import express from 'express';
import cors from 'cors';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { WebSocketServer, WebSocket } from 'ws';
import { loadConfig } from './config';
import { AgentRunner } from './agentRunner';
import { Store } from './store';

const config = loadConfig();
const store = new Store(config.dataDir);
const runner = new AgentRunner(config, store);

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

function sessionWorkspace(sessionId: string): string {
  return runner.workspaceDir(sessionId);
}

function resolveInWorkspace(sessionId: string, rel: string): string {
  const base = sessionWorkspace(sessionId);
  const target = path.resolve(base, rel || '.');
  if (target !== base && !target.startsWith(base + path.sep)) {
    const err = new Error('Path escapes the session workspace');
    (err as Error & { status?: number }).status = 400;
    throw err;
  }
  return target;
}

function apiError(res: express.Response, err: unknown): void {
  const status = (err as Error & { status?: number }).status || 500;
  res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    agentConfigured: Boolean(config.agentBaseUrl && config.agentModel && config.agentApiKey),
    model: config.agentModel || null
  });
});

app.get('/api/sessions', (_req, res) => {
  res.json({ sessions: store.listSessions() });
});

app.post('/api/sessions', (req, res) => {
  const title = String(req.body?.title || '').trim() || `会话 ${new Date().toLocaleString('zh-CN')}`;
  const session = store.createSession(title);
  fs.mkdirSync(sessionWorkspace(session.id), { recursive: true });
  res.status(201).json({ session });
});

app.get('/api/sessions/:id', (req, res) => {
  const session = store.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  const messages = store.listMessages(session.id);
  const latestRun = store.getLatestRun(session.id);
  const activities = latestRun
    ? store
        .listEvents(latestRun.id, session.id)
        .filter((e) => e.type === 'activity')
        .map((e) => JSON.parse(e.payload).text)
    : [];
  res.json({ session, messages, latestRun, activities });
});

app.post('/api/sessions/:id/messages', (req, res) => {
  const session = store.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  if (runner.isRunning(session.id)) {
    return res.status(409).json({ error: '该会话已有任务正在运行' });
  }
  if (!config.agentBaseUrl || !config.agentModel || !config.agentApiKey) {
    return res.status(400).json({ error: 'Agent API 未配置，请检查环境变量' });
  }
  const prompt = String(req.body?.content || '').trim();
  if (!prompt) return res.status(400).json({ error: '消息内容不能为空' });

  store.addMessage(session.id, 'user', prompt);
  const run = runner.start(session, prompt);
  res.status(202).json({ run });
});

app.post('/api/sessions/:id/stop', (req, res) => {
  const session = store.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  runner.stop(session.id);
  res.json({ ok: true });
});

app.delete('/api/sessions/:id', (req, res) => {
  const session = store.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  if (runner.isRunning(session.id)) {
    return res.status(409).json({ error: '请先停止正在运行的任务' });
  }
  store.deleteSession(session.id);
  fs.rmSync(path.join(config.sessionsDir, session.id), { recursive: true, force: true });
  res.json({ ok: true });
});

app.get('/api/sessions/:id/files', (req, res) => {
  const session = store.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  try {
    const rel = String(req.query.path || '');
    const target = resolveInWorkspace(session.id, rel);
    if (!fs.existsSync(target)) return res.json({ path: rel, entries: [] });
    const entries = fs
      .readdirSync(target, { withFileTypes: true })
      .map((entry) => {
        const childPath = path.join(target, entry.name);
        const stat = fs.statSync(childPath);
        return {
          name: entry.name,
          path: rel ? `${rel}/${entry.name}` : entry.name,
          isDirectory: entry.isDirectory(),
          size: stat.size,
          mtime: stat.mtime.toISOString()
        };
      })
      .sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
    res.json({ path: rel, entries });
  } catch (err) {
    apiError(res, err);
  }
});

app.get('/api/sessions/:id/file', (req, res) => {
  const session = store.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  try {
    const rel = String(req.query.path || '');
    const target = resolveInWorkspace(session.id, rel);
    if (!fs.existsSync(target)) return res.status(404).json({ error: 'File not found' });
    if (fs.statSync(target).isDirectory()) {
      return res.status(400).json({ error: 'Cannot download a directory' });
    }
    res.download(target, path.basename(target));
  } catch (err) {
    apiError(res, err);
  }
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const dir = path.join(sessionWorkspace(req.params.id), 'uploads');
      try {
        fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
      } catch (err) {
        cb(err as Error, '');
      }
    },
    filename: (_req, file, cb) => {
      const safe = path.basename(file.originalname).replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
      cb(null, `${Date.now()}-${safe}`);
    }
  }),
  limits: { fileSize: 50 * 1024 * 1024 }
});

app.post('/api/sessions/:id/upload', upload.array('files'), (req, res) => {
  const session = store.getSession(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  const files = (req.files as Express.Multer.File[] | undefined) || [];
  res.status(201).json({ files: files.map((f) => f.filename) });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/api/ws' });
const subscribers = new Map<string, Set<WebSocket>>();

function broadcast(sessionId: string, payload: unknown): void {
  const sockets = subscribers.get(sessionId);
  if (!sockets) return;
  const data = JSON.stringify(payload);
  for (const ws of sockets) {
    if (ws.readyState === WebSocket.OPEN) ws.send(data);
  }
}

wss.on('connection', (ws, req) => {
  const url = new URL(req.url || '', 'http://localhost');
  const sessionId = url.searchParams.get('sessionId') || '';
  if (!sessionId) {
    ws.close(1008, 'missing sessionId');
    return;
  }
  let bucket = subscribers.get(sessionId);
  if (!bucket) {
    bucket = new Set();
    subscribers.set(sessionId, bucket);
  }
  bucket.add(ws);
  ws.on('close', () => {
    bucket?.delete(ws);
    if (bucket && bucket.size === 0) subscribers.delete(sessionId);
  });
});

runner.on('assistant_delta', (ev) => broadcast(ev.sessionId, { type: 'assistant_delta', ...ev }));
runner.on('activity', (ev) =>
  broadcast(ev.sessionId, { type: 'activity', runId: ev.runId, text: ev.activity })
);
runner.on('run_finished', (ev) =>
  broadcast(ev.sessionId, { type: 'run_finished', ...ev })
);

const webDist = path.resolve(__dirname, '..', '..', 'web', 'dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.use((req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(webDist, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.send('Frontend build not found. Run "npm run build" or start the web dev server.');
  });
}

server.listen(config.port, () => {
  console.log(`Agent Workbench listening on http://localhost:${config.port}`);
  console.log(
    `Agent configured: ${Boolean(config.agentBaseUrl && config.agentModel && config.agentApiKey)}`
  );
});
