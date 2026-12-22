import generalFormulas from "../data/tcm-general-formulas.source.json" with { type: "json" };

/**
 * 没有锁定成方的病例用什么作底（第一一〇轮，2026-12-17）。
 *
 * 甲方真实流量 303 份里 139 份交付成自拟方，盲评配伍、选方的错大半在这里：头痛、腹痛、耳鸣、声嘶、鼻部不适，开出来都是
 * 香附、佛手、枳壳、陈皮、木香叠四五味，主症反而没有药管。根子是开方规则自己打架：证候没分寒热虚实时治法只剩「理气」，
 * 规则又要求自拟方 8–14 味、每味药都与已定治法同向，模型只能拿同一类药凑数。
 *
 * 这里给两样东西：一是历代方书、教材写明通治本病的平和方（止嗽散、芍药甘草汤、蠲痹汤…，原文逐条核过）作底方；
 * 二是把组方次序说清楚——先让主症有药管，再照顾病历已记录的其他表现，同类药不超过三味。选哪首、加减什么仍由模型按本例定，
 * 服务端不按这段删药。开关：CDSS_M04_GENERAL_FORMULA_BASE=false。
 */
type GeneralFormula = { formula: string; book: string; diseases: string[]; herbs: string[]; quote: string; boundary: Array<{ quote: string }>; use: string };

const FORMULAS = (generalFormulas as { formulas: GeneralFormula[] }).formulas;
const baseDiseaseName = (name: string) => name.normalize("NFKC").replace(/\(.*?\)/gu, "").trim();

export function generalFormulaBaseEnabled(): boolean {
  return process.env.CDSS_M04_GENERAL_FORMULA_BASE !== "false";
}

/** 本病的通治方（按病名，去掉分型括注）。 */
export function generalFormulasForDisease(diseaseName: string): GeneralFormula[] {
  const disease = baseDiseaseName(diseaseName);
  return disease ? FORMULAS.filter((row) => row.diseases.includes(disease)) : [];
}

/** 证名写明了寒热、虚或湿热火燥的，通治方未必合适，只给组方次序。 */
const DIRECTED_SYNDROME = /[虚寒热火燥毒瘀]/u;
/** 证名写明了病机（含痰、湿、食）的，君药对着病机；没写明的（气机不畅一类）君药从管主症的药里出。 */
const MECHANISM_NAMED = /[虚寒热火燥毒瘀痰湿食亏弱衰脱]|不足/u;

/**
 * 证名有没有写明病机（虚实寒热、痰湿食瘀）。「肺气上逆证」「脾胃不和证」「气滞证」只说了哪里功能失常，没有说为什么。
 * 组方次序与「按证名反查锁方」（tcm-formula-indications.ts）共用这一个判断：没写明病机的证名底下什么病机都可能有，拿它去目录里
 * 找方，找到的只是同名——甲方真实流量 461 份里 19 份咳嗽·肺气上逆证被锁成治肺胀郁热的越婢加半夏汤，2 岁与高血压患者也在内
 *（第一一四轮，2026-12-22）。
 */
export function syndromeStatesMechanism(syndromeName: string): boolean {
  return MECHANISM_NAMED.test(syndromeName);
}

/**
 * 开方提示词的组方次序段，只用在没有锁定方、教材也没有代表方可承接的病例。证名没有带出寒热虚实时附上本病的通治方作底方；
 * 没有通治方的病只给组方次序。
 */
export function generalFormulaBaseContext(
  diseaseName: string,
  syndromeName: string,
  input: { herbCountPreference?: string } = {},
): string {
  const usable = DIRECTED_SYNDROME.test(syndromeName) ? [] : generalFormulasForDisease(diseaseName);
  const count = input.herbCountPreference
    ? "味数按【饮片味数】：靠多照顾几个已记录的表现、配健脾和中或缓急调和的平和药来够数，不靠叠加同一类药。"
    : "全方 6–10 味，够用就停。";
  return [
    "【没有锁定成方时怎样组方（本段优先于前文「自拟复方」的味数和「每味须与已定治法同向」两条）】",
    `${DIRECTED_SYNDROME.test(syndromeName) ? "本例没有可以锁定的成方" : "本例的证候只定了病位与功能失常，没有可以锁定的成方"}。按下面的次序组方：`,
    ...(usable.length > 0 ? [
      "一、选底方。下面是方书、教材写明通治本病、药性平和的方：",
      ...usable.map((row) => `- ${row.formula}（${row.book}「${row.quote}」）：${row.herbs.join("、")}。${row.use}${row.boundary.length > 0 ? `原书的变通：${row.boundary.map((item) => `「${item.quote}」`).join("")}` : ""}`),
      "挑一首与本例主诉最贴合、又没有碰到它不宜情形的作底方，保留它的大部分药味，与本例无关的去掉；candidate.name 写「底方名加减」，方义写明以它为底方和增减的理由。都不贴合时写「本例辨证组方」，从第二步做起。",
    ] : ["一、没有合适的通治方作底，candidate.name 写「本例辨证组方」。"]),
    `二、${syndromeStatesMechanism(syndromeName) ? "君药对着已定证候的主要病机；主诉的主症另有药直接管，放在臣佐位" : "先让主诉的主症有药直接管，君药就从这一步里出"}：鼻病要有通鼻窍的药，咽喉病要有利咽的药，眼病要有明目的药，耳病要有通耳窍的药，疼痛要有对应部位的止痛药，皮肤病要有止痒或祛风的药。`,
    "三、再看病历已经记录的其他表现，每个没人管的表现加一味；没有记录的不加。",
    `四、${count}同一类药（理气、活血、止咳、祛湿各算一类）不超过三味；缓急、健脾、养血、调和的药可以用来配合，不必逐字对上总治法，但不得改变寒热补泻的方向。`,
  ].join("\n");
}
