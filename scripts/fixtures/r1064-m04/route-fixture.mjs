import { wireFixture } from "./wire-fixture.mjs";

export function routeFixture(ReasoningV2Schema, normalizeCaseStateInput) {
  // 在共享夹具中加入一行触发适配核对，并保留一个补位空缺。避免 v1 炮制更名掩盖逐味比较。
  const { prior, proposal } = wireFixture(ReasoningV2Schema);
  proposal.candidate.herbs[1].name = "莲子";
  proposal.candidate.herbs[1].function = "补脾止泻";
  proposal.modifications.push({ trigger: "餐后腹胀", herbName: "陈皮", actionType: "add", dose: "6g", targetRef: "P1", reason: "理气健脾，缓解餐后腹胀" });
  proposal.candidate.formulaAnalysis = proposal.candidate.formulaAnalysis.replace("白术燥湿", "莲子补脾");
  const state = normalizeCaseStateInput({
    id: "synthetic-orch", patient: { age: 42, sex: "男" },
    chiefComplaint: "食少便溏两周", symptoms: { presentHistory: "食少倦怠，大便溏薄，餐后腹胀。" },
    tongue: "舌淡白，苔薄白", pulse: "脉细弱", medicationHistory: "否认用药", allergyHistory: "否认过敏",
  });
  const evidence = { evidenceLevel: "model_inference", source: "本例四诊资料", confidence: "中" };
  const western = {
    westernDiagnosis: { primary: { name: "腹泻", status: "考虑", confidence: "中", supportingFacts: ["大便溏薄"],
      clinicalRationale: "食少便溏两周，大便溏薄，考虑腹泻。", limitations: [], suggestedChecks: [], evidence }, differentials: [] },
    management: { followupSafetyNet: "如症状持续或加重及时复诊。" },
  };
  const tcm = {
    stage: "diagnose", schemaVersion: prior.schemaVersion, therapy: prior.therapy,
    overview: { ...prior.overview, tcmDiseaseName: "泄泻", primarySyndromeResolution: "resolved",
      primarySyndromeBasis: ["食少倦怠", "大便溏薄"], tcmDiseaseRationale: "大便溏薄两周，属泄泻。",
      tcmDifferentials: [{ syndrome: "肾阳虚证", reason: "同见便溏", distinguishingPoints: "需核实畏寒", typicalManifestation: "", nextCheck: null }],
      tcmDiseaseDifferentials: [{ diseaseName: "痢疾", reason: "同见便次异常", distinguishingPoints: "需核实里急后重", nextCheck: null }],
      tcmDiagnosticRationale: "食少倦怠，大便溏薄，舌淡白，脉细弱，合参属脾胃虚弱证。",
      overallTherapy: "健脾益气，化湿和中", recommendedFormulaDirection: "健脾化湿", evidence },
    pathogenesis: { ...prior.pathogenesis, summary: "脾胃虚弱，运化无力",
      uncertainties: [{ item: "腹痛情况", reason: "尚待问诊", affects: "病性" }],
      locationDifferentiation: { items: ["脾"], details: [{ location: "脾", basis: "食少倦怠" }], resolution: "resolved", evidence },
      natureDifferentiation: { items: ["气虚"], resolution: "resolved", evidence } },
  };
  function diagnosisFor(mode) {
    const diagnosis = structuredClone(tcm);
    // 旧臂检验鉴别补位；新臂的模型直接写两条，闭集校验另有缺项反证。
    if (mode === "v2") {
      diagnosis.overview.tcmDifferentials.push({ syndrome: "肝郁脾虚证", reason: "同见餐后腹胀", distinguishingPoints: "需核实情志关联", typicalManifestation: "", nextCheck: null });
      diagnosis.overview.tcmDiseaseDifferentials.push({ diseaseName: "腹痛", reason: "同见便溏", distinguishingPoints: "需核实腹痛是否为主诉", nextCheck: null });
    }
    return diagnosis;
  }
  return { proposal, state, western, diagnosisFor };
}
