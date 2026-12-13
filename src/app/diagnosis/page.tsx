import { pipelineMode } from "@/lib/pipeline-policy";
import DiagnosisClient from "./DiagnosisClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default function DiagnosisPage() {
  // 按请求读取服务端口径，便于同一镜像运行时切换。浏览器只用它展示，不回传为授权依据。
  return (
    <>
      <span id="cdss-render-policy" hidden data-pipeline={pipelineMode()} />
      <DiagnosisClient />
    </>
  );
}
