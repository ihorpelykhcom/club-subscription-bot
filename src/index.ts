import { handlePaymentWebhook, handleScheduled, handleTelegramWebhook } from './app/webhook.ts';
import type { ClubEnv } from './config/env.ts';

const PAYMENT_RETURN_HTML = `<!doctype html>
<html lang="uk">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Оплата обробляється</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; display: flex; min-height: 100vh; margin: 0; align-items: center; justify-content: center; background: #f5f7fa; color: #1f2937; padding: 24px; }
    main { max-width: 440px; background: #fff; padding: 32px; border-radius: 16px; box-shadow: 0 10px 30px rgba(0,0,0,.06); text-align: center; }
    h1 { font-size: 20px; margin: 0 0 12px; }
    p { line-height: 1.5; color: #4b5563; margin: 0; }
  </style>
</head>
<body>
  <main>
    <h1>Поверніться в Telegram</h1>
    <p>Перевірте розділ <b>«Моя підписка»</b> у боті. Щойно платіж підтвердиться, бот активує доступ і надішле одноразове запрошення (якщо ви ще не учасник клубу).</p>
  </main>
</body>
</html>`;

async function healthResponse(env: { DB?: D1Database; BOT_ID?: string }): Promise<Response> {
  let db: 'ok' | 'error' = 'ok';
  try {
    if (!env.DB) throw new Error('missing_db');
    await env.DB.prepare('SELECT 1').first();
  } catch {
    db = 'error';
  }
  return new Response(
    JSON.stringify({
      ok: db === 'ok',
      botId: env.BOT_ID ?? null,
      db,
      timestamp: new Date().toISOString(),
    }),
    {
      status: db === 'ok' ? 200 : 503,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    },
  );
}

export default {
  async fetch(request: Request, env: ClubEnv, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method === 'POST' && pathname === '/telegram') return handleTelegramWebhook(request, env, ctx);
    if (request.method === 'POST' && pathname === '/payments/webhook') return handlePaymentWebhook(request, env, ctx);
    if (request.method === 'GET' && pathname === '/payment-return') {
      return new Response(PAYMENT_RETURN_HTML, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    if (request.method === 'GET' && pathname === '/health') return healthResponse(env);
    if (request.method === 'GET' && pathname === '/') return new Response('Club subscription bot is running');
    return new Response('Not found', { status: 404 });
  },

  async scheduled(event: ScheduledEvent, env: ClubEnv, ctx: ExecutionContext): Promise<void> {
    const task = handleScheduled(event, env, ctx);
    if (typeof ctx?.waitUntil === 'function') {
      ctx.waitUntil(task);
    } else {
      await task;
    }
  },
};
