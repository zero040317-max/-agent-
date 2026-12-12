import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export interface SessionRow {
  id: string;
  title: string;
  codex_session_id: string | null;
  status: 'idle' | 'running';
  created_at: string;
  updated_at: string;
}

export interface MessageRow {
  id: number;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  created_at: string;
}

export interface RunRow {
  id: string;
  session_id: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  prompt: string;
  exit_code: number | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface EventRow {
  id: number;
  run_id: string;
  session_id: string;
  type: string;
  payload: string;
  created_at: string;
}

interface DbState {
  sessions: SessionRow[];
  messages: MessageRow[];
  runs: RunRow[];
  nextMessageId: number;
}

const emptyState = (): DbState => ({
  sessions: [],
  messages: [],
  runs: [],
  nextMessageId: 1
});

export class Store {
  private state: DbState;
  private dbPath: string;
  private sessionsDir: string;

  constructor(dataDir: string) {
    this.dbPath = path.join(dataDir, 'workbench.json');
    this.sessionsDir = path.join(dataDir, 'sessions');
    fs.mkdirSync(dataDir, { recursive: true });
    if (fs.existsSync(this.dbPath)) {
      const parsed = JSON.parse(fs.readFileSync(this.dbPath, 'utf8')) as Partial<DbState>;
      this.state = {
        sessions: parsed.sessions || [],
        messages: parsed.messages || [],
        runs: parsed.runs || [],
        nextMessageId: parsed.nextMessageId || 1
      };
    } else {
      this.state = emptyState();
      this.save();
    }
  }

  private save(): void {
    const tmp = `${this.dbPath}.tmp`;
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.dbPath);
  }

  private eventsFile(sessionId: string, runId: string): string {
    const dir = path.join(this.sessionsDir, sessionId, 'events');
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `${runId}.jsonl`);
  }

  listSessions(): SessionRow[] {
    return [...this.state.sessions].sort((a, b) =>
      b.updated_at.localeCompare(a.updated_at)
    );
  }

  createSession(title: string): SessionRow {
    const now = new Date().toISOString();
    const session: SessionRow = {
      id: randomUUID(),
      title,
      codex_session_id: null,
      status: 'idle',
      created_at: now,
      updated_at: now
    };
    this.state.sessions.push(session);
    this.save();
    return session;
  }

  getSession(id: string): SessionRow | undefined {
    return this.state.sessions.find((s) => s.id === id);
  }

  renameSession(id: string, title: string): void {
    const session = this.getSession(id);
    if (!session) return;
    session.title = title;
    session.updated_at = new Date().toISOString();
    this.save();
  }

  setSessionStatus(id: string, status: 'idle' | 'running'): void {
    const session = this.getSession(id);
    if (!session) return;
    session.status = status;
    this.save();
  }

  setCodexSessionId(id: string, codexSessionId: string): void {
    const session = this.getSession(id);
    if (!session) return;
    session.codex_session_id = codexSessionId;
    this.save();
  }

  touchSession(id: string): void {
    const session = this.getSession(id);
    if (!session) return;
    session.updated_at = new Date().toISOString();
    this.save();
  }

  addMessage(sessionId: string, role: MessageRow['role'], content: string): MessageRow {
    const message: MessageRow = {
      id: this.state.nextMessageId++,
      session_id: sessionId,
      role,
      content,
      created_at: new Date().toISOString()
    };
    this.state.messages.push(message);
    this.save();
    return message;
  }

  getMessage(id: number): MessageRow | undefined {
    return this.state.messages.find((m) => m.id === id);
  }

  appendMessage(id: number, text: string): void {
    const message = this.getMessage(id);
    if (!message) return;
    message.content += text;
    this.save();
  }

  updateMessageContent(id: number, content: string): void {
    const message = this.getMessage(id);
    if (!message) return;
    message.content = content;
    this.save();
  }

  listMessages(sessionId: string): MessageRow[] {
    return this.state.messages
      .filter((m) => m.session_id === sessionId)
      .sort((a, b) => a.id - b.id);
  }

  createRun(run: {
    id: string;
    sessionId: string;
    status: RunRow['status'];
    prompt: string;
    startedAt: string;
  }): RunRow {
    const row: RunRow = {
      id: run.id,
      session_id: run.sessionId,
      status: run.status,
      prompt: run.prompt,
      exit_code: null,
      error: null,
      started_at: run.startedAt,
      finished_at: null
    };
    this.state.runs.push(row);
    this.save();
    return row;
  }

  updateRun(
    id: string,
    fields: Partial<Pick<RunRow, 'status' | 'exit_code' | 'error' | 'finished_at'>>
  ): void {
    const run = this.state.runs.find((r) => r.id === id);
    if (!run) return;
    Object.assign(run, fields);
    this.save();
  }

  getRun(id: string): RunRow | undefined {
    return this.state.runs.find((r) => r.id === id);
  }

  getLatestRun(sessionId: string): RunRow | undefined {
    return this.state.runs
      .filter((r) => r.session_id === sessionId)
      .sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
  }

  addEvent(runId: string, sessionId: string, type: string, payload: unknown): void {
    const line = JSON.stringify({
      type,
      payload,
      created_at: new Date().toISOString()
    });
    fs.appendFileSync(this.eventsFile(sessionId, runId), `${line}\n`, 'utf8');
  }

  listEvents(runId: string, sessionId: string): EventRow[] {
    const file = this.eventsFile(sessionId, runId);
    if (!fs.existsSync(file)) return [];
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    return lines.map((line, index) => {
      const parsed = JSON.parse(line);
      return {
        id: index + 1,
        run_id: runId,
        session_id: sessionId,
        type: parsed.type,
        payload: JSON.stringify(parsed.payload),
        created_at: parsed.created_at
      };
    });
  }

  deleteSession(id: string): void {
    this.state.sessions = this.state.sessions.filter((s) => s.id !== id);
    this.state.messages = this.state.messages.filter((m) => m.session_id !== id);
    this.state.runs = this.state.runs.filter((r) => r.session_id !== id);
    this.save();
  }
}
