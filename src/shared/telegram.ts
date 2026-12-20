import type { Context } from 'grammy';

function errorDescription(error: unknown): string {
  const err = error as { description?: string; message?: string };
  return err?.description || err?.message || String(error);
}

function isMessageNotModifiedError(error: unknown): boolean {
  return errorDescription(error).includes('message is not modified');
}

function isMessageNotEditableError(error: unknown): boolean {
  const description = errorDescription(error);
  return (
    description.includes("message can't be edited")
    || description.includes('message to edit not found')
    || description.includes('there is no text in the message to edit')
  );
}

type ReplyOptions = Parameters<Context['reply']>[1];
type EditOptions = Parameters<Context['editMessageText']>[1];
type AnswerCallbackOptions = Parameters<Context['answerCallbackQuery']>[0];

export async function safeEditOrReply(
  ctx: Context,
  text: string,
  options: ReplyOptions = {},
  { edit = true }: { edit?: boolean } = {},
): Promise<unknown> {
  if (edit && ctx.callbackQuery?.message) {
    try {
      return await ctx.editMessageText(text, options as EditOptions);
    } catch (error) {
      if (isMessageNotModifiedError(error)) {
        return ctx.callbackQuery.message;
      }
      if (!isMessageNotEditableError(error)) {
        throw error;
      }
    }
  }
  return ctx.reply(text, options);
}

export async function safeAnswerCallback(ctx: Context, options?: AnswerCallbackOptions): Promise<void> {
  if (!ctx.callbackQuery) return;
  try {
    await ctx.answerCallbackQuery(options);
  } catch {
  }
}
