/** Заметка по лиду в ленте чата. */
export type InboxNote = Readonly<{ id: string; at: string; author: string; body: string }>;
