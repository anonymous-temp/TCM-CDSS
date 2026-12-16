/**
 * 辨证两半开跑前那几项「写前知识」小任务的排程（2026-12-13 重做 G7）。
 *
 * 前四项（方名召回改写、否定增补、教材选病、经方方证）并行；结束后再发证候重排（用否定增补）与流派条目
 *（用方名召回改写、教材选病与否定增补）。纯排程：不读病例、不调模型，任务由调用方给。
 */
export type M03PreModelTasks<Recall, Polarity, Textbook, Jingfang, Rerank, Lineage> = {
  formulaRecall: () => Promise<Recall>;
  polarity: () => Promise<Polarity>;
  textbookPick: () => Promise<Textbook>;
  jingfangPick: () => Promise<Jingfang>;
  rerank: (negations: Polarity) => Promise<Rerank>;
  lineagePicks: (formulaRecallHint: Recall, textbookDiseasePicks: Textbook, negations: Polarity) => Promise<Lineage>;
  /** 前四项都结束时调用一次（计时打点）。 */
  onFirstBatchSettled?: () => void;
};

export type M03PreModelInputs<Recall, Polarity, Textbook, Jingfang, Rerank, Lineage> = {
  formulaRecallHint: Recall;
  assistedNegations: Polarity;
  textbookDiseasePicks: Textbook;
  jingfangPatternPicks: Jingfang;
  syndromeHypothesisRerank: Rerank;
  lineageEntryPicks: Lineage;
};

export async function runM03PreModelTasks<Recall, Polarity, Textbook, Jingfang, Rerank, Lineage>(
  tasks: M03PreModelTasks<Recall, Polarity, Textbook, Jingfang, Rerank, Lineage>,
): Promise<M03PreModelInputs<Recall, Polarity, Textbook, Jingfang, Rerank, Lineage>> {
  const formulaRecall = tasks.formulaRecall();
  const polarity = tasks.polarity();
  const textbookPick = tasks.textbookPick();
  const jingfangPick = tasks.jingfangPick();
  const [formulaRecallHint, assistedNegations, textbookDiseasePicks, jingfangPatternPicks] = await Promise.all([
    formulaRecall, polarity, textbookPick, jingfangPick,
  ]);
  tasks.onFirstBatchSettled?.();
  const [syndromeHypothesisRerank, lineageEntryPicks] = await Promise.all([
    tasks.rerank(assistedNegations),
    tasks.lineagePicks(formulaRecallHint, textbookDiseasePicks, assistedNegations),
  ]);
  return { formulaRecallHint, assistedNegations, textbookDiseasePicks, jingfangPatternPicks, syndromeHypothesisRerank, lineageEntryPicks };
}
