/** REQ-0316 G-06 — independent diagnostic counter for unauthenticated GET /mcp 404 probes. */
let mcpGet404Total = 0;

export function noteMcpGet404(): void {
  mcpGet404Total += 1;
}

export function getMcpGet404Total(): number {
  return mcpGet404Total;
}

export function resetMcpGet404TotalForTests(): void {
  mcpGet404Total = 0;
}
