# History of CLAUDE.md

These files are the original text of `CLAUDE.md` as it stood before it was slimmed down (round 114), cut at its headings and moved here byte for byte on 2026-12-23 by `scripts/docs/split-claude-history.mjs`. Nothing was edited, so statements describe the day they were written: later rounds overturned some of them, and before 2026-12-07 "production" means the Tencent host. What holds today is in `CLAUDE.md`.

- **Find a round:** `ls docs/history | grep r58`. **Find a topic:** `grep -ln "aconite" docs/history/*.md`, then read that file only. **Find what shipped in a commit:** search this table for its first seven characters.
- **`(history: NNN)` in `CLAUDE.md`** is the number at the start of the file name. 001–099 follow the old file's order; 900–907 are its closing reference chapters.
- **A new round is recorded here, not in `CLAUDE.md`:** write `NNN-rRRR-topic.md` with the next free number below 900 and add its row. `test:claude-md-budget` fails when the table and the directory differ.
- **Release** is the commit that reached production in that round; "in X" means it shipped with X, "test host" means it never reached production by itself.

| File | Date | Round | Release | Topic |
| --- | --- | --- | --- | --- |
| 001-header.md | — | — | — | Old file header: AGENTS import, Next.js 16 notice, single-source note |
| 002-what_this_is.md | — | — | — | What the system is, advisory-only principle |
| 003-commands.md | — | — | — | Command list, gate runner options, golden baseline environment traps |
| 004-architecture.md | — | — | — | Chapter heading only |
| 005-docs_vs_reality.md | — | — | — | docs/*.md describe an unbuilt LangGraph target, not the code |
| 006-request_flow.md | — | — | — | Route table as of September; M02 interpreter, M05 split, health probes |
| 007-model_layer-latency-and-remediation-0927-0929.md | 2026-09-29 | — | 9656d7f | Model tiers and their measurements, latency work of 9/27–28, 9.24/9.27 evaluation remediation |
| 008-safety_layer.md | 2026-09-30 | — | — | Safety doctrine: detection never blocks, dose consistency, paediatric age fractions, semantic backstop |
| 009-knowledge_base.md | 2026-09-28 | — | — | Generated knowledge JSON, dose layers, non-pharmacopoeia reference doses |
| 010-lineage_cards.md | 2026-10-12 | — | — | Lineage cards verified against originals, attribution paths, 仲景 formula sources restored |
| 011-inventory.md | 2026-09-28 | — | d1d3b4d | Inventory ranks but never filters, name cleaning, customer quota, herb alias chains |
| 012-output_slimming.md | 2026-10-12 | — | a53cd95 | Fields the models no longer write; output length is latency |
| 013-full_regression_1013.md | 2026-10-13 | — | — | 185-case regression after slimming; hard boundaries skipped on incomplete records |
| 014-eval1012-remediation.md | 2026-10-13 | — | 8188017 | 10.12 evaluation: customer request shape, textbook anchor, delivery surface, skip precompute |
| 015-eval1012_followup.md | 2026-10-14 | — | 244ab82, 5c85a55 | 10.12 leftovers: conception tier, hypothermia floor, records without tongue and pulse |
| 016-delivery1017-first-pass.md | 2026-10-17 | — | in d2bbe09 | 10.12 delivery bar, Western names more specific than the record, first pass |
| 017-delivery1017_second-four-residuals.md | 2026-10-17 | — | d2bbe09 | Two-organ names, rule-computed precautions, redundant follow-up questions |
| 018-round1018-web-search-acceptance-sets.md | 2026-10-18 | — | 4a6e9cc | Web search for diagnostic criteria only; acceptance sets of 300+ public texts |
| 019-r1_9-eight-review-passes.md | 2026-10-19 | 1–9 | 324ff55, 5b102e4 | Worker swarm, reviewer calibration, formula patterns, customer acceptance standard, P0 audit |
| 020-r10-abc-conventions.md | 2026-10-20 | 10 | 604a33b | Element-first analysis, 治则 from elements, competitor ABC format, population wording P0 fix |
| 021-r11-m02-speedup.md | 2026-10-20 | 11 | dbcca5d | M02 answers from the early red-flag segment; host clean-up rules |
| 022-r12-secondary-criteria.md | 2026-10-21 | 12 | in 14cb304 | 兼证 counted against 中医诊断学 key points, anaemia grade, denials of recorded findings |
| 023-r13-page-fields-reuse-model-pairing.md | 2026-10-21 | 13 | in 14cb304 | Page shows scored items only; reuse is the only determinism; which model does what |
| 024-r14-leftovers.md | 2026-10-22 | 14 | 14cb304 | Late 既往 clauses, textbook modifications kept, combined textbook sections |
| 025-r15-element-support-evidence-labels.md | 2026-10-22 | 15 | ccb67f4 | Unsupported deficiency elements, evidence labels by source, external review |
| 026-r16-customer-100-cases.md | 2026-10-24 | 16 | — | Customer 100-case set in page shape; unknown pregnancy is not possible pregnancy |
| 027-r17-unknown-pregnancy-status.md | 2026-10-24 | 17 | d8329b2 | Pregnancy-prohibited herbs out when status is unknown; breast mass, collapse syndrome |
| 028-r18-lineage-primary-care-records.md | 2026-10-24 | 18 | 7154f84 | School formula kept over the textbook one; 144 primary-care records from the web |
| 029-r19-record-polarity-visit-reason.md | 2026-10-25 | 19 | in 2c7e00e | One polarity reading per finding, disease must explain the visit, evidence compaction order |
| 030-r20-unassessed-mentions.md | 2026-10-25 | 20 | 2c7e00e | Unassessed is its own value; delete a wrong denial, never flip it; syncope with ECG |
| 031-r21-quote-alignment-red-flag-tables.md | 2026-10-26 | 21 | 79c8aab | Quote alignment, NICE red-flag tables, evaluation windows, allergen profile |
| 032-r22-decisions-d1-d5.md | 2026-10-26 | 22 | ca6b8ea | Decisions D1–D5: febrile chest tightness, tolerant input, response archive |
| 033-r23-dose-consistency.md | 2026-10-26 | 23 | 5f9b3ef | D4: dose given on red flags and boundaries; conflicting herbs removed singly |
| 034-r24-abruption-eval1026.md | 2026-10-27 | 24 | 4cca525 | Placental abruption and active bleeding, 10.26 evaluation, Western basis restored |
| 035-r25-home-acupoints.md | 2026-10-27 | 25 | 85cbf1b | Model-chosen home acupoints, rationale coverage, recorded current bleeding |
| 036-r26-variance-consensus.md | 2026-10-27 | 26 | 6e003af | Variance measured per field; two-sample follow-up consensus; guideline windows |
| 037-r27-complaint-ledger.md | 2026-10-27 | 27 | 8527746 | Ledger of 138 customer complaints and its scanner; report text equals structured result |
| 038-r28-customer-request-shape.md | 2026-10-28 | 28 | 08ba1a4 | 100 cases in the customer API shape; patent medicines by organ and thermal side |
| 039-r29-red-banner.md | 2026-10-29 | 29 | 6876a81 | Customer banner reads clinicalFacts.redFlags; interface doc checked against responses |
| 040-r30-implausible-age-records.md | 2026-10-29 | 30 | 6217641 | Implausible reproductive entries under 10; prompt bans have side effects; lens sentence |
| 041-r31-modification-floor.md | 2026-10-29 | 31 | 293fd81 | One bad modification row no longer voids the prescription; ear-needling wording |
| 042-r32-proposer-verifier.md | 2026-10-31 | 32 | ed52175 | 10.29 evaluation: proposer plus cross-vendor verifier; modification floor |
| 043-r33-string-match-rules.md | 2026-11-01 | 33 | 48b4947 | Rules that decided content by string match; raw-versus-delivered audit |
| 044-r34-model-call-memo.md | 2026-11-02 | 34 | 9d13a26 | Model-call memo: same content answers once; voting rejected |
| 045-r35-customer-record-acceptance.md | 2026-11-02 | 35 | da50c0c | Every customer record accepted; a symlink caused a production crash loop |
| 046-r36-golden-baseline.md | 2026-11-02 | 36 | db01f7f | Golden baseline failures explained; 541-chain acceptance |
| 047-r37-eval1105.md | 2026-11-08 | 37 | c7c4850 | 11.05 evaluation of 17 records; pathogenesis evidence, processing names |
| 048-r38-leftovers.md | 2026-11-08 | 38 | 69ee2e5 | History-stated disease, herb properties in the modification check, incidental sedatives |
| 049-r39-western-basis.md | 2026-11-09 | 39 | a2d837a | Western basis written after the name is final and checked item by item |
| 050-r40-reply-leftovers.md | 2026-11-09 | 40 | 2c7e6db | 血证 subtypes, thermal pole of standby rows, fallback advisories |
| 051-r41-ten-classes.md | 2026-11-10 | 41 | bda3b4d | Ten recurring classes on 40 unseen records, blind review |
| 052-r42-processing-establishment.md | 2026-11-11 | 42 | 4baa0c5 | Herb form by textbook purpose; Western establishment check; true heart pain |
| 053-original_compositions.md | 2026-11-11 | — | in f9e520f | Original-composition table: 3,383 formulas keyed by name and book |
| 054-r43-original-compositions-shipped.md | 2026-11-11 | 43 | f9e520f | Original-composition table shipped; homonym verdict fixed |
| 055-r44-present-finding-modifications.md | 2026-11-14 | 44 | bf29efc | Modifications only for findings the patient has now; red-flag replay of 121 requests |
| 056-r45-word-by-word-review.md | 2026-11-14 | 45 | 98b4fd7 | Word-by-word review finds server-damaged text; analysis aligned with the conclusion |
| 057-r46-leftovers.md | 2026-11-15 | 46 | c476d79 | NEWS2 and shock index, immediate versus same-day first step, lineage downgrade removed |
| 058-r47-worker-swarm-regression.md | 2026-11-16 | 47 | 2c48c7a | Merged swarm build doubled errors with a green gate; model steps that never finished |
| 059-r48-paired-measurement.md | 2026-11-16 | 48 | c7aa90a, 08f12eb | Paired replay arms and blind pair review; single-source pathogenesis rejected twice |
| 060-r49-p0-lines.md | 2026-11-17 | 49 | 2967ecd | Customer P0 lines, qwen4-max judge, anticoagulant herb policy, powder doses |
| 061-r50-final-rationale-element-closure.md | 2026-11-18 | 50 | f0d5112 | Disease layer, final rationale step, element closure left in observe mode |
| 062-r51-customer-view-scoring.md | 2026-11-18 | 51 | 885db27 | Scoring in the customer's view; no standby rows; Western name follows its basis |
| 063-r52-modification-authoring.md | 2026-11-19 | 52 | 995c282 | Modifications authored after the prescription is final and cross-reviewed |
| 064-r53-derived-fields-raw-json-audit.md | 2026-11-20 | 53 | 3bb561c | One preparation rule for herb names; derived fields recomputed; raw-JSON audit |
| 065-r54-formula-locks.md | 2026-11-21 | 54 | d048771 | Textbook formulas that could not be locked; formula resolver by book and alias |
| 066-delivery_check_1122.md | 2026-11-22 | — | d048771 | All records of three evaluations rerun on production; interface passes, five items below line |
| 067-r55-pipeline-vs-raw.md | 2026-11-22 | 55 | in f91806f | Pipeline versus raw model output; optional final review; 原方 wording |
| 068-r56-red-flag-over-calls.md | 2026-11-23 | 56 | f91806f | Final review on; four red-flag over-call classes; axis bookkeeping at delivery |
| 069-r57-salvage-registry.md | 2026-11-23 | 57 | d2f3380 | Salvage registry: no non-dose page from one defect; Western section names |
| 070-r58-regeneration-baseline.md | 2026-11-23 | 58 | 31eca7e | Forced regeneration takes the previous output as its baseline |
| 071-r59-real-outpatient-records.md | 2026-11-25 | 59 | b9bd6b3 | 100 real outpatient records read by Claude; ordering bugs need a live rerun |
| 072-r60-sample-cases.md | 2026-11-26 | 60 | 073d7b4 | Five customer samples; herb function column follows the 方义; label brand names |
| 073-r62-100-case-delivery.md | 2026-11-27 | 62 | 0509ac5 | 431-case regression and the first 100-case delivery |
| 074-r63-one-writer-per-field.md | 2026-11-27 | 63 | 60c6b31 | Codex run that patched case by case; one writer per field; limits on the final review |
| 075-r64-offline-edit-audit.md | 2026-11-28 | 64 | d665384 | Hand-edited report audited; corrected draft kept apart from raw output |
| 076-r65-contract-replay.md | 2026-11-29 | 65 | 6f9198b | Contract replay before changing delivered text; a label rewrite was rolled back |
| 077-r66-stop-patching.md | 2026-11-29 | 66 | b2588bf | Decision-only prescribe prompt, textbook indications; thinking effort rejected |
| 078-r67-by-class.md | 2026-11-30 | 67 | e9e78ea | Trace the live path before fixing; subtype names; runner timing |
| 079-r71-team-strict-review.md | 2026-12-01 | 71 | 764dab7 | Team's strict review; herb text written by the model within a knowledge floor |
| 080-r72-cost-tongue-vision.md | 2026-12-04 | 72 | b903555 | Cost per case, tongue images on DeepSeek, facts model survey |
| 081-r73-lineage-entry-library.md | 2026-12-05 | 73 | in 5176f34 | Lineage entry library built from 86 works; index read, verify, lock |
| 082-r74-lineage-review.md | 2026-12-06 | 74 | in 5176f34 | Lineage library audit; vector retrieval measured and rejected |
| 083-r75-lineage-books-lenses.md | 2026-12-06 | 75 | 5176f34 | Lock by book, lineage-scoped catalog rows, per-school criteria |
| 084-r76-lineage-branches.md | 2026-12-07 | 76 | 5b8fcde | Branch splitting; two-vendor reread has 37% real errors |
| 085-official_server.md | 2026-12-07 | — | 5b8fcde, 7a8fbfb | Official host set-up: layout, certificate, retention, deploy parameters, limits |
| 086-r77-lineage-formula-loss.md | 2026-12-08 | 77 | ca89108 (test host) | Where the school formula was lost; formulas chosen by the model are verified |
| 087-r78-aconite-lineage-review.md | 2026-12-08 | 78 | fd1476c | Another session's commit reviewed: aconite boundaries, truncated JSON, text damage |
| 088-r80_81-stop-bleed.md | 2026-12-12 | 80–81 | e32f069 | First real traffic: a third of the errors were server-written; delete-only release |
| 089-r79-stop-bleed-property-tests.md | 2026-12-11 | 79 | c1e39ab | Caution hits only annotate; property tests; nearest-row rename guard |
| 090-r82_104-rebuild-not-shipped.md | 2026-12-15 | 82–104 | 1ccf2c0 (test host) | Middle-layer rebuild v2 lost to production; chest pain by course |
| 091-r105-rewrite-ablation.md | 2026-12-15 | 105 | in 1c342ed | Rewrite rules ablated against the model's own text; six switched off |
| 092-r106-incompatible-pairs-chest-course.md | 2026-12-15 | 106 | 1c342ed (test host) | 十九畏 removed from generated prescriptions; gradual chest-tightness worsening; plan audit |
| 093-r107-precompute-misses.md | 2026-12-16 | 107 | e3c2e8e (test host) | Precompute misses caused the wait; input continuity across stages |
| 094-r108-followup-memory.md | 2026-12-16 | 108 | 16d1ba3 | Follow-up memory, registered age 0, exterior syndrome versus formula side |
| 095-r109-event-loop-v2-deleted.md | 2026-12-16 | 109 | 1dfd753 (test host) | One event loop is the long tail; lean M02 output; v2 pipeline deleted |
| 096-r110-decision-model.md | 2026-12-17 | 110 | b5d6527 | Decision model access and quality; first problem of the chief complaint; general formulas |
| 097-r111-latency-by-path.md | 2026-12-17 | 111 | 471ed4b (test host) | Waiting time by path; facts model stays; small-task prompt order must not change |
| 098-r112-decision-model-rejected.md | 2026-12-18 | 112 | not shipped | Decision model as reviewer or syndrome picker measured worse; critical path of prescribing |
| 099-r114-rewrites-off-evidence-outage.md | 2026-12-24 | 114–115 | e5b4d99, d0a8b96 | Rewrites off, neutral syndromes unlocked, evidence outage, two drafts removed, gate narrowing; round 115 in the same release: literature search off, local Western label library, later steps sent early (M03 review, M05, M04 tail) |
| 100-r116-labels-check-decision-points-redflag-precision.md | 2026-12-25 | 116 | 79576b84 `20261224-79576b8-prebuilt` | Labels feed checks only; decision model measured at 21 technique points, one registered; red-flag precision rules; informant relatives are not the subject |
| 101-r117-mod-reasons-patent-dup-relative-self-report-decision-points.md | 2026-12-25 | 117 | 4f438dc9 `20261225-4f438dc-prebuilt` (test host) | Modification reason grounding (class 53 9→0); patent duplication gaps closed; relative self-report boundary; 5 feature switches measured and kept off |
| 900-request_archive.md | 2026-12-07 | — | — | Request archive as of 10/12–10/26 (storage cap has since become rolling) |
| 901-auth.md | — | — | — | Auth and rate limiting in src/proxy.ts |
| 902-deploy.md | 2026-11-30 | — | — | Prebuild, upload and deploy script when Tencent was production |
| 903-machine_discipline.md | 2026-11-30 | — | — | Working discipline on the shared machine; order of a round |
| 904-conventions.md | 2026-09-26 | — | — | Conventions, open-language freeze, what is not application source |
| 905-stack.md | — | — | — | Stack |
| 906-deployment_basics.md | — | — | — | Standalone output, compose binding |
| 907-environment.md | 2026-09-25 | — | — | Environment variables and the ones removed on 9/25 |
