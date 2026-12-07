// Shared types used by the server and the browser.

export type Credential = "MD" | "DO" | "NP" | "PA" | "RN" | "Other";

/** admin manages accounts; reviewer adds charts and reviews summaries. */
export type Role = "admin" | "provider";

export type ProviderProfile = {
  credentials: Credential;
  specialty: string;
  npi?: string;
};

/** A logged-in account as the app sees it (never includes the password hash). */
export type User = {
  id: string;
  role: Role;
  email: string;
  name: string;
  createdAt: string;
} & Partial<ProviderProfile>;

/** A reviewer account: a user with a profile. */
export type Provider = User & ProviderProfile & { role: "provider" };

/** What is saved in data/accounts.json. */
export type StoredAccount = User & { passwordHash: string };

/** A friendly error that is safe to show in the UI. */
export type AppError = {
  title: string;
  message: string;
  status?: number | null;
  code?: string;
  requestId?: string;
};

/** One request made to Sully, recorded for the developer panel. */
export type ApiCall = {
  id: string;
  label: string;
  method: string;
  path: string;
  requestHeaders: Record<string, string>;
  requestBody?: string; // truncated for display
  status: number | null;
  ok: boolean;
  latencyMs: number;
  requestId?: string;
  responsePreview?: string;
  error?: string;
  curl: string;
  demo: boolean;
  note?: string;
  usage?: { promptTokens: number; completionTokens: number };
  at: string;
};

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

// ---------- Pages ----------

/** What the page header says (read by Text to JSON, compared with the chart's patient in plain code). */
export type PageHeader = {
  patientName: string | null;
  dob: string | null; // YYYY-MM-DD
  docType: string | null; // "Emergency Department Note", "Laboratory Report"
  date: string | null; // date of service, YYYY-MM-DD
  author: string | null;
  facility: string | null;
};

/**
 * ok             read and used
 * other_patient  the header names another patient: excluded, never summarized
 * duplicate      word for word the same as an earlier page: not read again
 * blank          no text worth reading (cover sheets with no clinical content still count as ok)
 */
export type PageStatus = "ok" | "other_patient" | "duplicate" | "blank";

export type Page = {
  n: number;
  text: string;
  /** text = the PDF's own text layer or pasted text; ocr = read from the page image on this server. */
  source: "text" | "ocr";
  /** OCR mean confidence, 0-100. */
  confidence?: number;
  /** True when a page image is stored (data/charts/<id>/page-<n>.png). */
  image?: boolean;
  status: PageStatus;
  duplicateOf?: number;
  header?: PageHeader;
  /** Why the page was excluded, in plain words. */
  note?: string;
};

// ---------- Facts ----------

export type FactType = "encounter" | "diagnosis" | "symptom" | "exam" | "lab" | "imaging" | "procedure" | "medication" | "allergy" | "vital" | "function" | "plan" | "other";

export type MedStatus = "active" | "started" | "stopped" | "changed" | "held";
export type Side = "left" | "right" | "bilateral";
export type FunctionTopic = "lifting" | "standing" | "walking" | "sitting" | "driving" | "work_status" | "other";

/** Where a fact is stated. The quote is checked against the page text in plain code. */
export type Citation = { page: number; quote: string | null; found: boolean };

/**
 * One fact, after plain code merged copies of it from different pages.
 * `F12` = the 12th fact in date order.
 */
export type Fact = {
  id: string;
  type: FactType;
  /** Short label for chips, the timeline and the checks, e.g. "A1c 8.1% (high)". */
  label: string;
  name: string;
  value: string | null;
  /** YYYY-MM-DD: the date the fact states, else the page's date of service (dateFrom = "page"). */
  date: string | null;
  dateFrom: "fact" | "page" | null;
  /** The date as written, e.g. "Aug 5", "2 weeks ago". */
  when: string | null;
  side: Side | null;
  bodySite: string | null;
  negative: boolean;
  flag: "high" | "low" | "abnormal" | null;
  medStatus: MedStatus | null;
  dose: string | null;
  frequency: string | null;
  topic: FunctionTopic | null;
  /** Every page that states it, first page first. */
  cites: Citation[];
  /** The record gives only the month and year (the day in date is a placeholder). */
  monthOnly?: boolean;
};

/** A problem plain code found in the chart. The reviewer reads every one. */
export type FlagKind = "other_patient" | "duplicate" | "conflict" | "gap" | "undated" | "injection" | "low_ocr" | "quote";
export type Flag = {
  id: string; // C1, C2 ...
  kind: FlagKind;
  /** What is wrong, in plain words. */
  text: string;
  pages: number[];
  factIds: string[];
  /** For a conflict with more than two facts: the two groups that disagree. A sentence must cite one fact from each. */
  sides?: [string[], string[]];
  /** Only a sentence citing the first side must state the other (a denied history may be told without the denial). */
  firstSideOnly?: boolean;
};

export type ChartFacts = {
  facts: Fact[];
  flags: Flag[];
  /** Hash of the pages and the schema. A re-run with the same pages pays nothing. */
  key: string;
  /** Raw Text to JSON output per chunk, cached by chunk hash so a failed chunk is the only one paid again. */
  chunks: Record<string, unknown>;
  at: string;
};

// ---------- The summary M1 writes ----------

/** care = a clinician taking over care; review = a claim, legal or insurance reviewer. */
export type Purpose = "care" | "review";

export type Sentence = {
  id: string; // s1, s2 ...
  text: string;
  facts: string[]; // fact ids it states
  edited?: boolean;
};
export type Section = { key: string; sentences: Sentence[]; /** "code" = a list built from the facts by plain code; otherwise M1 wrote it. */ by?: "code" };

export type CheckId = "cited" | "coverage" | "numbers" | "dates" | "sides" | "negatives" | "medicines" | "conflicts" | "added" | "sources" | "quotes" | "flags";
export type Issue = {
  check: CheckId;
  text: string;
  sentenceId?: string;
  factId?: string;
  /** True when a rewrite cannot fix it (the chart itself has the problem). The reviewer still reads it. */
  noRewrite?: boolean;
};
export type CheckResult = { id: CheckId; label: string; pass: boolean; detail: string };

export type Summary = {
  purpose: Purpose;
  sections: Section[];
  /** Sentences M1 wrote that cite no fact. Not shown in the summary. */
  dropped: Array<{ text: string; why: string }>;
  checks: CheckResult[];
  issues: Issue[];
  /** 1 = first try passed, 2 = after the one rewrite. */
  attempts: number;
};

export type Step<T> = {
  status: "idle" | "running" | "done" | "error";
  startedAt?: string;
  finishedAt?: string;
  progress?: string;
  result?: T;
  error?: AppError;
};

// ---------- Charts ----------

export type Chart = {
  id: string;
  createdAt: string;
  updatedAt: string;
  demo: boolean;
  provider: Pick<Provider, "id" | "name" | "credentials" | "specialty">;
  /** The patient the chart is about, as staff entered it. Pages naming anyone else are excluded. */
  patient: { name: string; dob?: string; sex?: string };
  /** What the records are for, e.g. "New patient transfer" or "Claim 22-1043". */
  title: string;
  purpose: Purpose;
  /** For claims: the date of the accident or injury. History before it is listed separately. */
  eventDate?: string;
  pages: Page[];
  sample?: string;
  /** Where the pages came from, e.g. "chart.pdf, 18 pages". */
  sourceName: string;
  facts?: ChartFacts;
  draft: Step<Summary>;
  approved?: { by: string; at: string; acknowledgedIssues: number };
  calls: ApiCall[];
};
