import type { FileEntry, Run, Session, SessionDetail } from './types';

async function json<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: options?.body ? { 'Content-Type': 'application/json' } : undefined,
    ...options
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export const api = {
  listSessions: () => json<{ sessions: Session[] }>('/api/sessions'),
  createSession: (title?: string) =>
    json<{ session: Session }>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({ title })
    }),
  getSession: (id: string) => json<SessionDetail>(`/api/sessions/${id}`),
  sendMessage: (id: string, content: string) =>
    json<{ run: Run }>(`/api/sessions/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content })
    }),
  stop: (id: string) => json<{ ok: boolean }>(`/api/sessions/${id}/stop`, { method: 'POST' }),
  deleteSession: (id: string) =>
    json<{ ok: boolean }>(`/api/sessions/${id}`, { method: 'DELETE' }),
  listFiles: (id: string, path = '') =>
    json<{ path: string; entries: FileEntry[] }>(
      `/api/sessions/${id}/files?path=${encodeURIComponent(path)}`
    ),
  upload: async (id: string, files: FileList): Promise<{ files: string[] }> => {
    const form = new FormData();
    for (const file of Array.from(files)) form.append('files', file);
    const res = await fetch(`/api/sessions/${id}/upload`, { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '上传失败');
    return data;
  },
  fileUrl: (id: string, path: string) =>
    `/api/sessions/${id}/file?path=${encodeURIComponent(path)}`
};

