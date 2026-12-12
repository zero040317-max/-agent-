# 云端 Agent 助手工作台

一个单用户、浏览器访问的云端助手工作台：在浏览器里创建多个会话，把开发代码、分析材料、整理报告等工作交给 Agent CLI，实时查看进展、下载成果，并在关闭页面后继续之前的交流。

## 技术选型

- Agent CLI：[opencode](https://opencode.ai)，通过 `opencode run --format json` 以无头方式运行，支持按会话 ID 续聊。
- 后端：Node.js + TypeScript + Express + WebSocket，负责会话管理、文件管理、Agent 进程调度和事件转发。
- 前端：React + Vite，提供会话列表、聊天流、进度日志和文件面板。
- 存储：单用户场景下使用本地 JSON + 追加式 JSONL 事件日志，简单可靠、无原生依赖。
- 部署：单容器 Docker，数据持久化到命名卷。

选择 opencode 而非 Codex CLI 的原因：考试平台提供的临时 API 只接受客户端执行的 function/custom 工具，而当前 Codex CLI 在 Responses 模式下会向服务端发送托管工具（如 `web_search`、`local_shell`），会被平台拒绝。opencode 使用 OpenAI 兼容的 chat completions，并把工具在客户端执行，能够直接与该平台兼容。

## 功能特性

- 多会话：可同时创建多个会话，互相独立的工作目录，切换和刷新后不丢失。
- 实时进展：WebSocket 推送 Agent 的事件流，显示执行状态和文本增量。
- 文件成果：每个会话有独立 workspace，支持上传材料、浏览文件、下载成果。
- 断点续聊：记录 Agent 会话 ID，后续消息基于同一会话继续。
- 异常处理：运行中可停止任务，失败会记录错误信息，同一会话同时只允许一个任务运行。

## 目录结构

```
server/   Express 后端、Agent 调度、存储
web/      React 前端
data/     运行时数据（由应用生成，不提交）
demo/     演示材料与可复现脚本
Dockerfile
docker-compose.yml
```

## 配置

复制 `.env.example` 为 `.env` 并填写考试页面提供的临时凭据：

```env
AGENT_BASE_URL=https://your-provider.example.com/v1
AGENT_API_KEY=sk-your-temporary-key
AGENT_MODEL=your-model-name
AGENT_PROVIDER_ID=exam
PORT=8080
DATA_DIR=/app/data
```

`AGENT_BASE_URL` 必须是 OpenAI 兼容、以 `/v1` 结尾的地址。凭据只通过 `.env` 注入，不会进入镜像或仓库。

## 启动（Docker，推荐）

```bash
docker compose up --build
```

浏览器访问 `http://localhost:8080`。数据保存在 Docker 命名卷 `workbench-data` 中。

## 本地开发

```bash
npm install
npm run build
node server/dist/index.js
```

另开一个终端运行前端开发服务器（可选）：

```bash
npm run dev:web
```

本地运行时需要全局安装 opencode：

```bash
npm install -g opencode-ai
```

## 使用方式

1. 点击“新建会话”，输入任务并发送。
2. 观察聊天区的实时回复与进度日志。
3. 在右侧文件面板上传材料、浏览和下载 Agent 生成的文件。
4. 在同一会话继续发送消息即可续聊；也可以新建另一个会话处理其他工作。

## 演示

`demo/` 目录包含一次代码开发任务和一次日常文件分析任务的说明、材料与可复现脚本，以及实际运行日志。

## 已知限制

- 单用户设计，没有登录与权限隔离，不面向公网多租户。
- 后端进程重启会中断正在运行的 Agent 任务；已完成的数据会保留。
- Agent 在容器内以自动授权模式运行，隔离边界是容器本身，请勿在不受信任环境中直接暴露。
- 前端文件预览目前以文本下载为主，不做在线编辑。
- 演示与验证依赖考试平台临时凭据的可用性和速率。
