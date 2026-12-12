import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

export interface AppConfig {
  port: number;
  dataDir: string;
  sessionsDir: string;
  codexHome: string;
  agentBaseUrl: string;
  agentApiKey: string;
  agentModel: string;
  agentWireApi: 'responses' | 'chat';
  sandboxMode: string;
  approvalPolicy: string;
}

function escapeToml(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function loadConfig(): AppConfig {
  const dataDir = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
  const codexHome = path.join(dataDir, 'codex-home');
  const sessionsDir = path.join(dataDir, 'sessions');
  fs.mkdirSync(codexHome, { recursive: true });
  fs.mkdirSync(sessionsDir, { recursive: true });

  const agentBaseUrl = (process.env.AGENT_BASE_URL || '').trim();
  const agentApiKey = (process.env.AGENT_API_KEY || '').trim();
  const agentModel = (process.env.AGENT_MODEL || '').trim();
  const agentWireApi = process.env.AGENT_WIRE_API === 'chat' ? 'chat' : 'responses';
  const sandboxMode = process.env.AGENT_SANDBOX_MODE || 'danger-full-access';
  const approvalPolicy = process.env.AGENT_APPROVAL || 'never';

  if (agentBaseUrl && agentModel) {
    const toml = [
      `model = "${escapeToml(agentModel)}"`,
      'model_provider = "exam"',
      '',
      '[model_providers.exam]',
      'name = "Exam provider"',
      `base_url = "${escapeToml(agentBaseUrl)}"`,
      'env_key = "AGENT_API_KEY"',
      `wire_api = "${agentWireApi}"`,
      ''
    ].join('\n');
    fs.writeFileSync(path.join(codexHome, 'config.toml'), toml, 'utf8');
  }

  return {
    port: Number(process.env.PORT || 8080),
    dataDir,
    sessionsDir,
    codexHome,
    agentBaseUrl,
    agentApiKey,
    agentModel,
    agentWireApi,
    sandboxMode,
    approvalPolicy
  };
}

