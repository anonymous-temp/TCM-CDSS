### 12/12 rounds 80–81: live review of the official host's first real traffic, delete-only stop-bleed (2026-12-12)

**What prompted it.** On 12/12 the customer's clinics used the official host (182.92.85.54) for real: 29 clinics, 68 full chains, 46 cases. Grok 4.7 read every output against the customer's table (material in `/var/tmp/r1102`, patient data, 0700). Then the error quotes were looked up in the model-call memo decrypted on the host. About a third of the 41 errors were server-written. 14 were traced to their origin: 10 came from deterministic rules, fixed sentences or tables, 4 from extra model calls added after the main generation. The same day the user approved a rebuild of the post-model rewrite layer (`~/runlogs/cdss-rebuild-20261212/PLAN.md`; decisions in memory `feedback-dev-principles-20261211`). The old pipeline is frozen to safety incidents.

**Round 80 (morning review of round 79's deploy):** three fixes.
- Medication reader: 「服用X期间从未出现皮疹、瘙痒」 no longer takes 瘙痒 as a drug name (`MEDICATION_COURSE_EVENT_SOURCE` in `clinical-polarity.ts`).
- Final rationale: a sanitizer change of one separator (「，但」→「；但」) no longer counts as "content changed". It used to reject the rewritten rationale and deliver the older one with its fragments (`sameRationalePairAfterSanitizing`, `withoutNegationScopeSeparators`).
- M02: the server-added 「其他（请补充）」 option is always `<qid>_other`, also when the envelope is rebuilt from the visible question block (`serverOwnedOtherOption`).

**Round 81 (stop-bleed, delete-only; `test:r1103-stopbleed` S1–S5, every check with a counter-proof in `~/runlogs/cdss-r81-stopbleed-20261212/cp.py`):**
- **No fever assumed in non-sweating exterior regimens.** The 辛凉/疏风清热/疏风止痒 administration said 「微汗出、热退即停后服」; it went to afebrile 鼻鼽 and skin cases (4 of 46). It now reads 「温服；不须啜热粥、覆被，病不解者再服」 (《温病条辨》 「病不解者，作再服」). `test:output-quality` now checks sweating only for 辛温, and checks that 辛凉 has no 热退.
- **「和、」 cleanup.** `readabilityCleaned` removed the 顿号 after any 和 in M03 text and wrote 「胃气不和和降失司」; only the M04-inherited path had a 失/不 exception. One rule for both stages now: no removal after 不和/失和/调和/温和/平和/中和/缓和/柔和/冲和; a conjunction 和 residue (「心悸和、头晕」) is still cleaned. `test:r1067-rationale3` E13 had pinned the defect for the diagnose stage and was corrected.
- **「未提供X等信息」 is unassessed.** `UNASSESSED_VERB` gains 提供/述及, so the customer's HIS template sentence 「未提供发热、咯血、呼吸困难加重及诊治经过等信息」 no longer raises the bleeding and dyspnoea advisories. Gate replay, production code vs new (`~/runlogs/cdss-r81-stopbleed-20261212/gate-replay.mjs`):
  - 19,723 archived and corpus records: 4 changed, all round 80's medication fix;
  - 1,028 of 12/12's states: 9 changed, the bleeding case's variants and the medication fix.
  - That case also loses its vitals request. It came from the unassessed 呼吸困难; 气短 alone does not trigger one, which is existing behaviour.
- **Final consistency review no longer edits pathogenesis.** Its diagnose scope is now 待核实, 中医鉴别, 西医诊断 (±待查) and 西医依据. 病位, 病性, 总体病机, 病机链, 治法 and 治则 are out, and so are the 治则 candidate and the 病机栏核对 prompts. The review could not change the syndrome name but rewrote these columns, e.g. 「肾气虚证」 with 「益气健脾」 and every 肾 changed to 脾. `test:r1073-review` R2/R4/R13 now pin the doctrine.
- **Card sources.** `cardSourceNoteCleaned` drops 「（教材原文第N行）」/「（第N行）」 internal line numbers on delivery; generation keeps them for traceability.
- **Not done here (rebuild scope):** the warming diet card picked by a secondary syndrome label; 制川乌 「禁用」 vs 「慎用」 from two sources; authored modifications contradicting a precaution (太子参 vs 「不宜滋补」).
- Interface doc V2.80.

**Release plan.** The commit was gated (lint, 401 suites, fresh-artifact suites, typecheck), prebuilt and pre-uploaded to both hosts. The cutover runs from a T3 scheduled task at 2026-12-13 03:00 Beijing: `~/runlogs/cdss-r81-stopbleed-20261212/cutover.sh <TAG>`.
- Tencent first (deploy, `verify:deployed-image`, smoke); the official host only if Tencent passes (deploy, verify, smoke, the customer's 10 standard cases).
- Any server-side failure rolls that host back to `20261211-c1e39ab-prebuilt`. A client-network-only failure in the 10 cases exits 3 without rollback.
- Main must stay at the release commit until the cutover has run: the script refuses a different HEAD or a dirty tree. Rebuild work happens in a separate worktree.

**Off-site copy of the baseline material.** The user chose Google Drive, then declined the rclone authorization when asked; nothing is uploaded to Drive. `~/runlogs/cdss-quality-baseline/backup-to-gdrive.sh` is ready: a gpg AES256 bundle, with the key in `~/.config/cdss-backup/passphrase` and `/data/tcm-cdss/backup/passphrase` on the official host. Remote `gdrive` is not configured.

