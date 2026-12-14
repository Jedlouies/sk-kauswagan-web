export interface ReportUserRow {
  name: string;
  position: string;
  online: boolean;
  onlineSince: string;
  duration: string;
  devices: string;
  lastOnline: string;
}

export interface ReportData {
  generatedAt: string;
  connected: boolean | null;
  maintenance: boolean;
  kpis: Array<[string, string]>;
  users: ReportUserRow[];
  tables: Array<{ name: string; count: number | null; ok: boolean }>;
  statusBuckets: Array<[string, number]>;
  loginBuckets: Array<[string, number]>;
  auditByTable: Array<[string, number]>;
  failedLoginGroups: Array<[string, number, string]>;
  audit: string[][];
  logins: string[][];
  requestErrors: string[][];
}

type Rgb = [number, number, number];
const NAVY: Rgb = [15, 23, 42];
const BLUE: Rgb = [37, 99, 235];
const SLATE: Rgb = [100, 116, 139];
const LIGHT: Rgb = [241, 245, 249];
const GREEN: Rgb = [5, 150, 105];
const RED: Rgb = [220, 38, 38];

export async function generateSuperAdminReportPdf(data: ReportData): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 36;
  const contentW = W - M * 2;
  let y = 0;

  const clip = (text: string, width: number, size = 8) => {
    doc.setFontSize(size);
    const value = String(text ?? '');
    if (doc.getTextWidth(value) <= width) return value;
    let out = value;
    while (out.length > 1 && doc.getTextWidth(`${out}…`) > width) out = out.slice(0, -1);
    return `${out}…`;
  };

  const header = () => {
    doc.setFillColor(...NAVY);
    doc.rect(0, 0, W, 54, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text('SK Desk · System Control Report', M, 26);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(`Super Admin · Generated ${data.generatedAt}`, M, 42);
    y = 74;
  };

  const footer = () => {
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(...SLATE);
      doc.text('Kauswagan SK Desk · Confidential', M, H - 18);
      doc.text(`Page ${i} of ${pages}`, W - M, H - 18, { align: 'right' });
    }
  };

  const ensure = (needed: number) => {
    if (y + needed > H - 40) {
      doc.addPage();
      y = 40;
    }
  };

  const section = (title: string) => {
    ensure(40);
    doc.setFillColor(...BLUE);
    doc.rect(M, y, 3, 14, 'F');
    doc.setTextColor(...NAVY);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(title, M + 9, y + 11);
    y += 24;
  };

  const table = (headers: string[], rows: string[][], widths: number[], emptyText = 'No records available') => {
    const total = widths.reduce((a, b) => a + b, 0);
    const cols = widths.map((w) => (w / total) * contentW);
    const drawHead = () => {
      doc.setFillColor(...NAVY);
      doc.rect(M, y, contentW, 18, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      let x = M;
      headers.forEach((h, i) => { doc.text(clip(h, cols[i] - 8, 8), x + 4, y + 12); x += cols[i]; });
      y += 18;
    };
    ensure(40);
    drawHead();
    doc.setFont('helvetica', 'normal');
    if (!rows.length) {
      doc.setTextColor(...SLATE);
      doc.setFontSize(8.5);
      doc.text(emptyText, M + 4, y + 13);
      y += 22;
      return;
    }
    rows.forEach((row, r) => {
      if (y + 16 > H - 40) { doc.addPage(); y = 40; drawHead(); doc.setFont('helvetica', 'normal'); }
      if (r % 2 === 0) { doc.setFillColor(...LIGHT); doc.rect(M, y, contentW, 16, 'F'); }
      doc.setTextColor(30, 41, 59);
      doc.setFontSize(8);
      let x = M;
      row.forEach((cell, i) => {
        const lower = String(cell).toLowerCase();
        if (lower === 'online' || lower === 'success' || lower === 'ok') doc.setTextColor(...GREEN);
        else if (lower === 'failed' || lower === 'error') doc.setTextColor(...RED);
        else doc.setTextColor(30, 41, 59);
        doc.text(clip(String(cell), cols[i] - 8), x + 4, y + 11);
        x += cols[i];
      });
      y += 16;
    });
    y += 10;
  };

  const barChart = (items: Array<[string, number]>, color: Rgb) => {
    const rows = items.filter(([, v]) => v > 0);
    if (!rows.length) {
      doc.setTextColor(...SLATE); doc.setFontSize(8.5); doc.text('No data available', M, y + 10); y += 22; return;
    }
    const max = Math.max(...rows.map(([, v]) => v), 1);
    const labelW = 130;
    const barMax = contentW - labelW - 40;
    rows.forEach(([label, value]) => {
      ensure(18);
      doc.setTextColor(30, 41, 59); doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
      doc.text(clip(label, labelW - 6), M, y + 9);
      doc.setFillColor(...LIGHT); doc.rect(M + labelW, y, barMax, 11, 'F');
      doc.setFillColor(...color); doc.rect(M + labelW, y, Math.max(2, (value / max) * barMax), 11, 'F');
      doc.text(String(value), M + labelW + barMax + 6, y + 9);
      y += 16;
    });
    y += 8;
  };

  header();

  // KPI grid
  const perRow = 4;
  const kw = (contentW - (perRow - 1) * 8) / perRow;
  data.kpis.forEach(([label, value], i) => {
    if (i % perRow === 0 && i > 0) y += 48;
    if (i % perRow === 0) ensure(56);
    const x = M + (i % perRow) * (kw + 8);
    doc.setFillColor(...LIGHT); doc.roundedRect(x, y, kw, 42, 4, 4, 'F');
    doc.setFillColor(...BLUE); doc.rect(x, y + 6, 2.5, 30, 'F');
    doc.setTextColor(...SLATE); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
    doc.text(clip(label, kw - 18, 7.5), x + 10, y + 15);
    doc.setTextColor(...NAVY); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
    doc.text(clip(value, kw - 18, 13), x + 10, y + 33);
  });
  y += 62;

  section('User presence & devices');
  table(
    ['User', 'Position', 'Status', 'Online since', 'Duration', 'Devices', 'Last online'],
    data.users.map((u) => [u.name, u.position, u.online ? 'Online' : 'Offline', u.onlineSince, u.duration, u.devices, u.lastOnline]),
    [1.5, 1.2, 0.8, 1.5, 0.8, 2, 1.5],
  );

  section('HTTP response status (recent requests)');
  barChart(data.statusBuckets, BLUE);
  section('Login results (recent events)');
  barChart(data.loginBuckets, GREEN);
  section('Audit activity by table');
  barChart(data.auditByTable, [124, 58, 237]);

  section('Failed logins · last 15 minutes');
  table(['Account', 'Failures', 'Latest attempt'], data.failedLoginGroups.map(([a, c, l]) => [a, String(c), l]), [3, 1, 2], 'No failed logins in the last 15 minutes');

  section('Database status');
  table(['Table', 'Records', 'Status'], data.tables.map((t) => [t.name, t.count === null ? '—' : t.count.toLocaleString(), t.ok ? 'OK' : 'Error']), [3, 1.2, 1]);

  section('Audit trail · latest entries');
  table(['When', 'Who', 'Action', 'Table', 'Record'], data.audit, [1.7, 1.6, 1.2, 1.6, 1.6]);

  section('Login monitoring · latest entries');
  table(['When', 'Account', 'Result', 'Reason'], data.logins, [1.7, 2.2, 0.9, 2]);

  section('Request errors (HTTP 400+)');
  table(['When', 'Method', 'Endpoint', 'HTTP', 'Duration'], data.requestErrors, [1.7, 0.8, 3, 0.7, 1]);

  footer();
  doc.save(`skdesk-system-report-${new Date().toISOString().slice(0, 10)}.pdf`);
}
