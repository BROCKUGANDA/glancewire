'use client'

/**
 * Companion UI state: the shared "wearer context" that voice commands and the G2
 * simulator operate on (active signal / conversation / draft), mirroring the G2
 * state machine's notion of the current item.
 */
import { create } from 'zustand'

interface WearerState {
  activeSignalId: string | null
  activeConversationId: string | null
  activeDraftId: string | null
  activeDraftBody: string | null
  setActive: (patch: Partial<Omit<WearerState, 'setActive'>>) => void
}

export const useWearer = create<WearerState>((set) => ({
  activeSignalId: null,
  activeConversationId: null,
  activeDraftId: null,
  activeDraftBody: null,
  setActive: (patch) => set(patch),
}))
