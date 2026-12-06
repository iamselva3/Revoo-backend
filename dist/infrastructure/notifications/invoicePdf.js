"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateBuybackInvoicePdf = generateBuybackInvoicePdf;
const pdf_lib_1 = require("pdf-lib");
const toWinAnsi = (text) => String(text || '')
    .replace(/\u20B9/g, 'Rs. ')
    .replace(/\u2212/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\xFF\n\r]/g, ' ')
    .trim();
const formatInr = (amount) => {
    const num = Math.round(Number(amount) || 0);
    return `Rs. ${num.toLocaleString('en-IN')}`;
};
const formatDate = (d) => d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
});
const wrapText = (text, font, fontSize, maxWidth) => {
    const lines = [];
    for (const rawLine of toWinAnsi(text).split(/\r?\n/)) {
        const words = rawLine.trim().split(/\s+/).filter(Boolean);
        if (words.length === 0)
            continue;
        let current = words[0];
        for (let i = 1; i < words.length; i++) {
            const candidate = `${current} ${words[i]}`;
            if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
                current = candidate;
            }
            else {
                lines.push(current);
                current = words[i];
            }
        }
        lines.push(current);
    }
    return lines;
};
/**
 * Generates an official A4 Genie Device Purchase & Collection Invoice PDF buffer
 * ready to attach to customer confirmation and payout emails.
 */
async function generateBuybackInvoicePdf(input) {
    const pdfDoc = await pdf_lib_1.PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]); // A4
    const fontRegular = await pdfDoc.embedFont(pdf_lib_1.StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(pdf_lib_1.StandardFonts.HelveticaBold);
    const margin = 45;
    const pageWidth = page.getWidth() - margin * 2;
    const issued = input.issuedAt || new Date();
    const inkDark = (0, pdf_lib_1.rgb)(0.06, 0.09, 0.16);
    const inkMuted = (0, pdf_lib_1.rgb)(0.28, 0.33, 0.41);
    const inkLight = (0, pdf_lib_1.rgb)(0.45, 0.5, 0.58);
    const borderColor = (0, pdf_lib_1.rgb)(0.82, 0.85, 0.89);
    const redInk = (0, pdf_lib_1.rgb)(0.72, 0.11, 0.11);
    const greenInk = (0, pdf_lib_1.rgb)(0.02, 0.42, 0.27);
    let y = page.getHeight() - 52;
    // Header brand + invoice metadata
    page.drawText('GENIE', { x: margin, y, size: 22, font: fontBold, color: inkDark });
    page.drawText('Device Purchase & Collection Invoice', {
        x: margin,
        y: y - 18,
        size: 10,
        font: fontRegular,
        color: inkMuted,
    });
    const drawRight = (text, topY, size, bold = false, color = inkDark) => {
        const clean = toWinAnsi(text);
        const f = bold ? fontBold : fontRegular;
        const w = f.widthOfTextAtSize(clean, size);
        page.drawText(clean, { x: margin + pageWidth - w, y: topY, size, font: f, color });
    };
    drawRight(input.invoiceNumber, y + 4, 12, true, inkDark);
    drawRight(`Booking Ref: ${input.requestNumber}`, y - 12, 9, false, inkMuted);
    drawRight(`Issued: ${formatDate(issued)}`, y - 24, 9, false, inkMuted);
    y -= 36;
    page.drawLine({
        start: { x: margin, y },
        end: { x: margin + pageWidth, y },
        thickness: 1,
        color: borderColor,
    });
    y -= 22;
    // Two-column Seller & Collection Details
    const colWidth = (pageWidth - 24) / 2;
    const rx = margin + colWidth + 24;
    page.drawText('SELLER DETAILS', { x: margin, y, size: 8.5, font: fontBold, color: inkLight });
    page.drawText('COLLECTION & PAYOUT', { x: rx, y, size: 8.5, font: fontBold, color: inkLight });
    y -= 15;
    let ly = y;
    for (const line of wrapText(input.customerName || 'Valued Customer', fontBold, 11, colWidth)) {
        page.drawText(line, { x: margin, y: ly, size: 11, font: fontBold, color: inkDark });
        ly -= 14;
    }
    const leftLines = [
        input.customerPhone ? `Phone: ${input.customerPhone}` : '',
        input.customerEmail ? `Email: ${input.customerEmail}` : '',
        input.pickupAddress || '',
    ].filter(Boolean);
    for (const item of leftLines) {
        for (const line of wrapText(item, fontRegular, 9.5, colWidth)) {
            page.drawText(line, { x: margin, y: ly, size: 9.5, font: fontRegular, color: inkMuted });
            ly -= 13;
        }
    }
    let ry = y;
    const rightLines = [
        input.partnerLabel ? `Collected By: ${input.partnerLabel}` : '',
        input.imei ? `IMEI / Serial: ${input.imei}` : '',
        input.payoutSummary ? `Payout Mode: ${input.payoutSummary}` : '',
        input.paymentReference ? `Payment Ref: ${input.paymentReference}` : '',
    ].filter(Boolean);
    for (const item of rightLines) {
        for (const line of wrapText(item, fontRegular, 9.5, colWidth)) {
            page.drawText(line, { x: rx, y: ry, size: 9.5, font: fontRegular, color: inkMuted });
            ry -= 13;
        }
    }
    y = Math.min(ly, ry) - 18;
    // Table header
    page.drawRectangle({ x: margin, y: y - 16, width: pageWidth, height: 22, color: (0, pdf_lib_1.rgb)(0.95, 0.96, 0.98) });
    page.drawText('DESCRIPTION', { x: margin + 10, y: y - 9, size: 8.5, font: fontBold, color: inkMuted });
    drawRight('AMOUNT', y - 9, 8.5, true, inkMuted);
    y -= 32;
    const drawRow = (label, amountText, bold = false, color = inkDark) => {
        const f = bold ? fontBold : fontRegular;
        const wrapped = wrapText(label, f, 10, pageWidth - 150);
        const startY = y;
        for (const line of wrapped) {
            page.drawText(line, { x: margin + 10, y, size: 10, font: f, color });
            y -= 13;
        }
        drawRight(amountText, startY, 10, bold, color);
        y -= 4;
        page.drawLine({
            start: { x: margin, y },
            end: { x: margin + pageWidth, y },
            thickness: 0.5,
            color: (0, pdf_lib_1.rgb)(0.9, 0.92, 0.94),
        });
        y -= 14;
    };
    const hasQuoted = typeof input.quotedAmount === 'number' && input.quotedAmount > 0;
    drawRow(`${input.deviceLabel}${hasQuoted ? ' (Initial Quote)' : ''}`, formatInr(hasQuoted ? input.quotedAmount : input.finalAmount), true);
    if (Array.isArray(input.changes) && input.changes.length > 0) {
        for (const line of input.changes) {
            const diff = Number(line.difference) || 0;
            const formatted = diff < 0 ? `- ${formatInr(-diff)}` : `+ ${formatInr(diff)}`;
            drawRow(line.component, formatted, false, diff < 0 ? redInk : greenInk);
        }
    }
    // Final payout total band
    y -= 4;
    page.drawRectangle({ x: margin, y: y - 22, width: pageWidth, height: 32, color: (0, pdf_lib_1.rgb)(0.93, 0.99, 0.96) });
    page.drawText('FINALIZED PAYOUT AMOUNT', { x: margin + 10, y: y - 10, size: 10.5, font: fontBold, color: greenInk });
    drawRight(formatInr(input.finalAmount), y - 11, 12.5, true, greenInk);
    y -= 48;
    // Footer message
    for (const line of wrapText('Thank you for selling your device with Genie! This document serves as your official purchase and collection receipt.', fontRegular, 9.5, pageWidth)) {
        page.drawText(line, { x: margin, y, size: 9.5, font: fontRegular, color: inkMuted });
        y -= 13;
    }
    y -= 4;
    page.drawText('Need assistance? Contact Genie Support at genietnsupportteam@gmail.com  |  https://genietn.in', {
        x: margin,
        y,
        size: 8.5,
        font: fontRegular,
        color: inkLight,
    });
    const bytes = await pdfDoc.save();
    return Buffer.from(bytes);
}
//# sourceMappingURL=invoicePdf.js.map