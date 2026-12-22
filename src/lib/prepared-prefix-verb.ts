/**
 * 「制半夏」里的「制」是动词（制约）而不是炮制字头：「并制半夏之毒」「以制附子之燥」「生姜和胃制半夏南星之毒」「兼制青皮辛散之性」。
 * 方义改写药名的两处（按药味表对齐、按交付饮片名改写）共用这一条（第一一四轮盲评：「制半夏」照饮片名换成「姜半夏」，写成「生姜和胃姜半夏南星之毒」）。
 */
export function preparedPrefixIsVerb(token: string, before: string, after: string): boolean {
  if (!token.startsWith("制")) return false;
  return /^[之毒燥寒热烈腻性]/u.test(after) || /^[\u4e00-\u9fff、]{1,8}之[毒燥寒热烈腻性峻猛偏]/u.test(after) || /[兼并以佐又能可而且反]$/u.test(before);
}
