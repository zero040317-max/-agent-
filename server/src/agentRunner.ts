import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppConfig } from './config';
import { RunRow, SessionRow, Store } from './store';

function describeActivity(event: Record<string, any>): string | null {
  const type = String(event.type || '');
  if (type === 'step_start') return '开始执行';
  if (type === 'step_finish') return '执行完成';
  if (type === 'tool' || type.includes('tool')) {
    const name = event.tool?.name || event.name || type;
    return `工具调用：${name}`;
  }
  if (type === 'error') return `错误：${event.error?.message || '未知错误'}`;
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
    this.store.addMessage(session.id, 'assistant', '');
    const assistantMessageId = this.store.listMessages(session.id).slice(-1)[0]?.id;
    if (assistantMessageId) this.lastTextMessage.set(session.id, assistantMessageId);

    const args = this.buildArgs(session, prompt);
    const env = {
      ...process.env,
      OPENCODE_CONFIG: this.config.opencodeConfigPath,
      AGENT_API_KEY: this.config.agentApiKey,
      NO_COLOR: '1',
      TERM: 'dumb'
    };

    const proc = spawn(this.config.opencodeBin, args, {
      cwd: workspaceDir,
      env,
      windowsHide: true
    });
    this.procs.set(session.id, proc);
    this.runBySession.set(session.id, runId);
    proc.stdin.end();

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
      this.finish(session.id, runId, status, stderrBuffer.trim() || null, code);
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
    const args = [
      'run',
      '--format',
      'json',
      '--dir',
      this.workspaceDir(session.id),
      '--model',
      `${this.config.agentProviderId}/${this.config.agentModel}`,
      '--auto'
    ];
    if (session.agent_session_id) {
      args.push('--session', session.agent_session_id);
    }
    args.push(prompt);
    return args;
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

      const agentSessionId = e.sessionID || e.session?.id;
      if (agentSessionId) {
        this.store.setAgentSessionId(sessionId, String(agentSessionId));
      }

      if (e.type === 'text' && typeof e.part?.text === 'string') {
        const text = e.part.text;
        const messageId = this.lastTextMessage.get(sessionId);
        if (messageId) this.store.appendMessage(messageId, text);
        this.emit('assistant_delta', { sessionId, runId, text });
      }

      const activity = describeActivity(e);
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
    this.store.setSessionStatus(sessionId, 'idle');
    this.store.touchSession(sessionId);
    this.procs.delete(sessionId);
    this.runBySession.delete(sessionId);
    this.lastTextMessage.delete(sessionId);

    this.emit('run_finished', { sessionId, runId, status, error, exitCode });
  }
}
