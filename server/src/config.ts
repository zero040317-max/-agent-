import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

export interface AppConfig {
  port: number;
  dataDir: string;
  sessionsDir: string;
  opencodeConfigPath: string;
  agentBaseUrl: string;
  agentApiKey: string;
  agentModel: string;
  agentProviderId: string;
  opencodeBin: string;
}

export function loadConfig(): AppConfig {
  const dataDir = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
  const sessionsDir = path.join(dataDir, 'sessions');
  fs.mkdirSync(sessionsDir, { recursive: true });

  const agentBaseUrl = (process.env.AGENT_BASE_URL || '').trim();
  const agentApiKey = (process.env.AGENT_API_KEY || '').trim();
  const agentModel = (process.env.AGENT_MODEL || '').trim();
  const agentProviderId = (process.env.AGENT_PROVIDER_ID || 'exam').trim();
  const opencodeBin = (process.env.OPENCODE_BIN || 'opencode').trim();
  const opencodeConfigPath = path.join(dataDir, 'opencode.json');

  if (agentBaseUrl && agentModel) {
    const config = {
      $schema: 'https://opencode.ai/config.json',
      provider: {
        [agentProviderId]: {
          npm: '@ai-sdk/openai-compatible',
          name: 'Exam provider',
          options: {
            baseURL: agentBaseUrl,
            apiKey: '{env:AGENT_API_KEY}'
          },
          models: {
            [agentModel]: {
              name: agentModel
            }
          }
        }
      }
    };
    fs.writeFileSync(opencodeConfigPath, JSON.stringify(config, null, 2), 'utf8');
  }

  return {
    port: Number(process.env.PORT || 8080),
    dataDir,
    sessionsDir,
    opencodeConfigPath,
    agentBaseUrl,
    agentApiKey,
    agentModel,
    agentProviderId,
    opencodeBin
  };
}

