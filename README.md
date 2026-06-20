---
title: hermes
emoji: 🐎
colorFrom: pink
colorTo: red
sdk: docker
app_port: 7860
pinned: false
---

## 变量说明

### ⚡ 极简启动环境变量表

如果你想**以最快速度让 Agent 正常上线且具备全自动记忆备份功能**，在 Hugging Face Space 的 Settings 中填入以下 **4 个** 核心变量即可：

| **环境变量名**                                        | **格式/示例值**                         | **变量类型 (HF)** | **作用说明**                                                     |
| ------------------------------------------------ | ---------------------------------- | ------------- | ------------------------------------------------------------ |
| **HF_DATASET_REPO**                            | `yutianqq/hermes-backup`           | **Variable**  | 指定用来存聊天记录、记忆和配置的 HF 数据集仓                                     |
| **HF_TOKEN**                                   | `hf_AbCdEfGhIjKlMnOpQrStUvWxYz...` | **Secret**    | 赋予脚本自动上传备份文件到上面数据集的读写令牌                                      |
| **AUTH_TOKEN**                                 | `admin888`_(自己编一个)_                | **Variable**  | 锁死网页登录密码。免得不填时每次重启都在日志里随机生成                                  |
| **SILICONFLOW_API_KEY**<br><br>_(或任意一个大模型KEY)_ | `sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxx`  | **Secret**    | 大模型主力 Key。填了它，脚本会自动将主模型路由设为对应的默认模型（如硅基的 `DeepSeek-V4-Flash`） |

### 1. 核心与备份变量

| **环境变量名**             | **格式/示例值**                | **强制/可选** | **变量类型 (HF)** | **说明**                |
| --------------------- | ------------------------- | --------- | ------------- | --------------------- |
| **HF_DATASET_REPO** | `username/dataset-name`   | **必要**    | Variable      | 你的 HF 数据集仓库路径，用于持久化备份 |
| **HF_TOKEN**       | `hf_xxxxxxxxxxxxxxxxxxxx` | **必要**    | **Secret**    |                       |

### 2. 模型核心控制变量

| **环境变量名**              | **格式/示例值**                            | **强制/可选** | **变量类型 (HF)** | **说明**                      |
| ---------------------- | ------------------------------------- | --------- | ------------- | --------------------------- |
| **MODEL_PROVIDER**   | `siliconflow` \| `nvidia` \| `openai` | 可选        | Variable      | 手动强行指定主模型厂商（不填则自动根据 Key 识别） |
| **MODEL_NAME**       | `deepseek-ai/DeepSeek-V4-Flash`       | 可选        | Variable      | 手动强行指定主模型 ID（不填则使用厂商默认模型）   |
| **VISION_MODEL**     | `meta/llama-3.2-11b-vision-instruct`  | 可选        | Variable      | 多模态视觉辅助模型覆盖                 |
| **AUX_MODEL**        | `google/gemini-3-flash-preview`       | 可选        | Variable      | 网页抓取与压缩任务辅助模型覆盖             |
| **DELEGATION_MODEL** | `moonshotai/kimi-k2.6`                | 可选        | Variable      |                             |

### 3. 大模型供应商 API 凭据

_(根据你选择的模型，_**_至少填一项_**_，且强烈建议全部设为_ **_Secret_**_)_

| **环境变量名 (Secret)**                                 | **对应的自定义 URL 变量 (Variable)** | **默认 API 终点地址 (Base URL)**                  | **脚本内置默认模型 ID**                         |
| -------------------------------------------------- | ---------------------------- | ------------------------------------------- | --------------------------------------- |
| **SILICONFLOW_API_KEY**                          | `SILICONFLOW_BASE_URL`       | `https://api.siliconflow.cn/v1`             | `deepseek-ai/DeepSeek-V4-Flash`         |
| **NVIDIA_API_KEY**                               | `NVIDIA_BASE_URL`            | `https://integrate.api.nvidia.com/v1`       | `moonshotai/kimi-k2-thinking`           |
| **XAI_API_KEY**                                  | `XAI_BASE_URL`               | `https://api.x.ai/v1`                       | `grok-4.3`                              |
| **OPENAI_API_KEY**                               | `OPENAI_BASE_URL`            | `https://api.openai.com/v1`                 | `gpt-4o`                                |
| **ANTHROPIC_API_KEY**                            | - _(不支持自定义 URL)_             | `https://api.anthropic.com/v1`              | `claude-3-5-sonnet-20241022`            |
| **GOOGLE_API_KEY**<br><br>或 **GEMINI_API_KEY** | `GEMINI_BASE_URL`            | `https://generativelanguage.googleapis.com` | `gemini-2.5-flash`                      |
| **OPENROUTER_API_KEY**                           | `OPENROUTER_BASE_URL`        | `https://openrouter.ai/api/v1`              | `meta-llama/llama-3.1-8b-instruct:free` |
| **LONGCAT_API_KEY**                              | `LONGCAT_BASE_URL`           | `https://api.longcat.chat/openai`           | `LongCat-Flash-Thinking-260`            |

### 4. 安全、社交生态与网关变量

| **环境变量名**                     | **格式/示例值**                 | **强制/可选** | **变量类型 (HF)**   | **说明**                               |
| ----------------------------- | -------------------------- | --------- | --------------- | ------------------------------------ |
| **AUTH_TOKEN**              | 纯文本（如 `MyAgentPass123`）    | 建议设置      | Variable/Secret | 网页前端（Web UI）的登录密码，不设置则每次重启随机生成       |
|                               |                            |           |                 |                                      |
| **GATEWAY_ALLOW_ALL_USERS** | `true` \| `false`          | 可选        | Variable        | 是否允许所有外部用户访问网关，默认为 `true`            |
| **TELEGRAM_BOT_TOKEN**      | `123456789:
