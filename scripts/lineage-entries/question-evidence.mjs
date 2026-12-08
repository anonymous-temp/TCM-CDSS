import { quoteStream, registry, unique } from "./normalize.mjs";

const byAnswer = new Map();
const byReading = new Map();
for (const [work, questions] of Object.entries(registry("questions"))) {
  for (const question of questions) {
    for (const value of [...question.signs, ...(question.when ?? []), ...(question.diseases ?? [])]) {
      if (!question.quote.includes(value)) throw new Error(`问句缺少引文：${work}:${question.line} ${value}`);
    }
    if (question.reading) byReading.set(work + ":" + question.reading.line, question);
    for (const answer of question.answers) {
      const key = work + ":" + answer.line;
      const choices = byAnswer.get(key) ?? [];
      choices.push({ question, answer, text: quoteStream(answer.clause) });
      byAnswer.set(key, choices);
    }
  }
}

// 段落可内引别案、反例或分支，只把问证接到原书直接作答的方句。
export function inheritQuestion(position, formula) {
  if (position.needsReread || position.role === "相反" ||
      !["识证", "治法"].includes(position.part)) return position;
  const key = position.workId + ":" + position.line;
  const branch = quoteStream(position.branch ?? position.quote);
  if (!formula) {
    const question = byReading.get(key);
    return question && position.part === "识证" && branch.includes(quoteStream(question.reading.clause))
      ? withQuestion(position, question, []) : position;
  }
  const choices = byAnswer.get(key);
  if (!choices) return position;
  const names = unique([formula.name, ...(formula.written ?? [])].flatMap((name) => {
    const bare = quoteStream(name.replace(/^《[^》]+》/u, ""));
    return [bare, bare.replace(/[汤丸散丹饮煎]$/u, "")].filter((s) => s.length >= 2);
  }));
  const hits = choices.filter(({ answer, text }) => (branch.includes(text) || text.includes(branch))
    && names.some((name) => branch.includes(name) && text.includes(name))
    && (answer.when ?? []).every((term) => branch.includes(quoteStream(term))));
  if (hits.length !== 1) return position;
  const { question, answer } = hits[0];
  return withQuestion(position, question, answer.when ?? []);
}

function withQuestion(position, question, requiredPremises) {
  const { line, quote, signs, when = [], diseases = [] } = question;
  return { ...position, part: "识证", signs: unique([...position.signs, ...signs]),
    when: unique([...position.when, ...requiredPremises, ...when]),
    ...(diseases.length ? { dz: unique([...(position.dz ?? []), ...diseases]) } : {}),
    question: { line, quote, signs, when, dz: diseases, requiredPremises },
    says: `问句原文（第${line}行）「${quote}」；答句：${position.says}` };
}
