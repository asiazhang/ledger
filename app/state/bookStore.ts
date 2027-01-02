import { signal } from "nsh";
import { LedgerBook } from "../api";
import { errorMessage } from "../errors";
import { t } from "nsh/i18n";
import type { Book, BookListInfo } from "../types";
import { checkHasActiveAgentWork, requestBookSwitchAgentConfirm } from "./activeAgentGuard";
import { gatePhase, restartBackendAndProbe } from "./encryptionGate";
import { refreshReferenceData } from "./referenceStore";
import { toastError, toastSuccess } from "./toast";

export const books = signal<Book[]>([]);
export const activeBookId = signal<string | null>(null);
export const booksMutable = signal(true);
export const booksFallbackReason = signal<string | null>(null);
export const booksLoading = signal(false);
export const booksLoadFailed = signal(false);
export const booksError = signal<string | null>(null);
export const demoBusy = signal(false);

function createListenerSet() {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify: (): void => {
      for (const listener of listeners) listener();
    },
  };
}

const bookReset = createListenerSet();
const bookSwitched = createListenerSet();

export const onBookReset = bookReset.subscribe;
export const onBookSwitched = bookSwitched.subscribe;
const notifyBookReset = bookReset.notify;
const notifyBookSwitched = bookSwitched.notify;

export function activeBook(): Book | null {
  const id = activeBookId();
  if (!id) return null;
  return books().find((b) => b.id === id) ?? null;
}

export function demoBook(): Book | null {
  return books().find((b) => b.kind === "demo") ?? null;
}

export async function refreshBooks(options?: { emitSwitchEvents?: boolean }): Promise<void> {
  const emitSwitchEvents = options?.emitSwitchEvents ?? true;
  booksLoading.set(true);
  booksLoadFailed.set(false);
  booksError.set(null);
  try {
    const info = (await LedgerBook.listBooks()) as BookListInfo;
    const prevBookId = activeBookId();
    const nextBookId = info.active_id ?? null;
    const bookChanged = prevBookId !== null && nextBookId !== null && prevBookId !== nextBookId;
    if (bookChanged && emitSwitchEvents) {
      notifyBookReset();
    }
    books.set(info.books ?? []);
    activeBookId.set(nextBookId);
    booksMutable.set(info.mutable ?? true);
    booksFallbackReason.set(info.fallback_reason ?? null);
    if (bookChanged && emitSwitchEvents && gatePhase() === "ready") {
      notifyBookSwitched();
    }
  } catch (err) {
    booksLoadFailed.set(true);
    booksError.set(errorMessage(err));
  } finally {
    booksLoading.set(false);
  }
}

export async function createBook(name: string): Promise<boolean> {
  try {
    const book = (await LedgerBook.createBook(name)) as Book;
    toastSuccess(t("books.toasts.created", { name: book.name }));
    await refreshBooks();
    return true;
  } catch (err) {
    toastError(errorMessage(err));
    return false;
  }
}

export async function registerExistingBook(dir: string): Promise<boolean> {
  try {
    const book = (await LedgerBook.registerExistingBook(dir)) as Book;
    toastSuccess(t("books.toasts.registered", { name: book.name }));
    await refreshBooks();
    return true;
  } catch (err) {
    toastError(errorMessage(err));
    return false;
  }
}

export async function renameBook(id: string, name: string): Promise<boolean> {
  try {
    const book = (await LedgerBook.renameBook(id, name)) as Book;
    toastSuccess(t("books.toasts.renamed", { name: book.name }));
    await refreshBooks();
    return true;
  } catch (err) {
    toastError(errorMessage(err));
    return false;
  }
}

export async function createDemoBook(): Promise<boolean> {
  if (demoBusy()) return false;
  demoBusy.set(true);
  try {
    const book = (await LedgerBook.createDemoBook()) as Book;
    toastSuccess(t("books.toasts.demoCreated", { name: book.name }));
    await refreshBooks();
    return true;
  } catch (err) {
    toastError(errorMessage(err));
    return false;
  } finally {
    demoBusy.set(false);
  }
}

export async function resetDemoBook(): Promise<boolean> {
  if (demoBusy()) return false;
  demoBusy.set(true);
  try {
    const book = (await LedgerBook.resetDemoBook()) as Book | undefined;
    toastSuccess(t("books.toasts.demoReset"));
    if (book && activeBookId() === book.id) {
      notifyBookReset();
      if (gatePhase() === "ready") {
        await Promise.all([refreshBooks({ emitSwitchEvents: false }), refreshReferenceData()]);
        if (gatePhase() === "ready") {
          notifyBookSwitched();
        }
      } else {
        await refreshBooks({ emitSwitchEvents: false });
      }
    } else {
      await refreshBooks();
    }
    return true;
  } catch (err) {
    toastError(errorMessage(err));
    return false;
  } finally {
    demoBusy.set(false);
  }
}

export async function removeBook(book: Book): Promise<boolean> {
  try {
    await LedgerBook.removeBook(book.id);
    toastSuccess(t("books.toasts.removed", { name: book.name }));
    await refreshBooks();
    return true;
  } catch (err) {
    toastError(errorMessage(err));
    return false;
  }
}

export async function switchBook(
  book: Book,
  options?: { skipActiveAgentCheck?: boolean },
): Promise<boolean> {
  if (!options?.skipActiveAgentCheck) {
    const work = await checkHasActiveAgentWork();
    if (work.has_work) {
      const accepted = await requestBookSwitchAgentConfirm(book, work);
      if (!accepted) return false;
    }
  }
  try {
    await LedgerBook.switchBook(book.id);
    toastSuccess(t("books.toasts.switching", { name: book.name }));
    notifyBookReset();
    await restartBackendAndProbe();
    if (gatePhase() === "ready") {
      await Promise.all([refreshBooks({ emitSwitchEvents: false }), refreshReferenceData()]);
      if (gatePhase() === "ready") {
        notifyBookSwitched();
      }
    }
    return true;
  } catch (err) {
    toastError(errorMessage(err));
    return false;
  }
}

export function resetBookStore(): void {
  notifyBookReset();
  demoBusy.set(false);
  books.set([]);
  activeBookId.set(null);
  booksMutable.set(true);
  booksFallbackReason.set(null);
  booksLoading.set(false);
  booksLoadFailed.set(false);
  booksError.set(null);
}
