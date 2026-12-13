/**
 * 辨证两半开跑前那几项「写前知识」小任务的排程（2026-12-13 重做 G7）。
 *
 * 六项里有四项互不依赖（方名召回改写、否定增补、教材选病、经方方证），另外两项各等其中几项的结果：
 *   · 证候重排只等否定增补；
 *   · 流派条目只等方名召回改写、教材选病与否定增补。
 * 原先的写法是「四项并行全部结束 → 再发后两项」。经方方证内部是两步串行调用（挑选、症状对应核对），四项里它最慢，
 * 于是证候重排白等它一轮。eagerDependents 为真时，后两项在各自的输入到齐时就发：
 * 未经 M02 预取的辨证（医生答了追问、直调辨证、冷启动）两半开跑前少等一轮小任务；请求内容与次数不变，
 * M02 已预取时照常命中各自的缓存。eagerDependents 为假时与原先逐步相同（v1）。
 *
 * mergedRetrieval（试验，m03-knowledge-retrieval.ts 的 merge；调用方不给时与原先逐步相同）：教材选病、经方方证两项由调用方的
 * 同一次合并调用作答。给了它，这两项各自的任务函数不再调用，改等它返回的两个结果；其余排程不变
 *（方名召回改写照旧单独发，证候重排仍只等否定增补，流派条目仍等方名改写、教材选病与否定增补）。
 *
 * 纯排程：不读病例、不调模型，任务由调用方给。
 */
export type M03PreModelTasks<Recall, Polarity, Textbook, Jingfang, Rerank, Lineage> = {
  formulaRecall: () => Promise<Recall>;
  polarity: () => Promise<Polarity>;
  textbookPick: () => Promise<Textbook>;
  jingfangPick: () => Promise<Jingfang>;
  rerank: (negations: Polarity) => Promise<Rerank>;
  lineagePicks: (formulaRecallHint: Recall, textbookDiseasePicks: Textbook, negations: Polarity) => Promise<Lineage>;
  jointRetrieval?: (negations: Polarity) => {
    formulaRecallHint: Promise<Recall>; textbookDiseasePicks: Promise<Textbook>;
    jingfangPatternPicks: Promise<Jingfang>; syndromeHypothesisRerank: Promise<Rerank>;
  };
  /** 前四项都结束时调用一次（计时打点）。 */
  onFirstBatchSettled?: () => void;
  /** 教材选病、经方方证同乘一次调用时给出；只调用一次，两项各返回一个结果。 */
  mergedRetrieval?: (() => {
    textbookDiseasePicks: Promise<Textbook>;
    jingfangPatternPicks: Promise<Jingfang>;
  }) | undefined;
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
  eagerDependents: boolean,
): Promise<M03PreModelInputs<Recall, Polarity, Textbook, Jingfang, Rerank, Lineage>> {
  if (tasks.jointRetrieval) {
    if (tasks.mergedRetrieval) throw new Error("multiple M03 retrieval strategies");
    const assistedNegations = await tasks.polarity();
    const joint = tasks.jointRetrieval(assistedNegations);
    // 流派读表无需等经方的独立逐条复核。任一结果拒绝时其余分支仍由 Promise.all 接管。
    const hints = Promise.all([joint.formulaRecallHint, joint.textbookDiseasePicks]);
    const lineage = hints.then(([hint, picks]) => tasks.lineagePicks(hint, picks, assistedNegations));
    const [[formulaRecallHint, textbookDiseasePicks], jingfangPatternPicks, syndromeHypothesisRerank, lineageEntryPicks] =
      await Promise.all([hints, joint.jingfangPatternPicks, joint.syndromeHypothesisRerank, lineage]);
    tasks.onFirstBatchSettled?.();
    return { formulaRecallHint, assistedNegations, textbookDiseasePicks, jingfangPatternPicks, syndromeHypothesisRerank, lineageEntryPicks };
  }
  const formulaRecall = tasks.formulaRecall();
  const polarity = tasks.polarity();
  const merged = tasks.mergedRetrieval?.();
  const textbookPick = merged ? merged.textbookDiseasePicks : tasks.textbookPick();
  const jingfangPick = merged ? merged.jingfangPatternPicks : tasks.jingfangPick();
  const eagerRerank = eagerDependents ? polarity.then((negations) => tasks.rerank(negations)) : undefined;
  const eagerLineage = eagerDependents
    ? Promise.all([formulaRecall, textbookPick, polarity]).then(([hint, picks, negations]) => tasks.lineagePicks(hint, picks, negations))
    : undefined;
  // 前四项里有一项先失败时，提前发出的两项仍要有人接住，不留未处理的拒绝。
  void eagerRerank?.catch(() => undefined);
  void eagerLineage?.catch(() => undefined);
  const [formulaRecallHint, assistedNegations, textbookDiseasePicks, jingfangPatternPicks] = await Promise.all([
    formulaRecall, polarity, textbookPick, jingfangPick,
  ]);
  tasks.onFirstBatchSettled?.();
  const [syndromeHypothesisRerank, lineageEntryPicks] = await Promise.all([
    eagerRerank ?? tasks.rerank(assistedNegations),
    eagerLineage ?? tasks.lineagePicks(formulaRecallHint, textbookDiseasePicks, assistedNegations),
  ]);
  return { formulaRecallHint, assistedNegations, textbookDiseasePicks, jingfangPatternPicks, syndromeHypothesisRerank, lineageEntryPicks };
}
