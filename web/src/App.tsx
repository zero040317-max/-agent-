import { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api } from './api';
import type { FileEntry, Message, Run, Session, SessionDetail } from './types';

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function humanSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

export default function App() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [activities, setActivities] = useState<string[]>([]);
  const [runStatus, setRunStatus] = useState<Run['status'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const refreshSessions = useCallback(async () => {
    const data = await api.listSessions();
    setSessions(data.sessions);
  }, []);

  useEffect(() => {
    refreshSessions().catch((e) => setError(e.message));
  }, [refreshSessions]);

  const loadSession = useCallback(async (id: string) => {
    const data = await api.getSession(id);
    setDetail(data);
    setActivities(data.activities);
    setRunStatus(data.latestRun?.status ?? null);
    setStreamingText('');
  }, []);

  const connectSocket = useCallback((id: string) => {
    wsRef.current?.close();
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/ws?sessionId=${id}`);
    wsRef.current = ws;
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'assistant_delta') {
        setStreamingText((prev) => prev + msg.text);
      } else if (msg.type === 'activity') {
        setActivities((prev) => [...prev, msg.text]);
      } else if (msg.type === 'run_finished') {
        setRunStatus(msg.status);
        loadSession(id).catch(() => undefined);
        refreshSessions().catch(() => undefined);
      }
    };
  }, [loadSession, refreshSessions]);

  const selectSession = useCallback(
    async (id: string) => {
      setActiveId(id);
      try {
        await loadSession(id);
        connectSocket(id);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [connectSocket, loadSession]
  );

  useEffect(() => {
    return () => wsRef.current?.close();
  }, []);

  const createSession = async () => {
    try {
      const data = await api.createSession();
      await refreshSessions();
      await selectSession(data.session.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const deleteSession = async (id: string) => {
    if (!confirm('确定删除该会话及其全部文件？此操作不可恢复。')) return;
    try {
      await api.deleteSession(id);
      if (activeId === id) {
        setActiveId(null);
        setDetail(null);
        wsRef.current?.close();
      }
      await refreshSessions();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const sendMessage = async (content: string) => {
    if (!activeId || !content.trim()) return;
    setError(null);
    try {
      const data = await api.sendMessage(activeId, content);
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              messages: [
                ...prev.messages,
                {
                  id: -Date.now(),
                  session_id: activeId,
                  role: 'user',
                  content,
                  created_at: new Date().toISOString()
                }
              ]
            }
          : prev
      );
      setRunStatus(data.run.status);
      setStreamingText('');
      setActivities([]);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const stopRun = async () => {
    if (!activeId) return;
    try {
      await api.stop(activeId);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="app">
      <Sidebar
        sessions={sessions}
        activeId={activeId}
        onCreate={createSession}
        onSelect={selectSession}
        onDelete={deleteSession}
      />
      <main className="main">
        {!detail ? (
          <EmptyState onCreate={createSession} />
        ) : (
          <>
            <header className="topbar">
              <h1>{detail.session.title}</h1>
              <span className={`status status-${runStatus || 'idle'}`}>
                {runStatus === 'running' ? '运行中…' : '空闲'}
              </span>
              {runStatus === 'running' && <button onClick={stopRun}>停止</button>}
            </header>
            {error && <div className="error">{error}</div>}
            <div className="content">
              <Chat
                messages={detail.messages}
                streamingText={streamingText}
                activities={activities}
                runStatus={runStatus}
                latestRun={detail.latestRun}
              />
              <FilesPanel sessionId={activeId!} />
            </div>
            <Composer
              disabled={runStatus === 'running'}
              onSend={sendMessage}
            />
          </>
        )}
      </main>
    </div>
  );
}

function Sidebar(props: {
  sessions: Session[];
  activeId: string | null;
  onCreate: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <aside className="sidebar">
      <div className="brand">Agent 工作台</div>
      <button className="new-session" onClick={props.onCreate}>
        + 新建会话
      </button>
      <div className="session-list">
        {props.sessions.map((s) => (
          <div
            key={s.id}
            className={`session-item ${s.id === props.activeId ? 'active' : ''}`}
            onClick={() => props.onSelect(s.id)}
          >
            <div className="session-title">{s.title}</div>
            <div className="session-meta">
              {s.status === 'running' ? '运行中' : formatTime(s.updated_at)}
              <button
                className="delete"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onDelete(s.id);
                }}
              >
                ×
              </button>
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="empty">
      <p>打开一个会话，把工作交给云端助手。</p>
      <button onClick={onCreate}>新建第一个会话</button>
    </div>
  );
}

function Chat(props: {
  messages: Message[];
  streamingText: string;
  activities: string[];
  runStatus: Run['status'] | null;
  latestRun: Run | null;
}) {
  const messages = props.messages.filter((m) => m.role === 'user' || m.role === 'assistant');
  return (
    <section className="chat">
      <div className="messages">
        {messages.map((m) => (
          <div key={m.id} className={`bubble ${m.role}`}>
            <Markdown content={m.content || '…'} />
          </div>
        ))}
        {props.streamingText && (
          <div className="bubble assistant">
            <Markdown content={props.streamingText} />
          </div>
        )}
        {props.runStatus === 'running' && (
          <div className="activities">
            {props.activities.map((a, i) => (
              <div key={i} className="activity">
                {a}
              </div>
            ))}
          </div>
        )}
        {props.latestRun && props.latestRun.status === 'failed' && (
          <div className="bubble system-error">
            任务失败：{props.latestRun.error || '未知错误'}
          </div>
        )}
      </div>
    </section>
  );
}

function Markdown({ content }: { content: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
}

function FilesPanel({ sessionId }: { sessionId: string }) {
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (dir: string) => {
    setLoading(true);
    try {
      const data = await api.listFiles(sessionId, dir);
      setPath(data.path);
      setEntries(data.entries);
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    load('');
  }, [load]);

  const open = (entry: FileEntry) => {
    if (entry.isDirectory) load(entry.path);
    else window.open(api.fileUrl(sessionId, entry.path), '_blank');
  };

  const upload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    await api.upload(sessionId, files);
    await load(path);
  };

  return (
    <aside className="files">
      <div className="files-head">
        <span>文件</span>
        <div>
          {path && (
            <button
              onClick={() => load(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')}
            >
              ↑
            </button>
          )}
          <button onClick={() => load(path)}>刷新</button>
          <button onClick={() => fileInputRef.current?.click()}>上传</button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => upload(e.target.files)}
          />
        </div>
      </div>
      <div className="file-path">{path || '/'}</div>
      {loading ? (
        <div className="muted">加载中…</div>
      ) : (
        <div className="file-list">
          {entries.map((entry) => (
            <div key={entry.path} className="file-item" onClick={() => open(entry)}>
              <span>{entry.isDirectory ? '📁' : '📄'} {entry.name}</span>
              <span className="muted">{entry.isDirectory ? '' : humanSize(entry.size)}</span>
            </div>
          ))}
          {entries.length === 0 && <div className="muted">（空）</div>}
        </div>
      )}
    </aside>
  );
}

function Composer(props: { disabled: boolean; onSend: (content: string) => void }) {
  const [value, setValue] = useState('');
  const submit = () => {
    if (!value.trim() || props.disabled) return;
    props.onSend(value);
    setValue('');
  };
  return (
    <footer className="composer">
      <textarea
        value={value}
        placeholder={props.disabled ? '任务进行中…' : '告诉助手你想做什么，回车发送'}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <button disabled={props.disabled || !value.trim()} onClick={submit}>
        发送
      </button>
    </footer>
  );
}

