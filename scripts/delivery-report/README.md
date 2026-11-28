# 标准模拟病例的离线交付复核

对外交付的 Word 和 PDF 在 `artifacts/r1085-final/`。100 例均沿用甲方确认的《中医辅助诊疗系统-完整病历测试样张-5例》的栏目和样式，每例含输入病历、14 栏系统输出及独页空白评审表。编辑用的对照材料保存在下述复核目录。

复核稿、PDF 和逐例核对表保存在 `artifacts/r1085-delivery/`。Excel 的“逐栏原文对照”保留每例 14 栏的实测原文、订正后文案和依据。“逐例结论”列出整方处置，“制剂说明书”列出各品规的处置。

## 核对已交付文件

在仓库根目录运行。需要 Python 3、lxml、openpyxl 和 Poppler 的 pdftotext。`archive` 指向有 `d001.r1.json` 至 `d100.r1.json` 的原始回包目录，`original` 指向该批次订正前的 Word。

```bash
delivery=artifacts/r1085-delivery
archive=/path/to/archived-responses
original=/path/to/original.docx
report_work=$(mktemp -d)
python3 scripts/delivery-report/verify.py "$archive" "$original" \
  "$delivery"/*.docx "$delivery"/*.xlsx "$delivery"/*.pdf \
  --export-decisions "$report_work/decisions.json"
```

校验涵盖每份回包的 SHA-256、原始病例输入、空白评审栏、逐栏订正索引、稿件指纹、PDF 页码、红旗、撤方及待核药量。导出的决定与各份原始回包的字节匹配。

## 用规则重放回包

仓库根依赖安装后，再安装本地 Word 渲染器的依赖。生成目标使用新文件名。

```bash
npm ci --prefix scripts/delivery-report
node scripts/delivery-report/render.mjs "$archive" \
  "$report_work/规则重放待复核稿.docx" "$report_work/decisions.json"
python3 scripts/delivery-report/verify.py "$archive" "$original" \
  "$delivery"/*.docx "$delivery"/*.xlsx "$delivery"/*.pdf \
  --draft "$report_work/规则重放待复核稿.docx"
```

重放稿按当前规则整理煎服顺序、去重、说明书用量、药师待核提示、食疗卡和病历中的否定范围。带入复核决定时，已撤回的整方及制剂同步撤下，整方撤回后的注意事项和随访沿用已核对文字。新批次可省略决定文件，得到初审用稿。涉及辨诊、方证匹配及其他逐例判断的订正以配套复核稿和核对表为准。

## 重建 100 例诊疗报告

`r1085-final-copy.json` 保存本批次定稿措辞及复核稿摘要。将 `template` 指向甲方提供的原始 5 例 Word。排版脚本校验样张指纹，从中复用表格、标题、字体、页眉页脚和评审表。Word 保留微软雅黑字体设置。在 Linux 上导出 PDF 时，随附的字体配置在缺少微软雅黑时使用 Noto Sans CJK SC。

```bash
report_work=$(mktemp -d)
template=/path/to/中医辅助诊疗系统-完整病历测试样张-5例.docx
report_doc="$report_work/中医辅助诊疗系统-100例标准模拟病例诊疗报告.docx"
python3 scripts/delivery-report/format_r1085_sample.py "$template" artifacts/r1085-delivery/*.docx "$report_doc"
FONTCONFIG_FILE="$PWD/scripts/delivery-report/fonts.conf" libreoffice --headless \
  "-env:UserInstallation=file://$report_work/lo-profile" \
  --convert-to pdf:writer_pdf_Export --outdir "$report_work" "$report_doc"
python3 scripts/delivery-report/verify_r1085_sample.py "$template" artifacts/r1085-delivery/*.docx \
  "$report_doc" "${report_doc%.docx}.pdf"
```
