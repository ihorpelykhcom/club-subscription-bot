const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (character) => HTML_ESCAPE_MAP[character] ?? character);
}

export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;

export function truncateTelegramMessage(text: string, maxLength = TELEGRAM_MAX_MESSAGE_LENGTH): string {
  if (text.length <= maxLength) return text;
  const limit = Math.max(0, maxLength - 1);
  const sliced = text.slice(0, limit);
  const lastBreak = sliced.lastIndexOf('\n');
  const cut = lastBreak > limit * 0.6 ? sliced.slice(0, lastBreak) : sliced;
  return `${cut}…`;
}

export function formatOrderLabel(orderId: number | null | undefined): string {
  return typeof orderId === 'number' && Number.isFinite(orderId) ? `#${orderId}` : '(невідоме замовлення)';
}
