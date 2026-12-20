export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export function formatDateTime(timestamp: number, timeZone: string): string {
  return new Intl.DateTimeFormat('uk-UA', {
    timeZone,
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(new Date(timestamp * 1000));
}

export function formatDate(timestamp: number, timeZone: string): string {
  return new Intl.DateTimeFormat('uk-UA', {
    timeZone,
    dateStyle: 'long',
  }).format(new Date(timestamp * 1000));
}

export function formatPrice(amount: number, currency: string): string {
  return new Intl.NumberFormat('uk-UA', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(amount);
}
