import { createContext } from 'react'

/** Provided by the editor: fill a missing image (local path) with an uploaded file. */
export const ImageSlotContext = createContext<((src: string, file: File) => Promise<void>) | null>(null)
