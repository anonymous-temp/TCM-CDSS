/**
 * 提示词字节钉子用：钉子立下之后经实测登记加进来的固定文字，先去掉再算摘要。旧摘要因此仍能证明「除登记的这几句外逐字未变」，
 * 不必每加一句就重钉一遍、把以前的保证一起丢掉。只认与数据文件逐字相同的文字：数据改了这里跟着走，别处多出的字照样红。
 */
import { readFileSync } from "node:fs";
const policy = JSON.parse(readFileSync(new URL("../../src/data/tcm-syndrome-name-policy.source.json", import.meta.url), "utf8")).diseaseNeutralPolicy;
/** 第一一四轮：感冒、咳嗽那一行末尾的外感规范名指引（盲评 99 份 60:22:17）。 */
export const EXTERIOR_NAME_GUIDANCE = Object.values(policy).flatMap((item) => item?.undifferentiated ? [`｜${item.undifferentiated.guidance}`] : []);
export const withoutRegisteredPromptAdditions = (prompt) => EXTERIOR_NAME_GUIDANCE.reduce((text, added) => text.split(added).join(""), prompt);
