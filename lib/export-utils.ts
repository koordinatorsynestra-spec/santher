'use client';

import { SANTER_BRAND_MARK_PNG_DATA_URI } from '@/components/brand-mark';
import {
  formatIDR,
  formatUSD,
  safeUSD,
  type DocSectionSpec,
  type ExecutiveHeroCard,
  type ExecutiveRosterBlock,
  type ExecutiveSlideSpec,
  type ExecutiveTableSpec,
} from '@/lib/executive-report-engine';

export type { DocSectionSpec, ExecutiveSlideSpec };

export function sanitizeExportFilename(prefix: string): string {
  return prefix
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'santer-workspace-report';
}

export function escapeHtmlText(text: string | number): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

// ============================================================================
// CSV & WORD (.DOC) EXECUTIVE DOCUMENT EXPORTERS
// ============================================================================

export function exportExecutiveDataToCsv(
  csvRows: ReadonlyArray<Record<string, string | number>>,
  fileNamePrefix: string
): void {
  const sanitized = sanitizeExportFilename(fileNamePrefix);
  if (csvRows.length === 0) {
    const emptyBlob = new Blob(['\uFEFFNo Data\r\n'], {
      type: 'text/csv;charset=utf-8;',
    });
    triggerBlobDownload(emptyBlob, `${sanitized}.csv`);
    return;
  }

  const headers = Array.from(
    csvRows.reduce((set, row) => {
      Object.keys(row).forEach((k) => set.add(k));
      return set;
    }, new Set<string>())
  );

  const headerLine = headers.map((h) => escapeCsvCell(h)).join(',');
  const dataLines = csvRows.map((row) =>
    headers.map((h) => escapeCsvCell(row[h] ?? '')).join(',')
  );

  const csvContent = `\uFEFF${[headerLine, ...dataLines].join('\r\n')}\r\n`;
  const blob = new Blob([csvContent], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerBlobDownload(blob, `${sanitized}.csv`);
}

export function exportExecutiveReportToDoc(params: {
  docTitle: string;
  docSubtitle?: string;
  docSections: readonly DocSectionSpec[];
  fileNamePrefix: string;
}): void {
  const sanitized = sanitizeExportFilename(params.fileNamePrefix);

  const sectionsHtml = params.docSections
    .map((section, idx) => {
      const metricsHtml =
        section.metrics && section.metrics.length > 0
          ? `<table style="width:100%;border-collapse:separate;border-spacing:8px;margin:0 -8px 14px -8px;">
              <tbody>
                <tr>
                  ${section.metrics
                    .map(
                      (m) => `<td style="border:1px solid #cbd5e1;background:#f8fafc;border-top:3px solid #2563eb;padding:10px 12px;vertical-align:top;">
                        <div style="font-size:8.5pt;color:#475569;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:4px;">${escapeHtmlText(
                          m.label
                        )}</div>
                        <div style="font-size:12pt;font-weight:700;color:#0f172a;">${escapeHtmlText(
                          m.value
                        )}</div>
                      </td>`
                    )
                    .join('')}
                </tr>
              </tbody>
            </table>`
          : '';

      const tableHtml =
        section.tableHeaders &&
        section.tableRows &&
        section.tableHeaders.length > 0
          ? `<table style="width:100%;border-collapse:collapse;margin-bottom:16px;font-size:9.5pt;">
              <thead>
                <tr>
                  ${section.tableHeaders
                    .map(
                      (th) =>
                        `<th style="border:1px solid #cbd5e1;padding:7px 9px;background:#0f172a;color:#ffffff;text-align:left;font-size:8.5pt;text-transform:uppercase;letter-spacing:0.03em;">${escapeHtmlText(
                          th
                        )}</th>`
                    )
                    .join('')}
                </tr>
              </thead>
              <tbody>
                ${section.tableRows
                  .map((row, rIdx) => {
                    const firstCell = String(row[0] ?? '') + ' ' + String(row[1] ?? '');
                    const isTotalRow = /total/i.test(firstCell);
                    const rowBg = isTotalRow
                      ? '#eff6ff'
                      : rIdx % 2 === 1
                        ? '#f8fafc'
                        : '#ffffff';
                    const weight = isTotalRow ? '700' : '400';
                    const color = isTotalRow ? '#1e3a8a' : '#0f172a';
                    return `<tr style="background:${rowBg};font-weight:${weight};color:${color};">
                      ${row
                        .map((cell) => {
                          const s = String(cell ?? '');
                          const isNumeric = /^([+\-−]?\$|Rp\s|\d+([.,]\d+)?%?$)/.test(
                            s.trim()
                          );
                          return `<td style="border:1px solid #e2e8f0;padding:6px 9px;text-align:${
                            isNumeric ? 'right' : 'left'
                          };">${escapeHtmlText(cell)}</td>`;
                        })
                        .join('')}
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>`
          : '';

      const notesHtml =
        section.notes && section.notes.length > 0
          ? `<div style="border-left:4px solid #3b28ff;background:#f1f5f9;padding:10px 14px;margin:8px 0 14px 0;">
              <div style="font-size:8.5pt;font-weight:700;color:#1e3a8a;text-transform:uppercase;margin-bottom:4px;">Coordinator Notes &amp; Highlights</div>
              <ul style="margin:0;padding-left:16px;color:#334155;font-size:9.5pt;">
                ${section.notes
                  .map((n) => `<li style="margin-bottom:3px;">${escapeHtmlText(n)}</li>`)
                  .join('')}
              </ul>
            </div>`
          : '';

      const pageBreak =
        idx > 0 && params.docSections.length > 2 && idx % 2 === 0
          ? 'page-break-before:always;'
          : '';

      return `<div style="margin-bottom:22px;${pageBreak}">
        <h2 style="font-size:12.5pt;font-weight:700;margin:14px 0 10px 0;padding-bottom:5px;border-bottom:2px solid #2563eb;color:#0f172a;">${escapeHtmlText(
          section.heading
        )}</h2>
        ${metricsHtml}
        ${tableHtml}
        ${notesHtml}
      </div>`;
    })
    .join('');

  const htmlDoc = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtmlText(params.docTitle)}</title>
  <style>
    @page Section1 {
      size: 11in 8.5in;
      mso-page-orientation: landscape;
      margin: 0.55in 0.55in 0.55in 0.55in;
    }
    div.Section1 { page: Section1; }
    body { font-family: 'Segoe UI', Arial, Helvetica, sans-serif; color: #1f1b24; background: #ffffff; font-size: 10pt; line-height: 1.45; }
  </style>
</head>
<body>
  <div class="Section1">
    <div style="background:#2A1F2D;color:#ffffff;padding:18px 22px;margin-bottom:18px;border-bottom:4px solid #845E7D;border-radius:10px;">
      <div style="font-size:8.5pt;letter-spacing:0.12em;text-transform:uppercase;color:#DFC5DB;font-weight:700;margin-bottom:4px;">SANTER WORKSPACE · LAPORAN BULANAN</div>
      <h1 style="font-size:17pt;margin:0 0 4px 0;color:#ffffff;">${escapeHtmlText(
        params.docTitle
      )}</h1>
      ${
        params.docSubtitle
          ? `<p style="font-size:9.5pt;color:#E7D4E3;margin:0;">${escapeHtmlText(
              params.docSubtitle
            )}</p>`
          : ''
      }
    </div>
    ${sectionsHtml}
  </div>
</body>
</html>`;

  const blob = new Blob(['\uFEFF', htmlDoc], {
    type: 'application/msword;charset=utf-8',
  });
  triggerBlobDownload(blob, `${sanitized}.doc`);
}

// ============================================================================
// OFFSCREEN 1600x900 (16:9) BENTO EXECUTIVE PITCH DECK SLIDE RENDERER
// ============================================================================

function renderSparkBarsHtml(
  sparkBars: ReadonlyArray<{
    label: string;
    value: number;
    displayValue: string;
    highlight?: boolean;
  }>,
  isDarkCard: boolean
): string {
  const maxVal = Math.max(1, ...sparkBars.map((b) => b.value));
  const bars = sparkBars
    .map((b) => {
      const hPct = Math.max(18, Math.round((b.value / maxVal) * 44));
      const barBg = isDarkCard
        ? b.highlight
          ? '#D9F99D'
          : 'rgba(255,255,255,0.45)'
        : b.highlight
          ? '#3B28FF'
          : '#CBD5E1';
      const textCol = isDarkCard
        ? b.highlight
          ? '#D9F99D'
          : 'rgba(255,255,255,0.85)'
        : b.highlight
          ? '#2563EB'
          : '#475569';
      return `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:3px;">
        <div style="font-size:10px;font-weight:700;color:${textCol};white-space:nowrap;">${escapeHtmlText(
          b.displayValue
        )}</div>
        <div style="width:100%;height:46px;display:flex;align-items:flex-end;justify-content:center;">
          <div style="width:72%;height:${hPct}px;border-radius:4px 4px 2px 2px;background:${barBg};"></div>
        </div>
        <div style="font-size:9.5px;font-weight:600;color:${
          isDarkCard ? 'rgba(255,255,255,0.72)' : '#64748B'
        };">${escapeHtmlText(b.label)}</div>
      </div>`;
    })
    .join('');

  return `<div style="margin-top:12px;padding-top:10px;border-top:1px solid ${
    isDarkCard ? 'rgba(255,255,255,0.18)' : '#E2E8F0'
  };display:flex;align-items:flex-end;gap:8px;">${bars}</div>`;
}

function renderHeroCardHtml(card: ExecutiveHeroCard): string {
  let cardStyle =
    'background:#FFFFFF;border:1px solid #E2E8F0;color:#0F172A;';
  let labelColor = '#64748B';
  let subColor = '#475569';
  let badgeStyle =
    'background:#F1F5F9;color:#334155;border:1px solid #E2E8F0;';
  let isDarkCard = false;

  if (card.variant === 'royal') {
    cardStyle =
      'background:linear-gradient(135deg,#3B28FF 0%,#2563EB 100%);border:none;color:#FFFFFF;box-shadow:0 14px 30px -10px rgba(37,99,235,0.4);';
    labelColor = 'rgba(255,255,255,0.8)';
    subColor = 'rgba(255,255,255,0.9)';
    badgeStyle =
      'background:#D9F99D;color:#1A2E05;border:none;font-weight:700;';
    isDarkCard = true;
  } else if (card.variant === 'blue') {
    cardStyle =
      'background:linear-gradient(135deg,#2563EB 0%,#1D4ED8 100%);border:none;color:#FFFFFF;';
    labelColor = 'rgba(255,255,255,0.82)';
    subColor = 'rgba(255,255,255,0.9)';
    badgeStyle = 'background:rgba(255,255,255,0.18);color:#FFFFFF;border:none;';
    isDarkCard = true;
  } else if (card.variant === 'lime') {
    cardStyle =
      'background:#F7FEE7;border:1px solid #BEF264;color:#1A2E05;';
    labelColor = '#3F6212';
    subColor = '#365314';
    badgeStyle = 'background:#D9F99D;color:#1A2E05;border:1px solid #A3E635;';
  } else if (card.variant === 'emerald') {
    cardStyle =
      'background:#ECFDF5;border:1px solid #A7F3D0;color:#064E3B;';
    labelColor = '#047857';
    subColor = '#065F46';
    badgeStyle = 'background:#10B981;color:#FFFFFF;border:none;';
  }

  return `<div style="${cardStyle}border-radius:16px;padding:16px 20px;display:flex;flex-direction:column;justify-content:space-between;min-width:0;">
    <div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <span style="font-size:11.5px;font-weight:600;color:${labelColor};text-transform:uppercase;letter-spacing:0.04em;">${escapeHtmlText(
          card.label
        )}</span>
        ${
          card.badge
            ? `<span style="${badgeStyle}border-radius:999px;padding:2px 9px;font-size:10.5px;font-weight:700;white-space:nowrap;">${escapeHtmlText(
                card.badge
              )}</span>`
            : ''
        }
      </div>
      <div style="margin-top:8px;font-size:26px;font-weight:800;letter-spacing:-0.02em;line-height:1.15;font-variant-numeric:tabular-nums;">${escapeHtmlText(
        card.value
      )}</div>
      ${
        card.subValue
          ? `<div style="margin-top:5px;font-size:11.5px;font-weight:500;color:${subColor};font-variant-numeric:tabular-nums;">${escapeHtmlText(
              card.subValue
            )}</div>`
          : ''
      }
    </div>
    ${card.sparkBars && card.sparkBars.length > 0 ? renderSparkBarsHtml(card.sparkBars, isDarkCard) : ''}
  </div>`;
}

function renderTableHtml(table: ExecutiveTableSpec, dense: boolean): string {
  const thPad = dense ? '6px 9px' : '8px 12px';
  const tdPad = dense ? '5px 9px' : '7px 12px';
  const fontSize = dense ? '11px' : '12px';

  const ths = table.columns
    .map(
      (col) =>
        `<th style="padding:${thPad};text-align:${
          col.align ?? 'left'
        };font-size:10.5px;font-weight:700;color:#FFFFFF;text-transform:uppercase;letter-spacing:0.04em;white-space:nowrap;">${escapeHtmlText(
          col.label
        )}</th>`
    )
    .join('');

  const rowsHtml = table.rows
    .map((row, rIdx) => {
      const bg = rIdx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
      const tds = row
        .map((cell, cIdx) => {
          const align = table.columns[cIdx]?.align ?? 'left';
          const isHighlight =
            cIdx === row.length - 1 || cIdx === row.length - 2;
          return `<td style="padding:${tdPad};text-align:${align};font-size:${fontSize};border-top:1px solid #E2E8F0;color:${
            cIdx === 1 ? '#0F172A' : '#334155'
          };font-weight:${cIdx === 1 || isHighlight ? '600' : '400'};font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px;">${escapeHtmlText(
            cell
          )}</td>`;
        })
        .join('');
      return `<tr style="background:${bg};">${tds}</tr>`;
    })
    .join('');

  const footerHtml = table.footerRow
    ? `<tfoot>
        <tr style="background:#EFF6FF;border-top:2px solid #2563EB;">
          ${table.footerRow
            .map((cell, cIdx) => {
              const align = table.columns[cIdx]?.align ?? 'left';
              return `<td style="padding:${tdPad};text-align:${align};font-size:${fontSize};font-weight:800;color:#1E3A8A;font-variant-numeric:tabular-nums;white-space:nowrap;">${escapeHtmlText(
                cell
              )}</td>`;
            })
            .join('')}
        </tr>
      </tfoot>`
    : '';

  return `<div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:14px;overflow:hidden;">
    ${
      table.title
        ? `<div style="padding:9px 14px;background:#FFFFFF;border-bottom:1px solid #E2E8F0;display:flex;align-items:center;justify-content:space-between;">
            <span style="font-size:12.5px;font-weight:700;color:#0F172A;">${escapeHtmlText(
              table.title
            )}</span>
            ${
              table.subtitle
                ? `<span style="font-size:11px;color:#64748B;">${escapeHtmlText(
                    table.subtitle
                  )}</span>`
                : ''
            }
          </div>`
        : ''
    }
    <table style="width:100%;border-collapse:collapse;">
      <thead><tr style="background:#0F172A;">${ths}</tr></thead>
      <tbody>${rowsHtml}</tbody>
      ${footerHtml}
    </table>
  </div>`;
}

function renderRosterCardsHtml(rosters: readonly ExecutiveRosterBlock[]): string {
  const cols = rosters.length <= 2 ? 2 : 2;
  return `<div style="display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:14px;">
    ${rosters
      .map((r) => {
        const profitColor = r.estimasiLabaIDR >= 0 ? '#047857' : '#BE123C';
        const profitBg = r.estimasiLabaIDR >= 0 ? '#ECFDF5' : '#FFF1F2';
        return `<div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;padding:14px 16px;display:flex;flex-direction:column;gap:8px;">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;border-bottom:1px solid #F1F5F9;padding-bottom:8px;">
            <div>
              <div style="display:flex;align-items:center;gap:6px;">
                <span style="font-size:14.5px;font-weight:800;color:#0F172A;">${escapeHtmlText(
                  r.studioName
                )}</span>
                <span style="background:#EFF6FF;color:#2563EB;border:1px solid #BFDBFE;border-radius:999px;padding:1px 8px;font-size:9.5px;font-weight:700;">${escapeHtmlText(
                  r.categoryLabel
                )}</span>
              </div>
              <div style="font-size:10.5px;color:#64748B;margin-top:2px;">${escapeHtmlText(
                r.niche
              )}</div>
            </div>
            <div style="text-align:right;white-space:nowrap;">
              <div style="font-size:10px;color:#64748B;">Total Equity</div>
              <div style="font-size:13.5px;font-weight:800;color:#2563EB;font-variant-numeric:tabular-nums;">${formatIDR(
                r.totalEquity
              )}</div>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;font-size:10.5px;">
            <div style="background:#F8FAFC;border-radius:8px;padding:6px 8px;">
              <div style="color:#64748B;font-size:9.5px;">Kas Tabungan</div>
              <div style="font-weight:700;color:#0F172A;font-variant-numeric:tabular-nums;">${formatIDR(
                r.kasTabungan
              )}</div>
            </div>
            <div style="background:#F8FAFC;border-radius:8px;padding:6px 8px;">
              <div style="color:#64748B;font-size:9.5px;">Est. Pendapatan / Beban</div>
              <div style="font-weight:700;color:#0F172A;font-variant-numeric:tabular-nums;">${formatIDR(
                r.estimasiPendapatanIDR
              )}</div>
            </div>
            <div style="background:${profitBg};border-radius:8px;padding:6px 8px;">
              <div style="color:${profitColor};font-size:9.5px;font-weight:600;">Estimasi Laba FF</div>
              <div style="font-weight:800;color:${profitColor};font-variant-numeric:tabular-nums;">${formatIDR(
                r.estimasiLabaIDR
              )}</div>
            </div>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:10px;color:#475569;background:#F8FAFC;border-radius:8px;padding:6px 10px;">
            <div><strong style="color:#0F172A;">Tim:</strong> Koor ${escapeHtmlText(
              r.koordinator
            )} · Talent ${escapeHtmlText(r.talentProduksi.slice(0, 4).join(', '))}</div>
            <div style="font-weight:700;color:#2563EB;white-space:nowrap;">${r.monthlyTrend
              .map((m) => `${m.label} ${m.displayValue}`)
              .join(' → ')}</div>
          </div>

          <div style="font-size:10.5px;color:#334155;border-left:3px solid #3B28FF;padding-left:8px;">
            ${escapeHtmlText(r.notes[0] ?? '-')}
          </div>
        </div>`;
      })
      .join('')}
  </div>`;
}

function renderCoverSlideHtml(slide: ExecutiveSlideSpec): string {
  const c = slide.coverData ?? {
    brandName: 'Santer Workspace',
    monthLabel: slide.periodLabel,
    title: 'Monthly Report',
    logoUrl: SANTER_BRAND_MARK_PNG_DATA_URI,
  };

  return `<div data-executive-slide="true" style="width:1600px;height:900px;box-sizing:border-box;background:linear-gradient(145deg,#FAF8FB 0%,#F3EDF5 55%,#EFE8F2 100%);color:#241B27;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,sans-serif;padding:72px 84px;display:flex;flex-direction:column;align-items:center;justify-content:center;position:relative;overflow:hidden;text-align:center;">
    <div style="position:absolute;top:-140px;right:-120px;width:460px;height:460px;border-radius:999px;background:radial-gradient(circle,rgba(132,94,125,0.16) 0%,rgba(132,94,125,0) 70%);"></div>
    <div style="position:absolute;bottom:-160px;left:-120px;width:520px;height:520px;border-radius:999px;background:radial-gradient(circle,rgba(124,169,130,0.14) 0%,rgba(124,169,130,0) 70%);"></div>

    <div style="position:relative;z-index:2;display:flex;flex-direction:column;align-items:center;gap:26px;">
      <div style="width:108px;height:108px;border-radius:30px;background:#FFFFFF;border:1px solid rgba(132,94,125,0.18);box-shadow:0 20px 50px -16px rgba(60,35,56,0.18);display:flex;align-items:center;justify-content:center;padding:14px;">
        <img src="${escapeHtmlText(c.logoUrl)}" alt="${escapeHtmlText(c.brandName)}" style="width:100%;height:100%;object-fit:contain;border-radius:18px;" />
      </div>

      <div style="font-size:20px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#7E5A79;">
        ${escapeHtmlText(c.brandName)}
      </div>

      <h1 style="margin:0;font-size:74px;font-weight:800;letter-spacing:-0.03em;line-height:1.06;color:#241B27;">
        ${escapeHtmlText(c.title)}
      </h1>

      <div style="display:inline-flex;align-items:center;gap:10px;background:#FFFFFF;border:1px solid rgba(132,94,125,0.22);border-radius:999px;padding:12px 30px;box-shadow:0 10px 28px -12px rgba(60,35,56,0.14);">
        <span style="width:10px;height:10px;border-radius:999px;background:#7E5A79;display:inline-block;"></span>
        <span style="font-size:24px;font-weight:700;color:#241B27;letter-spacing:-0.01em;">
          ${escapeHtmlText(c.monthLabel)}
        </span>
      </div>
    </div>
  </div>`;
}

function renderOverviewSlideHtml(
  slide: ExecutiveSlideSpec,
  slideIdx: number,
  totalSlides: number
): string {
  const ov = slide.overviewData;
  if (!ov) return '';

  const topHtml = ov.topCards
    .map((c) => renderHeroCardHtml(c))
    .join('');
  const bottomHtml = ov.bottomCards
    .map(
      (c) => `<div style="background:#FFFFFF;border:1px solid #E5DFE8;border-radius:20px;padding:28px 32px;display:flex;flex-direction:column;justify-content:space-between;gap:12px;box-shadow:0 12px 32px -18px rgba(42,31,45,0.12);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
          <span style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#7E5A79;">${escapeHtmlText(
            c.label
          )}</span>
          ${
            c.badge
              ? `<span style="background:#F3EDF5;color:#6D4764;border:1px solid #E3D6E6;border-radius:999px;padding:4px 12px;font-size:11.5px;font-weight:700;">${escapeHtmlText(
                  c.badge
                )}</span>`
              : ''
          }
        </div>
        <div style="font-size:40px;font-weight:800;letter-spacing:-0.03em;color:#241B27;font-variant-numeric:tabular-nums;line-height:1.1;">
          ${escapeHtmlText(c.value)}
        </div>
        ${
          c.subValue
            ? `<div style="font-size:13.5px;color:#6E6472;font-weight:500;">${escapeHtmlText(
                c.subValue
              )}</div>`
            : ''
        }
      </div>`
    )
    .join('');

  return `<div data-executive-slide="true" style="width:1600px;height:900px;box-sizing:border-box;background:#FAF8FB;color:#241B27;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,sans-serif;padding:44px 56px;display:flex;flex-direction:column;gap:30px;position:relative;overflow:hidden;">
    <div style="display:flex;align-items:center;justify-content:space-between;">
      <div style="display:flex;align-items:center;gap:14px;">
        <img src="${SANTER_BRAND_MARK_PNG_DATA_URI}" alt="Santer Workspace" style="width:36px;height:36px;border-radius:10px;background:#FFFFFF;padding:3px;border:1px solid #E5DFE8;object-fit:contain;" />
        <div>
          <div style="font-size:11.5px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#7E5A79;">${escapeHtmlText(
            slide.badge
          )} · ${escapeHtmlText(slide.periodLabel)}</div>
          <h1 style="margin:2px 0 0 0;font-size:32px;font-weight:800;letter-spacing:-0.02em;color:#241B27;">${escapeHtmlText(
            slide.title
          )}</h1>
        </div>
      </div>
      <span style="font-size:12px;font-weight:700;color:#8E8690;font-variant-numeric:tabular-nums;">${String(
        slideIdx + 1
      ).padStart(2, '0')} / ${String(totalSlides).padStart(2, '0')}</span>
    </div>

    <!-- Top Hero Row: 3 Clean Cards (Total Omzet, Kas + Equity, Total CPM) -->
    <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:22px;flex:1;">
      ${topHtml}
    </div>

    <!-- Bottom Hero Row: 2 Clean Cards (Total Usaha, Total Team Member) -->
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:22px;">
      ${bottomHtml}
    </div>
  </div>`;
}

function renderBoxToBoxSlideHtml(
  slide: ExecutiveSlideSpec,
  slideIdx: number,
  totalSlides: number
): string {
  const b = slide.boxToBoxData;
  if (!b) return '';

  const unitBoxesHtml = b.units
    .map((u, idx) => {
      const isTop = idx === 0;
      const isProj = u.unitType === 'project';
      return `<div style="background:#FFFFFF;border:1px solid ${
        isTop ? '#845E7D' : '#E6E0EA'
      };border-radius:16px;padding:15px 18px;display:flex;flex-direction:column;justify-content:space-between;gap:8px;box-shadow:0 8px 22px -16px rgba(42,31,45,0.14);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div style="display:flex;align-items:center;gap:6px;min-width:0;">
            <span style="font-size:11px;font-weight:700;color:#8E8690;font-variant-numeric:tabular-nums;">${String(
              idx + 1
            ).padStart(2, '0')}</span>
            <span style="font-size:14px;font-weight:800;color:#241B27;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtmlText(
              u.name
            )}</span>
          </div>
          <span style="border-radius:999px;padding:2px 8px;font-size:9.5px;font-weight:700;text-transform:uppercase;${
            isProj
              ? 'background:#FBF3EA;color:#966B42;border:1px solid #EBD3B8;'
              : 'background:#F4EEF6;color:#7E5A79;border:1px solid #E2D4E6;'
          }">${isProj ? 'Project' : 'Studio'}</span>
        </div>
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;">
          <span style="font-size:21px;font-weight:800;color:${
            isTop ? '#7E5A79' : '#241B27'
          };font-variant-numeric:tabular-nums;">${formatUSD(u.usd)}</span>
          <span style="font-size:10.5px;color:#7E7484;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:130px;">${escapeHtmlText(
            u.coordinator
          )}</span>
        </div>
        <div style="height:6px;width:100%;border-radius:999px;background:#F1ECF3;overflow:hidden;">
          <div style="width:${Math.max(6, Math.min(100, u.pct))}%;height:100%;border-radius:999px;background:${
            isProj ? '#C59A73' : isTop ? '#7E5A79' : '#A67BA0'
          };"></div>
        </div>
      </div>`;
    })
    .join('');

  const marketsHtml = b.markets
    .map((m, idx) => {
      const barColors = ['#7E5A79', '#5E9E7E', '#C59A73', '#9B7296', '#748CAB'];
      const color = barColors[idx % barColors.length];
      return `<div style="background:#FAF8FB;border:1px solid #EBE4EE;border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:7px;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span style="font-size:14px;font-weight:800;color:#241B27;">${escapeHtmlText(
            m.market
          )}</span>
          <span style="font-size:15px;font-weight:800;color:${color};font-variant-numeric:tabular-nums;">${formatUSD(
        m.usd
      )}</span>
        </div>
        <div style="height:8px;width:100%;border-radius:999px;background:#EAE3EE;overflow:hidden;">
          <div style="width:${Math.max(4, Math.min(100, m.pct))}%;height:100%;border-radius:999px;background:${color};"></div>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;font-size:11px;color:#6E6472;font-variant-numeric:tabular-nums;">
          <span>${m.accountCount} akun aktif</span>
          <span style="font-weight:700;color:#241B27;">${m.pct.toFixed(1)}% share</span>
        </div>
      </div>`;
    })
    .join('');

  return `<div data-executive-slide="true" style="width:1600px;height:900px;box-sizing:border-box;background:#FAF8FB;color:#241B27;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,sans-serif;padding:38px 50px;display:flex;flex-direction:column;gap:22px;position:relative;overflow:hidden;">
    <div style="display:flex;align-items:center;justify-content:space-between;">
      <div>
        <div style="font-size:11.5px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#7E5A79;">${escapeHtmlText(
          slide.badge
        )} · USD ONLY</div>
        <h1 style="margin:2px 0 0 0;font-size:28px;font-weight:800;letter-spacing:-0.02em;color:#241B27;">${escapeHtmlText(
          slide.title
        )}</h1>
      </div>
      <div style="display:flex;align-items:center;gap:14px;">
        <div style="background:#7E5A79;color:#FFFFFF;border-radius:999px;padding:8px 20px;font-size:15px;font-weight:800;font-variant-numeric:tabular-nums;">
          Total Omzet: ${formatUSD(b.totalUsd)}
        </div>
        <span style="font-size:12px;font-weight:700;color:#8E8690;font-variant-numeric:tabular-nums;">${String(
          slideIdx + 1
        ).padStart(2, '0')} / ${String(totalSlides).padStart(2, '0')}</span>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:1.65fr 1fr;gap:24px;flex:1;min-height:0;">
      <!-- Left: Box-to-Box Unit Cards (USD Only) -->
      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-content:start;">
        ${unitBoxesHtml}
      </div>

      <!-- Right: Omzet per Market (USD Only + Share %) -->
      <div style="background:#FFFFFF;border:1px solid #E6E0EA;border-radius:20px;padding:22px;display:flex;flex-direction:column;gap:14px;">
        <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #F1ECF3;padding-bottom:10px;">
          <div>
            <div style="font-size:16px;font-weight:800;color:#241B27;">Omzet per Market</div>
            <div style="font-size:11.5px;color:#6E6472;">Kontribusi platform dalam USD ($)</div>
          </div>
          <span style="background:#F4EEF6;color:#7E5A79;border-radius:999px;padding:4px 12px;font-size:11px;font-weight:700;">${escapeHtmlText(
            b.unitSummary
          )}</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;flex:1;justify-content:center;">
          ${marketsHtml}
        </div>
      </div>
    </div>
  </div>`;
}

function renderStudioDetailSlideHtml(
  slide: ExecutiveSlideSpec,
  slideIdx: number,
  totalSlides: number
): string {
  const s = slide.studioDetailData;
  if (!s) return '';

  const isProj = s.unitType === 'project';
  const marketRowsHtml =
    s.markets.length > 0
      ? s.markets
          .map(
            (m) => `<div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-radius:12px;background:#FAF8FB;border:1px solid #ECE6EF;">
              <div style="display:flex;align-items:center;gap:10px;">
                <span style="width:9px;height:9px;border-radius:999px;background:#7E5A79;display:inline-block;"></span>
                <span style="font-size:13.5px;font-weight:700;color:#241B27;">${escapeHtmlText(
                  m.market
                )}</span>
              </div>
              <div style="display:flex;align-items:center;gap:12px;font-variant-numeric:tabular-nums;">
                <span style="font-size:12px;color:#6E6472;">${m.pct.toFixed(1)}%</span>
                <span style="font-size:15px;font-weight:800;color:#241B27;">${formatUSD(
                  m.usd
                )}</span>
              </div>
            </div>`
          )
          .join('')
      : `<div style="font-size:12px;color:#6E6472;">Belum ada transaksi market bulan ini.</div>`;

  const maxTrend = Math.max(1, ...s.trend.map((t) => t.value));
  const trendBarsHtml = s.trend
    .map((pt) => {
      const h = Math.max(16, Math.round((pt.value / maxTrend) * 64));
      return `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;">
        <span style="font-size:11.5px;font-weight:700;color:${
          pt.highlight ? '#7E5A79' : '#5B5260'
        };font-variant-numeric:tabular-nums;">${escapeHtmlText(
        pt.displayValue
      )}</span>
        <div style="width:100%;height:68px;display:flex;align-items:flex-end;justify-content:center;">
          <div style="width:42px;height:${h}px;border-radius:10px 10px 4px 4px;background:${
            pt.highlight ? '#7E5A79' : '#D5C5D9'
          };"></div>
        </div>
        <span style="font-size:11px;font-weight:600;color:#6E6472;">${escapeHtmlText(
          pt.label
        )}</span>
      </div>`;
    })
    .join('');

  const allTeamPills = Array.from(
    new Set([s.coordinator, ...s.adminMarketing, ...s.talentProduksi].filter(Boolean))
  )
    .map(
      (name, idx) => `<span style="display:inline-flex;align-items:center;padding:6px 12px;border-radius:999px;font-size:12px;font-weight:${
        idx === 0 ? '700' : '600'
      };${
        idx === 0
          ? 'background:#7E5A79;color:#FFFFFF;'
          : 'background:#F4EEF6;color:#2A1F2D;border:1px solid #E3D6E6;'
      }">${escapeHtmlText(name)}</span>`
    )
    .join('');

  const actionPlanHtml = s.actionPlan
    .slice(0, 4)
    .map(
      (ap) => `<div style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:12px;background:#FAF8FB;border:1px solid #ECE6EF;font-size:13px;color:#241B27;line-height:1.4;">
        <span style="color:#5E9E7E;font-weight:800;margin-top:1px;">✓</span>
        <span>${escapeHtmlText(ap)}</span>
      </div>`
    )
    .join('');

  const notesHtml = s.notes
    .slice(0, 3)
    .map(
      (n) => `<p style="margin:0;font-size:13px;color:#473E4C;line-height:1.5;border-left:3px solid #7E5A79;padding-left:12px;">${escapeHtmlText(
        n
      )}</p>`
    )
    .join('');

  return `<div data-executive-slide="true" style="width:1600px;height:900px;box-sizing:border-box;background:#FAF8FB;color:#241B27;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,sans-serif;padding:40px 52px;display:flex;flex-direction:column;gap:22px;position:relative;overflow:hidden;">
    <!-- Studio Identity Header -->
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:20px;">
      <div style="display:flex;align-items:center;gap:16px;">
        <div style="width:52px;height:52px;border-radius:16px;background:${
          isProj ? '#C59A73' : '#7E5A79'
        };color:#FFFFFF;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:800;">
          ${escapeHtmlText(s.name.slice(0, 2).toUpperCase())}
        </div>
        <div>
          <div style="display:flex;align-items:center;gap:10px;">
            <h1 style="margin:0;font-size:32px;font-weight:800;letter-spacing:-0.02em;color:#241B27;">${escapeHtmlText(
              s.name
            )}</h1>
            <span style="border-radius:999px;padding:4px 12px;font-size:11px;font-weight:700;text-transform:uppercase;${
              isProj
                ? 'background:#FBF3EA;color:#966B42;border:1px solid #EBD3B8;'
                : 'background:#F4EEF6;color:#7E5A79;border:1px solid #E2D4E6;'
            }">${isProj ? 'Project' : 'Studio'}</span>
          </div>
          <div style="margin-top:3px;font-size:13.5px;color:#6E6472;font-weight:500;">
            ${escapeHtmlText(s.niche)} · PIC Koordinator: <strong style="color:#241B27;">${escapeHtmlText(
    s.coordinator
  )}</strong>
          </div>
        </div>
      </div>

      <div style="display:flex;align-items:center;gap:12px;">
        <span style="background:#FFFFFF;border:1px solid #E5DFE8;border-radius:999px;padding:6px 16px;font-size:12.5px;font-weight:700;color:#241B27;">${escapeHtmlText(
          slide.periodLabel
        )}</span>
        <span style="font-size:12px;font-weight:700;color:#8E8690;font-variant-numeric:tabular-nums;">${String(
          slideIdx + 1
        ).padStart(2, '0')} / ${String(totalSlides).padStart(2, '0')}</span>
      </div>
    </div>

    <!-- 3 Clean Key Snapshot Cards -->
    <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;">
      <div style="background:linear-gradient(135deg,#7E5A79 0%,#5E415A 100%);color:#FFFFFF;border-radius:18px;padding:20px 24px;">
        <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;opacity:0.85;">Total Omzet</div>
        <div style="margin-top:8px;font-size:34px;font-weight:800;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;">${formatUSD(
          s.omzetUsd
        )}</div>
        <div style="margin-top:4px;font-size:12px;opacity:0.85;">USD · ${escapeHtmlText(
          slide.periodLabel
        )}</div>
      </div>

      <div style="background:#FFFFFF;border:1px solid #E6E0EA;border-radius:18px;padding:20px 24px;">
        <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#5E9E7E;">Kas + Equity</div>
        <div style="margin-top:8px;font-size:30px;font-weight:800;letter-spacing:-0.02em;color:#241B27;font-variant-numeric:tabular-nums;">${formatIDR(
          s.kasEquityIdr
        )}</div>
        <div style="margin-top:4px;font-size:12px;color:#6E6472;">Posisi kas &amp; ekuitas aktif</div>
      </div>

      <div style="background:#FFFFFF;border:1px solid #E6E0EA;border-radius:18px;padding:20px 24px;">
        <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#7E5A79;">CPM Bulan Ini</div>
        <div style="margin-top:8px;font-size:30px;font-weight:800;letter-spacing:-0.02em;color:#241B27;font-variant-numeric:tabular-nums;">${formatIDR(
          s.cpmIdr
        )}</div>
        <div style="margin-top:4px;font-size:12px;color:#6E6472;">Beban operasional FF bulanan</div>
      </div>
    </div>

    <!-- Bottom 2-Column Body: Left (Omzet per Market $ Only + Tim Kerja) | Right (Renstra & Notes Update) -->
    <div style="display:grid;grid-template-columns:1.05fr 1fr;gap:22px;flex:1;min-height:0;">
      <div style="display:flex;flex-direction:column;gap:18px;">
        <!-- Omzet per Market ($ Only) + 4M Trend -->
        <div style="background:#FFFFFF;border:1px solid #E6E0EA;border-radius:18px;padding:20px 22px;display:flex;flex-direction:column;gap:14px;">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <span style="font-size:14.5px;font-weight:800;color:#241B27;">Omzet per Market ($ Only)</span>
            <span style="font-size:11px;font-weight:600;color:#7E5A79;">USD Breakdown</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${marketRowsHtml}
          </div>
          <div style="border-top:1px solid #F1ECF3;padding-top:12px;display:flex;align-items:flex-end;gap:12px;">
            ${trendBarsHtml}
          </div>
        </div>

        <!-- Tim Kerja -->
        <div style="background:#FFFFFF;border:1px solid #E6E0EA;border-radius:18px;padding:18px 22px;display:flex;flex-direction:column;gap:10px;flex:1;">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <span style="font-size:14.5px;font-weight:800;color:#241B27;">Tim Kerja</span>
            <span style="font-size:11.5px;font-weight:700;color:#7E5A79;">PIC: ${escapeHtmlText(
              s.coordinator
            )}</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            ${allTeamPills}
          </div>
        </div>
      </div>

      <!-- Right: Renstra & Notes Update -->
      <div style="background:#FFFFFF;border:1px solid #E6E0EA;border-radius:18px;padding:22px 24px;display:flex;flex-direction:column;gap:16px;">
        <div style="font-size:15px;font-weight:800;color:#241B27;">Renstra &amp; Notes Update</div>

        <div style="background:#F7F2F9;border:1px solid #E4D6E8;border-radius:14px;padding:14px 16px;">
          <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#7E5A79;margin-bottom:5px;">Target &amp; Fokus Bulan Ini</div>
          <div style="font-size:13.5px;font-weight:600;color:#241B27;line-height:1.45;">${escapeHtmlText(
            s.monthlyGoal
          )}</div>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#6E6472;">Renstra Action Plan</div>
          ${actionPlanHtml}
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;margin-top:auto;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#6E6472;">Catatan Update</div>
          ${notesHtml}
        </div>
      </div>
    </div>
  </div>`;
}

function renderSlideHtml(
  slide: ExecutiveSlideSpec,
  slideIdx: number,
  totalSlides: number
): string {
  if (slide.layout === 'cover') {
    return renderCoverSlideHtml(slide);
  }
  if (slide.layout === 'overview') {
    return renderOverviewSlideHtml(slide, slideIdx, totalSlides);
  }
  if (slide.layout === 'box_to_box') {
    return renderBoxToBoxSlideHtml(slide, slideIdx, totalSlides);
  }
  if (slide.layout === 'studio_detail') {
    return renderStudioDetailSlideHtml(slide, slideIdx, totalSlides);
  }

  const heroHtml =
    slide.heroCards && slide.heroCards.length > 0
      ? `<div style="display:grid;grid-template-columns:repeat(${Math.min(
          slide.heroCards.length,
          3
        )},minmax(0,1fr));gap:16px;">
          ${slide.heroCards.map((c) => renderHeroCardHtml(c)).join('')}
        </div>`
      : '';

  const barChartHtml = slide.barChart
    ? `<div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;padding:16px 20px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
          <div>
            <div style="font-size:13.5px;font-weight:700;color:#0F172A;">${escapeHtmlText(
              slide.barChart.title
            )}</div>
            ${
              slide.barChart.subtitle
                ? `<div style="font-size:11px;color:#64748B;">${escapeHtmlText(
                    slide.barChart.subtitle
                  )}</div>`
                : ''
            }
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:9px;">
          ${slide.barChart.items
            .slice(0, 8)
            .map((it) => {
              const fill =
                it.tone === 'royal'
                  ? 'linear-gradient(90deg,#7E5A79,#9B7296)'
                  : it.tone === 'emerald'
                    ? '#5E9E7E'
                    : '#64748B';
              return `<div style="display:grid;grid-template-columns:220px 1fr 220px;align-items:center;gap:12px;">
                <div style="min-width:0;">
                  <div style="font-size:11.5px;font-weight:700;color:#0F172A;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtmlText(
                    it.label
                  )}</div>
                  ${
                    it.subLabel
                      ? `<div style="font-size:10px;color:#64748B;">${escapeHtmlText(
                          it.subLabel
                        )}</div>`
                      : ''
                  }
                </div>
                <div style="height:12px;background:#F1F5F9;border-radius:999px;overflow:hidden;">
                  <div style="width:${Math.max(4, Math.min(100, it.pct))}%;height:100%;background:${fill};border-radius:999px;"></div>
                </div>
                <div style="text-align:right;font-size:11.5px;font-weight:700;color:#0F172A;font-variant-numeric:tabular-nums;">${escapeHtmlText(
                  it.displayValue
                )}</div>
              </div>`;
            })
            .join('')}
        </div>
      </div>`
    : '';

  const twoColumnHtml = slide.twoColumn
    ? `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;">
        <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;overflow:hidden;display:flex;flex-direction:column;">
          <div style="padding:10px 14px;background:#2A1F2D;color:#FFFFFF;display:flex;align-items:center;justify-content:space-between;">
            <span style="font-size:12px;font-weight:700;">${escapeHtmlText(
              slide.twoColumn.leftTitle
            )}</span>
            ${
              slide.twoColumn.leftBadge
                ? `<span style="background:#7E5A79;color:#FFFFFF;border-radius:999px;padding:2px 9px;font-size:10.5px;font-weight:700;">${escapeHtmlText(
                    slide.twoColumn.leftBadge
                  )}</span>`
                : ''
            }
          </div>
          <div style="padding:10px 14px;display:flex;flex-direction:column;gap:6px;flex:1;">
            ${slide.twoColumn.leftItems
              .slice(0, 9)
              .map(
                (it) => `<div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #F1F5F9;padding-bottom:5px;font-size:11px;">
                  <div>
                    <div style="font-weight:600;color:#0F172A;">${escapeHtmlText(
                      it.label
                    )}</div>
                    ${
                      it.sub
                        ? `<div style="font-size:9.5px;color:#64748B;">${escapeHtmlText(
                            it.sub
                          )}</div>`
                        : ''
                    }
                  </div>
                  <div style="font-weight:700;color:${
                    it.tone === 'negative' ? '#BE123C' : '#0F172A'
                  };font-variant-numeric:tabular-nums;white-space:nowrap;">${escapeHtmlText(
                  it.value
                )}</div>
                </div>`
              )
              .join('')}
          </div>
          ${
            slide.twoColumn.leftTotal
              ? `<div style="padding:9px 14px;background:#F1F5F9;border-top:2px solid #CBD5E1;display:flex;align-items:center;justify-content:space-between;font-size:12px;font-weight:800;color:#0F172A;">
                  <span>${escapeHtmlText(slide.twoColumn.leftTotal.label)}</span>
                  <span style="font-variant-numeric:tabular-nums;">${escapeHtmlText(
                    slide.twoColumn.leftTotal.value
                  )}</span>
                </div>`
              : ''
          }
        </div>

        <div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;overflow:hidden;display:flex;flex-direction:column;">
          <div style="padding:10px 14px;background:#7E5A79;color:#FFFFFF;display:flex;align-items:center;justify-content:space-between;">
            <span style="font-size:12px;font-weight:700;">${escapeHtmlText(
              slide.twoColumn.rightTitle
            )}</span>
            ${
              slide.twoColumn.rightBadge
                ? `<span style="background:#FFFFFF;color:#2A1F2D;border-radius:999px;padding:2px 9px;font-size:10.5px;font-weight:700;">${escapeHtmlText(
                    slide.twoColumn.rightBadge
                  )}</span>`
                : ''
            }
          </div>
          <div style="padding:10px 14px;display:flex;flex-direction:column;gap:6px;flex:1;">
            ${slide.twoColumn.rightItems
              .slice(0, 9)
              .map(
                (it) => `<div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #F1F5F9;padding-bottom:5px;font-size:11px;">
                  <div>
                    <div style="font-weight:600;color:#0F172A;">${escapeHtmlText(
                      it.label
                    )}</div>
                    ${
                      it.sub
                        ? `<div style="font-size:9.5px;color:#64748B;">${escapeHtmlText(
                            it.sub
                          )}</div>`
                        : ''
                    }
                  </div>
                  <div style="font-weight:700;color:${
                    it.tone === 'positive' ? '#047857' : '#0F172A'
                  };font-variant-numeric:tabular-nums;white-space:nowrap;">${escapeHtmlText(
                  it.value
                )}</div>
                </div>`
              )
              .join('')}
          </div>
          ${
            slide.twoColumn.rightTotal
              ? `<div style="padding:9px 14px;background:#F4EEF6;border-top:2px solid #7E5A79;display:flex;align-items:center;justify-content:space-between;font-size:12px;font-weight:800;color:#2A1F2D;">
                  <span>${escapeHtmlText(slide.twoColumn.rightTotal.label)}</span>
                  <span style="font-variant-numeric:tabular-nums;">${escapeHtmlText(
                    slide.twoColumn.rightTotal.value
                  )}</span>
                </div>`
              : ''
          }
        </div>
      </div>`
    : '';

  const tablesHtml =
    slide.tables && slide.tables.length > 0
      ? `<div style="display:flex;flex-direction:column;gap:12px;">
          ${slide.tables
            .map((tbl) => renderTableHtml(tbl, tbl.rows.length > 9 || (slide.tables?.length ?? 0) > 1))
            .join('')}
        </div>`
      : '';

  const rostersHtml =
    slide.rosters && slide.rosters.length > 0
      ? renderRosterCardsHtml(slide.rosters)
      : '';

  const notesHtml =
    slide.notes && slide.notes.length > 0
      ? `<div style="background:#FFFFFF;border:1px solid #E6E0EA;border-left:4px solid #7E5A79;border-radius:10px;padding:10px 14px;font-size:11.5px;color:#334155;">
          <strong style="color:#241B27;">Catatan Update:</strong> ${escapeHtmlText(
            slide.notes.join(' · ')
          )}
        </div>`
      : '';

  // Note: Bottom footer bar / status strip completely removed across all slides for generous breathing room
  return `<div data-executive-slide="true" style="width:1600px;height:900px;box-sizing:border-box;background:#FAF8FB;color:#241B27;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,sans-serif;padding:34px 48px;display:flex;flex-direction:column;gap:18px;position:relative;overflow:hidden;">
    <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #E6E0EA;padding-bottom:12px;">
      <div style="display:flex;align-items:center;gap:12px;">
        <img src="${SANTER_BRAND_MARK_PNG_DATA_URI}" alt="Santer Workspace" style="width:28px;height:28px;border-radius:8px;background:#FFFFFF;padding:2px;border:1px solid #E5DFE8;object-fit:contain;" />
        <span style="font-size:12px;font-weight:800;letter-spacing:0.08em;color:#241B27;">SANTER WORKSPACE</span>
        <span style="background:#F4EEF6;color:#7E5A79;border:1px solid #E2D4E6;border-radius:999px;padding:4px 12px;font-size:11px;font-weight:700;letter-spacing:0.04em;">${escapeHtmlText(
          slide.badge
        )}</span>
      </div>
      <div style="display:flex;align-items:center;gap:12px;">
        <span style="background:#FFFFFF;border:1px solid #E5DFE8;border-radius:999px;padding:4px 14px;font-size:11.5px;font-weight:600;color:#241B27;">${escapeHtmlText(
          slide.periodLabel
        )}</span>
        <span style="font-size:11.5px;font-weight:700;color:#8E8690;font-variant-numeric:tabular-nums;">${String(
          slideIdx + 1
        ).padStart(2, '0')} / ${String(totalSlides).padStart(2, '0')}</span>
      </div>
    </div>

    <div>
      <h1 style="margin:0;font-size:25px;font-weight:800;letter-spacing:-0.02em;color:#241B27;">${escapeHtmlText(
        slide.title
      )}</h1>
      ${
        slide.subtitle
          ? `<p style="margin:3px 0 0 0;font-size:12.5px;color:#6E6472;font-weight:500;">${escapeHtmlText(
              slide.subtitle
            )}</p>`
          : ''
      }
    </div>

    <div style="display:flex;flex-direction:column;gap:16px;min-height:0;flex:1;">
      ${heroHtml}
      ${twoColumnHtml}
      ${tablesHtml}
      ${barChartHtml}
      ${rostersHtml}
      ${notesHtml}
    </div>
  </div>`;
}

function mountOffscreenSlideHost(innerHtml: string, widthPx: number): {
  host: HTMLDivElement;
  cleanup: () => void;
} {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.position = 'fixed';
  host.style.left = '-16000px';
  host.style.top = '0';
  host.style.width = `${widthPx}px`;
  host.style.pointerEvents = 'none';
  host.style.zIndex = '-9999';
  host.innerHTML = innerHtml;
  document.body.appendChild(host);

  return {
    host,
    cleanup: () => {
      if (host.parentNode) {
        host.parentNode.removeChild(host);
      }
    },
  };
}

async function waitForLayoutSettled(): Promise<void> {
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  );
}

export async function exportExecutiveDeckToPdf(
  slides: readonly ExecutiveSlideSpec[],
  fileNamePrefix: string
): Promise<void> {
  if (slides.length === 0) return;
  const sanitized = sanitizeExportFilename(fileNamePrefix);

  const html = slides
    .map((sl, idx) => renderSlideHtml(sl, idx, slides.length))
    .join('');

  const { host, cleanup } = mountOffscreenSlideHost(html, 1600);
  try {
    await waitForLayoutSettled();
    const slideNodes = Array.from(
      host.querySelectorAll<HTMLElement>('[data-executive-slide="true"]')
    );

    const [{ toPng }, { jsPDF }] = await Promise.all([
      import('html-to-image'),
      import('jspdf'),
    ]);

    const pdf = new jsPDF({
      orientation: 'landscape',
      unit: 'px',
      format: [1600, 900],
      hotfixes: ['px_scaling'],
    });

    for (let i = 0; i < slideNodes.length; i += 1) {
      const node = slideNodes[i];
      if (i > 0) {
        pdf.addPage([1600, 900], 'landscape');
      }
      const dataUrl = await toPng(node, {
        width: 1600,
        height: 900,
        pixelRatio: 2,
        backgroundColor: '#F8FAFC',
        cacheBust: true,
      });
      pdf.setFillColor(248, 250, 252);
      pdf.rect(0, 0, 1600, 900, 'F');
      pdf.addImage(dataUrl, 'PNG', 0, 0, 1600, 900, undefined, 'FAST');
    }

    pdf.save(`${sanitized}.pdf`);
  } finally {
    cleanup();
  }
}

export async function exportExecutiveDeckToPng(
  slides: readonly ExecutiveSlideSpec[],
  fileNamePrefix: string
): Promise<void> {
  if (slides.length === 0) return;
  const sanitized = sanitizeExportFilename(fileNamePrefix);

  const slidesHtml = slides
    .map(
      (sl, idx) =>
        `<div style="border:1px solid #CBD5E1;border-radius:18px;overflow:hidden;box-shadow:0 12px 32px rgba(15,23,42,0.08);">${renderSlideHtml(
          sl,
          idx,
          slides.length
        )}</div>`
    )
    .join('');

  const wrapperHtml = `<div data-executive-sheet="true" style="width:1648px;box-sizing:border-box;background:#E2E8F0;padding:24px;display:flex;flex-direction:column;gap:24px;">${slidesHtml}</div>`;

  const { host, cleanup } = mountOffscreenSlideHost(wrapperHtml, 1648);
  try {
    await waitForLayoutSettled();
    const sheet = host.querySelector<HTMLElement>('[data-executive-sheet="true"]');
    if (!sheet) return;

    const totalHeight = Math.max(948, sheet.scrollHeight);
    const adaptivePixelRatio = totalHeight * 2 <= 24000 ? 2 : 1.5;

    const { toPng } = await import('html-to-image');
    const dataUrl = await toPng(sheet, {
      width: 1648,
      height: totalHeight,
      pixelRatio: adaptivePixelRatio,
      backgroundColor: '#E2E8F0',
      cacheBust: true,
    });

    const anchor = document.createElement('a');
    anchor.href = dataUrl;
    anchor.download = `${sanitized}.png`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    cleanup();
  }
}

export { formatIDR, formatUSD, safeUSD };
