## Stack

Next.js 16 (App Router, Turbopack, `output: "standalone"`) + React 19 + TypeScript 5 (strict); Tailwind CSS 4 + shadcn (`src/components/ui`), lucide-react, react-markdown; zod 4; the `openai` SDK against OpenAI-compatible endpoints (DashScope for Qwen, api.deepseek.com for DeepSeek). **No database**: case state lives in browser localStorage (server-encrypted AES-256-GCM snapshots) plus local JSON knowledge files.

