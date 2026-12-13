# 每日审查与长期留存

2026-12-13 起按业主要求，日常甲方请求、响应、阶段结果、访问日志、容器日志、审查输出和历史副本只在正式机 `/data/tcm-cdss/retention/daily-review` 留存。开发机不再定时拉取。不要将这些文件写入仓库、测试机、终端日志或第三方存储。

## 查阅

在正式机访问下列相对目录。北京时间日期用八位数字表示。

| 内容 | 位置 |
| --- | --- |
| 两台主机的当天请求和响应、阶段结果 | `live/{official,old}/{requests,stages}/YYYYMMDD.ndjson.gz` |
| 访问日志 | `live/{official,old}/nginx/` |
| 腾讯机应用容器日志 | `live/old/logs/` |
| 当天扫描报告、输入输出和数量 | `review/YYYYMMDD/current/{official,old}/report.md`、同级 `out/` 和 `current/counts.json` |
| 移交前的留存、旧审查、历史日志 | `archive/runlogs/` 和 `archive/telemetry-archive/` |

正式机原来的容器日志、密文和审计备份继续由 `tcm-cdss-retention.timer` 处理。独立的百例原件和历史回执归档仍在 `/data/tcm-cdss/backup/baseline/retained-20261213`。现有服务自己的在线数据目录不属于工作站副本。

## 运行与故障

- 每天北京时间 11:17 由 `tcm-cdss-review-daily.timer` 启动双机采集和审查。每逢双数整点后 13 分钟，`tcm-cdss-review-logs.timer` 独立保留腾讯机日志。服务模板为 `tcm-cdss-review@.service`。两种任务共用一把锁。
- 腾讯机通过已限定来源的只读导出命令支持 `review-requests`、`review-stages`、`review-nginx`、`review-logs`。每个命令只接受一个十位秒级时间戳，执行预装的 `export-source.py`。加密配置只在所属的业务容器里使用，程序不向另一台机器发送凭据。日志和病例直接从源主机流入正式机。
- 腾讯机继续排除自测医院的请求。正式机保留全部租户，含测试流量。统计按来源和租户隔离，不能把总数直接当成甲方独立患者数。按请求日期配对次日凌晨响应。失败、中断、无结构化结论和未配对的请求单列。扫描命中需要复核。
- 用 `systemctl show tcm-cdss-review@daily.service -p Result -p ExecMainStatus` 查看状态。运行失败时查看该服务日志中的来源、数据种类和错误类型。在正式机修复后用 `systemctl start tcm-cdss-review@daily.service` 重跑。采集保留半小时重叠窗口，按完整记录去重。扫描覆盖不符、脚本校验失败或归档解密不完整时作业失败，审查断点不前移。
- 两个扫描器 `ledger-scan.py`、`classscan.py` 的 SHA-256 固定在 `review.py`。它们与 `request-archive-export.mjs`、`stage-export.mjs`、`retain.py`、`review.py`、`export-source.py` 均位于正式机的 `bin/`。不依赖开发机挂载。审查流程只做离线扫描，不请求模型。
- 历史归档按原相对路径逐文件校验 SHA-256 后才启用 `history-verified`。校验前审查只读新采集的数据。历史报告保留在 `archive/`。重新审查某天可在正式机上述目录执行 `python3 -I bin/review.py YYYYMMDD`。扫描全部成功后才替换 `current` 指针。
- 仓库内的 `python3 -I -B scripts/retention/test_retention.py` 仅使用合成数据。测试覆盖跨日、租户与主机隔离、日志轮转、响应截断、解密和计数失败以及发布原子性。
