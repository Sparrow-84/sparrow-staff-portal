// Volunteer and LCP family chats inside the normal staff Messages list
// (migration 0264). They're "external" conversations: they don't live in the
// staff chat tables, but they show in the same list, with a tag, and count
// toward the same unread badge.
//
// Volunteer chats use the same thread screen as LCP family chats (StaffThread)
// through a small adapter, so all three message screens look and work alike.
import { supabase } from './supabase';
import type { Message, MessageReaction } from './lcp-types';

export interface ExternalConversation {
  kind: 'volunteer' | 'lcp_family';
  ext_key: string;            // 'vol:<partner>:<program>' or 'fam:<family>'
  partner_id: string | null;
  program_key: string | null;
  family_id: string | null;
  title: string;
  tag: string;                // "Volunteer · LCP" / "LCP family"
  last_message_at: string;
  last_body: string | null;
  last_attachment_kind: 'voice' | 'image' | null;
  unread: number;
}

/** [] before 0264 runs (or for non-staff). */
export async function listExternalConversations(): Promise<ExternalConversation[]> {
  const { data, error } = await supabase.rpc('staff_external_conversations');
  if (error) return [];
  return (data ?? []) as ExternalConversation[];
}

/** Ask the server to send the phone notification for a message just sent. Never blocks. */
export function pushForMessage(kind: 'volunteer' | 'lcp_family', messageId: string): void {
  void supabase.functions.invoke('message-push', { body: { kind, messageId } }).catch(() => undefined);
}

export async function markFamilyRead(familyId: string): Promise<void> {
  await supabase.rpc('lcp_messages_staff_mark_read', { p_family: familyId });
}

// ─── Volunteer threads ───────────────────────────────────────────────

interface VolunteerMessageRow {
  id: string;
  partner_id: string;
  program_key: string;
  sender_kind: 'staff' | 'volunteer';
  sender_id: string | null;
  body: string;
  voice_url: string | null;
  voice_duration: number | null;
  image_url: string | null;
  reply_to_id: string | null;
  edited_at: string | null;
  created_at: string;
}

export const volunteerThreadKey = (partnerId: string, program: string) => `vol:${partnerId}:${program}`;

/** Volunteer messages in the LCP thread shape StaffThread expects ("family" = the other side). */
export async function fetchVolunteerThread(partnerId: string, program: string): Promise<Message[]> {
  const { data, error } = await supabase
    .from('volunteer_messages')
    .select('*')
    .eq('partner_id', partnerId)
    .eq('program_key', program)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return ((data ?? []) as VolunteerMessageRow[]).reverse().map((m) => ({
    id: m.id,
    family_id: volunteerThreadKey(partnerId, program),
    sender_kind: m.sender_kind === 'staff' ? 'staff' : 'family',
    sender_id: m.sender_id,
    body: m.body,
    created_at: m.created_at,
    read_at: null,
    image_url: m.image_url,
    voice_url: m.voice_url,
    voice_duration: m.voice_duration,
    reply_to_id: m.reply_to_id,
    edited_at: m.edited_at,
  }));
}

export async function markVolunteerThreadRead(partnerId: string, program: string): Promise<void> {
  await supabase.rpc('volunteer_messages_mark_read', { p_partner: partnerId, p_program: program });
}

/** Programs this staff member can message this volunteer in. */
export async function volunteerChatOptions(partnerId: string): Promise<{ program_key: string; label: string }[]> {
  const { data, error } = await supabase.rpc('staff_volunteer_chat_options', { p_partner: partnerId });
  if (error) return [];
  return (data ?? []) as { program_key: string; label: string }[];
}

/** The send/edit/react functions StaffThread uses, pointed at one volunteer chat. */
export interface ThreadApi {
  send(body: string, senderId: string, voice?: { url: string; duration: number }, imageUrl?: string, replyToId?: string): Promise<void>;
  edit(messageId: string, body: string): Promise<void>;
  remove(messageId: string): Promise<void>;
  uploadImage(file: File): Promise<{ url: string }>;
  uploadVoice(blob: Blob): Promise<{ url: string }>;
  fetchReactions(): Promise<MessageReaction[]>;
  addReaction(messageId: string, emoji: string, userId: string): Promise<void>;
  removeReaction(messageId: string, emoji: string, userId: string): Promise<void>;
}

async function upload(path: string, file: Blob, contentType?: string): Promise<{ url: string }> {
  const { error } = await supabase.storage.from('volunteer-chat').upload(path, file, { contentType, upsert: false });
  if (error) throw new Error(error.message);
  return { url: supabase.storage.from('volunteer-chat').getPublicUrl(path).data.publicUrl };
}

export function volunteerThreadApi(partnerId: string, program: string): ThreadApi {
  return {
    async send(body, senderId, voice, imageUrl, replyToId) {
      const { data, error } = await supabase
        .from('volunteer_messages')
        .insert({
          partner_id: partnerId,
          program_key: program,
          sender_kind: 'staff',
          sender_id: senderId,
          body,
          ...(voice ? { voice_url: voice.url, voice_duration: voice.duration } : {}),
          ...(imageUrl ? { image_url: imageUrl } : {}),
          ...(replyToId ? { reply_to_id: replyToId } : {}),
        })
        .select('id')
        .single();
      if (error) throw new Error(error.message);
      pushForMessage('volunteer', data.id as string);
    },
    async edit(messageId, body) {
      const { error } = await supabase.from('volunteer_messages').update({ body, edited_at: new Date().toISOString() }).eq('id', messageId);
      if (error) throw new Error(error.message);
    },
    async remove(messageId) {
      const { error } = await supabase.from('volunteer_messages').delete().eq('id', messageId);
      if (error) throw new Error(error.message);
    },
    uploadImage(file) {
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
      return upload(`staff/${partnerId}/${Date.now()}.${ext || 'jpg'}`, file, file.type || undefined);
    },
    uploadVoice(blob) {
      return upload(`staff/${partnerId}/${Date.now()}.webm`, blob, blob.type || 'audio/webm');
    },
    async fetchReactions() {
      const { data: msgs } = await supabase.from('volunteer_messages').select('id').eq('partner_id', partnerId).eq('program_key', program);
      const ids = (msgs ?? []).map((m) => m.id as string);
      if (ids.length === 0) return [];
      const { data, error } = await supabase.from('volunteer_message_reactions').select('id, message_id, user_id, emoji').in('message_id', ids);
      if (error) return [];
      return (data ?? []) as MessageReaction[];
    },
    async addReaction(messageId, emoji, userId) {
      await supabase.from('volunteer_message_reactions').insert({ message_id: messageId, user_id: userId, emoji });
    },
    async removeReaction(messageId, emoji, userId) {
      await supabase.from('volunteer_message_reactions').delete().eq('message_id', messageId).eq('emoji', emoji).eq('user_id', userId);
    },
  };
}

/** Open the Messages panel on a given conversation (used by "Message" buttons). */
export const OPEN_CHAT_EVENT = 'sparrow:openChat';
export function openChat(key: string, meta?: { title: string; tag: string }): void {
  sessionStorage.setItem('sparrow.pendingChatOpen', key);
  if (meta) sessionStorage.setItem('sparrow.pendingChatMeta', JSON.stringify({ key, ...meta }));
  window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT, { detail: key }));
}
