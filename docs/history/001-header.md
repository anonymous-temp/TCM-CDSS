# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

> **Next.js 16 — read before writing framework code.** Per AGENTS.md, this is not the Next.js in your training data. The bundled docs are the source of truth: `node_modules/next/dist/docs/` (e.g. `01-app/01-getting-started/16-proxy.md`, `01-app/04-glossary.md`). The most consequential rename here: **there is no `middleware.ts`** — request gating lives in `src/proxy.ts`, which exports `proxy()` + `config.matcher`.
>
> **This file is the single source of project guidance.** AGENTS.md (read by other coding agents) carries only the Next.js notice, a pointer here and a few hard rules; until 2026-09-25 it was a parallel Chinese copy of most of this file and the two had drifted apart in at least six places. Update this file, not a second copy.

