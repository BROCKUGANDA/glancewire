/**
 * Voice engine — deterministic intent grammar (EPIC 06).
 * Pure module: recognized command set, slot extraction, no I/O. ASR output and
 * typed fallback input both flow through the same parseIntent(). Deterministic
 * grammar guarantees the 13 supported commands always map predictably; unknown
 * utterances are reported honestly instead of guessed.
 */

export type VoiceIntent =
  | 'what_matters' | 'summarize_messages' | 'what_needs_reply' | 'read_latest'
  | 'summarize_conversation' | 'draft_reply' | 'make_shorter' | 'change_tone'
  | 'save_this' | 'remind_later' | 'mark_important' | 'send_reply' | 'cancel' | 'unknown'

export interface ParsedIntent {
  intent: VoiceIntent
  slots: {
    tone?: 'concise' | 'professional' | 'friendly' | 'direct'
    toneRaw?: string
    reminderPhrase?: string
  }
  /** Short echo of what the system understood — always shown back to the wearer. */
  understood: string
}

const TONES: Array<[RegExp, ParsedIntent['slots']['tone']]> = [
  [/concise|short(er)?|brief/i, 'concise'],
  [/professional|formal/i, 'professional'],
  [/friendly|warm|casual/i, 'friendly'],
  [/direct|blunt|firm/i, 'direct'],
]

export const parseIntent = (transcript: string): ParsedIntent => {
  const t = transcript.trim().toLowerCase().replace(/[.!?]+$/, '')
  const understood = (raw: string): ParsedIntent['understood'] => raw.length > 90 ? `${raw.slice(0, 87)}…` : raw

  if (!t) return { intent: 'unknown', slots: {}, understood: '' }

  if (/\b(never\s?mind|cancel|stop|abort|forget it)\b/.test(t)) {
    return { intent: 'cancel', slots: {}, understood: understood(transcript) }
  }
  if (/\bwhat\s+(?:matters|matters\s+now|is\s+important|do\s+i\s+have)\b|\banything\s+(?:important|urgent)\b/.test(t)) {
    return { intent: 'what_matters', slots: {}, understood: understood(transcript) }
  }
  if (/\bsummar(y|ize)\s+(my\s+)?(messages|day|inbox)\b|\bbrief(ing)?\b/.test(t)) {
    return { intent: 'summarize_messages', slots: {}, understood: understood(transcript) }
  }
  if (/\bwhat\s+needs?\s+(a\s+)?(reply|answers?|responses?)\b|\bwho\s+is\s+waiting\b/.test(t)) {
    return { intent: 'what_needs_reply', slots: {}, understood: understood(transcript) }
  }
  if (/\bread\s+(the\s+)?(latest|newest|first|top|next)\b|\bwhat\s+is\s+it\b/.test(t)) {
    return { intent: 'read_latest', slots: {}, understood: understood(transcript) }
  }
  if (/\bsummar(y|ize)\s+(this\s+)?(conversation|thread|chat)\b/.test(t)) {
    return { intent: 'summarize_conversation', slots: {}, understood: understood(transcript) }
  }
  if (/\bdraft\s+(a\s+)?reply\b|\bwrite\s+(a\s+)?reply\b|\breply\s+to\s+this\b/.test(t)) {
    return { intent: 'draft_reply', slots: {}, understood: understood(transcript) }
  }
  if (/\b(make|shorten|cut)\b.*\bshorter\b|\bshorten\b/.test(t)) {
    return { intent: 'make_shorter', slots: {}, understood: understood(transcript) }
  }
  if (/\b(change|make)\b.*\btone\b|\bmore\s+(professional|friendly|concise|direct|formal|casual)\b/.test(t)) {
    const tone = TONES.find(([re]) => re.test(t))?.[1]
    return { intent: 'change_tone', slots: { tone, toneRaw: tone ? undefined : transcript.slice(0, 60) }, understood: understood(transcript) }
  }
  if (/\bsave\s+(this|it|that)\b|\bkeep\s+(this|it|that)\b/.test(t)) {
    return { intent: 'save_this', slots: {}, understood: understood(transcript) }
  }
  if (/\bremind\s+me\b/.test(t)) {
    return { intent: 'remind_later', slots: { reminderPhrase: transcript.slice(0, 80) }, understood: understood(transcript) }
  }
  if (/\bmark\s+(this|it|that)?\s*(as\s+)?important\b/.test(t)) {
    return { intent: 'mark_important', slots: {}, understood: understood(transcript) }
  }
  if (/\bsend\s+(this|it|that|the\s+reply)\b|\bconfirm\s+send\b|\byes,\s*send\b/.test(t)) {
    return { intent: 'send_reply', slots: {}, understood: understood(transcript) }
  }
  return { intent: 'unknown', slots: {}, understood: understood(transcript) }
}

export const SUPPORTED_COMMANDS: Array<{ phrase: string; intent: VoiceIntent }> = [
  { phrase: 'What matters?', intent: 'what_matters' },
  { phrase: 'Summarize my messages', intent: 'summarize_messages' },
  { phrase: 'What needs a reply?', intent: 'what_needs_reply' },
  { phrase: 'Read the latest important message', intent: 'read_latest' },
  { phrase: 'Summarize this conversation', intent: 'summarize_conversation' },
  { phrase: 'Draft a reply', intent: 'draft_reply' },
  { phrase: 'Make it shorter', intent: 'make_shorter' },
  { phrase: 'Change the tone (professional / friendly / concise / direct)', intent: 'change_tone' },
  { phrase: 'Save this', intent: 'save_this' },
  { phrase: 'Remind me later', intent: 'remind_later' },
  { phrase: 'Mark as important', intent: 'mark_important' },
  { phrase: 'Send this reply', intent: 'send_reply' },
  { phrase: 'Cancel', intent: 'cancel' },
]
