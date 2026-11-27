/** Allow a user-selected private LAN service over HTTP, or any HTTPS service. */
export function validServiceUrl(value: string) {
  if (!value) return true;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash || !url.hostname) return false;
    if (url.protocol === 'https:') return true;
    if (url.protocol !== 'http:') return false;
    if (url.hostname === 'localhost' || url.hostname === '[::1]' || url.hostname.endsWith('.local')) return true;
    const ipv4 = url.hostname.split('.');
    if (ipv4.length !== 4 || ipv4.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
    const [a, b] = ipv4.map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  } catch {
    return false;
  }
}
