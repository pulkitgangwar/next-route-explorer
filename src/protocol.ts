// Messages between the extension and the request panel.

export interface Draft {
  baseUrl: string;
  method: string;
  values: Record<string, string>;
  query: string;
  headers: string;
  body: string;
}

export interface Target {
  key: string;
  path: string;
  methods: string[];
  file: string;
  draft: Draft;
}

export interface Reply {
  status: number;
  statusText: string;
  ms: number;
  size: number;
  headers: [string, string][];
  body: string;
  note: string;
}

export type ToPanel =
  | { type: 'load'; target: Target }
  | { type: 'reply'; id: number; reply: Reply }
  | { type: 'failed'; id: number; message: string };

export type FromPanel =
  | { type: 'ready' }
  | { type: 'draft'; key: string; draft: Draft }
  | { type: 'send'; id: number; key: string; draft: Draft }
  | { type: 'cancel' }
  | { type: 'open'; key: string };
