import type { Receipt } from "./types.ts";

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function badgeText(receipt: Receipt, verified: boolean): string {
  if (!verified) return "invalid";
  const parts: string[] = [];
  const totalTests = receipt.summary.tests.passed + receipt.summary.tests.failed;
  if (receipt.summary.tests.failed > 0) {
    parts.push("failed");
  } else {
    parts.push("verified");
  }
  if (totalTests > 0) {
    parts.push(totalTests === 1 ? "1 test" : `${totalTests} tests`);
  }
  if (receipt.summary.costUsd !== null) {
    parts.push(`$${receipt.summary.costUsd.toFixed(2)}`);
  }
  return parts.join(" · ");
}

export function renderBadge(receipt: Receipt, options: { verified?: boolean } = {}): string {
  const verified = options.verified ?? true;
  const label = "receipt";
  const value = badgeText(receipt, verified);
  const color = !verified || receipt.summary.tests.failed > 0 ? "#cf222e" : "#2da44e";
  const labelWidth = 68;
  const valueWidth = Math.max(52, Math.ceil(value.length * 6.4) + 18);
  const width = labelWidth + valueWidth;
  const valueX = labelWidth + valueWidth / 2;
  const aria = `${label}: ${value}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="22" role="img" aria-label="${escapeXml(aria)}">
  <title>${escapeXml(aria)}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#ffffff" stop-opacity=".14"/>
    <stop offset="1" stop-color="#000000" stop-opacity=".12"/>
  </linearGradient>
  <clipPath id="r">
    <rect width="${width}" height="22" rx="5" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelWidth}" height="22" fill="#1f2328"/>
    <rect x="${labelWidth}" width="${valueWidth}" height="22" fill="${color}"/>
    <rect width="${width}" height="22" fill="url(#s)"/>
  </g>
  <g fill="none" stroke="#ffffff" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">
    <rect x="8" y="6" width="10" height="11" rx="1.5"/>
    <path d="M10.5 9.2h5M10.5 11.6h5M10.5 14h3"/>
  </g>
  <g fill="#ffffff" font-family="ui-sans-serif, system-ui, -apple-system, sans-serif" font-size="11" font-weight="600">
    <text x="22" y="15.2">${escapeXml(label)}</text>
    <text x="${valueX}" y="15.2" text-anchor="middle">${escapeXml(value)}</text>
  </g>
</svg>
`;
}
