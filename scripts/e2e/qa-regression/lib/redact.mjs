// 落盘前脱敏：把已知秘密值（token、对照库口令）替换掉，并对超长字段截断。
export function makeRedactor(secrets) {
  const list = [...new Set(secrets.filter((s) => typeof s === "string" && s.length >= 6))];
  return (value) => {
    let s = typeof value === "string" ? value : JSON.stringify(value);
    for (const secret of list) s = s.replaceAll(secret, "<redacted>");
    return typeof value === "string" ? s : JSON.parse(s);
  };
}

export const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…(+${t.length - n})` : t;
};
