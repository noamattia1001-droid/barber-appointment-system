export default async function handler(req, res) {
  res.setHeader('Set-Cookie', 'admin_auth=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure');
  res.json({ success: true });
}
