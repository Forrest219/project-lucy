export function displayTitle(title: string): string {
  return title.replace(/^\d+(?:\.\d+)*\.?\s*/, "").trim();
}

export function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { hour12: false });
}
