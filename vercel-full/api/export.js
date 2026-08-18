import ExcelJS from 'exceljs';
import { getAppointments } from '../lib/store.js';
import { requireAuth } from '../lib/auth.js';

export default async function handler(req, res) {
  if (!(await requireAuth(req, res))) return;
  const all = await getAppointments();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('תורים', { views: [{ rightToLeft: true }] });
  ws.columns = [
    { header: 'תאריך', key: 'date', width: 14 },
    { header: 'שעה', key: 'time', width: 10 },
    { header: 'שם', key: 'name', width: 22 },
    { header: 'טלפון', key: 'phone', width: 16 },
    { header: 'שירות', key: 'service', width: 18 },
    { header: 'סטטוס', key: 'status', width: 14 },
    { header: 'נוצר', key: 'createdAt', width: 22 },
  ];
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1a1a2e' } };
  all.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  for (const a of all) {
    ws.addRow({
      date: a.date, time: a.time, name: a.name, phone: a.phone,
      service: a.service,
      status: a.status === 'canceled' ? 'בוטל' : 'מאושר',
      createdAt: new Date(a.createdAt).toLocaleString('he-IL'),
    });
  }
  const buf = await wb.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="appointments_${Date.now()}.xlsx"`);
  res.send(Buffer.from(buf));
}
