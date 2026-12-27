/** PDF 在设备上按页提取。扫描页不伪造成空白知识点，页码保留给出处定位。 */
export async function extractPdf(file: File): Promise<string> {
  const pdf = await import("pdfjs-dist");
  const base = process.env.NEXT_PUBLIC_BASE_PATH?.trim() || "";
  pdf.GlobalWorkerOptions.workerSrc = base + "/pdf.worker.min.mjs";
  const task = pdf.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    useWasm: false,
    useWorkerFetch: false,
  });
  try {
    const doc = await task.promise;
    if (doc.numPages > 400) throw new Error("请拆分为每份不超过 400 页的 PDF");
    const sections: string[] = [];
    let size = 0;
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      const { items } = await page.getTextContent();
      const text = items.map(item => "str" in item
        ? item.str + (item.hasEOL ? "\n" : "") : "").join("").trim();
      page.cleanup();
      if (!text) continue;
      const section = "## 第 " + number + " 页\n\n" + text;
      size += new TextEncoder().encode(section).length + 2;
      if (size > 2_000_000) throw new Error("提取文字超过 2 MB，请分卷导入");
      sections.push(section);
    }
    if (!sections.length) throw new Error("没有可提取的文字，扫描件请先进行 OCR 识别");
    return sections.join("\n\n");
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException")
      throw new Error("请先解锁 PDF 再导入");
    throw error;
  } finally {
    await task.destroy();
  }
}
