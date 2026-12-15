// The four volunteer emails staff send with one click (approved 2026-12-15).
// Each starts from the wording below; staff can change any of it in the
// preview before sending. send-volunteer-email (kind 'compose') wraps it in the
// branded calendar-invite look and sends it from the staff member's own Gmail.
import { supabase } from './supabase';
import { VOLUNTEER_APP_URL } from './volunteers';

export type VolunteerEmailKind = 'welcome' | 'cleared' | 'closeout' | 'thanks';

export interface EmailDraft {
  subject: string;
  eyebrow: string;
  heading: string;
  greeting: string;
  intro: string[];
  box: {
    label?: string;
    lines?: string[];
    bullets?: string[];
    items?: { label: string; url: string | null }[];
    button?: { label: string; url: string };
  } | null;
  outro: string[];
  note: string;
  logText: string;
}

/** How each program is written in an email the first time it's named. */
const PROGRAM_EMAIL_NAME: Record<string, string> = {
  lcp: 'the LifeChange Program (LCP)',
  toc: 'Twin Oaks',
  general: 'Sparrow',
  partnerships: "Sparrow's prayer team",
};
export const programEmailName = (key: string, label: string) => PROGRAM_EMAIL_NAME[key] ?? label;

const article = (word: string) => (/^[aeiou]/i.test(word.trim()) ? 'an' : 'a');
const NEWSLETTER_LINE = 'Stay connected with Sparrow through The Sparrow Monthly, our monthly newsletter.';

export function welcomeDraft(firstName: string, forms: { label: string; url: string | null }[]): EmailDraft {
  return {
    subject: 'Welcome to volunteering with Sparrow',
    eyebrow: 'Volunteering',
    heading: "Welcome! Let's get you started",
    greeting: `Hi ${firstName},`,
    intro: [
      forms.length
        ? 'Thank you for wanting to volunteer with Sparrow! Please sign these forms to get started. Each takes just a few minutes online.'
        : 'Thank you for wanting to volunteer with Sparrow!',
    ],
    box: forms.length ? { label: 'Forms to sign', items: forms } : null,
    outro: [
      forms.length
        ? "Once they're signed, we'll connect you with the team you're interested in for an interview."
        : "We'll connect you with the team you're interested in for an interview.",
      'Questions? Just reply to this email.',
    ],
    note: '',
    logText: 'Welcome + forms email sent',
  };
}

/** The app link with "Create your password" + their email pre-filled. */
export function appLinkFor(email: string | null | undefined): string {
  if (!VOLUNTEER_APP_URL) return '';
  return email ? `${VOLUNTEER_APP_URL}${VOLUNTEER_APP_URL.includes('?') ? '&' : '?'}new=1&email=${encodeURIComponent(email)}` : VOLUNTEER_APP_URL;
}

export function clearedDraft(firstName: string, role: string, programKey: string, programLabel: string, email?: string | null): EmailDraft {
  const lines = ['Your volunteer coordinator will reach out about your first steps.'];
  if (VOLUNTEER_APP_URL) {
    lines.push('Your volunteer app is where you can see your schedule, sign up for open spots, log your hours, and message your coordinator.');
    lines.push("No download needed. The button opens it right away. The first time, you'll create a password with this email address. On your phone, you can then add it to your home screen so it works like an app.");
  }
  return {
    subject: "You're all set to volunteer with Sparrow",
    eyebrow: 'Volunteering',
    heading: "You're all set to volunteer!",
    greeting: `Hi ${firstName},`,
    intro: [`Your paperwork is complete, and you're all set to serve as ${article(role)} ${role} with ${programEmailName(programKey, programLabel)}.`],
    box: {
      label: "What's next",
      lines,
      ...(VOLUNTEER_APP_URL ? { button: { label: 'Open the volunteer app', url: appLinkFor(email) } } : {}),
    },
    outro: ['Thank you for serving with us!'],
    note: '',
    logText: `"You're all set" email sent (${role})`,
  };
}

export function closeoutDraft(firstName: string, otherRoles: string[]): EmailDraft {
  return {
    subject: 'Thank you for your interest in volunteering with Sparrow',
    eyebrow: 'Volunteering',
    heading: 'Thank you for your interest',
    greeting: `Hi ${firstName},`,
    intro: [
      'Thank you so much for your interest in volunteering with Sparrow, and for taking the time to meet with us.',
      "Right now, we don't have a volunteer spot that's the right match.",
    ],
    box: otherRoles.length
      ? { label: 'Other ways to serve right now', lines: ["The role you asked about isn't open, but these are:"], bullets: otherRoles }
      : null,
    outro: [
      ...(otherRoles.length ? ['If any of these interest you, just reply to this email.'] : []),
      "We're grateful you reached out, and our door is always open.",
      NEWSLETTER_LINE,
      'Thank you again for your heart to serve.',
    ],
    note: '',
    logText: 'Kind close-out email sent',
  };
}

export function thanksDraft(firstName: string, role: string, programKey: string, programLabel: string): EmailDraft {
  return {
    subject: 'Thank you for volunteering with Sparrow',
    eyebrow: 'Volunteering',
    heading: 'Thank you for serving',
    greeting: `Hi ${firstName},`,
    intro: [
      `Thank you for the time and heart you've given as ${article(role)} ${role} with ${programEmailName(programKey, programLabel)}.`,
      "Sparrow truly couldn't do what we do without volunteers like you. You brought your time, your care, and your gifts, and that made a real difference for the families we serve. We're so thankful for you.",
      "We've updated our records so you won't get volunteer reminders. If you'd ever like to serve again, just reply to this email. We'd love to have you back.",
      NEWSLETTER_LINE,
    ],
    box: null,
    outro: [],
    note: '',
    logText: 'Thank-you email sent',
  };
}

/** Send an edited draft from the signed-in staff member's Gmail. Throws with a readable reason. */
export async function sendVolunteerDraft(partnerId: string, draft: EmailDraft): Promise<void> {
  const { data, error } = await supabase.functions.invoke<{ sent?: boolean; error?: string }>('send-volunteer-email', {
    body: {
      partnerId,
      kind: 'compose',
      subject: draft.subject,
      eyebrow: draft.eyebrow,
      heading: draft.heading,
      greeting: draft.greeting,
      intro: draft.intro,
      box: draft.box,
      outro: draft.outro,
      note: draft.note.trim() || null,
      logText: draft.logText,
    },
  });
  if (error) {
    let reason = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try { reason = ((await ctx.json()) as { error?: string }).error ?? reason; } catch { /* keep message */ }
    }
    throw new Error(reason);
  }
  if (!data?.sent) throw new Error(data?.error ?? "The email didn't send.");
}
