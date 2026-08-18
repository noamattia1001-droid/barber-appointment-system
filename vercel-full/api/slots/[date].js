import { generateSlots } from '../../lib/slots.js';

export default async function handler(req, res) {
  try {
    const { date } = req.query;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
      return res.status(400).json({ error: 'Invalid date' });
    }
    const result = await generateSlots(date);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
