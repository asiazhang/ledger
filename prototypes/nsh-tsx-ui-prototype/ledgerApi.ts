import process from "process";
import { pad2, type PeriodMode } from "./dateUtils";

export type TransactionKind =
  | "expense"
  | "income"
  | "transfer"
  | "refund"
  | "buy"
  | "sell"
  | "convert"
  | "split"
  | "dividend";

export interface TransactionRecord {
  id: string;
  kind: TransactionKind;
  amount_cents: number;
  currency_code: string;
  amount_native_cents: number;
  account_id: string | null;
  to_account_id: string | null;
  funding_account_id: string | null;
  category_id: string | null;
  merchant_id: string | null;
  policy_id: string | null;
  loan_id: string | null;
  refund_of_transaction_id: string | null;
  note: string | null;
  source_order_no: string | null;
  date: string;
  created_at: string;
  updated_at: string;
  version: number;
  device_id: string;
  is_deleted: boolean;
  source?: {
    kind: string;
    entity_id: string;
    display_name: string;
    status: string | null;
  } | null;
}

export interface TransactionSearchSummary {
  income_net_cents: number;
  expense_net_cents: number;
  transfer_cents: number;
  buy_cents: number;
  sell_cents: number;
}

export interface TransactionListResult {
  items: TransactionRecord[];
  total: number;
  summary: TransactionSearchSummary;
}

export interface CategoryRecord {
  id: string;
  name: string;
  kind: string;
  parent_id: string | null;
  icon: string | null;
  sort_order: number;
  is_deleted: boolean;
}

export interface AccountRecord {
  id: string;
  name: string;
  type: string;
  currency_code: string;
  is_archived?: boolean;
  is_deleted?: boolean;
}

export interface UpdateTransactionPayload {
  kind: TransactionKind;
  amount_cents: number;
  currency_code: string;
  account_id: string | null;
  to_account_id: string | null;
  funding_account_id: string | null;
  category_id: string | null;
  merchant_id: string | null;
  policy_id: string | null;
  loan_id: string | null;
  refund_of_transaction_id: string | null;
  note: string | null;
  source_order_no: string | null;
  date: string;
}

export interface ApiCallMetrics {
  endpoint: string;
  totalMs: number;
  parseMs: number;
  bytes: number;
}

export interface ApiResponseWithMetrics<T> {
  data: T;
  metrics: ApiCallMetrics;
}

export interface TransactionListParams {
  page: number;
  pageSize: number;
  from?: string | null;
  to?: string | null;
}

export interface TransactionSearchParams {
  query: string;
  page: number;
  pageSize: number;
  dateFrom?: string | null;
  dateTo?: string | null;
}

export interface LedgerApiClient {
  readonly baseUrl: string;
  listTransactions(
    params: TransactionListParams,
  ): Promise<ApiResponseWithMetrics<TransactionListResult>>;
  searchTransactions(
    params: TransactionSearchParams,
  ): Promise<ApiResponseWithMetrics<TransactionListResult>>;
  getTransaction(id: string): Promise<ApiResponseWithMetrics<TransactionRecord>>;
  updateTransaction(
    id: string,
    payload: UpdateTransactionPayload,
  ): Promise<ApiResponseWithMetrics<TransactionRecord>>;
  deleteTransaction(id: string): Promise<ApiResponseWithMetrics<{ id: string }>>;
  listCategories(): Promise<ApiResponseWithMetrics<CategoryRecord[]>>;
  listAccounts(): Promise<ApiResponseWithMetrics<AccountRecord[]>>;
}

export interface HttpApiConfig {
  baseUrl: string;
  token: string;
}

export function resolveDefaultApiConfig(): HttpApiConfig {
  try {
    return {
      baseUrl: (process.env.LEDGER_API_URL ?? "http://127.0.0.1:9527").replace(/\/+$/, ""),
      token: process.env.LEDGER_API_TOKEN ?? "",
    };
  } catch {
    return { baseUrl: "http://127.0.0.1:9527", token: "" };
  }
}

export function periodToDateRange(
  unit: Exclude<PeriodMode, "date">,
  value: string | null,
): { from: string | null; to: string | null } {
  if (!value) return { from: null, to: null };
  if (unit === "year" && /^\d{4}$/.test(value)) {
    return { from: `${value}-01-01`, to: `${value}-12-31` };
  }
  if (unit === "quarter") {
    const m = /^(\d{4})-Q([1-4])$/.exec(value);
    if (m) {
      const year = Number(m[1]);
      const q = Number(m[2]);
      const startMonth = (q - 1) * 3 + 1;
      const endMonth = startMonth + 2;
      const lastDay = new Date(year, endMonth, 0).getDate();
      return {
        from: `${year}-${pad2(startMonth)}-01`,
        to: `${year}-${pad2(endMonth)}-${pad2(lastDay)}`,
      };
    }
  }
  if (unit === "month") {
    const m = /^(\d{4})-(\d{2})$/.exec(value);
    if (m) {
      const year = Number(m[1]);
      const month = Number(m[2]);
      const lastDay = new Date(year, month, 0).getDate();
      return {
        from: `${year}-${pad2(month)}-01`,
        to: `${year}-${pad2(month)}-${pad2(lastDay)}`,
      };
    }
  }
  return { from: null, to: null };
}

function nowMs(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

function buildQuery(entries: Record<string, string | number | null | undefined>): string {
  const parts: string[] = [];
  for (const [key, val] of Object.entries(entries)) {
    if (val === null || val === undefined || val === "") continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(val))}`);
  }
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

async function extractApiError(response: Response, bodyText: string): Promise<string> {
  try {
    const parsed = JSON.parse(bodyText) as { message?: string; error?: string; code?: string };
    const msg = parsed.message ?? parsed.error;
    if (msg) return parsed.code ? `${msg}（${parsed.code}）` : msg;
  } catch {}
  return bodyText.trim() || `HTTP ${response.status} ${response.statusText}`;
}

export function createHttpLedgerApiClient(config: HttpApiConfig): LedgerApiClient {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");

  const requestJson = async <T>(
    endpointLabel: string,
    path: string,
    init?: RequestInit,
  ): Promise<ApiResponseWithMetrics<T>> => {
    const t0 = nowMs();
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (config.token) {
      headers.Authorization = `Bearer ${config.token}`;
    }
    if (init?.body) {
      headers["Content-Type"] = "application/json";
    }
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
    });
    const text = await response.text();
    const bytes = utf8ByteLength(text);
    if (!response.ok) {
      const msg = await extractApiError(response, text);
      throw new Error(msg);
    }
    const p0 = nowMs();
    const data = JSON.parse(text) as T;
    const p1 = nowMs();
    return {
      data,
      metrics: {
        endpoint: endpointLabel,
        totalMs: p1 - t0,
        parseMs: p1 - p0,
        bytes,
      },
    };
  };

  return {
    baseUrl,
    listTransactions(params) {
      const qs = buildQuery({
        page: params.page,
        page_size: params.pageSize,
        from: params.from,
        to: params.to,
      });
      return requestJson<TransactionListResult>(
        "GET /api/v1/transactions",
        `/api/v1/transactions${qs}`,
      );
    },
    searchTransactions(params) {
      const qs = buildQuery({
        query: params.query,
        page: params.page,
        page_size: params.pageSize,
        date_from: params.dateFrom,
        date_to: params.dateTo,
      });
      return requestJson<TransactionListResult>(
        "GET /api/v1/transactions/search",
        `/api/v1/transactions/search${qs}`,
      );
    },
    getTransaction(id) {
      return requestJson<TransactionRecord>(
        "GET /api/v1/transactions/{id}",
        `/api/v1/transactions/${encodeURIComponent(id)}`,
      );
    },
    updateTransaction(id, payload) {
      return requestJson<TransactionRecord>(
        "PUT /api/v1/transactions/{id}",
        `/api/v1/transactions/${encodeURIComponent(id)}`,
        {
          method: "PUT",
          body: JSON.stringify(payload),
        },
      );
    },
    deleteTransaction(id) {
      return requestJson<{ id: string }>(
        "DELETE /api/v1/transactions/{id}",
        `/api/v1/transactions/${encodeURIComponent(id)}`,
        { method: "DELETE" },
      );
    },
    listCategories() {
      return requestJson<CategoryRecord[]>("GET /api/v1/categories", "/api/v1/categories");
    },
    listAccounts() {
      return requestJson<AccountRecord[]>("GET /api/v1/accounts", "/api/v1/accounts");
    },
  };
}
