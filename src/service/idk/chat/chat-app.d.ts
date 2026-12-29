/* Generated: do not edit. */
/**
 * What an in-chat screen may hold. A tool describes its screen as plain data and the shared view draws it, so every app
 * gets the same layout, keyboard behaviour and wording, and no app ships markup or script of its own into a chat.
 */

/** Another call to one of the app's own tools. The server decides access again on every one. */
export type Call = { tool: string; args?: Record<string, unknown> };

export type Row = {
  id: string;
  title: string;
  /** Before the title, such as a start time. */
  lead?: string;
  /** Under the title. */
  meta?: string;
  badge?: string;
  /** Pressing the row opens another screen. */
  open?: Call;
  /**
   * Pressing the row selects it: `note` appears under it, and `says` tells the assistant what is selected. `ask` is a
   * follow-up the person can send with one press.
   */
  pick?: { says: string; note?: string; ask?: string };
};

export type Run = { text: string; href?: string; strong?: boolean; em?: boolean; code?: boolean };

export type Block =
  | { type: 'heading'; text: string }
  | { type: 'text'; runs: Run[] }
  | { type: 'list'; ordered?: boolean; items: Run[][] }
  | { type: 'table'; head: string[]; rows: string[][] }
  | { type: 'code'; text: string };

export type Field =
  | { type: 'search'; name: string; label: string; value?: string; maxLength?: number }
  | { type: 'choice'; name: string; label: string; value?: string; options: { value: string; label: string }[] };

export type Screen = {
  title: string;
  /** One line under the title. */
  line?: string;
  notices?: { tone: 'info' | 'warning'; text: string }[];
  back?: Call & { label: string };
  /** Fields that ask the same tool again. An empty field is left out of the call. */
  form?: Call & { fields: Field[]; submit?: string };
  /** Text to read, above any rows. */
  blocks?: Block[];
  groups?: { label?: string; rows: Row[] }[];
  /** The id of the row already selected. */
  selected?: string;
  /** Said when there are no rows. */
  empty?: string;
  refresh?: Call;
  /** The same thing in the app itself. */
  link?: { label: string; href: string };
};

export declare const SCREEN_META_KEY: string;

export type ChatTool<Caller, Args = Record<string, unknown>> = {
  name: string;
  title: string;
  description: string;
  /** JSON Schema for the arguments, as the assistant sees it. */
  inputSchema: Record<string, unknown>;
  /** Checks the arguments. Throw to refuse them; the message is shown. */
  parse(raw: Record<string, unknown>): Args;
  run(args: Args, caller: Caller): Promise<ChatResult>;
};

/** `text` is the whole answer for an assistant that draws no screens. */
export type ChatResult = { text: string; data: Record<string, unknown>; screen: Screen };

export type Authentication<Caller> = { caller: Caller } | { refuse: 401 | 403 | 503 };

export type ChatAppOptions<Caller> = {
  name: string;
  title: string;
  version: string;
  instructions: string;
  /** The app's `ui://` address for its screen. */
  viewUri: string;
  tools: ChatTool<Caller, any>[];
  /** Where the app describes its own sign-in (RFC 9728). A 401 points there, so an assistant can start signing the person in. */
  resourceMetadata?: string;
  /** Works out who is calling from this request alone. */
  authenticate(request: Request): Promise<Authentication<Caller>>;
  /** Told the tool name and the kind of failure, never what was asked or answered. */
  onError?(tool: string, error: unknown): void;
};

/** A refusal the person may read. Anything else a tool throws is reported as "could not be read". */
export declare class ChatAppError extends Error {}

export declare function createChatApp<Caller>(options: ChatAppOptions<Caller>): (request: Request) => Promise<Response>;
