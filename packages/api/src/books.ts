import type { Book, BookListInfo } from "@ledger/types";
import { invoke } from "./invoke";

export const booksApi = {
  listBooks: () => invoke<BookListInfo>("list_books"),
  createBook: (name: string) => invoke<Book>("create_book", { name }),
  registerExistingBook: (dir: string) => invoke<Book>("register_existing_book", { dir }),
  switchBook: (id: string) => invoke<Book>("switch_book", { id }),
  renameBook: (id: string, name: string) => invoke<Book>("rename_book", { id, name }),
  removeBook: (id: string) => invoke<void>("remove_book", { id }),
};
