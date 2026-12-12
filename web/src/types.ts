export interface Session {
  id: string;
  title: string;
  agent_session_id: string | null;
  status: 'idle' | 'running';
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: number;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  created_at: string;
}

export interface Run {
  id: string;
  session_id: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  prompt: string;
  exit_code: number | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  mtime: string;
}

export interface SessionDetail {
  session: Session;
  messages: Message[];
  latestRun: Run | null;
  activities: string[];
}

