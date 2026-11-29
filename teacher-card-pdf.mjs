import { PDFDocument, PageSizes } from "pdf-lib";

export async function writeTeacherCardPdf(cards) {
  const document = await PDFDocument.create();
  document.setTitle("UIPS Speaks Teacher Sign-In Cards");
  const [pageWidth, pageHeight] = PageSizes.A4;
  const width = 430;
  const gap = 12;
  const margin = 28;
  let page;
  let top = 0;
  for (const card of cards) {
    const image = await document.embedPng(card);
    const height = width * image.height / image.width;
    if (!page || top - height < margin) {
      page = document.addPage(PageSizes.A4);
      top = pageHeight - margin;
    }
    page.drawImage(image, { x: (pageWidth - width) / 2, y: top - height, width, height });
    top -= height + gap;
  }
  return document.save();
}
