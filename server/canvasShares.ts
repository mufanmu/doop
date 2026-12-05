import { eq } from 'drizzle-orm'
import { db } from './db/index.ts'
import * as authSchema from './db/auth-schema.ts'
import { mailerConfigured, mailText, sendMail } from './mailer.ts'
import { canvasLink } from './links.ts'
import type { Canvas } from '../shared/types.ts'

/**
 * The "shared with you" email: an owner invited an existing account to a
 * canvas. Sent once, when the membership is new; requires SMTP like every
 * other courtesy email (server/mailer.ts), and never goes to a banned account.
 */

interface Person {
  name: string
  email: string
}

export function shareEmail(
  inviter: Person,
  invitee: Person,
  canvas: Pick<Canvas, 'id' | 'name'>,
): { to: string; subject: string; text: string } {
  const title = `“${canvas.name}”`
  return {
    to: invitee.email,
    subject: mailText(`${inviter.name} shared ${title} with you`, `${inviter.name} 与你共享了 ${title}`),
    text: mailText(
      `Hi ${invitee.name || 'there'},\n\n${inviter.name} (${inviter.email}) invited you to collaborate on ${title} on doop. You can view, comment and edit.\n\nOpen the canvas:\n${canvasLink(canvas.id)}\n\nIt is also listed under “Shared with me” on your home page.\n`,
      `${invitee.name || '你好'}，\n\n${inviter.name}（${inviter.email}）邀请你在 Doop 上协作。你可以查看、评论和编辑 ${title}。\n\n打开画布\n${canvasLink(canvas.id)}\n\n也可以在首页的「与我共享」中找到它。\n`,
    ),
  }
}

export async function emailShare(inviter: Person, inviteeId: string, canvas: Pick<Canvas, 'id' | 'name'>) {
  if (!mailerConfigured) return
  try {
    const [row] = await db
      .select({ name: authSchema.user.name, email: authSchema.user.email, banned: authSchema.user.banned })
      .from(authSchema.user)
      .where(eq(authSchema.user.id, inviteeId))
    if (!row || row.banned) return
    await sendMail(shareEmail(inviter, row, canvas))
  } catch (err) {
    console.error(`[share] email to ${inviteeId} failed`, err)
  }
}
