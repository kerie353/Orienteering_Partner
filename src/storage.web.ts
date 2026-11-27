export async function get(key: string) {
  return localStorage.getItem(key);
}

export async function set(key: string, value: string) {
  localStorage.setItem(key, value);
}
