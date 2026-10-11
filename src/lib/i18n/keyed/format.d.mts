export type MessageNode =
  | { type: 'text'; value: string }
  | { type: 'argument'; name: string }
  | { type: 'pound' }
  | { type: 'plural'; name: string; kind: 'plural' | 'selectordinal'; offset: number; options: Record<string, MessageNode[]> }
export function parseMessage(template: string): MessageNode[]
export function messageSignature(nodes: MessageNode[]): Record<string, 'number' | 'string | number'>
export function formatMessage(nodes: MessageNode[], locale: string, params: Readonly<Record<string, string | number>>): string
