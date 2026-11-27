export function androidDrawableUri(resource: string, extension: string): string | undefined {
  if (!/^[a-z][a-z0-9_]*$/.test(resource) || !/^[a-z0-9]+$/.test(extension)) return;
  return `file:///android_res/drawable/${resource}.${extension}`;
}
