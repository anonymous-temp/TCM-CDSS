/**
 * 作答后的事实只读新增问答（第一一五轮，CDSS_FACTS_ANSWER_DELTA），缺省关。只有明写 on 才开：这一步动到安全筛查的输入，
 * 写错的取值一律当关。事实层运行时与阶段结果指纹都读这里——开关不同，后面各阶段读到的事实就可能不同，两边的结果不互相回放。
 */
export function clinicalFactsAnswerDeltaEnabled(): boolean {
  return process.env.CDSS_FACTS_ANSWER_DELTA?.trim().toLowerCase() === "on";
}
