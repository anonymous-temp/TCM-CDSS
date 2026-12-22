/**
 * 「生姜制半夏之毒」「生姜和胃制半夏南星之毒」里的「制」是动词（制约），不是炮制字头：后面写着制约它的什么性质（之毒、之燥、之性…）才算。
 * 「以制半夏燥湿化痰」「佐制远志安神」说的就是饮片，照常改写。方义改写药名的两处（按药味表对齐、按交付饮片名改写）共用这一条
 *（第一一四轮盲评：「制半夏」照饮片名换成「姜半夏」，写成「生姜和胃姜半夏南星之毒」）。
 */
export function preparedPrefixIsVerb(token: string, after: string): boolean {
  return token.startsWith("制") && (after.startsWith("毒") || /^(?:[\u4e00-\u9fff、]{1,8})?之[毒燥寒热烈腻性峻猛偏](?![湿痰])/u.test(after));
}
