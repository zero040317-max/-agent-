import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppConfig } from './config';
import { RunRow, SessionRow, Store } from './store';

function extractText(event: unknown): string | null {
  if (typeof event === 'string' && event.trim()) return event;
  if (!event || typeof event !== 'object') return null;
  const e = event as Record<string, any>;

  const scalars = [
    e.text,
    e.message,
    e.content,
    e.delta,
    e.item?.text,
    e.item?.message,
    e.item?.content,
    e.payload?.text,
    e.payload?.content,
    e.response?.output_text
  ];
  for (const value of scalars) {
    if (typeof value === 'string' && value.trim()) return value;
    if (Array.isArray(value)) {
      const joined = value
        .map((part) =>
          typeof part === 'string'
            ? part
            : part?.text || part?.content || part?.output_text || ''
        )
        .filter(Boolean)
        .join('');
      if (joined.trim()) return joined;
    }
  }
  return null;
}

function describeActivity(event: unknown): string | null {
  if (!event || typeof event !== 'object') return null;
  const e = event as Record<string, any>;
  const type = String(e.type || '');
  const tool = e.tool_use || e.tool_call || e.tool || e.item?.tool_use;
  if (type.includes('tool') || tool) {
    const name =
      tool?.name || e.tool_name || e.name || e.item?.name || type.replace('tool.', '') || 'tool';
    return `工具调用：${name}`;
  }
  if (type === 'turn.started') return '开始新一轮任务';
  if (type === 'turn.completed') return '本轮任务完成';
  if (type === 'item.started' && e.item?.type) return `开始：${e.item.type}`;
  if (type === 'item.completed' && e.item?.type) return `完成：${e.item.type}`;
  if (type === 'session.started') return '会话已启动';
  return null;
}

export class AgentRunner extends EventEmitter {
  private procs = new Map<string, ChildProcessWithoutNullStreams>();
  private runBySession = new Map<string, string>();
  private lastTextMessage = new Map<string, number>();
  private finishedRuns = new Set<string>();

  constructor(
    private config: AppConfig,
    private store: Store
  ) {
    super();
  }

  workspaceDir(sessionId: string): string {
    return path.join(this.config.sessionsDir, sessionId, 'workspace');
  }

  isRunning(sessionId: string): boolean {
    return this.procs.has(sessionId);
  }

  start(session: SessionRow, prompt: string): RunRow {
    const runId = randomUUID();
    const startedAt = new Date().toISOString();
    const run = this.store.createRun({
      id: runId,
      sessionId: session.id,
      status: 'running',
      prompt,
      startedAt
    });
    this.store.setSessionStatus(session.id, 'running');
    this.store.touchSession(session.id);

    const workspaceDir = this.workspaceDir(session.id);
    fs.mkdirSync(workspaceDir, { recursive: true });
    const assistantMessage = this.store.addMessage(session.id, 'assistant', '');
    this.lastTextMessage.set(session.id, assistantMessage.id);

    const args = this.buildArgs(session, prompt);
    const env = {
      ...process.env,
      CODEX_HOME: this.config.codexHome,
      AGENT_API_KEY: this.config.agentApiKey,
      NO_COLOR: '1',
      TERM: 'dumb',
      PAGER: 'cat',
      GIT_PAGER: 'cat'
    };

    const proc = spawn('codex', args, {
      cwd: workspaceDir,
      env,
      windowsHide: true
    });
    this.procs.set(session.id, proc);
    this.runBySession.set(session.id, runId);

    let stdoutBuffer = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      stdoutBuffer += chunk;
      let idx: number;
      while ((idx = stdoutBuffer.indexOf('\n')) >= 0) {
        const line = stdoutBuffer.slice(0, idx).trim();
        stdoutBuffer = stdoutBuffer.slice(idx + 1);
        if (line) this.handleLine(session.id, runId, line);
      }
    });

    let stderrBuffer = '';
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk: string) => {
      stderrBuffer += chunk;
    });

    proc.on('error', (err) => {
      this.finish(session.id, runId, 'failed', err.message, null);
    });
    proc.on('close', (code, signal) => {
      const status =
        signal === 'SIGTERM' || signal === 'SIGINT'
          ? 'cancelled'
          : code === 0
            ? 'completed'
            : 'failed';
      const error = stderrBuffer.trim() || null;
      this.finish(session.id, runId, status, error, code);
    });

    return run;
  }

  stop(sessionId: string): void {
    const proc = this.procs.get(sessionId);
    if (!proc) return;
    proc.kill('SIGTERM');
    setTimeout(() => {
      const current = this.procs.get(sessionId);
      if (current) current.kill('SIGKILL');
    }, 5000).unref();
  }

  private buildArgs(session: SessionRow, prompt: string): string[] {
    const c = this.config;
    const common = [
      '--json',
      '--skip-git-repo-check',
      '-C',
      this.workspaceDir(session.id),
      '-s',
      c.sandboxMode,
      '--ask-for-approval',
      c.approvalPolicy,
      '--color',
      'never'
    ];
    if (c.agentModel) common.push('-m', c.agentModel);
    if (session.codex_session_id) {
      return ['exec', 'resume', session.codex_session_id, ...common, prompt];
    }
    return ['exec', ...common, prompt];
  }

  private handleLine(sessionId: string, runId: string, line: string): void {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(line);
    } catch {
      parsed = null;
    }

    if (parsed && typeof parsed === 'object') {
      const e = parsed as Record<string, any>;
      this.store.addEvent(runId, sessionId, String(e.type || 'raw'), parsed);

      const codexSessionId =
        e.session_id || e.thread_id || e.sessionId || e.threadId;
      if (codexSessionId) {
        this.store.setCodexSessionId(sessionId, String(codexSessionId));
      }

      const text = extractText(parsed);
      const messageId = this.lastTextMessage.get(sessionId);
      if (text && messageId) {
        this.store.appendMessage(messageId, text);
        this.emit('assistant_delta', { sessionId, runId, text });
      }

      const activity = describeActivity(parsed);
      if (activity) {
        this.store.addEvent(runId, sessionId, 'activity', { text: activity });
        this.emit('activity', { sessionId, runId, activity });
      }
    } else {
      this.store.addEvent(runId, sessionId, 'line', { text: line });
    }
  }

  private finish(
    sessionId: string,
    runId: string,
    status: RunRow['status'],
    error: string | null,
    exitCode: number | null
  ): void {
    if (this.finishedRuns.has(runId)) return;
    this.finishedRuns.add(runId);

    this.store.updateRun(runId, {
      status,
      error,
      exit_code: exitCode,
      finished_at: new Date().toISOString()
    });

    const messageId = this.lastTextMessage.get(sessionId);
    if (messageId) {
      const content = this.store.getMessage(messageId)?.content || '';
      if (!content.trim()) {
        const lastMessageFile = path.join(
          this.config.sessionsDir,
          sessionId,
          'last-message.txt'
        );
        if (fs.existsSync(lastMessageFile)) {
          const fallback = fs.readFileSync(lastMessageFile, 'utf8').trim();
          if (fallback) this.store.updateMessageContent(messageId, fallback);
        }
      }
    }

    this.store.setSessionStatus(sessionId, 'idle');
    this.store.touchSession(sessionId);
    this.procs.delete(sessionId);
    this.runBySession.delete(sessionId);
    this.lastTextMessage.delete(sessionId);

    this.emit('run_finished', { sessionId, runId, status, error, exitCode });
  }
}

