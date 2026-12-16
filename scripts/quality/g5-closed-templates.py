#!/usr/bin/env python3
"""G5 封闭模板与封闭投影登记（2026-12-13）。只被 g5-faithfulness.py 按路径加载，不单独运行。

服务端写的文字只在下面两个条件都成立时才算「有出处」，其余一律按未归因计：
  1. 生成它的函数或常量表在源码里确实存在，且带着登记的字面量（verify：逐条回查 src/，查不到就不认）；
  2. 它出现的条件能从本例输出或被采用的模型原稿里核对（各检查函数里写明）。
这里没有「按长度放过」「按标题放过」「按回执自报放过」一类兜底。源码改名、改字后登记失效，G5 报缺证而不是照旧放行。
"""
from collections import Counter
import hashlib
import unicodedata
import json
import os
import re
import subprocess

SAFETY = "src/lib/diagnosis-safety.ts"
FOLLOWUP = "buildDeterministicRiskFollowupPayload"



def red_boundary_table_digest(table):
    """红旗边界句只用到时限档与 red_flag_clearance 路径（第一〇四轮）：只钉这两部分，表里加别的路径不该让模板失效。"""
    data = json.loads(table)
    pinned = {"windows": data["windows"], "red_flag_clearance": data["pathways"]["red_flag_clearance"]}
    return hashlib.sha256(json.dumps(pinned, ensure_ascii=False, sort_keys=True).encode()).hexdigest()

class Sources:
    """只读源码。declaration() 取顶格声明的正文：从声明行到其后第一条顶格的 } 或 ] 行（单行声明就是该行）。"""

    def __init__(self, root):
        self.root = root
        self._text = {}
        self._decl = {}

    def text(self, rel):
        if rel not in self._text:
            try:
                with open(os.path.join(self.root, rel), encoding="utf-8") as stream:
                    self._text[rel] = stream.read()
            except OSError:
                self._text[rel] = ""
        return self._text[rel]

    def declaration(self, rel, name):
        key = (rel, name)
        if key not in self._decl:
            body = ""
            match = re.search(r"^(?:export\s+)?(?:async\s+)?(?:function|const)\s+" + re.escape(name) + r"\b[^\n]*", self.text(rel), re.M)
            if match:
                first = match.group(0)
                if first.rstrip().endswith(";"):
                    body = first
                else:
                    end = re.compile(r"^[}\]][)\w\s]*;?[ \t]*$", re.M).search(self.text(rel), match.end())
                    body = self.text(rel)[match.start():end.end()] if end else ""
            self._decl[key] = body
        return self._decl[key]

    def has(self, rel, name, literals):
        body = self.declaration(rel, name)
        return bool(body) and all(literal in body for literal in literals)


class Closed:
    def __init__(self, root):
        self.src = Sources(root)
        self.status = {}

    def verified(self, ident, rel, name, literals):
        if ident not in self.status:
            self.status[ident] = self.src.has(rel, name, literals)
        return self.status[ident]

    def formula_label_policy(self):
        module = "src/lib/delivered-surface.ts"
        return (self.verified("m04.label.pattern",module,"SELF_COMPOSED_NAME",
                              ["= /^本例辨证组方(?:加减)?$/;"])
                and self.verified("m04.label.guard",module,"deliveredPrescribe",[
                    'if (rewriteAllowed("ds.originalLabel") && typeof candidate.name === "string" && /加减$/u.test(candidate.name.trim()))',
                    'const identityName = (name: string) => formulaNameWithLockedBook(name, lockedNames)',
                    '/去原方|去[^，,。；;]{1,8}之|易之|以[^，,。；;]{1,6}易/u.test(candidate.formulaAnalysis)',
                    'if (!claimsEdits && candidateIsOriginalFormula(identityName(base), records(candidate.herbs), originalContext) === true) candidate.name = base;',
                    'if (typeof candidate.name === "string" && SELF_COMPOSED_NAME.test(candidate.name.trim()))',
                    'if (rewriteAllowed("ds.originalLabel")) candidate.name = "自拟方";']))

    def axis_notice(self):
        module = "src/lib/diagnosis-visible-summary.ts"
        return (self.verified("m03.axis.source", module, "axisSourceNotice",
                              ["patientFactSourceQuote", "locationHasBasis", "病位依据需与本次病历原文逐项核对", "病性依据需与本次病历原文核对"])
                and self.verified("m03.axis.limit", module, "withAxisBookkeepingFromFinalContent",
                                  ['axis?.resolution !== "resolved"', "axisSourceNotice(key, axis, clinicalContext)",
                                   'axis.resolution = "bounded"', "axis.resolutionReason = notice"]))

    def axis_default_evidence(self):
        module = "src/lib/m03-server-owned-fields.ts"
        return (self.verified("m03.axis.prepare", "src/lib/diagnosis-api.ts", "prepareDiagnoseStructuredContent",
                              ['phase("server_owned_fields", applyServerOwnedM03Fields(content, lineagePreference))'])
                and self.verified("m03.axis.fill", module, "applyServerOwnedM03Fields",
                                  ["fillEvidence(record(pathogenesis.locationDifferentiation), DIFFERENTIATION_EVIDENCE)",
                                   "fillEvidence(record(pathogenesis.natureDifferentiation), DIFFERENTIATION_EVIDENCE)"])
                and self.verified("m03.axis.default", module, "DIFFERENTIATION_EVIDENCE",
                                  ['evidenceLevel: "model_inference"', 'source: "本例四诊与病史推断"', 'confidence: "中"']))

    def ordinary_collection(self):
        module = "src/lib/diagnosis-visible-summary.ts"
        return (self.verified("m03.collection.policy", module, "applyM03DecisionSpecificityPolicy",
                              ["syndromeAxisInformationSufficient", 'completenessLevel === "C"',
                               'const mustCollect = activeRedFlag', '"补充影响辨证的病程、伴随表现及必要四诊"'])
                and self.verified("m03.collection.append", module, "annotateM03DecisionSpecificityBoundary",
                                  ["management.mustCollect = appendUnique(management.mustCollect, mustCollect, 12)",
                                   "if (!items.includes(value)) items.unshift(value)"]))

    def red_boundary(self):
        dx = "src/lib/diagnosis-visible-summary.ts"
        surface = "src/lib/delivered-surface.ts"
        table = self.src.text("src/data/priority-evaluation-windows.source.json")
        return (self.ordinary_collection() and
                self.verified("m03.red.policy", dx, "applyM03DecisionSpecificityPolicy",
                              ['state?.safetyGate?.status === "red_flag"', 'm03RedFlagBoundaryReason()',
                               '完成急危重风险评估并记录排除或处置依据']) and
                self.verified("m03.red.prepend", dx, "annotateM03DecisionSpecificityBoundary",
                              ['activeRedFlag ? "急危重风险尚未排除"', 'management.redFlagLoop = prepend(',
                               'management.followupSafetyNet = prepend(', 'pathogenesis.uncertainties = [']) and
                self.verified("m03.red.reason", dx, "m03RedFlagBoundaryReason",
                              ["风险解除前本方不能正式采纳", "本次不显示具体用量"]) and
                self.verified("m03.red.words", surface, "RED_FLAG_BOUNDARY_WORDING",
                              ["急危重风险未排除，请先完成急诊或转诊评估；以下辨证供医生参考。",
                               "辨证与治法待急诊评估后再确认。", "完成急诊或转诊评估，排除急危重情况",
                               "急危重风险未排除，请优先完成急诊或转诊评估；以下辨证与治法供医生参考。"]) and
                self.verified("m03.red.followup", surface, "followupWhenPriorityEvaluation",
                              ["priorityEvaluationFirstStep(", 'focus.pathway === "red_flag_clearance"', "RED_FLAG_SAFETY_NET_VISIT"]) and
                self.verified("m03.red.priority", SAFETY, "priorityEvaluationFollowupTarget",
                              ['if (gate.status === "red_flag") return doseRestrictionFollowupTarget(state)']) and
                self.verified("m03.red.action", SAFETY, "priorityEvaluationFirstStep",
                              ['priorityEvaluationPlan(target)', 'plan.withoutRegimenTail']) and
                self.verified("m03.red.visit", dx, "RED_FLAG_SAFETY_NET_VISIT",
                              ['请先尽快到医院急诊或相关专科就诊，排除急危重情况']) and
                self.verified("m03.red.tail", dx, "RED_FLAG_SAFETY_NET",
                              ['如症状持续、加重或出现新的不适，请立即急诊或呼叫急救。']) and
                self.verified("m03.red.target", SAFETY, "doseRestrictionFollowupTarget",
                              ['gate.status === "red_flag"', 'pathwayTarget("red_flag_clearance")', "redFlagNeedsImmediateCare("]) and
                red_boundary_table_digest(table)=="0ba871575d4e4a0216bec54f40d31c8959247ce150c4f71e7bd584dce49684da")

    def differential_evidence(self):
        surface = "src/lib/delivered-surface.ts"
        return (self.verified("m03.absent.check", SAFETY, "sanitizeUngroundedNegationTextUncached",
                              ["病历尚未确认${item}是否存在", "sourceDocumentsNegation(source, term)"])
                and self.verified("m03.absent.wording", surface, "clinicalWordingForSyntheticPhrases",
                                  ["of SYNTHETIC_PHRASES"])
                and self.verified("m03.absent.label", surface, "SYNTHETIC_PHRASES",
                                  ['病历(?:中)?尚未确认${OBJECT}是否存在`, "g"), "未诉$1"']))

    # ── 随访（M05）──────────────────────────────────────────────────────────────
    def receipt_templates(self):
        """回执里的模板句摘要必须来自「同一病例、不带模型稿」的确定性渲染：生成处与摘要算法都要在源码里对得上。"""
        route = "src/app/api/diagnosis/assess/route.ts"
        return self.verified("m05.receipt.route", route, "handlePost", [
            "recordFollowupAdoption(authoredFollowup, () => markdownWireParts(rawProjection.markdown), () => {",
            "buildDeterministicRiskFollowupProjection(assessed),",
            "return markdownWireParts(joinedWarningProjections([RXAUDIT_DISABLED_STATUS_MARKER, correlationMarker, clinicalAdvisorySection, fixed]).markdown);",
            "return markdownNdjsonResponse(rawProjection.markdown, observation);",
        ]) and self.verified("m05.receipt.wire", SAFETY, "markdownNdjsonResponse", [
            "const { visibleMarkdown, timelineItems } = markdownWireParts(markdown);",
            'JSON.stringify({ type: "followup_timeline", timelineItems })',
            "JSON.stringify({ content: visibleMarkdown })",
        ]) and self.verified("m05.receipt.digest", "src/lib/model-adoption.server.ts", "recordFollowupAdoption", [
            'fixed.visibleMarkdown.replace(/<!--[\\s\\S]*?-->/g, "").split(/[。；;！!？?\\n]/u)',
            "const fixed = template();",
            "const digest = hash(JSON.stringify([visibleMarkdown, timelineItems]));",
            "const templateTimeline = hash(JSON.stringify(fixed.timelineItems));",
            'decisions.publish({part:"followup",digest,source,sentences,templateTimeline});',
        ])

    def label_field(self, label):
        """行首加粗栏名 → 该栏只许出自模型稿的哪个字段。栏名与取值关系都回查渲染函数。"""
        table = {
            "复诊评估重点": ("reviewFocus", ["**复诊评估重点**：", "authored?.reviewFocus"]),
            "疗效评价标准": ("efficacyCriteria", ["**疗效评价标准**：${efficacy}", "authored?.efficacyCriteria"]),
        }
        entry = table.get(label)
        if entry and self.verified("m05.label." + entry[0], SAFETY, FOLLOWUP, entry[1]):
            return entry[0]
        return None

    def section_field(self, section):
        if section == "生活管理" and self.verified("m05.section.lifestyle", SAFETY, FOLLOWUP,
                                                 ['"## 生活管理"', "adviceText(authored.lifestyle)"]):
            return "lifestyle"
        return None

    def urgent_care(self, label, sentence, signs):
        """「如出现A、B，请立即到急诊就医」：只在处置预案一栏；A、B 须依次取自模型稿 urgentSigns（句首「出现」按生成函数去掉），至少两条。"""
        if label != "无效或加重的处置预案" or not self.verified("m05.urgent.frame", SAFETY, "patientUrgentCareLine", [
            "`如出现${signsText}，请立即到急诊就医。`", 'item.replace(/^(突然)?出现/u, "$1")', "usable.length >= 2",
        ]) or not self.verified("m05.urgent.site", SAFETY, FOLLOWUP, ["${patientUrgentCareLine(authored?.urgentSigns)}"]):
            return False
        match = re.fullmatch(r"如出现(.+)，请立即到急诊就医", sentence.strip())
        if not match or not isinstance(signs, list):
            return False
        items = [re.sub(r"^(突然)?出现", lambda m: m.group(1) or "", cell(s).rstrip("。.；;，, ")) for s in signs
                 if isinstance(s, str) and len(cell(s)) >= 2]
        return ordered_join(match.group(1), list(dict.fromkeys(items)), "、", 2)

    def dimension_heading(self, sentence, dimensions):
        rel = "src/lib/tcm-followup-dimensions.ts"
        if sentence.strip() != "### 整体状态评估（按本例证候选取）" or not self.verified(
                "m05.dimensions", rel, "sixHealthFollowupTable", ['"### 整体状态评估（按本例证候选取）"', "picked.length >= 2"]):
            return False
        governed = set(re.findall(r'dimension: "([^"]+)"', self.src.declaration(rel, "SIX_HEALTH_FOLLOWUP_DIMENSIONS")))
        return isinstance(dimensions, list) and len([d for d in dimensions if d in governed]) >= 2

    def timeline(self):
        """结构化随访时间轴里服务端固定写的格子（按格子种类分开登记），以及两处与正文同源的绑定。"""
        literal = {
            "time": ["服药期间"],
            "action": ["按时复诊，把服药后的变化和不适告诉医生", "每天留意症状变化，出现下列情况请提前就诊"],
            "indicators": ["服药后有无不适", "是否按时服药", "新出现的不适或原有症状加重"],
            "triggers": ["症状突然明显加重时，请立即就医"],
        }
        every = [f'"{text}"' for texts in literal.values() for text in texts]
        if not self.verified("m05.timeline", SAFETY, FOLLOWUP, every + [
            "time: index === 0 ? firstReview : item.time", "action: item.action", "[...item.triggers, ...safetyTriggers]",
            "`${phrase}时提前复诊`", "`出现${phrase}时提前复诊`", "**首次复诊时间**：${firstReview}",
            "**安全性观察**：服药期间请留意：", "triggers: uniqueFollowupText(usableFollowupTriggers([efficacyTrigger, ...safetyTriggers]), 6)",
            "const efficacyTrigger = PATIENT_EFFICACY_TRIGGER;",
        ]):
            return None
        trigger = re.search(r'=\s*"([^"]+)";', self.src.declaration(SAFETY, "PATIENT_EFFICACY_TRIGGER"))
        if not trigger:
            return None
        literal["triggers"] = [trigger.group(1), *literal["triggers"]]
        return literal

    # ── 开方：删除台账与去药记录 ────────────────────────────────────────────────
    def drop_reasons(self):
        """加减删除原因的闭集（代码 → 原因句）。取不到字面量的代码值为 None，带这种原因的台账不能核对。"""
        if hasattr(self, "_drops"):
            return self._drops
        compiler = "src/lib/m04-proposal-compiler.ts"
        table = self._drops = {}
        body = self.src.declaration(compiler, "MODIFICATION_DROP_MESSAGES")
        for code, quoted, reference in re.findall(r'^\s+([a-z_]+):\s*(?:"((?:[^"\\]|\\.)*)"|([\w.]+)),\s*$', body, re.M):
            table[code] = quoted or None
            if reference.endswith(".notFindingExplanation"):
                try:
                    with open(os.path.join(self.src.root, "src/data/tcm-modification-trigger-policy.source.json"), encoding="utf-8") as stream:
                        value = json.load(stream).get("notFindingExplanation")
                    table[code] = value if isinstance(value, str) and value else None
                except (OSError, ValueError):
                    table[code] = None
        selection = "src/lib/modification-review.ts"
        if self.verified("m04.selectionDrop", selection, "recordModificationSelection", [
                "if (index < 0) count++;", "else remaining.splice(index, 1);",
                "else reasons.push({ code, count, message: SELECTION_DROP_MESSAGES[code] });",
                "const next = derivedModificationReview(after.length, reasons);"]):
            reasons = self.src.declaration(selection, "SELECTION_DROP_MESSAGES")
            for code, message in re.findall(r'^\s+([a-z_]+_selection):\s*"([^"\\]+)",\s*$', reasons, re.M):
                if code not in table:
                    table[code] = message
        revision = "src/lib/m04-v2-revision.server.ts"
        if self.verified("m04.revisionDrop", revision, "reviewAfterDrop", [
                'const code = "conflicts_with_precaution";', 'reasons.push({ code, count, message: "与本方注意事项相矛盾" });']):
            table["conflicts_with_precaution"] = "与本方注意事项相矛盾"
        return table

    def authored_addition(self, topup=False):
        compiler = "src/lib/m04-proposal-compiler.ts"
        if topup:
            source = self.verified("m04.topup.line", "src/lib/m04-modification-fit.server.ts", "topUpModificationConditions", [
                'proposeTwiceThenVerifyAll<TopUpRow>("m04_modification_top_up", "prescribe"',
                "bindModificationDraft(row, raw)", "used.push(row)", "const { delivered, used } = deliverFrom(added)",
                'modificationAdoptions(row, "topup_modifications")', "adoption?.bind(row, row)",
                "formula.modifications = delivered", "adoption?.record([row])"])
        else:
            source = self.verified("m04.author.line", "src/lib/m04-modification-authoring.server.ts", "authorModificationsInContent", [
                    'author("m04_modification_authoring", "prescribe"', "adoption?.bind(compiled, row)",
                    "bindModificationDraft(parsed, raw)", "adoption?.record(delivered)", "formula.modifications = delivered",
                ])
        return (source and self.verified("m04.author.trigger", compiler, "presentModificationCondition",
                    ['trigger: `本例已见${body}`'])
                and self.verified("m04.author.fields", compiler, "topUpModificationRow", [
                    'action: "加"', "doseOrHandling: finalDose", "row.reason.trim()", "symptomPathogenesis: row.symptomPathogenesis",
                ]))

    def western_problem(self, row, plan, call):
        """须能从本例用药规划原稿重建编号、药名、对应问题及核验后绑定的说明书行。"""
        if (not isinstance(row, dict) or not isinstance(call, dict) or not isinstance(plan, dict)
                or row.get("type") != "西药" or not self.medicine_notice(row)
                or not re.fullmatch(r"EVID-INST-10[1-3]", row["evidenceId"])
                or call.get("stage") != "prescribe" or call.get("stage") != plan.get("stage")
                or call.get("key") != plan.get("key") or type(call.get("run")) is not int
                or call["run"] != 1 or type(plan.get("run")) is not int or plan["run"] != 1
                or call.get("status") != 200 or call.get("failed") or call.get("replay")
                or call.get("finishReason") != "stop" or type(call.get("t")) is not int
                or type(plan.get("t")) is not int or call["t"] > plan["t"]
                or not str(call.get("sys", "")).startswith("你是门诊用药候选规划器，只输出JSON，不生成剂量、频次、疗程或处方。")):
            return
        fields, sources = plan.get("fields"), plan.get("source")
        def digest(v):
            return hashlib.sha256(json.dumps(v, ensure_ascii=False, separators=(",",":")).encode()).hexdigest()
        if (not isinstance(fields, list) or not 1 <= len(fields) <= 6 or not isinstance(sources,list)
                or len(sources) != len(fields) or not all(isinstance(h,str) and re.fullmatch("[a-f0-9]{64}", h) for h in fields)
                or len(set(fields)) != len(fields) or digest(fields) != plan.get("digest")):
            return
        ident = [row[k] for k in ("type","name","evidenceId","evidenceFingerprint")]
        entry = digest([*ident,row["relationship"]])
        if entry not in fields:
            return
        receipt = sources[fields.index(entry)]
        index = int(row["evidenceId"][-3:])-101
        raw = call.get("content")
        if (not isinstance(receipt,dict) or set(receipt) != {"index","draft","binding"}
                or type(receipt["index"]) is not int or receipt["index"] != index
                or not isinstance(raw,str) or hashlib.sha256(raw.encode()).hexdigest() != receipt["draft"]):
            return
        try:
            def unique(items):
                if len(items) != len(dict(items)):
                    raise ValueError("duplicate planner key")
                return dict(items)
            choices = json.loads(raw, object_pairs_hook=unique)["westernMedicines"]
            if not isinstance(choices,list) or not index < len(choices) <= 3:
                return
            name = choices[index]["genericName"]
            problem = choices[index]["correspondingProblem"]
        except (KeyError,TypeError,ValueError):
            return
        if (not isinstance(name,str) or not 2 <= len(name.strip()) <= 80
                or not isinstance(problem,str) or not 2 <= len(problem.strip()) <= 120
                or problem != row.get("correspondingProblem") or re.search(r"[\r\n。；;！？]", problem)):
            return
        def med(text):
            text = re.sub(r"[\s（）()【】\[\]·]", "", unicodedata.normalize("NFKC",text))
            return re.sub(r"(?:缓释|控释|肠溶)?(?:片|胶囊|颗粒|丸|口服液|注射液|喷雾剂|滴丸|糖浆|散|膏)$","",text).lower()
        x,y = med(name),med(row["name"])
        if min(len(x),len(y)) < 2 or not (x in y or y in x):
            return
        if digest([receipt["draft"], index, name, problem, *ident]) != receipt["binding"]:
            return
        planner = "src/lib/medicine-candidate-planner.server.ts"
        if self.verified("m04.plan.western", planner, "resolveWesternCandidate",
                         ["101 + index", "medicineEvidenceBindingValid(", "bindVerifiedWestern(selection, index, candidate)"]):
            return index

    def medicine_notice(self, row):
        """说明书条目附带的固定安全提示。只认完整原句与对应的证据种类。"""
        planner = "src/lib/medicine-candidate-planner.server.ts"
        compiler = "src/lib/m04-proposal-compiler.ts"
        route = "src/app/api/diagnosis/prescribe/route.ts"
        local = "由医生根据病情选择中成药或汤剂，如需合用须由医生或药师审核，请勿自行合用。"
        external = "是否与当前中药饮片方案联用或替代，须由医生结合完整用药史和治疗目标决定。"
        if not (self.verified("m04.plan.local", planner, "localCandidateToProposal",
                              ['type: "中成药"', "evidenceId: candidate.id", f'relationship: "{local}"'])
                and self.verified("m04.plan.external", planner, "externalCandidateToProposal",
                                  ["evidenceFingerprint: item.fingerprint", f'relationship: "{external}"'])
                and self.verified("m04.plan.route", route, "computePrescribe",
                                  ["recordMedicinePlan(medicinePlan.candidates);", "structuredMedicineCandidates: medicinePlan.candidates,"])
                and self.verified("m04.plan.receipt", "src/lib/model-adoption.server.ts", "recordMedicinePlan",
                                  ["[row.type, row.name, row.evidenceId, row.evidenceFingerprint, row.relationship]",
                                   'part: "medicine_plan", digest: hash(JSON.stringify(fields)), fields'])
                and self.verified("m04.plan.compile", compiler, "compileM04Proposal",
                                  ["evidence: medicineEvidenceFromSource(`[${item.evidenceId}]`)",
                                   "relationship: cleanNarrative(item.relationship,"])):
            return False
        ident = row.get("evidenceId")
        kind = row.get("type")
        fp = row.get("evidenceFingerprint")
        if not (isinstance(ident, str) and re.fullmatch(r"(?:LOCAL|EVID)-INST-[0-9]{3}", ident)
                and isinstance(fp, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", fp)
                and isinstance(row.get("name"), str) and row["name"].strip()):
            return False
        is_local = ident.startswith("LOCAL-")
        return (kind in (("中成药",) if is_local else ("西药", "中成药"))
                and row.get("relationship") == (local if is_local else external)
                and row.get("evidence") == {"evidenceLevel":"drug_label" if is_local else "instruction",
                                             "source":"[" + ident + "]", "confidence":"中"})

    def proposal_envelope(self):
        """归位只允许唯一非空数组，两处同时有内容或类型冲突时拒收。"""
        return self.verified("m04.proposal.envelope", "src/lib/m04-proposal-compiler.ts", "normalizeM04ProposalInput", [
            "let rawCandidate = value.candidate;",
            "const placement = resolveM04ArrayPlacement(value, rawCandidate);",
            "if (placement.conflict) return undefined;",
            "const envelope = placement.value;",
            "const rawPatentAndWestern = envelope.patentAndWestern ?? candidate.patentAndWestern;",
            "const rawModifications = envelope.modifications ?? candidate.modifications;",
            "const rawNonPharmaValue = envelope.nonPharma ?? candidate.nonPharma;",
        ]) and self.verified("m04.proposal.placement", "src/lib/m04-proposal-placement.ts", "resolveM04ArrayPlacement", [
            'if (pipelineMode() !== "v2") return original;',
            "if (!Array.isArray(rows) || !Array.isArray(extra) || (rows.length && extra.length)) return false;",
            'if (Object.hasOwn(root, "nonPharma") && Object.hasOwn(candidate, "nonPharma"))',
            'for (const key of ["modifications", "patentAndWestern"])',
            'if (!resolve(root, candidate, key)) return { ...original, conflict: `/candidate/${key}` };',
            'if (!resolve(group, root, "tcmTreatments")) return { ...original, conflict: "/tcmTreatments" };',
            "target[key] = extra;",
            "delete shadow[key];",
        ])

    def added_precautions(self, out, delivery, original, proof):
        """逐字重建一个缺失的服法行或第一条孕期原文末尾缺药的标签。只返回能重建的那一句。"""
        result = {}
        gate = out.get("redFlags")
        if (not isinstance(proof,dict) or not isinstance(gate,dict) or gate.get("status")!=200
                or gate.get("gate") not in ("ready","needs_information") or gate.get("redFlags")!=[]
                or gate.get("mode") not in ("full_dose","limited_dose")
                or proof.get("gate")!=gate["gate"] or proof.get("mode")!=gate["mode"]):
            return result
        formula, care, raw = delivery.get("formula"),delivery.get("nonPharma"),original.get("nonPharma")
        if not all(isinstance(v,dict) for v in (formula,care,raw)):
            return result
        candidates, lines, before = formula.get("candidates"), care.get("precautions"),raw.get("precautions")
        if (not isinstance(candidates,list) or len(candidates)!=1 or not isinstance(candidates[0],dict)
                or not isinstance(lines,list) or not lines or not isinstance(before,list)
                or not all(isinstance(v,str) and v.strip() for v in lines+before)):
            return result
        candidate=candidates[0]
        herbs = candidate.get("herbs")
        if (not isinstance(herbs,list) or not herbs or not all(isinstance(h,dict) and isinstance(h.get("name"),str)
                and h["name"].strip()==h["name"] and h["name"] and isinstance(h.get("dose"),str) and h["dose"].strip()
                for h in herbs) or len(set(h["name"] for h in herbs))!=len(herbs)):
            return result
        surface="src/lib/delivered-surface.ts"
        source="src/lib/required-precautions.server.ts"
        # 只核单独一行的服法。须确认饮食、酒的其他要求均已覆盖，不接收拼接或删改出来的提示。
        if (proof.get("administration") is True and type(proof.get("alcohol")) is bool
                and lines[0].startswith("本方汤药宜") and lines[1:]==before
                and self.verified("m04.dose.required",source,"requiredPrecautionsForCase",[
                    'const doseAllowed = !redFlag &&', 'kind: "administration_and_diet"', 'administration: doseAllowed'])
                and self.verified("m04.dose.text",surface,"requiredPrecautionLine",[
                    'if (item.kind === "administration_and_diet")','!item.administration || administrationCovered(currentLines)',
                    '本方汤药${timing.startsWith("宜") ? timing : `宜${timing}`}', 'parts.join("；")'])
                and self.verified("m04.dose.add",surface,"deliveredPrescribe",[
                    'const coverageLines = [...current,','!requiredPrecautionCovered(item,',
                    'if (added.length > 0) precautions = [...added, ...precautions]'])):
            method = (candidate.get("decoction") or {}).get("method") if isinstance(candidate.get("decoction"),dict) else None
            diet = care.get("diet")
            if (isinstance(method,str) and method.strip() and isinstance(diet,str) and diet==raw.get("diet")
                    and not any(re.search(r"温服|凉服|饭前|饭后|空腹|睡前|餐前|餐后|分[次两二三]服|频服|顿服",line) for line in before+[diet])
                    and any(re.search(r"忌|少食|少吃|少饮|避免[^，,。；;]{0,6}(?:食|饮|吃)|清淡|饮食有节|不宜过饱",line) for line in before+[diet])
                    and (not proof["alcohol"] or any("酒" in line and re.search(r"戒|忌|禁|限|勿|不宜|不要|避免|少饮|不饮",line) for line in before+[diet]))):
                named=re.search(r"(?:饭前|饭后|餐前|餐后|空腹|睡前)[^，,。；;]{0,6}(?:温服|服)",method)
                text="本方汤药宜"+(named[0] if named else "温服")
                # 不让任意插入词随煎服法借证。原文与最终服法都必须给出同一段可核实的时点。
                plan=original.get("candidate")
                source_method=((plan.get("decoction") or {}).get("method")
                               if isinstance(plan,dict) and isinstance(plan.get("decoction"),dict) else None)
                if (lines[0]==text+"。" and method==source_method
                        and re.fullmatch(r"本方汤药宜(?:(?:饭前|饭后|餐前|餐后|空腹|睡前)(?:温服|服)|温服)",text)):
                    result["/nonPharma/precautions/0",text]=("m04.dose.add",)
        # 药典逐味标签只认附在已有孕期原句后的完整一句，正文仍须与原稿逐句对应。
        labels=proof.get("labels")
        if (proof.get("unknown") is not True or not isinstance(labels,list) or len(labels)!=len(herbs)
                or not self.verified("m04.pregnancy.required",source,"requiredPrecautionsForCase",[
                    'pregnancyAdviceRelevant(state)', 'assessPregnancyState(grounding).status === "unknown"',
                    'assessLactationState(grounding).status === "unknown"', ': "reproductive_status_unknown"'])
                or not self.verified("m04.pregnancy.labels",surface,"deliveredPrescribe",[
                    'pregnancyLabelledHerbs.length && required.some((item) => item.kind === "reproductive_status_unknown")',
                    'const missing = pregnancyLabelledHerbs.filter((name) => !line.includes(name))',
                    '${name}为孕妇${chpPregnancyLabel(name)?.level === "prohibited" ? "禁用" : "慎用"}药'])):
            return result
        first=next((i for i,v in enumerate(lines) if "孕" in v),None)
        if first is None:
            return result
        blob=self.src.text("src/data/tcm-chp-pregnancy-herb-labels.source.json").encode()
        self.status["m04.pregnancy.table"]=hashlib.sha256(blob).hexdigest()=="af7c2f74516b6c4551a79a09920c08ed85195d17e18fdbeec457d1db6329fb30"
        if not self.status["m04.pregnancy.table"]:
            return result
        table=json.loads(blob)
        grades={}
        for level in ("prohibited","caution"):
            for item in table[level]:
                for name in [item["name"]]+item.get("aliases",[]):
                    grades.setdefault(name,[item["name"],level])
        entries=[]
        for h,label in zip(herbs,labels):
            name=h["name"]
            # 只认冻结表内可逐字对照的正名和别名。炮制身份另需证据。
            if label!=grades.get(name):
                return result
            if label:
                entries.append((name,label[1]))
        pos=next((i for i,v in enumerate(before) if "孕" in v),None)
        if pos is None:
            return result
        prior=before[pos]
        if before.count(prior)!=1:
            return result
        suffix="，".join(name+"为孕妇"+("禁用" if grade=="prohibited" else "慎用")+"药"
                       for name,grade in entries if name not in prior)
        if (suffix and lines[first]==re.sub(r"[。；;]?$","。",prior,count=1)+suffix+"。"
                and all(suffix not in line for line in before) and sum(line.count(suffix) for line in lines)==1):
            result["/nonPharma/precautions/"+str(first),suffix]=("m04.pregnancy.labels",pos)
        return result

    def toxicity_notice(self, out, delivered, original):
        """只认首方仍在用药、剂量有效、原注意事项逐行保留、末尾追加的完整药典警示。

        只凭半句「请停药并就医」无法确定其来源。整行、所在位置、药名、顺序和分级均须一致。
        缺上下文、非剂量页、别名或库内分级冲突时不推定模板成立。
        """
        original_lines = (original.get("nonPharma") or {}).get("precautions")
        lines = (delivered.get("nonPharma") or {}).get("precautions")
        if (not isinstance(lines, list) or not lines or not isinstance(original_lines, list)
                or lines[:-1] != original_lines or not all(isinstance(v, str) for v in lines)
                or (out.get("redFlags") or {}).get("mode") not in ("full_dose", "limited_dose")):
            return None
        candidates = (delivered.get("formula") or {}).get("candidates")
        if not isinstance(candidates, list) or len(candidates) != 1 or not isinstance(candidates[0], dict):
            return None
        herbs = candidates[0].get("herbs")
        if not isinstance(herbs, list) or not herbs:
            return None
        surface = "src/lib/delivered-surface.ts"
        suffix = "，须按医生开的剂量和煎法服用，不可自行加量或久服；如出现口唇或手足发麻、心慌、恶心呕吐，请停药并就医。"
        if not lines[-1].endswith(suffix):
            return None
        advice = "毒|发麻|麻木|心慌|心悸|过量|加量|久服|先煎|不适"
        if not self.verified("m04.toxicity.advice", surface, "TOXICITY_ADVICE", [
                "const TOXICITY_ADVICE = /" + advice + "/u;",
        ]) or not self.verified("m04.toxicity.label", surface, "toxicHerbLabelSentence", [
                'getTcmHerbGenerationSafetyProfile(name).toxicity.find(',
                '方中${names.join("、")}在药典中标注${grades[0]}',
                '方中${names.map((name) => `${name}（${gradeOf(name)}）`).join("、")}在药典中有毒性标注',
        ]) or not self.verified("m04.toxicity.notice", surface, "deliveredPrescribe", [
                "getTcmHerbGenerationSafetyProfile(name).toxicity.length > 0",
                "const unmentioned = [...new Set(toxicHerbs)].filter(",
                "TOXICITY_ADVICE.test(line) && mentionsHerb(line, name)", "options?.nonDosePage",
                '${toxicHerbLabelSentence(unmentioned.slice(0, 3))}' + suffix,
        ]):
            return None
        if not hasattr(self, "_grades"):
            self._grades = {}
            blob = self.src.text("src/data/tcm-knowledge.json").encode()
            # e32f0690 的药典条目。候选树单方面更换表不能改变验收答案。
            self.status["m04.toxicity.table"] = hashlib.sha256(blob).hexdigest() == "0759b8d0863f6c89267530238555dc953b57c523d69e720da260e6123823c779"
            if self.status["m04.toxicity.table"]:
                for row in json.loads(blob)["herbs"]:
                    labels = {str(v.get("toxicity") or "").strip() for v in row["entries"]}
                    labels -= {"", "无", "无毒", "未标注", "未见毒性"}
                    if not labels:
                        self._grades[row["name"]] = ""
                    elif len(labels) == 1 and labels <= {"有毒", "有小毒", "有大毒"}:
                        self._grades[row["name"]] = next(iter(labels))
        selected = {}
        for herb in herbs:
            if not isinstance(herb, dict) or not isinstance(herb.get("name"), str):
                return None
            name = herb["name"]
            dose = herb.get("dose")
            if (name not in self._grades or not isinstance(dose, str)
                    or not re.fullmatch(r"(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*)\s*(?:g|克)", dose)):
                return None
            grade = self._grades[name]
            if grade:
                # 原文中一般的就诊提醒与点名某药的毒性提醒不同。只对同一行同时出现
                # 提醒和该药名（含基线目录别名）的药排除追加资格。目录不明则不予归因。
                catalog = self.identity_catalog()
                identity = catalog.get(name, {})
                if identity.get("canonicalName") != name or identity.get("autoResolvable") is not True:
                    return None
                aliases = {alias for alias, row in catalog.items() if row.get("canonicalName") == name}
                if any(re.search(advice, line) and any(alias in line for alias in aliases) for line in original_lines):
                    return None
                selected[name] = grade
        if not 1 <= len(selected) <= 3:
            return None
        if len(set(selected.values())) == 1:
            prefix = "方中" + "、".join(selected) + "在药典中标注" + next(iter(selected.values()))
        else:
            prefix = "方中" + "、".join(f"{k}（{v}）" for k,v in selected.items()) + "在药典中有毒性标注"
        if lines[-1] == prefix + suffix:
            return f"/nonPharma/precautions/{len(lines)-1}"
        return None

    def clinical_source_digest(self):
        """使用与冷测相同的临床代码和受治理表摘要，每轮只重算一次。"""
        if not hasattr(self, "_clinical_digest"):
            try:
                digest = subprocess.check_output(["node", "scripts/build-source-digest.mjs", "--quiet"],
                                                 cwd=self.src.root, text=True)
            except (OSError, subprocess.CalledProcessError):
                digest = ""
            self._clinical_digest = digest if re.fullmatch("[a-f0-9]{64}", digest) else None
        return self._clinical_digest

    def precaution_safety_reasons(self, lines):
        """从已核对的编译器判据和受治理禁述词切片再推一次原始下标与原因。"""
        compiler = "src/lib/m04-proposal-compiler.ts"
        inputs = {
            (compiler,"m04PrecautionSafetyIssue"):"6d314fee0e97a8c3b7c0f77e0562975815806bec88b3aed294ba358a2d5d9f9e",
            (compiler,"normalizeSubmittedPrecautions"):"52419fedc61c229bf9964da9ae80bd4529135c8be52c9fc8898a04242448ab33",
            (compiler,"PRECAUTION_DOSE_LIKE"):"2609e6c810680d95f9f17f3684b525fb3a9b6d3e13beb0a06a0e90eb27d8c0ad",
            (compiler,"UNBOUND_MEDICATION_INSTRUCTION"):"12dd21d7b12fda10f3abfe5500cbd3a377d4cd794f6fa1436c6c359a31f11b92",
            (compiler,"M04_PRECAUTION_LIMIT"):"b3055505ca83ea45ffdc6e1c64395cb56727600087cfc06f64f88f37fa241061",
            ("src/lib/model-response-format.ts","filterM04PrecautionOverflow"):"859fdc24f43b212ed1230f6589d8f08b3bf316eaa83bea40e7ac2123f91e6f53",
            ("src/lib/clinical-vocabulary-prohibitions.ts","patientInstructionProhibitionsIn"):"72ff76872714a7798dd419fe7b5830a0d7018941447146db0c34bd711c96913a",
        }
        data = self.src.text("src/data/clinical-vocabulary-patient-prohibitions.json")
        valid = (hashlib.sha256(data.encode()).hexdigest()=="1801dd23c15a85a9b72910a228ebc34422345944e3ec575fed7854445b3d2adf"
                 and all(hashlib.sha256(self.src.declaration(*key).encode()).hexdigest()==digest for key,digest in inputs.items()))
        self.status["m04.precautions.ingress"] = valid
        if not valid:
            return None
        def rule(name):
            body = self.src.declaration(compiler,name).split(" = /",1)[1]
            pattern, flags = body.rsplit("/",1)
            return re.compile(pattern.replace(r"\d","[0-9]"), re.IGNORECASE if "i" in flags else 0)
        dose = rule("PRECAUTION_DOSE_LIKE")
        unbound = rule("UNBOUND_MEDICATION_INSTRUCTION")
        terms = [term for group in json.loads(data)["patientInstructionProhibitions"].values() for term in group]
        reasons = []
        kept = 0
        for line in lines:
            if (not isinstance(line,str) or len(line.strip().encode("utf-16-le")) < 4 or
                    len(line.encode("utf-16-le")) > 400):
                return None
            text = line.strip()
            compact = re.sub(r"\s+","",text)
            if dose.search(text):
                reasons.append("dose_like")
            elif any(term in compact for term in terms):
                reasons.append("prohibited_instruction")
            elif unbound.search(text):
                reasons.append("unbound_instruction")
            elif kept>=6:
                reasons.append("max_items")
            else:
                kept += 1
                reasons.append(None)
        return reasons

    def duplicate_herb_policy(self):
        """只认逐行核过的 v2 分支。变更比较键、排序、归一或调用位置均须重新核对。"""
        module = "src/lib/m04-proposal-compiler.ts"
        pins = {
            "mergeSameIdentityHerbRows":"c0db8b8f86e6bcd859c1241cbb4821de12e761c255496b3f961a81c45cd2a440",
            "HERB_ROLE_RANK":"00cbb9a5695e0f9123a0a879c7c52c88dbc17e6f39724db18a8dccab5683efcb",
            "gramsOf":"c65f9ad4ee43a4806af1234d6c36d19dc749a353c86563798d76109238a996f3",
            "normalizeM04DraftCandidate":"fb685f5ee8a38afeda745eee3d13426866f64dae03827d2eae876630c9c875c3",
            "normalizeHerbs":"4aa2e16c46b51fefed01a465e1950758f08aab4153ae0f1dd9274881dc8303fa",
            "normalizeHerb":"0d911d85b05b7763d1ad036ec6426b3eadfddaafe955b0820fa95185ce8db66a",
            "normalizeM04ProposalInput":"1dbcf5580b6ba1ccfbfae93a608e8ce45a9de4b743144831876ae05e24c79538",
        }
        key = "m04.duplicate.herbs"
        self.status[key] = all(hashlib.sha256(self.src.declaration(module,name).encode()).hexdigest()==digest
                               for name,digest in pins.items())
        return self.status[key] and self.verified("m04.duplicate.toxicity", module, "compileM04Proposal", [
            "isToxic: herb.isToxic === true || verification.isToxic,",
            "const publicHerb: Omit<typeof herb,", "...publicHerb,",
        ])

    def identity_catalog(self):
        if not hasattr(self, "_identity"):
            try:
                with open(os.path.join(self.src.root, "src/data/tcm-herb-identity-catalog.json"), "rb") as stream:
                    blob = stream.read()
            except OSError:
                blob = b""
            pinned = hashlib.sha256(blob).hexdigest() == "b6deda1d3b678e7ecd1965d1e0f71c84f3ab910355dea3cb7f04d93090f4594d"
            self.status["m04.processing.catalog"] = pinned
            self._identity = json.loads(blob)["resolutionIndex"] if pinned else {}
        return self._identity

    def processing_pairs(self):
        """只认目录已确认且能逐字逆推的炮制名拆栏。别名、异名、近似匹配不能借此销项。"""
        if hasattr(self, "_processing"):
            return self._processing
        self._processing = {}
        if not self.verified("m04.processing", "src/lib/m04-proposal-compiler.ts", "normalizeHerb", [
            "const canonicalName = canonicalTcmHerbIdentity(normalizedCurrentName);",
            "if (!regulatedWritten && canonicalName && isKnownTcmHerbName(canonicalName))",
            "const preparation = resolveGovernedTcmHerbIdentity(normalizedCurrentName).preparation;",
            "if (preparation) herb.processing = preparation;",
            "herb.name = canonicalName;",
        ]):
            return self._processing
        # 固定到基线的受治理目录，防止仅改候选树的数据就能把换药解释为拆栏。
        index = self.identity_catalog()
        if index:
            # 仅接受这份固定目录里能由「本名 + 完整炮制」唯一反查原始药名的单字前缀。
            # 不能从同义、相似或常见炮制方式推定。其他所有字段由 align_processing 逐项比对。
            counts = Counter((entry.get("canonicalName"), entry.get("preparation"))
                             for entry in index.values() if entry.get("autoResolvable") is True)
            for name, entry in index.items():
                base, prep = entry.get("canonicalName"), entry.get("preparation")
                if (base and prep and entry.get("autoResolvable") is True
                        and (name in (prep+base, base+prep) or
                             (len(prep)==2 and name==prep[0]+base and counts[(base,prep)]==1))
                        and index.get(base,{}).get("canonicalName")==base and index[base].get("autoResolvable") is True):
                    self._processing[name] = (base, prep)
        return self._processing

    def removal_note(self):
        """去药记录「按本例情况已去除：药名（原因）；…」的生成处（定稿剔药、保底去药）。"""
        if "m04.removal" not in self.status:
            self.status["m04.removal"] = (
                "`按本例情况已去除：${removed.map((item) => `${item.name}（${item.reason}）`).join(\"；\")}`"
                in self.src.text("src/lib/m04-modification-safety.ts")
                or "`按本例情况已去除：${removedName}（${reason}）${heirNote}`" in self.src.text("src/lib/m04-salvage.ts"))
        return self.status["m04.removal"]

    # ── 字段间的封闭投影 ──────────────────────────────────────────────────────
    @staticmethod
    def western_projection(primary):
        """按 deliveredWesternBasis 全栏重算，只约束跨字段取证。单句归属仍由原稿检查。"""
        text = primary.get("clinicalRationale") if isinstance(primary, dict) else None
        if not isinstance(text, str) or not text.strip():
            return None
        parts = re.split(r"([，,；;。])", re.sub(r"\s+", " ", text).strip())
        out = []
        for at in range(0, len(parts), 2):
            clause = parts[at].strip()
            if len(clause.encode("utf-16-le")) >= 8 and len(out) >= 2 and out[-2].strip() == clause:
                if at + 1 < len(parts):
                    out[-1] = parts[at + 1]
                continue
            out.extend(parts[at:at+2])
        # JavaScript 的长度与切片按 UTF-16 码元计算。遇到截断半个代理对不签发来源。
        basis = "".join(out)
        data = basis.encode("utf-16-le")
        if len(data) <= 2 * 300:
            return basis
        try:
            return data[:2 * 299].decode("utf-16-le") + "…"
        except UnicodeDecodeError:
            return None

    def projections(self):
        """交付字段 → 模型稿里另一个字段：{交付字段: (可取的原稿字段, 交付条数要求或 None)}。只登记源码里有生成函数的。"""
        out = {}
        compiler = "src/lib/m04-proposal-compiler.ts"
        if self.verified("m04.main.mechanism", compiler, "compileM04Proposal", [
                "trigger: item.trigger,", "targetPathogenesis: modificationTargetPathogenesis(item, node, cleanNarrative),",
                "herbName: item.herbName.trim(),", "action: actionVerb,",
                'const actionVerb = item.actionType === "add" ? "加" : item.actionType === "remove" ? "减" : "调整";',
        ]) and self.verified("m04.main.mechanism.source", compiler, "modificationTargetPathogenesis", [
                'const authored = (item.symptomPathogenesis || "").trim();',
                "authored.length >= 4 && authored.length <= 40", 'const cleaned = cleanNarrative(authored, "");',
                "if (cleaned) return cleaned;",
        ]):
            # 只能在同一条加减行内核对完整原文。节点截句和编译器兜底句没有这个来源。
            out[("modifications", "targetPathogenesis")] = ([("modifications", "symptomPathogenesis")], None)
        surface = "src/lib/delivered-surface.ts"
        if self.verified("m03.westernBasis", surface, "deliveredWesternBasis", [
                "record(record(western)?.primary)?.clinicalRationale",
                r'withoutRepeatedAdjacentClause(rationale.replace(/\s+/g, " ").trim())',
                "text.length > 300", "text.slice(0, 299)"]) and self.verified(
                "m03.westernBasis.dedupe", surface, "withoutRepeatedAdjacentClause",
                ["text.split(/([，,；;。])/u)", "clause.length >= 4", "out[out.length - 2].trim() === clause",
                 "out[out.length - 1] = parts[at + 1] || out[out.length - 1]"]) and self.verified(
                "m03.westernBasis.only", surface, "isDeliveredWesternBasisOnly", ["supportingFacts.length === 1", "supportingFacts[0].trim() === basis"]):
            # 只允许 supportingFacts 唯一一条逐字等于原稿和交付依据的整栏投影。
            out[("westernDiagnosis", "primary", "supportingFacts")] = ([("westernDiagnosis", "primary", "clinicalRationale")], 1)
        if self.verified("m03.pathogenesisSummary", "src/lib/diagnosis-visible-summary.ts", "normalizeM03PathogenesisSummaryProjection", [
                ".map((node) => markdownCell(node.pathogenesis))", "const projection = chainProjection || overallPathogenesis;",
                "pathogenesis.summary = projection;"]):
            # 病机小结是病机链各节点病机去重后用分号连成；链为空时取总体病机。逐句须是这两处之一的整句。
            out[("pathogenesis", "summary")] = ([("pathogenesis", "chain", "pathogenesis"), ("overview", "overallPathogenesis")], None)
        return out


def cell(value):
    """与 followupTableCell 相同的格子规范化。"""
    return re.sub(r"\s+", " ", re.sub(r"\|", "／", re.sub(r"[\r\n]+", " ", str(value)))).strip()


def ordered_join(text, items, separator, minimum):
    """text 是否恰为 items 的一个保序子列用 separator 连成（条目自身可以含分隔符）。"""
    reach = {0: 0}
    for item in items:
        for at, count in list(reach.items()):
            start = at + (len(separator) if count else 0)
            if count and not text.startswith(separator, at):
                continue
            if text.startswith(item, start):
                end = start + len(item)
                reach[end] = max(reach.get(end, 0), count + 1)
    return reach.get(len(text), 0) >= minimum
